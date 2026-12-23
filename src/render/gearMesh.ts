/** Builds the stands, softboxes, flash heads and camera that stand around on set. */

import type { Emitter } from '../engine/emitter.ts'
import type { Modifier } from '../engine/gear.ts'
import { legs } from '../engine/space.ts'
import { type Vec3, add, basis, cross, norm, scale, sub } from '../engine/vec.ts'
import type { Soup } from './bvh.ts'
import { M } from './shaders.ts'

export class MeshBuilder {
  private pos: number[] = []
  private nrm: number[] = []
  private mat: number[] = []

  tri(a: Vec3, b: Vec3, c: Vec3, m: number, na?: Vec3, nb?: Vec3, nc?: Vec3) {
    const n = norm(cross(sub(b, a), sub(c, a)))
    this.pos.push(...a, ...b, ...c)
    this.nrm.push(...(na ?? n), ...(nb ?? n), ...(nc ?? n))
    this.mat.push(m)
  }

  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, m: number) {
    this.tri(a, b, c, m)
    this.tri(a, c, d, m)
  }

  box(c: Vec3, r: Vec3, u: Vec3, f: Vec3, hx: number, hy: number, hz: number, m: number) {
    const p = (x: number, y: number, z: number) => add(add(add(c, scale(r, x * hx)), scale(u, y * hy)), scale(f, z * hz))
    const q = [p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1), p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)]
    for (const [a, b, d, e] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) this.quad(q[a], q[b], q[d], q[e], m)
  }

  /** Tapered tube with smooth sides; ends closed. */
  tube(a: Vec3, b: Vec3, r0: number, r1: number, m: number, sides = 10) {
    const f = norm(sub(b, a))
    const { right, up } = basis(f)
    const ring = (c: Vec3, r: number, i: number): [Vec3, Vec3] => {
      const t = (i / sides) * 2 * Math.PI
      const n = add(scale(right, Math.cos(t)), scale(up, Math.sin(t)))
      return [add(c, scale(n, r)), n]
    }
    for (let i = 0; i < sides; i++) {
      const [p0, n0] = ring(a, r0, i)
      const [p1, n1] = ring(a, r0, i + 1)
      const [q0] = ring(b, r1, i)
      const [q1] = ring(b, r1, i + 1)
      this.tri(p0, p1, q1, m, n0, n1, n1)
      this.tri(p0, q1, q0, m, n0, n1, n0)
      this.tri(a, p1, p0, m)
      this.tri(b, q0, q1, m)
    }
  }

  /** Straight-sided shell between two outlines, such as a softbox body. */
  shell(front: Vec3[], back: Vec3[], m: number) {
    const n = front.length
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      this.quad(front[i], front[j], back[j], back[i], m)
    }
    const c = scale(back.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / n)
    for (let i = 0; i < n; i++) this.tri(c, back[i], back[(i + 1) % n], m)
  }

  get triangles() {
    return this.mat.length
  }

  soup(): Soup {
    const n = this.mat.length * 3
    return {
      pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), idx: Uint32Array.from({ length: n }, (_, i) => i),
      mat: new Uint8Array(this.mat),
    }
  }
}

export const outline = (shape: string, c: Vec3, r: Vec3, u: Vec3, hw: number, hh: number): Vec3[] => {
  if (shape === 'rect') return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => add(add(c, scale(r, x * hw)), scale(u, y * hh)))
  const n = shape === 'octa' ? 8 : 28
  const k = shape === 'octa' ? 1 / Math.cos(Math.PI / 8) : 1
  return Array.from({ length: n }, (_, i) => {
    const t = ((i + 0.5) / n) * 2 * Math.PI
    return add(add(c, scale(r, Math.cos(t) * hw * k)), scale(u, Math.sin(t) * hh * k))
  })
}

function stand(b: MeshBuilder, top: Vec3, towards: Vec3) {
  const x = top[0]
  const z = top[2]
  const h = Math.max(0.12, top[1])
  const { hub, reach } = legs(h)
  b.tube([x, 0.06, z], [x, Math.min(h, 1), z], 0.013, 0.012, M.metal, 8)
  if (h > 1) b.tube([x, 1, z], [x, h, z], 0.0095, 0.0085, M.metal, 8)
  const base = Math.atan2(towards[0], towards[2])
  for (let i = 0; i < 3; i++) {
    const t = base + (i * 2 * Math.PI) / 3
    const foot: Vec3 = [x + Math.sin(t) * reach, 0.012, z + Math.cos(t) * reach]
    b.tube([x, hub, z], foot, 0.008, 0.008, M.metal, 6)
    b.tube([x, 0.1, z], [x + Math.sin(t) * reach * 0.52, 0.1 + (hub - 0.1) * 0.46, z + Math.cos(t) * reach * 0.52], 0.005, 0.005, M.metal, 5)
  }
}

