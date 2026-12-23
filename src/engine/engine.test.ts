import { describe, expect, it } from 'vitest'
import { daylight, skyModel, skyPattern } from './atmosphere.ts'
import { cctToRgb, cctToXy, xyToCct } from './color.ts'
import { buildEmitter, faceWeight, lightAt, samplePoint } from './emitter.ts'
import { LIGHTS, MODIFIERS, lightSpec, modifierFor, onAxisIntensity, solidAngle } from './gear.ts'
import { APERTURES, ISOS, SHUTTERS, apertureFor, flashShutterFactor, formatAperture, formatPower, luxToEv100, stopsFromNormal } from './photometry.ts'
import type { CameraRig, LightItem, Subject } from './scene.ts'
import { bands, localDate, sunDay, sunPosition, zonedTime } from './sun.ts'

const subject: Subject = { x: 0, z: 0, yaw: 0, headYaw: 0, headPitch: 0, tall: 1.75, skin: 3, hair: 'short', hairColor: '#222222', top: '#444444' }
const camera: CameraRig = {
  x: 0, z: 2.4, height: 1.6, aimHeight: 1.55, focal: 85, sensor: 36, portrait: true, iso: 100, aperture: 8, shutter: 1 / 200, nd: 0,
  wb: 5600, sync: 1 / 200, hssLoss: 1.5,
}
const light = (o: Partial<LightItem>): LightItem => ({
  tag: 'A', id: 'a', specId: 'ad200proii', modifierId: 'octa-95', x: 0, z: 1, height: 1.6, aim: 'free', yaw: 180, pitch: 0, power: 0, on: true,
  grid: false, gel: 'none', turned: false, trim: 0, ...o,
})
/** f-stop on axis at a distance, ISO 100 */
const reading = (o: Partial<LightItem>, metres: number, cam = camera) => {
  const e = buildEmitter(light({ ...o, x: 0, z: metres, height: 1.6 }), { subject }, cam)
  return apertureFor(lightAt(e, [0, 1.6, 0], 32).direct, 100)
}
const stopsApart = (a: number, b: number) => 2 * Math.log2(a / b)

describe('camera scales', () => {
  it('line up with the real numbers', () => {
    expect(APERTURES).toHaveLength(31)
    expect(SHUTTERS).toHaveLength(40)
    expect(ISOS).toHaveLength(22)
    expect(APERTURES.find((a) => a.label === '8')!.value).toBeCloseTo(8, 5)
    expect(SHUTTERS.find((a) => a.label === '1/125')!.value).toBeCloseTo(1 / 128, 5)
    expect(ISOS.find((a) => a.label === '800')!.value).toBeCloseTo(800, 5)
  })
  it('formats power like the flash does', () => {
    expect(formatPower(0)).toBe('1/1')
    expect(formatPower(-2)).toBe('1/4')
    expect(formatPower(-1.7)).toBe('1/4 +0.3')
    expect(formatPower(-9)).toBe('1/512')
  })
})

describe('AD200 Pro II output', () => {
  it("matches Godox's guide numbers", () => {
    expect(reading({ modifierId: 'reflector' }, 6)).toBeCloseTo(60 / 6, 0)
    expect(reading({ modifierId: 'fresnel' }, 5.2)).toBeCloseTo(52 / 5.2, 0)
  })
  it('matches the metered bare bulb: two heads read f/5.6 and 9/10 at 10 ft', () => {
    const measured = 5.6 * 2 ** 0.45
    expect(Math.abs(stopsApart(reading({ specId: 'ad200proii-pair', modifierId: 'bare' }, 3.048), measured))).toBeLessThan(0.15)
  })
  it('matches the metered 43 in octabox: one head reads f/5.6 and 1/10 at 10 ft', () => {
    const measured = 5.6 * 2 ** 0.05
    // 95 and 120 cm sit either side of the 109 cm box that was tested.
    expect(Math.abs(stopsApart(reading({ modifierId: 'octa-95' }, 3.048), measured))).toBeLessThan(0.25)
    expect(Math.abs(stopsApart(reading({ modifierId: 'octa-120' }, 3.048), measured))).toBeLessThan(0.25)
  })
  it('follows the inverse square law far away and softens it close up', () => {
    expect(stopsApart(reading({}, 4), reading({}, 8))).toBeCloseTo(2, 1)
    expect(stopsApart(reading({ modifierId: 'octa-150' }, 0.5), reading({ modifierId: 'octa-150' }, 1))).toBeLessThan(1.5)
  })
  it('loses one stop per stop of power, and a grid costs light', () => {
    expect(stopsApart(reading({ power: 0 }, 2), reading({ power: -3 }, 2))).toBeCloseTo(3, 3)
    expect(stopsApart(reading({}, 2), reading({ grid: true }, 2))).toBeGreaterThan(0.6)
  })
})

