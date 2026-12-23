/** Room for a board: what the picture takes in, where the walls are, and how a board that turns gets out of the picture. */

import { type PanelItem, type SetScene, cameraFrame, frameTangents, middle, standsAlone } from './scene.ts'
import { RAD, type Vec3, add, basis, direction, dot, len, scale, sub, yawOf } from './vec.ts'

/** The pyramid that the lens sees. `sides` point inwards. */
interface View { from: Vec3; ahead: Vec3; right: Vec3; sides: Record<'left' | 'right' | 'foot' | 'top', Vec3> }

/** Things near the lens blur past the edge of the picture, so boards are kept clear of one this much wider. */
export const SPARE = 1.06

export function viewOf(s: SetScene, spare = 1): View {
  const { pos, fwd, right, up } = cameraFrame(s.camera, middle(s))
  const [tx, ty] = frameTangents(s.camera).map((t) => t * spare)
  return {
    from: pos, ahead: fwd, right,
    sides: { left: add(scale(fwd, tx), right), right: sub(scale(fwd, tx), right), foot: add(scale(fwd, ty), up), top: sub(scale(fwd, ty), up) },
  }
}

const CORNERS = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
/** Drawn a finger's width outside the circle, so that no part of it is missed. */
const CIRCLE = Array.from({ length: 16 }, (_, i) => [1.02 * Math.cos(i * 22.5 * RAD), 1.02 * Math.sin(i * 22.5 * RAD)])

const outline = (b: PanelItem): Vec3[] => {
  const { right, up } = basis(direction(b.yaw, b.pitch))
  return (b.round ? CIRCLE : CORNERS).map(([x, y]) => add(add([b.x, b.height, b.z], scale(right, (x * b.w) / 2)), scale(up, (y * b.h) / 2)))
}

/** The legs of a stand this high: where they join, and how far they reach. */
export const legs = (h: number) => ({ hub: Math.min(0.62, h * 0.55), reach: Math.min(0.48, 0.2 + h * 0.25) })

/** Does it need a stand? One that rests on the floor does not. */
export const onStand = (b: PanelItem) => !standsAlone(b) && b.height - b.h / 2 >= 0.12

/** Straight out of the picture across the floor, on the side where a board is. Its stand has one foot that way, so that the others hardly reach in. */
export const wayOut = (v: View, b: PanelItem): Vec3 => scale(v.right, dot(sub([b.x, b.height, b.z], v.from), v.right) < 0 ? -1 : 1)

/** A board and the stand under it, as flat shapes and straight lines. */
export function parts(v: View, b: PanelItem): Vec3[][] {
  if (!onStand(b)) return [outline(b)]
  const { hub, reach } = legs(b.height)
  const out = yawOf(wayOut(v, b))
  const at = (h: number): Vec3 => [b.x, h, b.z]
  return [outline(b), [at(b.height), at(0)], ...[0, 120, 240].map((way) => [at(hub), add(at(0), scale(direction(out + way), reach))])]
}

/** What is left of a shape on the near side of a plane. */
const cut = (shape: Vec3[], n: Vec3): Vec3[] => shape.flatMap((p, i) => {
  const q = shape[(i + 1) % shape.length]
  const [a, b] = [dot(p, n), dot(q, n)]
  const edge = (a > 0) !== (b > 0) ? [add(p, scale(sub(q, p), a / (a - b)))] : []
  return a > 0 ? [p, ...edge] : edge
})

/** Does one thing hide all of these spots from the lens? What a flat thing hides has no gaps, so that goes for everything between them too. */
export type Hides = (lens: Vec3, spots: Vec3[]) => boolean

/** Does the lens see any of this triangle past what hides it? It looks every couple of centimetres. */
function peeks(a: Vec3, b: Vec3, c: Vec3, hides: (spots: Vec3[]) => boolean): boolean {
  const [ab, bc, ca] = [len(sub(b, a)), len(sub(c, b)), len(sub(a, c))]
  // Turned so that the longest side comes first, because that is the one to halve
  if (bc > ab || ca > ab) return bc >= ca ? peeks(b, c, a, hides) : peeks(c, a, b, hides)
  if (hides([a, b, c])) return false
  if (!hides([scale(add(add(a, b), c), 1 / 3)])) return true
  if (!(ab > 0.02)) return false
  const half = scale(add(a, b), 0.5)
  return peeks(a, half, c, hides) || peeks(half, b, c, hides)
}

