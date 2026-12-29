import { SphericalHarmonics3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { type RGB, hexToLinear, luminance } from '../engine/color.ts'
import { buildEmitter } from '../engine/emitter.ts'
import { GROUNDS, OPEN, type OutdoorPlan, WALL, outdoorLight } from '../engine/outdoors.ts'
import { buildRecipe } from '../engine/presets.ts'
import type { CameraRig } from '../engine/scene.ts'
import { type Vec3, dot } from '../engine/vec.ts'
import { assemble, photoScale } from '../render/assemble.ts'
import { DISPLAY, TRACE } from '../render/shaders.ts'
import { type PlaceLight, placeLight, skyColour, tone, untone } from './placeLight.ts'
import { towards } from './stance.ts'

const set = buildRecipe('hard')
const camera = set.camera
const noon: OutdoorPlan = { name: 'Here', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-06-21', minutes: 780, heading: 200, sky: 'clear', ground: 'paving', shade: 'auto', mapShade: null }
const at = (hour: number, more: Partial<OutdoorPlan> = {}): OutdoorPlan => ({ ...noon, minutes: hour * 60, ...more })
/** From before sunrise, through golden hour and midday, to after sunset */
const HOURS = [4.2, 4.8, 5.5, 7, 9, 13, 17, 19.5, 20.7, 21.2, 21.8]
const SKIES = ['clear', 'hazy', 'overcast'] as const
const every = SKIES.flatMap((sky) => HOURS.map((hour) => at(hour, { sky })))

const worst = (list: number[]) => list.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0)
const stops = (a: number, b: number) => Math.log2(a / b)

/* ---- The photo's side, from its shaders' own words and what `assemble` hands them ---- */

/** Runs one of a shader's functions as written, a colour at a time. */
function run<F>(shader: string, head: string, names: Record<string, unknown> = {}): F {
  const from = shader.indexOf(head)
  const code = shader.slice(from, shader.indexOf('\n}', from) + 2)
    .replace(/^vec3 (\w+)\(vec3 (\w+)\)/, 'function $1($2)').replace(/\b(?:const )?(?:float|vec3) (?=\w+ =)/g, 'let ').replace(/\bvec3\(/g, '(')
  const sums = {
    max: Math.max, exp: Math.exp, acos: Math.acos, pow: Math.pow, PI: Math.PI, step: (e: number, x: number) => (x < e ? 0 : 1),
    clamp: (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), mix: (a: number, b: number, t: number) => a * (1 - t) + b * t,
    dot: (a: Record<string, number>, b: Record<string, number>) => a.x * b.x + a.y * b.y + a.z * b.z, ...names,
  }
  return new Function(...Object.keys(sums), `${code}\nreturn ${/^function (\w+)/.exec(code)![1]}`)(...Object.values(sums)) as F
}
const xyz = ([x, y, z]: Vec3) => ({ x, y, z })

/** The photo's sky as its shader paints it, in picture values, for a direction in the set's axes. */
function photoSky(plan: OutdoorPlan, c: CameraRig) {
  const o = assemble({ ...set, where: 'outdoor', camera: c }, outdoorLight(plan, c)).outdoor!
  const { a, b, c: cc, d, e } = o.sky
  const one = ([0, 1, 2] as const).map((i) => run<(d: object) => number>(TRACE, 'vec3 sky(vec3 d)', {
    uOutdoor: 1, uSun: { xyz: xyz(o.dir) }, uSkyA: { x: a, y: b, z: cc, w: d }, uSkyB: { x: e, y: o.skyScale }, uZenith: o.sky.zenith[i], uHorizon: o.sky.horizon[i],
  }))
  return { o, sky: (way: Vec3) => one.map((f) => f(xyz(way)) * photoScale(c)) as RGB }
}
const N = 64
const half = Array.from({ length: N * N }, (_, i): Vec3 => {
  const up = (Math.floor(i / N) + 0.5) / N
  const a = (((i % N) + 0.5) / N) * 2 * Math.PI
  return [Math.sqrt(1 - up * up) * Math.sin(a), up, Math.sqrt(1 - up * up) * Math.cos(a)]
})
/** What the photo's own level ground comes to if it gives back this much: sun, and a sum over the whole sky. */
function photoGround(plan: OutdoorPlan, c: CameraRig, albedo: number): RGB {
  const { o, sky } = photoSky(plan, c)
  const lit: RGB = o.sun.map((v) => v * Math.max(0, o.dir[1]) * photoScale(c)) as RGB
  for (const d of half) sky(d).forEach((v, i) => { lit[i] += (v * d[1] * 2 * Math.PI) / half.length })
  return lit.map((v) => (v * albedo) / Math.PI) as RGB
}

/* ---- The place's side, by three.js's sums ---- */

function skylightOn(l: PlaceLight, n: Vec3): RGB {
  const nine = new SphericalHarmonics3().set(l.around.map((c) => new Vector3(...c)))
  const v = nine.getIrradianceAt(new Vector3(...n), new Vector3())
  return [v.x, v.y, v.z]
}
/** A matt surface in the place, under a DirectionalLight of pi times `sun`. */
const surface = (l: PlaceLight, n: Vec3, albedo: number, share = l.share): RGB =>
  skylightOn(l, n).map((v, i) => ((Math.PI * l.sun[i] * Math.max(0, dot(n, l.dir)) * share + v) * albedo) / Math.PI) as RGB
const UP: Vec3 = [0, 1, 0]

describe('mid-grey level ground in the place', () => {
  const shades: [string, Partial<OutdoorPlan>][] = [
    ['in the open', {}],
    ['behind a building', { mapShade: WALL }],
    ['under a tree', { mapShade: { by: 'tree', sun: 0.35, sky: 0.7 } }],
    ['in shade by hand', { shade: 'shade' }],
    ['in the open by hand', { shade: 'open', mapShade: WALL }],
  ]
  it.each(shades)('comes out as bright and as coloured as the ground in the photo, %s', (_, shade) => {
    const off = every.flatMap((p) => {
      const plan = { ...p, ...shade }
      const photo = photoGround(plan, camera, 0.18)
      return surface(placeLight(plan, camera, false), UP, 0.18).map((v, i) => stops(v, photo[i]))
    })
    expect(off).toHaveLength(99)
    // A quarter of a stop was asked for
    expect(Math.abs(worst(off))).toBeLessThan(0.005)
  })
  it('does so at any white balance', () => {
    for (const wb of [3200, 5600, 8000]) {
      const c = { ...camera, wb }
      const photo = photoGround(at(20.7), c, 0.18)
      surface(placeLight(at(20.7), c, false), UP, 0.18).forEach((v, i) => expect(stops(v, photo[i])).toBeCloseTo(0, 2))
    }
  })
  it('is middle grey when the camera is set by the meter', () => {
    const { light } = outdoorLight(noon, camera)
    // An incident meter on the ground: aperture squared is lux x seconds x ISO over 250
    const c = { ...camera, shutter: 1 / 125, aperture: Math.sqrt((light.groundLux * 100) / 125 / 250) }
    expect(luminance(surface(placeLight(noon, c, false), UP, 0.18))).toBeCloseTo(0.18, 3)
  })
})

describe('the camera settings', () => {
  const values = (l: PlaceLight) => [...l.sun, l.glow, ...l.around.flat(), ...l.flat, ...l.haze]
  const was = values(placeLight(noon, camera, false))
  const brighter: [string, Partial<CameraRig>, number][] = [
    ['shutter', { shutter: camera.shutter * 4 }, 2], ['aperture', { aperture: camera.aperture / 2 }, 2], ['ISO', { iso: camera.iso * 4 }, 2],
    ['shutter', { shutter: camera.shutter / 4 }, -2], ['aperture', { aperture: camera.aperture * 2 }, -2], ['ISO', { iso: camera.iso / 4 }, -2], ['ND', { nd: 2 }, -2],
  ]
  it.each(brighter)('move all of the place by the stops they say: %s', (_, change, by) => {
    values(placeLight(noon, { ...camera, ...change }, false)).forEach((v, i) => expect(v / was[i]).toBeCloseTo(2 ** by, 9))
  })
  it('leave a flash alone when only the shutter changes, up to the sync speed', () => {
    const pop = (shutter: number) => set.lights.map((l) => buildEmitter(l, set, { ...camera, shutter }).i0)
    expect(pop(camera.sync)[0]).toBeGreaterThan(0)
    expect(pop(camera.sync * 4)).toEqual(pop(camera.sync))
    const [slow, fast] = [camera.sync * 4, camera.sync].map((shutter) => placeLight(noon, { ...camera, shutter }, false).sun[1])
    expect(stops(slow, fast)).toBeCloseTo(2, 9)
  })
  it('never ask for more than a picture can hold, though a night exposure at noon is white all over', () => {
    const night = { ...camera, iso: 6400, aperture: 1.4, shutter: 1 }
    for (const p of every) {
      const l = placeLight(p, night, false)
      // Half-size numbers stop at 65,504
      for (const c of [surface(l, l.dir, 1, 1), l.disc, ...half.map((d) => skyColour(l.sky, d, l.dir))]) expect(Math.max(...c)).toBeLessThan(65504)
      if (l.dir[1] > 0) expect(tone(luminance(l.flat) * 0.02)).toBeGreaterThan(0.99)
    }
  })
})

describe('the hour, the hills and shade chosen by hand', () => {
  const warmth = (c: RGB) => c[0] / c[2]
  it('is lower, dimmer and warmer in the evening, and gone after sunset', () => {
    const [day, late, dusk] = [13, 20.7, 21.8].map((h) => placeLight(at(h), camera, false))
    expect(late.dir[1]).toBeLessThan(day.dir[1])
    expect(stops(luminance(late.sun), luminance(day.sun))).toBeLessThan(-2)
    expect(warmth(late.sun)).toBeGreaterThan(2 * warmth(day.sun))
    expect(luminance(late.flat)).toBeLessThan(luminance(day.flat))
    expect([dusk.sun, dusk.disc]).toEqual([[0, 0, 0], [0, 0, 0]])
    expect(luminance(dusk.flat)).toBeGreaterThan(0)
    // Its face stays burnt out until it has set
    expect(tone(Math.max(...late.disc))).toBeGreaterThan(0.99)
  })
  it('loses the sun behind a hill, and nothing else', () => {
    const [open, behind] = [false, true].map((hill) => placeLight(noon, camera, hill))
    expect([behind.sun, behind.disc]).toEqual([[0, 0, 0], [0, 0, 0]])
    expect([behind.glow, behind.haze, behind.flat]).toEqual([open.glow, open.haze, open.flat])
    // The ground it no longer reaches sends less back up at a wall
    expect(luminance(skylightOn(behind, towards(0)))).toBeLessThan(luminance(skylightOn(open, towards(0))))
  })
  it('keeps the sun behind a hill if they are said to be in the open', () => {
    expect(placeLight(at(13, { shade: 'open' }), camera, true)).toEqual(placeLight(at(13, { shade: 'open' }), camera, false))
    expect(luminance(placeLight(at(13, { shade: 'shade' }), camera, true).sun)).toBe(0)
  })
  it('gives them their own share, and leaves the sun on the rest of the place', () => {
    const [open, shade, hand, lit] = [{}, { mapShade: WALL }, { shade: 'shade' }, { shade: 'open', mapShade: WALL }].map((m) => placeLight(at(13, m as Partial<OutdoorPlan>), camera, false))
    expect([open, shade, hand, lit].map((l) => l.share)).toEqual([OPEN.sun, WALL.sun, WALL.sun, OPEN.sun])
    for (const l of [shade, hand]) {
      expect(l.sun).toEqual(open.sun)
      expect(luminance(l.flat) / luminance(open.flat)).toBeCloseTo(WALL.sky, 9)
      // What they see overhead is no darker for it
      expect([l.glow, l.haze]).toEqual([open.glow, open.haze])
    }
    expect(lit).toEqual(open)
  })
  it('fades far things into the sky low down behind them, the way the lens points', () => {
    for (const heading of [0, 90, 200, 300]) {
      const plan = at(19.5, { heading })
      const l = placeLight(plan, camera, false)
      // Straight ahead in the set is away from the camera
      const ahead = photoSky(plan, camera).sky([0, Math.sin(0.03), -Math.cos(0.03)])
      expect(stops(luminance(l.haze), luminance(ahead))).toBeCloseTo(0, 1)
    }
  })
})

describe('skylight on what does not lie flat', () => {
  /** The same sky, and the plan's ground under the sun and that sky, added up direction by direction. */
  function direct(plan: OutdoorPlan, facing: Vec3[]) {
    const { o, sky } = photoSky(plan, camera)
    const back = photoGround(plan, camera, 1).map((v, i) => v * hexToLinear(outdoorLight(plan, camera).ground)[i])
    // From the set's axes to the place's
    const turn = Math.PI - (plan.heading * Math.PI) / 180
    const seen = half.map((d) => ({ d: [d[0] * Math.cos(turn) + d[2] * Math.sin(turn), d[1], -d[0] * Math.sin(turn) + d[2] * Math.cos(turn)] as Vec3, l: sky(d) }))
    expect(o.dir[1]).toBeCloseTo(placeLight(plan, camera, false).dir[1], 9)
    return facing.map((n) => {
      const sum: RGB = [0, 0, 0]
      for (const { d, l } of seen) {
        const [over, under] = [Math.max(0, dot(d, n)), Math.max(0, d[0] * n[0] - d[1] * n[1] + d[2] * n[2])]
        for (let i = 0; i < 3; i++) sum[i] += ((l[i] * over + back[i] * under) * 2 * Math.PI) / half.length
      }
      return sum
    })
  }
  const round = [0, 45, 90, 135, 180, 225, 270, 315]
  const off = (facing: Vec3[]) => worst(SKIES.flatMap((sky) => [4.8, 7, 13, 20.7].flatMap((hour) => ['paving', 'asphalt', 'snow'].flatMap((ground) => {
    const plan = at(hour, { sky, ground })
    const l = placeLight(plan, camera, false)
    return direct(plan, facing).map((sum, i) => stops(luminance(skylightOn(l, facing[i])), luminance(sum)))
  }))))
  it('is within a tenth of a stop on walls, whichever way they face', () => {
    const most = off(round.map((b) => towards(b)))
    expect(Math.abs(most)).toBeLessThan(0.1)
  })
  it('is within a tenth of a stop on slopes and roofs', () => {
    const most = off(round.flatMap((b) => [towards(b, 30), towards(b, 60)]))
    expect(Math.abs(most)).toBeLessThan(0.1)
  })
  it('never falls below nought, even looking straight down', () => {
    for (const p of every) for (const n of [...round.map((b) => towards(b, -45)), [0, -1, 0] as Vec3]) expect(Math.min(...skylightOn(placeLight({ ...p, ground: 'asphalt' }, camera, false), n))).toBeGreaterThan(0)
  })
  it('takes the colour of the ground the plan names', () => {
    const under = GROUNDS.map((g) => skylightOn(placeLight(at(13, { ground: g.id }), camera, false), [0, -1, 0]))
    const [grass, , asphalt, , , snow] = under
    expect(grass[1]).toBeGreaterThan(grass[2])
    expect(luminance(snow)).toBeGreaterThan(6 * luminance(asphalt))
  })
})

describe('the photo’s tone curve', () => {
  const photo = run<(x: number) => number>(DISPLAY, 'vec3 tone(vec3 x)')
  const values = Array.from({ length: 200 }, (_, i) => 0.18 * 2 ** (-10 + i / 10))
  it('is the very one its shader draws with', () => {
    for (const v of [0, ...values]) expect(tone(v)).toBeCloseTo(photo(v), 12)
    expect(tone(-1)).toBe(0)
  })
  it('can be undone', () => {
    for (const v of values.filter((x) => tone(x) < 0.998)) expect(untone(tone(v)) / v).toBeCloseTo(1, 9)
    expect(untone(0)).toBe(0)
    expect(untone(1)).toBeLessThan(5)
  })
})
