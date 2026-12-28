/**
 * Bounding-volume hierarchy for ray tracing. Each node stores the boxes of both its
 * children, 16 floats: child0 min/max, child1 min/max, child indices, triangle counts.
 * A count of 0 means the child is another node; otherwise it is a run of triangles.
 */

import type { Vec3 } from '../engine/vec.ts'

export interface Bvh {
  nodes: Float32Array
  nodeCount: number
  /** order[i] is the original triangle stored at slot i */
  order: Uint32Array
}

const LEAF = 4
const BINS = 14
const MAX_DEPTH = 30
/** Corner of a box no ray will ever touch. */
export const NOWHERE = 1e9

export function buildBvh(pos: Float32Array, idx: Uint32Array): Bvh {
  const n = idx.length / 3
  const box = new Float32Array(n * 6)
  const cen = new Float32Array(n * 3)
  for (let t = 0; t < n; t++) {
    for (let a = 0; a < 3; a++) {
      const p = pos[idx[t * 3] * 3 + a]
      const q = pos[idx[t * 3 + 1] * 3 + a]
      const r = pos[idx[t * 3 + 2] * 3 + a]
      const lo = Math.min(p, q, r)
      const hi = Math.max(p, q, r)
      box[t * 6 + a] = lo
      box[t * 6 + 3 + a] = hi
      cen[t * 3 + a] = (lo + hi) / 2
    }
  }
  const order = new Uint32Array(n)
  for (let i = 0; i < n; i++) order[i] = i
  const nodes = new Float32Array(Math.max(1, n) * 16)
  let nodeCount = 0

  const bounds = (from: number, to: number) => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++) {
      const o = order[i] * 6
      for (let a = 0; a < 3; a++) {
        if (box[o + a] < b[a]) b[a] = box[o + a]
        if (box[o + 3 + a] > b[3 + a]) b[3 + a] = box[o + 3 + a]
      }
    }
    return b
  }

  const count = new Int32Array(BINS)
  const binBox = new Float32Array(BINS * 6)
  const area = (b: ArrayLike<number>, o = 0) => {
    const x = Math.max(0, b[o + 3] - b[o])
    const y = Math.max(0, b[o + 4] - b[o + 1])
    const z = Math.max(0, b[o + 5] - b[o + 2])
    return x * y + y * z + z * x
  }

  /** Best place to divide a run of triangles; -1 to keep it whole. */
  const divide = (from: number, to: number, depth: number): number => {
    const m = to - from
    if (m <= LEAF) return -1
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++)
      for (let a = 0; a < 3; a++) {
        const c = cen[order[i] * 3 + a]
        if (c < lo[a]) lo[a] = c
        if (c > hi[a]) hi[a] = c
      }
    let best = Infinity
    let bestAxis = -1
    let bestBin = 0
    if (depth < MAX_DEPTH) {
      for (let a = 0; a < 3; a++) {
        const span = hi[a] - lo[a]
        if (span < 1e-9) continue
        count.fill(0)
        for (let b = 0; b < BINS; b++) for (let k = 0; k < 6; k++) binBox[b * 6 + k] = k < 3 ? Infinity : -Infinity
        const k = (BINS * 0.9999) / span
        for (let i = from; i < to; i++) {
          const t = order[i]
          const b = ((cen[t * 3 + a] - lo[a]) * k) | 0
          count[b]++
          for (let q = 0; q < 3; q++) {
            if (box[t * 6 + q] < binBox[b * 6 + q]) binBox[b * 6 + q] = box[t * 6 + q]
            if (box[t * 6 + 3 + q] > binBox[b * 6 + 3 + q]) binBox[b * 6 + 3 + q] = box[t * 6 + 3 + q]
          }
        }
        const right = new Float32Array(BINS)
        const acc = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
        const grow = (b: number) => {
          for (let q = 0; q < 3; q++) {
            acc[q] = Math.min(acc[q], binBox[b * 6 + q])
            acc[q + 3] = Math.max(acc[q + 3], binBox[b * 6 + 3 + q])
          }
        }
        let c = 0
        for (let b = BINS - 1; b > 0; b--) {
          grow(b)
          c += count[b]
          right[b] = c ? area(acc) * c : 0
        }
        acc.fill(Infinity, 0, 3).fill(-Infinity, 3, 6)
        c = 0
        for (let b = 0; b < BINS - 1; b++) {
          grow(b)
          c += count[b]
          if (c === 0 || c === m) continue
          const cost = area(acc) * c + right[b + 1]
          if (cost < best) {
            best = cost
            bestAxis = a
            bestBin = b
          }
        }
      }
    }
    if (bestAxis >= 0) {
      const a = bestAxis
      const k = (BINS * 0.9999) / (hi[a] - lo[a])
      let i = from
      let j = to - 1
      while (i <= j) {
        const b = ((cen[order[i] * 3 + a] - lo[a]) * k) | 0
        if (b <= bestBin) i++
        else {
          const t = order[i]
          order[i] = order[j]
          order[j--] = t
        }
      }
      if (i > from && i < to) return i
    }
    // Everything in one spot, or too deep: cut the longest side at the median.
    const a = [0, 1, 2].reduce((p, q) => (hi[q] - lo[q] > hi[p] - lo[p] ? q : p), 0)
    order.subarray(from, to).sort((p, q) => cen[p * 3 + a] - cen[q * 3 + a])
    return from + (m >> 1)
  }

  const emit = (from: number, to: number, cut: number, depth: number): number => {
    const id = nodeCount++
    const o = id * 16
    const sides: [number, number][] = [
      [from, cut],
      [cut, to],
    ]
    sides.forEach(([f, t], s) => {
      const b = bounds(f, t)
      for (let q = 0; q < 6; q++) nodes[o + s * 6 + q] = b[q]
      const next = divide(f, t, depth + 1)
      if (next < 0) {
        nodes[o + 12 + s] = f
        nodes[o + 14 + s] = t - f
      } else {
        nodes[o + 12 + s] = emit(f, t, next, depth + 1)
        nodes[o + 14 + s] = 0
      }
    })
    return id
  }

  if (n > 0) {
    const cut = divide(0, n, 0)
    if (cut > 0) emit(0, n, cut, 0)
    else {
      // Too few triangles to divide: one real child, and one that is a point nothing can reach.
      // (Swapping min and max would not do: the slab test sorts them and sees an endless box.)
      nodeCount = 1
      const b = bounds(0, n)
      for (let q = 0; q < 6; q++) nodes[q] = b[q]
      for (let q = 0; q < 6; q++) nodes[6 + q] = NOWHERE
      nodes[14] = n
    }
  }
  return { nodes: nodes.slice(0, Math.max(1, nodeCount) * 16), nodeCount, order }
}

