/** Light across the set at one height: the picture under the plan, and its f-stop contours. */

import { type Emitter, faceWeight, samplePoint } from '../engine/emitter.ts'
import type { Card } from '../engine/meter.ts'
import type { Subject } from '../engine/scene.ts'

export interface Grid {
  x0: number
  z0: number
  /** metres between points */
  step: number
  nx: number
  nz: number
}

export interface Field extends Grid {
  /** lux-seconds, RGB by point */
  rgb: Float32Array
  /** lux-seconds */
  lux: Float32Array
}

const PICKS: [number, number][] = [[0.5, 0.5], [0.22, 0.1], [0.62, 0.32], [0.3, 0.55], [0.8, 0.8], [0.45, 0.95]]

export function lightField(emitters: Emitter[], cards: Card[], who: Subject[], height: number, g: Grid, samples = 4): Field {
  const { x0, z0, step, nx, nz } = g
  const rgb = new Float32Array(nx * nz * 3)
  const lux = new Float32Array(nx * nz)
  // Everyone who reaches this height: a post for the body, a ball for the head
  const posts = who.map((s) => {
    const k = s.tall / 1.75
    return { x: s.x, z: s.z, r: height < 1.46 * k ? 0.19 * k : height < 1.78 * k ? 0.095 * k : 0, top: 1.78 * k }
  }).filter((s) => s.r > 0)

  for (const e of emitters) {
    if (e.i0 <= 0) continue
    const n = e.shape === 'globe' || e.hw < 0.06 ? 1 : samples
    const pts = Array.from({ length: n }, (_, i) => {
      const [sx, sy] = n === 1 ? [0, 0] : samplePoint(e.shape, ...PICKS[i])
      return {
        x: e.pos[0] + e.right[0] * sx * e.hw + e.up[0] * sy * e.hh,
        y: e.pos[1] + e.right[1] * sx * e.hw + e.up[1] * sy * e.hh,
        z: e.pos[2] + e.right[2] * sx * e.hw + e.up[2] * sy * e.hh,
        w: n === 1 ? 1 : faceWeight(e, sx, sy),
      }
    })
    const weight = pts.reduce((a, p) => a + p.w, 0)
    const [fx, fy, fz] = e.fwd
    const [rx, ry, rz] = e.right
    const [ux, uy, uz] = e.up
    const sp = e.spread
    // A light passes through its own board and nothing else
    const walls = cards.filter((c) => Math.hypot(c.pos[0] - e.pos[0], c.pos[1] - e.pos[1], c.pos[2] - e.pos[2]) > 0.02)
    for (const p of pts) {
      const y = height - p.y
      const gain = (e.i0 * p.w) / weight
      const sides = walls.map((c) => ({ c, dl: (p.x - c.pos[0]) * c.n[0] + (p.y - c.pos[1]) * c.n[1] + (p.z - c.pos[2]) * c.n[2] }))
      for (let j = 0; j < nz; j++) {
        const pz = z0 + j * step
        const z = pz - p.z
        for (let i = 0; i < nx; i++) {
          const px = x0 + i * step
          const x = px - p.x
          const d2 = Math.max(x * x + y * y + z * z, 0.0025)
          const d = Math.sqrt(d2)
          const c = (x * fx + y * fy + z * fz) / d
          let f: number
          if (sp.type === 'omni') f = c > -0.75 ? 1 : Math.max(0, (c + 1) * 4)
          else if (c <= 0) f = e.back && sp.type === 'lobe' ? e.back * (-c) ** sp.p : 0
          else {
            const a = (x * rx + y * ry + z * rz) / d
            const b = (x * ux + y * uy + z * uz) / d
            if (sp.type === 'lobe') f = c ** sp.p
            else {
              const m = Math.hypot(a, b) || 1
              const th = Math.acos(Math.min(1, c)) * 57.29577951
              f = Math.exp(-Math.LN2 * (th * Math.hypot(a / m / sp.hx, b / m / sp.hy)) ** sp.s)
            }
            if (e.gridTan > 0) {
              const tx = Math.abs(a) / c / e.gridTan
              const ty = Math.abs(b) / c / e.gridTan
              f *= e.gridRound ? Math.max(0, 1 - Math.hypot(tx, ty)) ** 1.4 : Math.max(0, 1 - tx) * Math.max(0, 1 - ty)
            }
          }
          if (f <= 1e-5) continue
          let hidden = false
          // Shadow of a person, seen from above as a disc at this height
          const flat = x * x + z * z
          for (const s of posts) {
            const t = flat > 0 ? ((s.x - p.x) * x + (s.z - p.z) * z) / flat : 0
            if (t <= 0 || t >= 1) continue
            const ox = p.x + x * t - s.x
            const oz = p.z + z * t - s.z
            if (ox * ox + oz * oz < s.r * s.r && p.y + y * t < s.top) {
              hidden = true
              break
            }
          }
          if (hidden) continue
          for (const { c: q, dl } of sides) {
            const dp = (px - q.pos[0]) * q.n[0] + (height - q.pos[1]) * q.n[1] + (pz - q.pos[2]) * q.n[2]
            if (dl * dp >= 0) continue
            const t = dl / (dl - dp)
            const hx = p.x + x * t - q.pos[0]
            const hy = p.y + y * t - q.pos[1]
            const hz = p.z + z * t - q.pos[2]
            const a = (hx * q.right[0] + hy * q.right[1] + hz * q.right[2]) / q.hw
            const b = (hx * q.up[0] + hy * q.up[1] + hz * q.up[2]) / q.hh
            if (q.round ? a * a + b * b <= 1 : Math.abs(a) <= 1 && Math.abs(b) <= 1) {
              hidden = true
              break
            }
          }
          if (hidden) continue
          const v = (gain * f) / d2
          const o = j * nx + i
          lux[o] += v
          rgb[o * 3] += v * e.rgb[0]
          rgb[o * 3 + 1] += v * e.rgb[1]
          rgb[o * 3 + 2] += v * e.rgb[2]
        }
      }
    }
  }
  return { ...g, rgb, lux }
}

