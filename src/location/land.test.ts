import { describe, expect, it } from 'vitest'
import { metreAt, skylineAt, toMercator } from './buildings.ts'
import { type Land, dip, heights, horizon, landRound, landShade } from './land.ts'

const HERE = { lat: 46.6, lon: 7.9 }
const [X, Y] = toMercator(HERE.lon, HERE.lat)
const M = metreAt(HERE.lat)
const DEG = 180 / Math.PI

/** Terrain tiles of a made-up country, from its height at so many metres east and north of the pin. */
const country = (height: (e: number, n: number) => number, surveyed = true) => async (zoom: number, tx: number, ty: number) => {
  if (zoom > 12 && !surveyed) return null
  const across = 2 ** zoom * 512
  const out = new Float32Array(512 * 512)
  for (let i = 0; i < out.length; i++) out[i] = height(((tx * 512 + (i & 511) + 0.5) / across - X) / M, (Y - (ty * 512 + (i >> 9) + 0.5) / across) / M)
  return out
}
/** A ridge running north, 700 m high, with the near edge of its flat top 4.6 km to the west. */
const ridge = (e: number) => Math.max(0, Math.min(700, 900 - Math.abs(e + 5000) / 2))
const line = async (height: (e: number, n: number) => number, surveyed = true) => horizon((await landRound(HERE, country(height, surveyed))).rise)

describe('terrain tiles', () => {
  it('keep heights in their colours', () => {
    expect([...heights(new Uint8ClampedArray([128, 0, 0, 255, 131, 18, 128, 255, 127, 254, 64, 255]))]).toEqual([0, 786.5, -1.75])
  })
  it('are looked for in every square, and open sea has none', async () => {
    const asked: number[] = []
    const land = await landRound(HERE, async (zoom) => { asked.push(zoom); return zoom > 12 ? new Float32Array(512 * 512) : null })
    expect([...new Set(asked)].sort((a, b) => a - b)).toEqual([7, 9, 11, 13])
    expect(asked.length).toBeLessThanOrEqual(16)
    expect(land.rise(30000, -20000)).toBe(0)
  })
})

describe('the horizon of the land', () => {
  it('is exactly level in a level town, so the buildings alone decide', async () => {
    const l = await line((e, n) => 34 + Math.sin(e / 40) + Math.cos(n / 70))
    expect(Math.max(...l)).toBe(0)
  })
  it('stands at the angle of a ridge several kilometres to the west', async () => {
    const l = await line((e) => 400 + ridge(e))
    const angle = (d: number) => Math.atan((700 - 1.6 - dip(d)) / d) * DEG
    expect(Math.abs(skylineAt(l, 270) - angle(4600))).toBeLessThan(0.3)
    // Looking along at a slant it is farther off, and the east is open
    expect(Math.abs(skylineAt(l, 300) - angle(4600 / Math.cos(30 / DEG)))).toBeLessThan(0.3)
    expect(skylineAt(l, 90)).toBe(0)
  })
  it('counts the height of the ground at the pin', async () => {
    // The same ridge, seen from the valley floor and from a knoll 300 m up
    const low = await line(ridge)
    const up = await line((e, n) => Math.max(ridge(e), 300 - Math.hypot(e, n) / 4))
    expect(skylineAt(low, 270) - skylineAt(up, 270)).toBeGreaterThan(3)
  })
  it('lets the round Earth take a little off far mountains', async () => {
    const l = await line((e, n) => (Math.hypot(e, n - 40000) < 3000 ? 2000 : 0))
    expect(dip(40000)).toBeCloseTo(109, 0)
    const edge = 37000
    expect(skylineAt(l, 0)).toBeCloseTo(Math.atan((2000 - dip(edge)) / edge) * DEG, 0)
  })
  it('does not take the rooftops round the pin for hills where the only survey is from above', async () => {
    // Blocks 60 m wide and 25 m high with streets between, below a real hill to the east
    const town = (e: number, n: number) => (Math.hypot(e, n) < 800 && Math.abs(e % 100) > 40 && Math.abs(n % 100) > 40 ? 25 : 0)
    const hill = (e: number) => Math.max(0, Math.min(200, (e - 400) / 2))
    const l = await line((e, n) => 10 + Math.max(town(e, n), hill(e)), false)
    expect(Math.max(...l.subarray(l.length / 2))).toBe(0)
    expect(skylineAt(l, 90)).toBeGreaterThan(12)
    // Where the bare ground was surveyed there is nothing to take off
    expect((await landRound(HERE, country(() => 0, false))).bare).toBe(false)
    expect((await landRound(HERE, country(() => 0))).bare).toBe(true)
  })
})

describe('the shade of the land on the map', () => {
  const crest: Land['rise'] = (e, n) => Math.max(0, 300 - Math.abs(e + 900 + n / 9) / 1.5)
  it('agrees with the horizon at the pin', () => {
    const l = horizon(crest, 1)
    let checked = 0
    for (let azimuth = 200; azimuth < 340; azimuth += 9) {
      for (const altitude of [3, 8, 14, 21]) {
        const high = skylineAt(l, azimuth)
        if (Math.abs(high - altitude) < 1) continue
        checked++
        const cells = 97
        const shade = landShade(crest, { azimuth, altitude }, [0, 0], 600, cells)
        expect(shade[(cells * cells - 1) / 2], `${azimuth}° ${altitude}°`).toBe(high > altitude ? 1 : 0)
      }
    }
    expect(checked).toBeGreaterThan(40)
  })
  it('has the sun at the top', () => {
    // High ground to the west, 100 m up from 500 m away on. At 15° it shades the next 373 m
    const shade = landShade((e) => (e < -500 ? 100 : 0), { azimuth: 270, altitude: 15 }, [0, 0], 400, 80)
    const rows = [...Array(80).keys()].map((j) => shade[j * 80 + 40])
    expect(rows[2]).toBe(1)
    expect(rows[77]).toBe(0)
    // Of the 800 m shown, that leaves the first 273 m in shade, at 10 m a row
    expect(Math.abs(rows.filter((v) => v > 0.5).length - 27.3)).toBeLessThan(2)
  })
})