/** Is any of these flat shapes in the picture? What the lens cannot see past other things does not count, if told what `hides` it. */
export function takesIn(v: View, shapes: Vec3[][], hides?: Hides): boolean {
  const planes = [v.ahead, ...Object.values(v.sides)]
  return shapes.some((flat) => {
    let shape = flat.map((p) => sub(p, v.from))
    if (planes.some((n) => shape.every((p) => dot(p, n) <= 0))) return false
    for (const n of planes) shape = cut(shape, n)
    if (!hides) return shape.length > 0
    return shape.some((p, i) => i > 1 && peeks(shape[0], shape[i - 1], p, (spots) => hides(v.from, spots.map((q) => add(v.from, q)))))
  })
}

/** Is any of the board, or of its stand, in the picture? */
export const shows = (v: View, b: PanelItem): boolean => takesIn(v, parts(v, b))

/** Tells whether a point is in the room: above the floor, within the walls and in front of the backdrop. */
export function inRoom({ where, backdrop, room: r }: SetScene): (p: Vec3) => boolean {
  // The same box as in assemble.ts
  const wall = -Math.max(r.d * 0.45, backdrop.on ? backdrop.distance + 0.12 : 0)
  return ([x, y, z]) => {
    if (y < -1e-3) return false
    if (where !== 'studio') return true
    if (r.on && (Math.abs(x) > r.w / 2 - 0.05 || z < wall + 0.05 || z > wall + r.d - 0.05 || y > r.h - 0.02)) return false
    return !backdrop.on || Math.abs(x) >= backdrop.width / 2 + 0.05 || z >= 0.08 - backdrop.distance
  }
}

/** To the nearest centimetre. */
export const cm = (v: number) => Math.round(v * 100) / 100

/**
 * A board turned by `pose`, and moved just far enough to be out of the picture if that puts it there. It leaves by the
 * edge that its middle is nearest to. That does not depend on how it is turned, so it never jumps from one edge to
 * another while a light moves. It does not cross the picture, and where a wall, or something else that it `hits`,
 * leaves no room it stays.
 */
export function stepOut(s: SetScene, b: PanelItem, pose: (b: PanelItem) => PanelItem, hits: (b: PanelItem) => object[]): PanelItem {
  const v = viewOf(s, SPARE)
  const here = pose(b)
  if (!shows(v, here)) return here
  const { left, right, foot, top } = v.sides
  const at = sub([b.x, b.height, b.z], v.from)
  const out = wayOut(v, b)
  const reach = Math.max(Math.hypot(b.w, b.h) / 2, legs(b.height).reach) + 0.05
  const ways = [{ n: dot(out, right) < 0 ? right : left, to: out }, ...(standsAlone(b) ? [] : [{ n: foot, to: [0, -1, 0] as Vec3 }, { n: top, to: [0, 1, 0] as Vec3 }])]
    .map(({ n, to }) => ({ to, far: dot(at, n) / -dot(to, n), clear: (reach * len(n)) / -dot(to, n) }))
    .sort((p, q) => p.far - q.far)
  const fits = inRoom(s)
  const already = hits(here)
  for (const { to, far, clear } of ways) {
    const moved = (t: number) => pose({ ...b, x: cm(b.x + to[0] * t), z: cm(b.z + to[2] * t), height: cm(b.height + to[1] * t) })
    let short = 0
    let enough = far + clear
    if (shows(v, moved(enough))) continue
    while (enough - short > 0.01) {
      const t = (short + enough) / 2
      if (shows(v, moved(t))) short = t
      else enough = t
    }
    const there = moved(enough)
    if (outline(there).every(fits) && hits(there).every((x) => already.includes(x))) return there
  }
  return here
}
