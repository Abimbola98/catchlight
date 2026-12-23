/**
 * Turns a light, its modifier and its settings into something that can be sampled.
 * The renderer's shader and the meter both work from this, so they always agree.
 */

import { type RGB, cctToRgb, luminance, shiftMired } from './color.ts'
import { type Shape, type Spread, gelById, lightSpec, modifierFor, onAxisIntensity } from './gear.ts'
import { flashShutterFactor } from './photometry.ts'
import { type CameraRig, type LightItem, type Subject, lightDirection, lightPos } from './scene.ts'
import { type Vec3, basis, dot, RAD } from './vec.ts'

export interface Emitter {
  id: string
  shape: Shape
  pos: Vec3
  right: Vec3
  up: Vec3
  fwd: Vec3
  /** half width and height */
  hw: number
  hh: number
  depth: number
  /** light recorded in one exposure, 1 m away on axis: lux-seconds */
  i0: number
  rgb: RGB
  spread: Spread
  /** tangent of the grid's cut-off, 0 for none */
  gridTan: number
  gridRound: boolean
  edge: number
  back: number
}

export const RING_INNER = 0.36

export function buildEmitter(l: LightItem, s: Subject, c: CameraRig): Emitter {
  const spec = lightSpec(l.specId)
  const mod = modifierFor(spec, l.modifierId)
  const gel = gelById(l.gel)
  const fwd = lightDirection(l, s)
  const { right, up } = basis(fwd)
  const gridOn = l.grid && mod.grid
  const cct = l.cct ?? spec.cct
  const base = cctToRgb(gel.mired ? shiftMired(cct, gel.mired) : cct, c.wb)
  let rgb = base
  if (gel.rgb) {
    const tinted = base.map((v, i) => v * gel.rgb![i]) as RGB
    const y = luminance(tinted)
    rgb = tinted.map((v) => v / y) as RGB
  }
  const time = spec.kind === 'flash' ? flashShutterFactor(c.shutter, c.sync, c.hssLoss) : c.shutter
  const stops = l.power + l.trim - gel.loss
  const i0 = l.on ? onAxisIntensity(spec, mod) * 2 ** stops * time * (gridOn ? mod.grid!.pass : 1) : 0
  const w = l.turned ? mod.h : mod.w
  const h = l.turned ? mod.w : mod.h
  return {
    id: l.id, shape: mod.shape, pos: lightPos(l), right, up, fwd, hw: w / 2, hh: h / 2, depth: mod.depth, i0, rgb,
    spread: mod.spread, gridTan: gridOn ? Math.tan(mod.grid!.half * RAD) : 0, gridRound: mod.shape !== 'rect' && mod.look !== 'softbox',
    edge: mod.edge, back: mod.back ?? 0,
  }
}

/** Relative brightness of the emitter in direction `d` (unit, pointing away from it). 1 on axis. */
export function spreadAt(e: Emitter, d: Vec3): number {
  const c = dot(d, e.fwd)
  if (e.spread.type === 'omni') {
    // A bulb is blocked by its own base.
    return c > -0.75 ? 1 : Math.max(0, (c + 1) / 0.25)
  }
  if (c <= 0) return e.back && e.spread.type === 'lobe' ? e.back * (-c) ** e.spread.p : 0
  let f: number
  if (e.spread.type === 'lobe') f = c ** e.spread.p
  else {
    const th = Math.acos(Math.min(1, c)) / RAD
    const x = dot(d, e.right)
    const y = dot(d, e.up)
    const m = Math.hypot(x, y) || 1
    const r = th * Math.hypot(x / m / e.spread.hx, y / m / e.spread.hy)
    f = Math.exp(-Math.LN2 * r ** e.spread.s)
  }
  if (e.gridTan > 0) {
    const tx = Math.abs(dot(d, e.right)) / c / e.gridTan
    const ty = Math.abs(dot(d, e.up)) / c / e.gridTan
    f *= e.gridRound
      ? Math.max(0, 1 - Math.hypot(tx, ty)) ** 1.4
      : Math.max(0, 1 - tx) * Math.max(0, 1 - ty)
  }
  return f
}

