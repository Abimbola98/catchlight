/** Flat outlines of the gear, taken from the same 3D shapes the renderer uses. */

import type { Emitter } from '../engine/emitter.ts'
import { type Modifier, lightSpec, modifierFor } from '../engine/gear.ts'
import type { Card } from '../engine/meter.ts'
import { type SetScene, lightDirection, people } from '../engine/scene.ts'
import { type Vec3, add, clamp, scale } from '../engine/vec.ts'
import { outline } from '../render/gearMesh.ts'

export type P2 = [number, number]

/** The person from above, in metres, facing down the page. */
export const SHOULDERS = 'M-.245 -.02C-.245 -.12 -.15 -.125 0 -.115S.245 -.12 .245 -.02 .17 .085 0 .1 -.245 .08 -.245 -.02Z'
export const NOSE = 'M-.018 .108L0 .135L.018 .108Z'

export interface PlanFrame {
  cx: number
  cz: number
  /** pixels per metre */
  k: number
}

/** A plan view of this size that shows everything on set. */
export function around(s: SetScene, w: number, h: number): PlanFrame {
  const xs = [...people(s).map((p) => p.x), s.camera.x, ...s.panels.map((p) => p.x)]
  const zs = [...people(s).map((p) => p.z), s.camera.z + 0.25, ...s.panels.map((p) => p.z)]
  for (const l of s.lights) {
    // A light stands behind its modifier, which can be deep
    const [dx, , dz] = lightDirection(l, s)
    const back = modifierFor(lightSpec(l.specId), l.modifierId).depth + 0.2
    xs.push(l.x, l.x - dx * back)
    zs.push(l.z, l.z - dz * back)
  }
  if (s.where === 'studio' && s.backdrop.on) {
    zs.push(-s.backdrop.distance)
    xs.push(-s.backdrop.width / 2, s.backdrop.width / 2)
  }
  const pad = 0.5
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, z0 = Math.min(...zs) - pad * 0.7, z1 = Math.max(...zs) + pad * 0.7
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, k: clamp(Math.min(w / (x1 - x0), h / (z1 - z0)), 25, 260) }
}

/**
 * A free spot for a label beside one of two people: on the side away from the `other`, unless something `busy` is there.
 * `wide` and `deep` are how far the label stands off, sideways and up or down.
 */
export function labelSpot(at: P2, other: P2, busy: P2[], wide: number, deep: number): P2 {
  const [dx, dy] = [at[0] - other[0], at[1] - other[1]]
  const away = Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : 0
  let best = at
  let most = -Infinity
  for (let i = 0; i < 8; i++) {
    const turn = (i * Math.PI) / 4
    const q: P2 = [at[0] + Math.cos(away + turn) * wide, at[1] + Math.sin(away + turn) * deep]
    // Labels are wide and low, so things above and below them count as further off
    const room = Math.min(wide, ...[other, ...busy].map(([x, y]) => Math.hypot(q[0] - x, (q[1] - y) * 1.8)))
    const score = room + wide * 0.2 * Math.cos(turn)
    if (score > most + 1e-6) {
      most = score
      best = q
    }
  }
  return best
}

/**
 * Where to write the distance from `a` to `b`: the share `t` along the line. If something `busy` is there, further up the
 * line or beside it, whichever leaves it more nearly `clear`.
 */
export function noteSpot(a: P2, b: P2, t: number, busy: P2[], clear: number): P2 {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const step = clear / (Math.hypot(dx, dy) || 1)
  let best = a
  let most = -Infinity
  for (const side of [0, 1, -1]) {
    for (const on of [t, t + 0.14, t - 0.14]) {
      const q: P2 = [a[0] + dx * on - dy * step * side, a[1] + dy * on + dx * step * side]
      const room = Math.min(clear, ...busy.map(([x, y]) => Math.hypot(q[0] - x, (q[1] - y) * 1.8)))
      const score = room - clear * ((side ? 0.12 : 0) + (on === t ? 0 : 0.06))
      if (score > most + 1e-6) {
        most = score
        best = q
      }
    }
  }
  return best
}

/** Smallest outline that contains all the points. */
export function hull(points: P2[]): P2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const turn = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (list: P2[]) => {
    const h: P2[] = []
    for (const q of list) {
      while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop()
      h.push(q)
    }
    h.pop()
    return h
  }
  return [...half(p), ...half(p.reverse())]
}

/** A board's outline on the page. `flat` drops one of its three directions. */
export function boardOutline(c: Card, flat: (p: Vec3) => P2): P2[] {
  const n = c.round ? 24 : 4
  return hull(Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI
    const [u, t] = c.round ? [Math.cos(a), Math.sin(a)] : [[-1, -1], [1, -1], [1, 1], [-1, 1]][i]
    return flat(add(add(c.pos, scale(c.right, u * c.hw)), scale(c.up, t * c.hh)))
  }))
}

/** Something drawn that a label should keep clear of: its middle, and half its width and height. */
export type Box = [x: number, y: number, w: number, h: number]

