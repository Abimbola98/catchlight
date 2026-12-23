import { describe, expect, it } from 'vitest'
import { type Building, WOOD, metreAt, toMercator } from './buildings.ts'
import { fill, ground } from './country.ts'
import { dip } from './land.ts'

const LAT = 46
const HERE = toMercator(8.2, LAT)
const M = metreAt(LAT)
/** A block of wood between two corners, in metres east and north of the pin. */
const wood = (e0: number, n0: number, e1: number, n1: number): Building => {
  const [x0, x1, y0, y1] = [HERE[0] + e0 * M, HERE[0] + e1 * M, HERE[1] - n1 * M, HERE[1] - n0 * M]
  return { rings: [Float64Array.of(x0, y0, x1, y0, x1, y1, x0, y1)], top: WOOD, base: 0, box: [x0, y0, x1, y1] }
}

describe('the ground of the 3D place', () => {
  // Climbs to the east and falls away to the north
  const slope = (e: number, n: number) => e * 0.2 - n * 0.1
  const g = ground(slope, 0, 5000)
  const at = g.attributes.position

  it('lies at the height of the land, less the curve of the Earth', () => {
    for (let i = 0; i < at.count; i += 97) {
      const [e, n] = [-at.getX(i), at.getZ(i)]
      expect(at.getY(i)).toBeCloseTo(slope(e, n) - dip(Math.hypot(e, n)), 1)
    }
  })
  it('reaches from the pin to its edge all the way round, and faces up', () => {
    g.computeBoundingBox()
    expect(g.boundingBox!.max.x).toBeCloseTo(5000, 0)
    expect(g.boundingBox!.min.z).toBeCloseTo(-5000, 0)
    let up = 1
    for (let i = 0; i < at.count; i++) up = Math.min(up, g.attributes.normal.getY(i))
    expect(up).toBeGreaterThan(0.9)
  })
  it('is marked in metres east and north, which is how the street plan is laid on it', () => {
    for (let i = 0; i < at.count; i += 211) {
      expect(g.attributes.uv.getX(i)).toBeCloseTo(-at.getX(i), 2)
      expect(g.attributes.uv.getY(i)).toBeCloseTo(at.getZ(i), 2)
    }
  })
})

describe('the trees that fill a wood', () => {
  const trees = fill(HERE, LAT, [wood(-120, -80, 60, 90), wood(40, -80, 300, 90)], 550)

  it('stand inside it, once each where two pieces overlap, and never on top of the person', () => {
    for (const t of trees) {
      expect(t.e).toBeGreaterThan(-120)
      expect(t.e).toBeLessThan(300)
      expect(Math.abs(t.n - 5)).toBeLessThan(85)
      expect(Math.hypot(t.e, t.n)).toBeGreaterThanOrEqual(5)
    }
    expect(new Set(trees.map((t) => `${t.e},${t.n}`)).size).toBe(trees.length)
  })
  it('are as tall as the sums take the wood to be, and nearly close it over', () => {
    for (const t of trees) expect(Math.abs(t.top / WOOD - 1)).toBeLessThan(0.13)
    let [open, all] = [0, 0]
    for (let e = -110; e < 290; e += 7) {
      for (let n = -70; n < 80; n += 7) {
        all++
        if (Math.hypot(e, n) > 9 && !trees.some((t) => Math.hypot(t.e - e, t.n - n) < t.reach)) open++
      }
    }
    expect(open / all).toBeLessThan(0.2)
  })
  it('are the same every time', () => expect(fill(HERE, LAT, [wood(-120, -80, 60, 90), wood(40, -80, 300, 90)], 550)).toEqual(trees))
})