/** Update the boxes after vertices have moved, keeping the tree. Children always come after their parent. */
export function refitBvh(b: Bvh, pos: Float32Array, idx: Uint32Array) {
  const { nodes, order } = b
  for (let id = b.nodeCount - 1; id >= 0; id--) {
    const o = id * 16
    for (let s = 0; s < 2; s++) {
      const at = nodes[o + 12 + s]
      const cnt = nodes[o + 14 + s]
      if (cnt > 0) {
        for (let a = 0; a < 3; a++) {
          let lo = Infinity
          let hi = -Infinity
          for (let i = at; i < at + cnt; i++)
            for (let v = 0; v < 3; v++) {
              const p = pos[idx[order[i] * 3 + v] * 3 + a]
              if (p < lo) lo = p
              if (p > hi) hi = p
            }
          nodes[o + s * 6 + a] = lo
          nodes[o + s * 6 + 3 + a] = hi
        }
      } else if (at > id) {
        const c = at * 16
        for (let a = 0; a < 3; a++) {
          nodes[o + s * 6 + a] = Math.min(nodes[c + a], nodes[c + 6 + a])
          nodes[o + s * 6 + 3 + a] = Math.max(nodes[c + 3 + a], nodes[c + 9 + a])
        }
      }
    }
  }
}

export const TEX_WIDTH = 2048
const rowsFor = (texels: number) => Math.max(1, Math.ceil(texels / TEX_WIDTH))

