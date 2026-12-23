import { describe, expect, it } from 'vitest'
import type { Building } from './buildings.ts'
import { metreAt, toMercator } from './buildings.ts'
import { type Stand, USUAL, along, isBare, readTree, readTrees, sheds, standRound, through, winter } from './trees.ts'

const LAT = 51.5
const HERE = toMercator(-0.16, LAT)
const M = metreAt(LAT)
const crown = (e: number, n: number, z = 6, reach = 3, half = 4, drops = true) => ({ e, n, z, reach, half, drops })
const stand = (crowns: Stand['crowns'], woods: Stand['woods'] = [], drops = true): Stand => ({ crowns, woods, drops })
const share = (s: Stand, azimuth: number, altitude: number, bare = false) => through(along(s, azimuth), altitude, bare)
/** A square wood, in metres east and north of the spot. */
const wood = (e0: number, n0: number, e1: number, n1: number, clearing?: [number, number, number, number]) => ({
  top: 13.4, rings: [[e0, n0, e1, n0, e1, n1, e0, n1], ...(clearing ? [[clearing[0], clearing[1], clearing[2], clearing[1], clearing[2], clearing[3], clearing[0], clearing[3]]] : [])].map((r) => Float64Array.from(r)),
})

describe('the sun through a tree', () => {
  it('agrees with walking along the ray', () => {
    let seed = 7
    const random = (a: number, b: number) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647)
    let hits = 0
    for (let i = 0; i < 4000; i++) {
      // Close enough that the spot is often under, over or inside the crown
      const t = crown(random(-9, 9), random(-9, 9), random(-6, 10), random(1.5, 7), random(1, 6))
      const [azimuth, altitude] = [random(0, 360), random(1, 85)]
      const [s, c, up] = [Math.sin(azimuth * (Math.PI / 180)), Math.cos(azimuth * (Math.PI / 180)), Math.tan(altitude * (Math.PI / 180))]
      let nearest = Infinity
      const inside = (d: number) => ((d * s - t.e) / t.reach) ** 2 + ((d * c - t.n) / t.reach) ** 2 + ((d * up - t.z) / t.half) ** 2
      for (let d = 0; d < 30; d += 0.01) nearest = Math.min(nearest, inside(d))
      if (Math.abs(nearest - 1) < 0.02) continue
      const hit = share(stand([t]), azimuth, altitude) < 1
      if (hit) hits++
      expect(hit, JSON.stringify({ t, azimuth, altitude })).toBe(nearest < 1)
    }
    expect(hits).toBeGreaterThan(500)
  })
  it('is nearly gone in leaf, and about a stop down through bare branches', () => {
    const s = stand([crown(10, 0)])
    expect(share(s, 90, 30)).toBeCloseTo(0.03)
    expect(share(s, 90, 30, true)).toBeCloseTo(0.45)
    expect(share(stand([crown(10, 0), crown(18, 0, 10)]), 90, 30, true)).toBeCloseTo(0.45 ** 2)
  })
  it('stays gone all winter behind an evergreen', () => expect(share(stand([crown(10, 0, 6, 3, 4, false)]), 90, 30, true)).toBeCloseTo(0.03))
  it('comes in under the branches when it is low', () => {
    // Leaves from 2 m to 10 m above the eye, 10 m away
    const s = stand([crown(10, 0)])
    expect(share(s, 90, 5)).toBe(1)
    expect(share(s, 90, 55)).toBe(1)
    expect(share(s, 120, 30)).toBe(1)
  })
  it('is hidden overhead when they stand under the tree, whichever way it shines', () => {
    const s = stand([crown(0.5, 0.5, 6, 4)])
    for (let azimuth = 0; azimuth < 360; azimuth += 30) {
      expect(share(s, azimuth, 60)).toBeCloseTo(0.03)
      expect(share(s, azimuth, 8)).toBe(1)
    }
  })
})

describe('the sun through a wood', () => {
  const west = stand([], [wood(-150, -100, -50, 100)])
  it('is lost behind its edge and clear above it', () => {
    // 13.4 m above the eye and 50 m away stands at 15°
    expect(share(west, 270, 9)).toBeLessThan(0.01)
    expect(share(west, 270, 16)).toBe(1)
    expect(share(west, 90, 5)).toBe(1)
  })
  it('comes through the thin top edge of it a little at a time', () => {
    const [low, high] = [share(west, 270, 11), share(west, 270, 14)]
    expect(low).toBeGreaterThan(0.01)
    expect(high).toBeGreaterThan(low)
    expect(high).toBeLessThan(0.7)
  })
  it('is gone inside it in summer, and weak but there in winter', () => {
    const s = stand([], [wood(-150, -150, 150, 150)])
    expect(share(s, 180, 61)).toBeLessThan(0.1)
    const winter = share(s, 180, 15, true)
    expect(winter).toBeGreaterThan(0.25)
    expect(winter).toBeLessThan(0.5)
  })
  it('reaches a clearing', () => {
    const s = stand([], [wood(-150, -150, 150, 150, [-60, -60, 60, 60])])
    expect(share(s, 180, 14)).toBe(1)
    expect(share(s, 180, 8)).toBeLessThan(0.01)
  })
})