export type Line = [x: number, z: number][]

/** Where the field crosses one level, as joined-up lines in metres. */
export function contour(f: Field, level: number): Line[] {
  const { nx, nz, lux, x0, z0, step } = f
  const L = Math.log2(level)
  const raw = (i: number, j: number) => Math.log2(Math.max(lux[Math.min(nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))], 1e-9)) - L
  // Averaging a little takes the steps out of lines that cross soft shadows
  const soft = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      soft[j * nx + i] = (4 * raw(i, j) + 2 * (raw(i - 1, j) + raw(i + 1, j) + raw(i, j - 1) + raw(i, j + 1)) + raw(i - 1, j - 1) + raw(i + 1, j - 1) + raw(i - 1, j + 1) + raw(i + 1, j + 1)) / 16
    }
  }
  const at = (i: number, j: number) => soft[j * nx + i]
  const links = new Map<string, [string, [number, number]][]>()
  const spot = new Map<string, [number, number]>()
  const join = (a: string, pa: [number, number], b: string, pb: [number, number]) => {
    spot.set(a, pa)
    spot.set(b, pb)
    if (!links.has(a)) links.set(a, [])
    if (!links.has(b)) links.set(b, [])
    links.get(a)!.push([b, pb])
    links.get(b)!.push([a, pa])
  }
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1)
      const code = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0)
      if (code === 0 || code === 15) continue
      // The jump at a shadow edge is not a gradual fall-off, so do not trace round it
      const q = [raw(i, j), raw(i + 1, j), raw(i + 1, j + 1), raw(i, j + 1)]
      if (Math.max(...q) - Math.min(...q) > 0.7) continue
      const X = (t: number) => x0 + t * step
      const Z = (t: number) => z0 + t * step
      const top = (): [string, [number, number]] => [`h${i},${j}`, [X(i + a / (a - b)), Z(j)]]
      const bottom = (): [string, [number, number]] => [`h${i},${j + 1}`, [X(i + d / (d - c)), Z(j + 1)]]
      const left = (): [string, [number, number]] => [`v${i},${j}`, [X(i), Z(j + a / (a - d))]]
      const right = (): [string, [number, number]] => [`v${i + 1},${j}`, [X(i + 1), Z(j + b / (b - c))]]
      const cut: Record<number, () => [string, [number, number]][]> = {
        1: () => [left(), top()], 2: () => [top(), right()], 3: () => [left(), right()], 4: () => [right(), bottom()],
        5: () => [left(), top(), right(), bottom()], 6: () => [top(), bottom()], 7: () => [left(), bottom()], 8: () => [bottom(), left()],
        9: () => [bottom(), top()], 10: () => [top(), right(), bottom(), left()], 11: () => [bottom(), right()], 12: () => [right(), left()],
        13: () => [right(), top()], 14: () => [top(), left()],
      }
      const e = cut[code]()
      for (let q = 0; q < e.length; q += 2) join(e[q][0], e[q][1], e[q + 1][0], e[q + 1][1])
    }
  }
  const out: Line[] = []
  const seen = new Set<string>()
  const walk = (from: string) => {
    const line: Line = [spot.get(from)!]
    seen.add(from)
    let at: string | undefined = from
    while (at) {
      const next: [string, [number, number]] | undefined = links.get(at)!.find(([k]) => !seen.has(k))
      if (!next) {
        // Close the loop if it comes back to where it started
        if (line.length > 3 && links.get(at)!.some(([k]) => k === from)) line.push(line[0])
        break
      }
      seen.add(next[0])
      line.push(next[1])
      at = next[0]
    }
    return line
  }
  for (const [k, l] of links) if (!seen.has(k) && l.length === 1) out.push(walk(k))
  for (const k of links.keys()) if (!seen.has(k)) out.push(walk(k))
  return out.filter((l) => l.length > 2)
}