describe('the catalogue', () => {
  it('has unique ids and never creates light', () => {
    expect(new Set(LIGHTS.map((l) => l.id)).size).toBe(LIGHTS.length)
    expect(new Set(MODIFIERS.map((l) => l.id)).size).toBe(MODIFIERS.length)
    for (const l of LIGHTS)
      for (const m of [...l.own, ...MODIFIERS]) {
        const out = onAxisIntensity(l, m) * solidAngle(m.spread)
        expect(out, `${l.id} with ${m.id}`).toBeLessThan(l.lumens * 1.06)
        expect(out).toBeGreaterThan(0)
      }
  })
  it('LEDs match their published lux at 1 m', () => {
    const spec = lightSpec('200ds')
    expect(onAxisIntensity(spec, modifierFor(spec, 'reflector'))).toBe(55800)
    const e = buildEmitter(light({ specId: '200ds', modifierId: 'reflector', z: 4 }), { subject }, { ...camera, shutter: 1 / 100 })
    expect(lightAt(e, [0, 1.6, 0], 32).direct).toBeCloseTo(55800 / 100 / 16, 0)
  })
})

describe('sampling', () => {
  it('stays on the emitter and averages to 1 across the face', () => {
    for (const shape of ['rect', 'octa', 'round', 'ring'] as const) {
      const e = { ...buildEmitter(light({}), { subject }, camera), shape, edge: 0.4 }
      let sum = 0
      const n = 20000
      for (let i = 0; i < n; i++) {
        const [x, y] = samplePoint(shape, (i * 0.7548776662) % 1, (i * 0.5698402909) % 1)
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(1.0001)
        sum += faceWeight(e, x, y)
      }
      expect(sum / n, shape).toBeCloseTo(1, 1)
    }
  })
})

describe('high-speed sync', () => {
  it('costs nothing at sync speed, then drops in step with the shutter', () => {
    expect(flashShutterFactor(1 / 200, 1 / 200, 1.5)).toBe(1)
    expect(flashShutterFactor(1 / 60, 1 / 200, 1.5)).toBe(1)
    const a = flashShutterFactor(1 / 400, 1 / 200, 1.5)
    const b = flashShutterFactor(1 / 800, 1 / 200, 1.5)
    expect(Math.log2(a)).toBeCloseTo(-2.5, 5)
    expect(Math.log2(a / b)).toBeCloseTo(1, 5)
  })
})

describe('colour', () => {
  it('is neutral when white balance matches the light', () => {
    for (const t of [3200, 5600, 9000]) for (const c of cctToRgb(t, t)) expect(c).toBeCloseTo(1, 1)
  })
  it('is orange for tungsten under daylight balance and blue the other way round', () => {
    const warm = cctToRgb(3200, 5600)
    const cold = cctToRgb(5600, 3200)
    expect(warm[0]).toBeGreaterThan(warm[2] * 2)
    expect(cold[2]).toBeGreaterThan(cold[0] * 1.8)
  })
  it('round-trips colour temperature', () => {
    for (const t of [3000, 4500, 5600, 7500]) expect(Math.abs(xyToCct(cctToXy(t)) - t)).toBeLessThan(t * 0.02)
  })
})

