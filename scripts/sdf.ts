/** Small signed-distance toolkit and a surface-nets mesher. Units are whatever the caller uses (cm here). */

export type V = [number, number, number]
export type Sdf = (x: number, y: number, z: number) => number

export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export const sphere = (x: number, y: number, z: number, r: number) => Math.hypot(x, y, z) - r

export function ellipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz)
  if (k0 < 1e-6) return -Math.min(rx, ry, rz)
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz))
  return (k0 * (k0 - 1)) / k1
}

/** Capsule whose radius changes from r0 at a to r1 at b. */
export function cone(
  x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number,
) {
  const px = x - ax, py = y - ay, pz = z - az
  const dx = bx - ax, dy = by - ay, dz = bz - az
  const h = clamp((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz))
  return Math.hypot(px - dx * h, py - dy * h, pz - dz * h) - mix(r0, r1, h)
}

export function roundBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, r: number) {
  const qx = Math.abs(x) - hx + r, qy = Math.abs(y) - hy + r, qz = Math.abs(z) - hz + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r
}

/* ---- Noise ---- */
const hash = (i: number, j: number, k: number) => {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
export function noise(x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  const u = x - i, v = y - j, w = z - k
  const s = (t: number) => t * t * (3 - 2 * t)
  const a = s(u), b = s(v), c = s(w)
  const L = (di: number, dj: number, dk: number) => hash(i + di, j + dj, k + dk)
  return (
    mix(mix(mix(L(0, 0, 0), L(1, 0, 0), a), mix(L(0, 1, 0), L(1, 1, 0), a), b), mix(mix(L(0, 0, 1), L(1, 0, 1), a), mix(L(0, 1, 1), L(1, 1, 1), a), b), c) * 2 - 1
  )
}

export interface Mesh {
  pos: number[]
  nrm: number[]
  idx: number[]
}

export function gradient(f: Sdf, x: number, y: number, z: number, e: number): V {
  const gx = f(x + e, y, z) - f(x - e, y, z)
  const gy = f(x, y + e, z) - f(x, y - e, z)
  const gz = f(x, y, z + e) - f(x, y, z - e)
  const l = Math.hypot(gx, gy, gz) || 1
  return [gx / l, gy / l, gz / l]
}

/** Surface nets over a box, keeping only cells whose centre passes `keep`. */
export function meshSdf(f: Sdf, lo: V, hi: V, h: number, keep?: (x: number, y: number, z: number) => boolean, normalEps = h * 0.35): Mesh {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / h) + 1)
  const [nx, ny, nz] = n
  const val = new Float32Array(nx * ny * nz)
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k)
  const B = 8
  const rad = (Math.sqrt(3) * B * h) / 2
  for (let bk = 0; bk < nz; bk += B)
    for (let bj = 0; bj < ny; bj += B)
      for (let bi = 0; bi < nx; bi += B) {
        const d = f(lo[0] + (bi + B / 2) * h, lo[1] + (bj + B / 2) * h, lo[2] + (bk + B / 2) * h)
        const skip = Math.abs(d) > rad * 2.2
        for (let k = bk; k < Math.min(nz, bk + B); k++)
          for (let j = bj; j < Math.min(ny, bj + B); j++)
            for (let i = bi; i < Math.min(nx, bi + B); i++)
              val[at(i, j, k)] = skip ? d : f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h)
      }
  const vid = new Int32Array(nx * ny * nz).fill(-1)
  const pos: number[] = []
  const nrm: number[] = []
  const corner = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1])
  const edges: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let neg = 0
        const c: number[] = []
        for (let q = 0; q < 8; q++) {
          const v = val[at(i + corner[q][0], j + corner[q][1], k + corner[q][2])]
          c.push(v)
          if (v < 0) neg++
        }
        if (neg === 0 || neg === 8) continue
        if (keep && !keep(lo[0] + (i + 0.5) * h, lo[1] + (j + 0.5) * h, lo[2] + (k + 0.5) * h)) continue
        let sx = 0, sy = 0, sz = 0, m = 0
        for (const [a, b] of edges) {
          if (c[a] < 0 === c[b] < 0) continue
          const t = c[a] / (c[a] - c[b])
          sx += mix(corner[a][0], corner[b][0], t)
          sy += mix(corner[a][1], corner[b][1], t)
          sz += mix(corner[a][2], corner[b][2], t)
          m++
        }
        let x = lo[0] + (i + sx / m) * h
        let y = lo[1] + (j + sy / m) * h
        let z = lo[2] + (k + sz / m) * h
        for (let it = 0; it < 3; it++) {
          const d = f(x, y, z)
          const g = gradient(f, x, y, z, h * 0.2)
          const step = clamp(d, -h * 0.5, h * 0.5)
          x -= g[0] * step
          y -= g[1] * step
          z -= g[2] * step
        }
        vid[at(i, j, k)] = pos.length / 3
        pos.push(x, y, z)
        nrm.push(...gradient(f, x, y, z, normalEps))
      }
  const idx: number[] = []
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return
    const dist = (p: number, q: number) =>
      Math.hypot(pos[p * 3] - pos[q * 3], pos[p * 3 + 1] - pos[q * 3 + 1], pos[p * 3 + 2] - pos[q * 3 + 2])
    const t = dist(a, c) < dist(b, d) ? [a, b, c, a, c, d] : [b, c, d, b, d, a]
    if (flip) t.reverse()
    idx.push(...t)
  }
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const v = val[at(i, j, k)] < 0
        if (v !== val[at(i + 1, j, k)] < 0) quad(vid[at(i, j - 1, k - 1)], vid[at(i, j, k - 1)], vid[at(i, j, k)], vid[at(i, j - 1, k)], !v)
        if (v !== val[at(i, j + 1, k)] < 0) quad(vid[at(i - 1, j, k - 1)], vid[at(i - 1, j, k)], vid[at(i, j, k)], vid[at(i, j, k - 1)], !v)
        if (v !== val[at(i, j, k + 1)] < 0) quad(vid[at(i - 1, j - 1, k)], vid[at(i, j - 1, k)], vid[at(i, j, k)], vid[at(i - 1, j, k)], !v)
      }
  return { pos, nrm, idx }
}