/** How far a label lies over other things, added up. Nought when it covers none of them. */
export const overlap = ([x, y]: P2, w: number, h: number, busy: Box[]) =>
  busy.reduce((sum, [bx, by, bw, bh]) => sum + Math.max(0, Math.min(w + bw - Math.abs(x - bx), h + bh - Math.abs(y - by))), 0)

/**
 * Where to put a label beside a shape: just outside it, in the first direction that is clear. `way` is the one to
 * try first, in radians round from down the page.
 */
export function beside(shape: P2[], way: number, w: number, h: number, busy: Box[], page: P2): P2 {
  const mid: P2 = [0, 1].map((i) => (Math.min(...shape.map((p) => p[i])) + Math.max(...shape.map((p) => p[i]))) / 2) as P2
  let best: P2 = mid
  let least = Infinity
  for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6, Math.PI]) {
    const [ux, uy] = [Math.sin(way + turn), Math.cos(way + turn)]
    const out = Math.max(...shape.map((p) => (p[0] - mid[0]) * ux + (p[1] - mid[1]) * uy)) + 5 + Math.abs(ux) * w + Math.abs(uy) * h
    const want: P2 = [mid[0] + ux * out, mid[1] + uy * out]
    const at: P2 = [clamp(want[0], w + 4, page[0] - w - 4), clamp(want[1], h + 4, page[1] - h - 4)]
    const clash = Math.hypot(at[0] - want[0], at[1] - want[1]) + Math.abs(turn) + overlap(at, w, h, busy)
    if (clash < least) {
      least = clash
      best = at
    }
  }
  return best
}

/** Directions to try, in radians round from the right. */
const ROUND = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8)

/**
 * The nearest place to `at` where a label covers nothing `busy`, or the one within three times its height where it covers
 * least. Of two as near as each other it takes the one that comes first in `ways`.
 */
export function nearby(at: P2, w: number, h: number, busy: Box[], page: P2, ways = ROUND): P2 {
  let best = at
  let least = overlap(at, w, h, busy)
  for (let off = 4; off <= h * 6 && least > 0; off += 4) {
    for (const turn of ways) {
      const q: P2 = [clamp(at[0] + Math.cos(turn) * off, w + 4, page[0] - w - 4), clamp(at[1] + Math.sin(turn) * off, h + 4, page[1] - h - 4)]
      const clash = overlap(q, w, h, busy)
      if (clash < least) {
        least = clash
        best = q
      }
    }
  }
  return best
}

/**
 * Puts labels down one after another: each where it belongs, unless words are there already. Then as near as it covers
 * neither what is `written` nor what is `drawn`, straight below or above if it can, with a little air between.
 */
export function settle(labels: Box[], written: Box[], drawn: Box[], page: P2): P2[] {
  const words = [...written]
  return labels.map(([x, y, w, h]) => {
    let at: P2 = [x, y]
    if (overlap(at, w, h, words)) at = nearby(at, w + h * 0.15, h * 1.15, [...words, ...drawn], page, [Math.PI / 2, -Math.PI / 2, ...ROUND])
    words.push([...at, w, h])
    return at
  })
}

const ball = (c: Vec3, r: number): Vec3[] =>
  Array.from({ length: 48 }, (_, i) => {
    const t = ((i % 24) / 24) * 2 * Math.PI
    return i < 24 ? [c[0] + r * Math.cos(t), c[1], c[2] + r * Math.sin(t)] : [c[0] + r * Math.cos(t) * 0.7, c[1] + r * Math.sin(t), c[2] + r * Math.cos(t) * 0.7]
  })

export function gearPoints(e: Emitter, mod: Modifier): { face: Vec3[]; shell: Vec3[]; head: Vec3[] } {
  const at = (f: number, r = 0, u = 0): Vec3 => add(add(add(e.pos, scale(e.fwd, f)), scale(e.right, r)), scale(e.up, u))
  const block = (from: number, to: number, w: number, h: number) => [from, to].flatMap((f) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => at(f, x * w, y * h)))
  if (e.shape === 'globe') {
    const r = Math.max(e.hw, 0.035)
    return { face: ball(e.pos, r), shell: ball(e.pos, r), head: block(-r, -r - 0.2, 0.045, 0.04) }
  }
  const face = outline(e.shape, e.pos, e.right, e.up, Math.max(e.hw, 0.04), Math.max(e.hh, 0.03))
  const deep = mod.depth
  if (mod.look === 'umbrella-back') return { face, shell: [...face, at(-deep, 0.08, 0), at(-deep, -0.08, 0), at(-deep, 0, 0.08), at(-deep, 0, -0.08)], head: block(0.36, 0.55, 0.045, 0.04) }
  if (mod.look === 'umbrella') return { face, shell: [...face, at(0.03)], head: block(-0.42, -0.6, 0.045, 0.04) }
  const tail = outline(mod.look === 'softbox' ? e.shape : 'round', at(-deep), e.right, e.up, 0.075, 0.075)
  return { face, shell: [...face, ...tail], head: block(-deep, -deep - 0.18, 0.045, 0.04) }
}

export const path = (points: P2[], close = true) => (points.length ? `M${points.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}${close ? 'Z' : ''}` : '')