/** `boom`: where on the floor the stand goes when it cannot be right under the light. `under`: what to build the stand in, if it is wanted apart. */
export function addLight(b: MeshBuilder, e: Emitter, mod: Modifier, kind: 'flash' | 'led', pocket: boolean, boom: [number, number] | null = null, under = b) {
  const { pos, right, up, fwd, hw, hh } = e
  const at = (f: number, r = 0, u = 0): Vec3 => add(add(add(pos, scale(fwd, f)), scale(right, r)), scale(up, u))
  let head = -mod.depth
  let facing = 1
  switch (mod.look) {
    case 'softbox':
      b.shell(outline(e.shape, at(-0.006), right, up, hw * 1.015, hh * 1.015), outline(e.shape, at(-mod.depth), right, up, 0.075, 0.075), M.nylon)
      break
    case 'dish':
      b.shell(outline('round', at(-0.004), right, up, hw * 1.01, hh * 1.01), outline('round', at(-mod.depth * 0.75), right, up, hw * 0.55, hh * 0.55), M.fabric)
      b.tube(at(-mod.depth * 0.75), at(-mod.depth), 0.08, 0.07, M.metal, 14)
      break
    case 'reflector':
    case 'snoot':
      b.shell(outline('round', at(-0.003), right, up, hw * 1.03, hh * 1.03), outline('round', at(-mod.depth), right, up, 0.045, 0.045), M.metal)
      break
    case 'umbrella-back': {
      // Canopy behind, flash in front of it facing backwards
      const rings = 5
      const cap = (k: number) => {
        const t = k / rings
        return outline('octa', at(-0.004 - mod.depth * (1 - (1 - t) ** 2)), right, up, hw * (1 - t * 0.94), hh * (1 - t * 0.94))
      }
      for (let k = 0; k < rings; k++) {
        const p = cap(k)
        const q = cap(k + 1)
        for (let i = 0; i < 8; i++) b.quad(p[i], p[(i + 1) % 8], q[(i + 1) % 8], q[i], M.nylon)
      }
      b.tube(at(-mod.depth), at(0.42), 0.0045, 0.0045, M.metal, 6)
      head = 0.36
      facing = -1
      break
    }
    case 'umbrella':
      for (const p of outline('octa', at(-0.012), right, up, hw, hh)) b.tube(at(0.02), p, 0.0025, 0.0025, M.metal, 4)
      b.tube(at(0.02), at(-0.55), 0.0045, 0.0045, M.metal, 6)
      head = -0.42
      break
    case 'globe':
      head = -hw - 0.02
      break
    case 'bulb':
      head = -0.045
      break
    case 'fresnel':
      b.box(at(-mod.depth / 2 - 0.004), right, up, fwd, hw * 1.12, hh * 1.18, mod.depth / 2, M.body)
      break
  }
  const long = pocket ? 0.17 : kind === 'led' ? 0.24 : 0.2
  const mid = at(head - (facing * long) / 2)
  if (pocket) b.box(mid, right, up, fwd, 0.038, 0.026, long / 2, M.body)
  else b.tube(at(head), at(head - facing * long), kind === 'led' ? 0.068 : 0.058, kind === 'led' ? 0.068 : 0.054, M.body, 16)
  // Bracket, then the stand straight down
  const grip: Vec3 = [mid[0], mid[1] - 0.075, mid[2]]
  b.tube(mid, grip, 0.014, 0.014, M.metal, 8)
  if (boom) {
    const top: Vec3 = [boom[0], Math.max(1.2, grip[1] - 0.12), boom[1]]
    const arm = sub(top, grip)
    under.tube(grip, add(top, scale(arm, 0.32)), 0.009, 0.013, M.metal, 8)
    under.box(add(top, scale(arm, 0.32)), [1, 0, 0], [0, 1, 0], [0, 0, 1], 0.055, 0.085, 0.04, M.nylon)
    stand(under, top, arm)
  } else if (grip[1] > 0.1) stand(under, grip, fwd)
}

export function addPanelStand(b: MeshBuilder, at: Vec3, faces: Vec3, foot: Vec3) {
  stand(b, [at[0] - faces[0] * 0.03, at[1], at[2] - faces[2] * 0.03], foot)
}

export function addCamera(b: MeshBuilder, pos: Vec3, fwd: Vec3, focal: number) {
  const { right, up } = basis(scale(fwd, -1))
  const at = (f: number, r = 0, u = 0): Vec3 => add(add(add(pos, scale(fwd, f)), scale(right, r)), scale(up, u))
  const long = 0.05 + Math.min(0.2, focal * 0.0009)
  b.box(at(-long - 0.035), right, up, fwd, 0.068, 0.045, 0.033, M.camera)
  b.box(at(-long - 0.04, 0, 0.052), right, up, fwd, 0.022, 0.014, 0.028, M.camera)
  b.tube(at(-long - 0.01), at(-0.012), 0.034, 0.038, M.camera, 18)
  b.tube(at(-0.012), at(-0.004), 0.039, 0.039, M.metal, 18)
  const neck = at(-long - 0.035, 0, -0.05)
  const hub: Vec3 = [neck[0], Math.max(0.3, neck[1] - 0.1), neck[2]]
  b.tube(neck, hub, 0.018, 0.018, M.metal, 8)
  const base = Math.atan2(fwd[0], fwd[2])
  for (let i = 0; i < 3; i++) {
    const t = base + (i * 2 * Math.PI) / 3
    const reach = hub[1] * 0.36
    b.tube(hub, [hub[0] + Math.sin(t) * reach, 0.01, hub[2] + Math.cos(t) * reach], 0.013, 0.009, M.metal, 7)
  }
}