/** A unit vector in 24 bits, so three normals fit in one texel alongside the vertex tints. */
function packNormal(x: number, y: number, z: number) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
  let u = x / l
  let v = y / l
  if (z < 0) {
    const pu = u
    u = (1 - Math.abs(v)) * (pu >= 0 ? 1 : -1)
    v = (1 - Math.abs(pu)) * (v >= 0 ? 1 : -1)
  }
  return Math.round((u * 0.5 + 0.5) * 4095) * 4096 + Math.round((v * 0.5 + 0.5) * 4095)
}

export interface Soup {
  pos: Float32Array
  nrm: Float32Array
  idx: Uint32Array
  /** per triangle */
  mat: Uint8Array
  /** per vertex, 0..255 */
  tint?: Uint8Array
}

/** How many texture rows a mesh and its tree take up. */
export const rowsNeeded = (m: Soup, b: Bvh) => ({ nodeRows: rowsFor(b.nodeCount * 4), triRows: rowsFor((m.idx.length / 3) * 4) })

/** Lay a mesh and its tree out as texture rows, offset so several can share one texture. */
export function packForGpu(m: Soup, b: Bvh, nodeRow: number, triRow: number) {
  const nodeBase = (nodeRow * TEX_WIDTH) / 4
  const triBase = (triRow * TEX_WIDTH) / 4
  const { nodeRows, triRows } = rowsNeeded(m, b)
  const nodes = new Float32Array(nodeRows * TEX_WIDTH * 4)
  nodes.set(b.nodes)
  for (let i = 0; i < b.nodeCount; i++)
    for (let s = 0; s < 2; s++) nodes[i * 16 + 12 + s] += b.nodes[i * 16 + 14 + s] > 0 ? triBase : nodeBase
  const n = m.idx.length / 3
  const tris = new Float32Array(triRows * TEX_WIDTH * 4)
  const { pos, nrm, idx, tint } = m
  for (let i = 0; i < n; i++) {
    const t = b.order[i]
    const v0 = idx[t * 3]
    const v1 = idx[t * 3 + 1]
    const v2 = idx[t * 3 + 2]
    const o = i * 16
    for (let a = 0; a < 3; a++) {
      tris[o + a] = pos[v0 * 3 + a]
      tris[o + 4 + a] = pos[v1 * 3 + a] - pos[v0 * 3 + a]
      tris[o + 8 + a] = pos[v2 * 3 + a] - pos[v0 * 3 + a]
    }
    tris[o + 3] = m.mat[t]
    tris[o + 12] = packNormal(nrm[v0 * 3], nrm[v0 * 3 + 1], nrm[v0 * 3 + 2])
    tris[o + 13] = packNormal(nrm[v1 * 3], nrm[v1 * 3 + 1], nrm[v1 * 3 + 2])
    tris[o + 14] = packNormal(nrm[v2 * 3], nrm[v2 * 3 + 1], nrm[v2 * 3 + 2])
    tris[o + 15] = tint ? tint[v0] * 65536 + tint[v1] * 256 + tint[v2] : 0
  }
  return { nodes, nodeRows, tris, triRows, root: nodeBase }
}

/** Is anything in the way between two points? Used by the light meter. */
export function blockedBetween(b: Bvh, pos: Float32Array, idx: Uint32Array, o: ArrayLike<number>, d: ArrayLike<number>, tMax: number): boolean {
  if (!b.nodeCount) return false
  const { nodes, order } = b
  const inv = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)]
  const stack = [0]
  while (stack.length) {
    const n = stack.pop()! * 16
    for (let s = 0; s < 2; s++) {
      let near = 0
      let far = tMax
      for (let a = 0; a < 3; a++) {
        const p = (nodes[n + s * 6 + a] - o[a]) * inv[a]
        const q = (nodes[n + s * 6 + 3 + a] - o[a]) * inv[a]
        near = Math.max(near, Math.min(p, q))
        far = Math.min(far, Math.max(p, q))
      }
      if (near > far) continue
      const at = nodes[n + 12 + s]
      const cnt = nodes[n + 14 + s]
      if (!cnt) {
        stack.push(at)
        continue
      }
      for (let i = at; i < at + cnt; i++) {
        const t = order[i] * 3
        const A = idx[t] * 3
        const B = idx[t + 1] * 3
        const C = idx[t + 2] * 3
        const e1x = pos[B] - pos[A], e1y = pos[B + 1] - pos[A + 1], e1z = pos[B + 2] - pos[A + 2]
        const e2x = pos[C] - pos[A], e2y = pos[C + 1] - pos[A + 1], e2z = pos[C + 2] - pos[A + 2]
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x
        const det = e1x * px + e1y * py + e1z * pz
        if (Math.abs(det) < 1e-16) continue
        const sx = o[0] - pos[A], sy = o[1] - pos[A + 1], sz = o[2] - pos[A + 2]
        const u = (sx * px + sy * py + sz * pz) / det
        if (u < 0 || u > 1) continue
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
        if (v < 0 || u + v > 1) continue
        const h = (e2x * qx + e2y * qy + e2z * qz) / det
        if (h > 1e-4 && h < tMax) return true
      }
    }
  }
  return false
}