/** Uniform point on the emitter in units of its half-size, from two numbers in 0..1. */
export function samplePoint(shape: Shape, u: number, v: number): [number, number] {
  switch (shape) {
    case 'rect':
      return [2 * u - 1, 2 * v - 1]
    case 'octa': {
      // One of eight triangles, then a uniform point inside it.
      const t = u * 8
      const k = Math.min(7, Math.floor(t))
      const a = Math.sqrt(t - k)
      const p0 = (k + 0.5) * (Math.PI / 4)
      const p1 = (k + 1.5) * (Math.PI / 4)
      const b1 = a * (1 - v)
      const b2 = a * v
      const R = 1 / Math.cos(Math.PI / 8)
      return [R * (b1 * Math.cos(p0) + b2 * Math.cos(p1)), R * (b1 * Math.sin(p0) + b2 * Math.sin(p1))]
    }
    default: {
      const r0 = shape === 'ring' ? RING_INNER : 0
      const r = Math.sqrt(r0 * r0 + (1 - r0 * r0) * u)
      return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)]
    }
  }
}

/** Brightness across the face, falling towards the rim; averages 1. */
export function faceWeight(e: Emitter, sx: number, sy: number): number {
  if (!e.edge || e.shape === 'globe') return 1
  const mean = e.shape === 'rect' ? 1 / 3 : e.shape === 'ring' ? (1 + RING_INNER * RING_INNER) / 2 : 0.5
  const r2 = e.shape === 'rect' ? (sx * sx + sy * sy) / 2 : sx * sx + sy * sy
  return (1 - e.edge * r2) / (1 - e.edge * mean)
}

/** A fixed, even spread of sample points (R2 sequence). */
const SAMPLES = Array.from({ length: 32 }, (_, i): [number, number] => [
  (0.5 + (i + 1) * 0.7548776662466927) % 1,
  (0.5 + (i + 1) * 0.5698402909980532) % 1,
])

export interface LightAt {
  /** lux-seconds with the meter facing the light */
  direct: number
  /** unit vector from the point to the centre of the light */
  dir: Vec3
  /** metres from the point to the front of the light */
  distance: number
}

/** Light from one emitter arriving at a point, averaged over its whole face. With `n`, on a surface that faces that way. */
export function lightAt(e: Emitter, p: Vec3, samples = 16, blocked?: (from: Vec3, to: Vec3) => boolean, n?: Vec3): LightAt {
  const to: Vec3 = [e.pos[0] - p[0], e.pos[1] - p[1], e.pos[2] - p[2]]
  const distance = Math.hypot(...to)
  const dir: Vec3 = [to[0] / distance, to[1] / distance, to[2] / distance]
  const f = n ?? dir
  let sum = 0
  if (e.i0 > 0) {
    for (let i = 0; i < samples; i++) {
      const [u, v] = SAMPLES[i % SAMPLES.length]
      const [sx, sy] = samplePoint(e.shape, u, v)
      const x = e.pos[0] + e.right[0] * sx * e.hw + e.up[0] * sy * e.hh
      const y = e.pos[1] + e.right[1] * sx * e.hw + e.up[1] * sy * e.hh
      const z = e.pos[2] + e.right[2] * sx * e.hw + e.up[2] * sy * e.hh
      const dx = p[0] - x
      const dy = p[1] - y
      const dz = p[2] - z
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, 1e-4)
      const d = Math.sqrt(d2)
      if (blocked?.(p, [x, y, z])) continue
      const w = spreadAt(e, [dx / d, dy / d, dz / d]) * faceWeight(e, sx, sy)
      // A broad source close up strikes the meter at a slant; count what actually lands on it.
      const facing = Math.max(0, -(dx * f[0] + dy * f[1] + dz * f[2]) / d)
      sum += (w / d2) * facing
    }
    sum /= samples
  }
  return { direct: sum * e.i0, dir, distance }
}

/** What the white dome of an incident meter picks up when it points along `axis`. */
export const domeResponse = (axis: Vec3, dirToLight: Vec3) => (1 + dot(axis, dirToLight)) / 2