describe('trees on the map', () => {
  it('take their height from the map, and are marked as guessed when it has none', () => {
    expect(readTree([-0.16, LAT, { h: '18' }])).toMatchObject({ top: 18, guessed: false })
    expect(readTree([-0.16, LAT, { h: '12,5 m' }]).top).toBe(12.5)
    expect(readTree([-0.16, LAT, { h: "40'" }]).top).toBeCloseTo(12.19)
    for (const h of [undefined, 'tall', '0', '450']) expect(readTree([-0.16, LAT, { h }])).toMatchObject({ top: USUAL, guessed: true })
    expect(readTree([-0.16, LAT, { d: '9' }]).reach).toBe(4.5)
  })
  it('have a shape to suit their kind', () => {
    const broad = readTree([0, LAT, {}])
    const needles = readTree([0, LAT, { l: 'needleleaved' }])
    const palm = readTree([0, 25, { h: '14', k: 'Phoenix dactylifera' }])
    expect(needles.reach).toBeLessThan(broad.reach)
    expect(palm.base).toBeGreaterThan(10)
  })
  it.each([
    ['nothing said, in London', {}, 51.5, true], ['nothing said, in Lagos', {}, 6.4, false], ['nothing said, in Sydney', {}, -33.9, false],
    ['a plane in Sydney', { k: 'Platanus × hispanica' }, -33.9, true], ['a holm oak', { l: 'broadleaved', k: 'Quercus ilex' }, 45, false], ['an oak', { k: 'Quercus robur' }, 45, true],
    ['a pine', { l: 'needleleaved' }, 51.5, false], ['a larch', { l: 'needleleaved', k: 'Larix decidua' }, 51.5, true], ['marked evergreen', { c: 'evergreen', k: 'Quercus' }, 51.5, false], ['marked deciduous', { c: 'deciduous' }, 10, true],
  ])('know whether they stand bare in winter: %s', (_, tags, lat, bare) => expect(sheds(tags, lat)).toBe(bare))
  it('are not planted twice when a row is also mapped tree by tree', () => {
    const list = readTrees({ result: [{ trees: [[-0.16, LAT, {}], [-0.16, LAT + 0.00002, { r: 1 }], [-0.16, LAT + 0.0001, { r: 1 }]] }] })
    expect(list).toHaveLength(2)
  })
  it('are never taken to be absent when the answer is not a proper one', () => {
    expect(readTrees({ result: [{ trees: null }] })).toEqual([])
    for (const bad of [null, {}, [], 'busy', { error: 'timeout' }, { result: [] }, { result: [{}] }]) expect(() => readTrees(bad)).toThrow()
  })
  it('stand on their own ground', () => {
    const at = (rise: number) => standRound(HERE, LAT, [{ ...readTree([-0.16, LAT, {}]), x: HERE[0] + 40 * M, y: HERE[1] }], [], () => rise).crowns[0]
    expect(at(0).e).toBeCloseTo(40)
    expect(at(12).z - at(0).z).toBeCloseTo(12)
  })
  it('make a wood as deep as its outline', () => {
    const b: Building = { rings: [Float64Array.from([HERE[0] + 30 * M, HERE[1] - 50 * M, HERE[0] + 60 * M, HERE[1] - 50 * M, HERE[0] + 60 * M, HERE[1] + 50 * M, HERE[0] + 30 * M, HERE[1] + 50 * M])], top: 15, base: 0, box: [HERE[0] + 30 * M, HERE[1] - 50 * M, HERE[0] + 60 * M, HERE[1] + 50 * M] }
    const [w] = along(standRound(HERE, LAT, [], [b]), 90).woods
    expect(w.from).toBeCloseTo(30)
    expect(w.to).toBeCloseTo(60)
    expect(w.top).toBeCloseTo(13.4)
  })
})

describe('leaves', () => {
  it('are off in winter on each side of the world', () => {
    expect(isBare(51.5, '2026-12-22')).toBe(true)
    expect(isBare(51.5, '2027-03-20')).toBe(true)
    expect(isBare(51.5, '2027-05-10')).toBe(false)
    expect(isBare(51.5, '2026-10-20')).toBe(false)
    expect(isBare(-37.8, '2026-07-15')).toBe(true)
    expect(isBare(-37.8, '2026-12-22')).toBe(false)
  })
  it('stay on for longer nearer the equator, and all year close to it', () => {
    const days = ([a, b]: [number, number]) => (b - a + 365) % 365
    expect(days(winter(41)!)).toBeLessThan(days(winter(59)!))
    expect(winter(1.3)).toBeNull()
    expect(isBare(1.3, '2026-12-22')).toBe(false)
  })
})