/** Closest hit distance along a ray in `(1e-5, maxDist)`, or `-1` on miss. */
export function rayHit(b: Bvh, pos: Float32Array, idx: Uint32Array, o: Vec3, d: Vec3, maxDist: number): number {
  if (!b.nodeCount) return -1
  const { nodes, order } = b
  const inv = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)]
  let best = maxDist
  let hit = false
  const stack = [0]
  while (stack.length) {
    const id = stack.pop()!
    const n = id * 16
    let n0 = 0, f0 = best
    let n1 = 0, f1 = best
    for (let a = 0; a < 3; a++) {
      const p0 = (nodes[n + a] - o[a]) * inv[a], q0 = (nodes[n + 3 + a] - o[a]) * inv[a]
      n0 = Math.max(n0, Math.min(p0, q0))
      f0 = Math.min(f0, Math.max(p0, q0))
      const p1 = (nodes[n + 6 + a] - o[a]) * inv[a], q1 = (nodes[n + 9 + a] - o[a]) * inv[a]
      n1 = Math.max(n1, Math.min(p1, q1))
      f1 = Math.min(f1, Math.max(p1, q1))
    }
    let h0 = n0 <= f0
    let h1 = n1 <= f1
    const i0 = nodes[n + 12], i1 = nodes[n + 13]
    const c0 = nodes[n + 14], c1 = nodes[n + 15]
    const testLeaf = (at: number, cnt: number) => {
      for (let i = at; i < at + cnt; i++) {
        const t = order[i] * 3
        const A = idx[t] * 3, B = idx[t + 1] * 3, C = idx[t + 2] * 3
        const e1x = pos[B] - pos[A], e1y = pos[B + 1] - pos[A + 1], e1z = pos[B + 2] - pos[A + 2]
        const e2x = pos[C] - pos[A], e2y = pos[C + 1] - pos[A + 1], e2z = pos[C + 2] - pos[A + 2]
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x
        const det = e1x * px + e1y * py + e1z * pz
        if (Math.abs(det) < 1e-16) continue
        const sx = o[0] - pos[A], sy = o[1] - pos[A + 1], sz = o[2] - pos[A + 2]
        const u = (sx * px + sy * py + sz * pz) / det
        if (u < 0 || u > 1) continue
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
        if (v < 0 || u + v > 1) continue
        const h = (e2x * qx + e2y * qy + e2z * qz) / det
        if (h > 1e-5 && h < best) {
          best = h
          hit = true
        }
      }
    }
    if (h0 && c0 > 0) {
      testLeaf(i0, c0)
      h0 = false
    }
    if (h1 && c1 > 0 && n1 <= best) {
      testLeaf(i1, c1)
      h1 = false
    }
    if (h0 && n0 > best) h0 = false
    if (h1 && n1 > best) h1 = false
    const go0 = h0 && i0 > id
    const go1 = h1 && i1 > id
    if (go0 && go1) {
      if (n0 < n1) {
        stack.push(i1, i0)
      } else {
        stack.push(i0, i1)
      }
    } else if (go0) {
      stack.push(i0)
    } else if (go1) {
      stack.push(i1)
    }
  }
  return hit ? best : -1
}