describe('sun', () => {
  const london = { lat: 51.5074, lon: -0.1278 }
  const at = (z: string, d: string, h: number, m: number) => zonedTime(d, h * 60 + m, z)
  const near = (a: number | null, b: number, minutes: number) => expect(Math.abs((a ?? 0) - b) / 60000).toBeLessThan(minutes)

  it('gives published sunrise and sunset times', () => {
    const z = 'Europe/London'
    const w = sunDay(london, at(z, '2026-12-22', 0, 0), at(z, '2026-12-23', 0, 0))
    near(w.sunrise, at(z, '2026-12-22', 8, 4), 2)
    near(w.sunset, at(z, '2026-12-22', 15, 54), 2)
    const zs = 'Australia/Sydney'
    const s = sunDay({ lat: -33.8688, lon: 151.2093 }, at(zs, '2026-12-22', 0, 0), at(zs, '2026-12-23', 0, 0))
    near(s.sunrise, at(zs, '2026-12-22', 5, 41), 2)
    near(s.sunset, at(zs, '2026-12-22', 20, 6), 2)
  })
  it('peaks at the right height, due south from London', () => {
    const z = 'Europe/London'
    const d = sunDay(london, at(z, '2026-06-21', 0, 0), at(z, '2026-06-22', 0, 0))
    expect(d.noonAltitude).toBeCloseTo(90 - 51.5074 + 23.436, 1)
    expect(sunPosition(d.noon, london).azimuth).toBeCloseTo(180, 0)
  })
  it('finds morning and evening golden hours, and copes with polar night', () => {
    const z = 'Europe/London'
    const d = sunDay(london, at(z, '2026-03-20', 0, 0), at(z, '2026-03-21', 0, 0))
    expect(d.golden).toHaveLength(2)
    expect(d.blue).toHaveLength(2)
    const start = at('Europe/Oslo', '2026-12-22', 0, 0)
    const polar = sunDay({ lat: 69.65, lon: 18.96 }, start, start + 864e5)
    expect(polar.sunrise).toBeNull()
    expect(bands({ lat: 69.65, lon: 18.96 }, start, start + 864e5, 0, 90)).toHaveLength(0)
  })
  it('handles daylight saving when converting clock time', () => {
    expect(new Date(zonedTime('2026-07-01', 12 * 60, 'Europe/London')).toISOString()).toBe('2026-07-01T11:00:00.000Z')
    expect(new Date(zonedTime('2026-12-22', 12 * 60, 'Europe/London')).toISOString()).toBe('2026-12-22T12:00:00.000Z')
    expect(localDate(Date.UTC(2026, 11, 22, 20), 'Asia/Tokyo')).toBe('2026-12-23')
  })
})

describe('daylight', () => {
  it('obeys Sunny 16', () => {
    const lux = daylight(55, 'clear').groundLux
    expect(luxToEv100(lux)).toBeGreaterThan(14.8)
    expect(luxToEv100(lux)).toBeLessThan(15.8)
    expect(Math.abs(stopsFromNormal(lux / 125, { iso: 100, aperture: 16, shutter: 1 / 125, nd: 0 }))).toBeLessThan(0.35)
  })
  it('gets warmer and dimmer as the sun drops', () => {
    const alts = [60, 30, 15, 8, 4, 1]
    const d = alts.map((a) => daylight(a, 'clear'))
    for (let i = 1; i < d.length; i++) {
      expect(d[i].sunLux).toBeLessThan(d[i - 1].sunLux)
      expect(d[i].sunCct).toBeLessThan(d[i - 1].sunCct)
    }
    expect(d[0].sunCct).toBeGreaterThan(5000)
    expect(d[0].sunCct).toBeLessThan(6000)
    expect(d[4].sunCct).toBeLessThan(4000)
  })
  it('passes smoothly through sunset', () => {
    let last = daylight(3, 'clear').groundLux
    for (let a = 2.9; a > -17; a -= 0.1) {
      const now = daylight(a, 'clear').groundLux
      expect(now).toBeLessThan(last * 1.001)
      expect(now).toBeGreaterThan(last * 0.6)
      last = now
    }
  })
  it('sky model adds up to the light on the ground', () => {
    for (const kind of ['clear', 'hazy', 'overcast'] as const) {
      const d = daylight(35, kind)
      const m = skyModel(35, kind, d, 5600)
      let sum = 0
      const n = 200
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const up = Math.sqrt((i + 0.5) / n)
          const ph = ((j + 0.5) / n) * 2 * Math.PI
          const cc = up * Math.sin(0.6109) + Math.sqrt(1 - up * up) * Math.cos(ph) * Math.cos(0.6109)
          sum += skyPattern(m, up, Math.acos(Math.min(1, Math.max(-1, cc)))) * m.scale
        }
      expect(((sum / (n * n)) * Math.PI) / d.skyLux, kind).toBeCloseTo(1, 1)
    }
  })
})

describe('meter wording', () => {
  it('names the nearest third stop', () => {
    expect(formatAperture(8.1)).toBe('f/8')
    expect(formatAperture(6.2)).toBe('f/6.3')
    expect(formatAperture(0)).toBe('no light')
  })
})
