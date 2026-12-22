import { describe, expect, it } from 'vitest'
import { bearingToYaw } from '../engine/outdoors.ts'
import { direction } from '../engine/vec.ts'
import { finder, footing, towards } from './stance.ts'

describe('directions in the 3D world', () => {
  const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9))
  it('has north along z and east against x', () => {
    near(towards(0), [0, 0, 1])
    near(towards(90), [-1, 0, 0])
    near(towards(200, 90), [0, 1, 0])
  })
  it.each([0, 37, 145, 300])('puts the sun on the same side as the set does when the lens points along %i°', (heading) => {
    // The set is turned by this much to stand in the world
    const a = Math.PI - (heading * Math.PI) / 180
    for (const [azimuth, altitude] of [[180, 14], [228, 6], [95, 40]]) {
      const [x, y, z] = direction(bearingToYaw(azimuth, heading), altitude)
      near([x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)], towards(azimuth, altitude))
    }
  })
})

describe('the photo frame inside the view', () => {
  it('keeps the shape of the photo and fits inside whichever way round the view is', () => {
    for (const [w, h] of [[700, 640], [400, 900], [1600, 500]]) {
      for (const tan of [[0.141, 0.212], [0.212, 0.141]] as [number, number][]) {
        const f = finder(tan, w, h)
        expect((f.w * w) / (f.h * h)).toBeCloseTo(tan[0] / tan[1], 6)
        expect(Math.max(f.w, f.h)).toBeCloseTo(0.84, 6)
      }
    }
  })
})

describe('what to stand on', () => {
  const flat = Array.from({ length: 24 }, (_, i) => 0.1 * Math.sin(i))
  it('waits for something to stand on', () => expect(footing([], flat, false)).toBeNull())
  it('takes the only surface until the surroundings have loaded', () => expect(footing([48.2], [], false)).toEqual({ y: 48.2, gap: 0 }))
  it('stands on open ground', () => expect(footing([0.05], flat, false)!.y).toBeCloseTo(0.05))
  it('stands under a tree, not on it', () => {
    expect(footing([9, 0.02], flat, false)!.y).toBeCloseTo(0.02)
    // A solid lump with no ground modelled beneath it
    const f = footing([9], flat, false)!
    expect(Math.abs(f.y)).toBeLessThan(0.2)
    expect(f.gap).toBeGreaterThan(8)
  })
  it('stands on top when asked, as on a bridge', () => expect(footing([11, -2], flat.map((v) => v - 2), true)!.y).toBe(11))
  it('is not fooled by walls round a courtyard', () => {
    const walls = flat.map((v, i) => (i % 3 ? 18 : v))
    expect(footing([0.03], walls, false)!.y).toBeCloseTo(0.03)
  })
  it('follows a slope', () => {
    const slope = Array.from({ length: 24 }, (_, i) => Math.cos((i * Math.PI) / 12) * 1.2)
    expect(footing([0], slope, false)!.y).toBe(0)
  })
})
