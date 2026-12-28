import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../engine/vec.ts'
import { NOWHERE, blockedBetween, buildBvh, rayHit, refitBvh } from './bvh.ts'

/** A bumpy sheet of triangles plus some loose ones. */
function mesh(n: number) {
  const pos: number[] = []
  const idx: number[] = []
  let s = 7
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < n; i++) {
    const c = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]
    for (let v = 0; v < 3; v++) pos.push(c[0] + (r() - 0.5) * 0.6, c[1] + (r() - 0.5) * 0.6, c[2] + (r() - 0.5) * 0.6)
    idx.push(i * 3, i * 3 + 1, i * 3 + 2)
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx), r }
}

function brute(pos: Float32Array, idx: Uint32Array, o: Vec3, d: Vec3, tMax: number) {
  const one = { nodes: new Float32Array(16), nodeCount: 1, order: Uint32Array.from({ length: idx.length / 3 }, (_, i) => i) }
  one.nodes.set([-9, -9, -9, 9, 9, 9, ...Array(6).fill(NOWHERE), 0, 0, idx.length / 3, 0])
  return blockedBetween(one, pos, idx, o, d, tMax)
}

function bruteClosest(pos: Float32Array, idx: Uint32Array, o: Vec3, d: Vec3, tMax: number) {
  const one = { nodes: new Float32Array(16), nodeCount: 1, order: Uint32Array.from({ length: idx.length / 3 }, (_, i) => i) }
  one.nodes.set([-9, -9, -9, 9, 9, 9, ...Array(6).fill(NOWHERE), 0, 0, idx.length / 3, 0])
  return rayHit(one, pos, idx, o, d, tMax)
}

describe('ray tracing tree', () => {
  it('agrees with checking every triangle, before and after moving them', () => {
    const { pos, idx, r } = mesh(600)
    const b = buildBvh(pos, idx)
    expect([...b.order].sort((x, y) => x - y)).toEqual(Array.from({ length: 600 }, (_, i) => i))
    const compare = () => {
      let hits = 0
      for (let i = 0; i < 400; i++) {
        const o: Vec3 = [r() * 3 - 1.5, r() * 3 - 1.5, r() * 3 - 1.5]
        const d = [r() - 0.5, r() - 0.5, r() - 0.5]
        const l = Math.hypot(...d)
        const u: Vec3 = [d[0] / l, d[1] / l, d[2] / l]
        const want = brute(pos, idx, o, u, 1.2)
        if (want) hits++
        expect(blockedBetween(b, pos, idx, o, u, 1.2)).toBe(want)
        const wantDist = bruteClosest(pos, idx, o, u, 1.2)
        const gotDist = rayHit(b, pos, idx, o, u, 1.2)
        if (wantDist < 0) expect(gotDist).toBe(-1)
        else expect(gotDist).toBeCloseTo(wantDist, 6)
      }
      expect(hits).toBeGreaterThan(40)
      expect(hits).toBeLessThan(360)
    }
    compare()
    for (let i = 0; i < pos.length; i += 3) pos[i] = pos[i] * 1.3 + pos[i + 1] * 0.4
    refitBvh(b, pos, idx)
    compare()
  })

  it('finds the closest hit across overlapping triangles and returns -1 on misses', () => {
    // Three parallel triangles stacked along -z at z = -1, -2.5, -4 (added out of depth order)
    const pos = new Float32Array([
      -1, -1, -4, 1, -1, -4, 0, 1, -4,
      -1, -1, -1, 1, -1, -1, 0, 1, -1,
      -1, -1, -2.5, 1, -1, -2.5, 0, 1, -2.5,
    ])
    const idx = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8])
    const b = buildBvh(pos, idx)
    expect(rayHit(b, pos, idx, [0, 0, 0], [0, 0, -1], 10)).toBeCloseTo(1, 6)
    // Starting past the first plane hits the middle one at z = -2.5 (distance 1.0 from z = -1.5)
    expect(rayHit(b, pos, idx, [0, 0, -1.5], [0, 0, -1], 10)).toBeCloseTo(1, 6)
    // From behind looking toward +z hits the back-most plane (z = -4) first (distance 2.0 from z = -6)
    expect(rayHit(b, pos, idx, [0, 0, -6], [0, 0, 1], 10)).toBeCloseTo(2, 6)
    // Capped maxDist stops before the first triangle
    expect(rayHit(b, pos, idx, [0, 0, 0], [0, 0, -1], 0.5)).toBe(-1)
    // Ray missing all triangles
    expect(rayHit(b, pos, idx, [5, 5, 0], [0, 0, -1], 10)).toBe(-1)
    // Opposite direction misses
    expect(rayHit(b, pos, idx, [0, 0, 0], [0, 0, 1], 10)).toBe(-1)
  })

  it('copes with a single triangle and with none', () => {
    const one = mesh(1)
    const b = buildBvh(one.pos, one.idx)
    expect(b.nodeCount).toBe(1)
    // Must finish, and must miss, for a ray that goes nowhere near it
    expect(blockedBetween(b, one.pos, one.idx, [5, 5, 5], [1, 0, 0], 10)).toBe(false)
    expect(rayHit(b, one.pos, one.idx, [5, 5, 5], [1, 0, 0], 10)).toBe(-1)
    const empty = buildBvh(new Float32Array(0), new Uint32Array(0))
    expect(empty.nodeCount).toBe(0)
    expect(rayHit(empty, new Float32Array(0), new Uint32Array(0), [0, 0, 0], [0, 0, -1], 10)).toBe(-1)
  })
})
