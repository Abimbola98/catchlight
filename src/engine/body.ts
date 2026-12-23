/**
 * A person simple enough to do sums with, for the shadow one of them casts on the other.
 *
 * Every limb is a line with a thickness, and the face is the front of an egg. The sizes are fitted to the figure
 * in the photo, so a shadow falls in the same place in the numbers as in the picture. `body.test.ts` holds the
 * two together.
 */

import type { Subject } from './scene.ts'
import { type Vec3, RAD, clamp, norm } from './vec.ts'

/** Is something between these two points? */
export type Blocks = (a: Vec3, b: Vec3) => boolean

/** From, to, and the thickness at each end, in centimetres on someone 1.75 m tall. Off the middle line it comes in pairs. */
type Limb = [x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, r1: number, r2: number]

/** The top of the neck, which the head turns about. */
const NECK = 154.8

const HEAD: Record<Subject['hair'], Limb[]> = {
  none: [[0, 167.5, 0, 0, 161, 4, 7.5, 7.5], [0, 169, 3.5, 0, 156, 7, 5.5, 4], [0, 168, 4.5, 0, 158, 4, 5.5, 5.5]],
  short: [[0, 168, -1, 0, 167, 0.5, 8.5, 8], [0, 170.5, 4, 0, 157, 8, 5.5, 4], [0, 169, 1.5, 0, 161, 3, 8, 7.5]],
  long: [[0, 166.5, -0.5, 0, 167, 1.5, 9, 9], [0, 169, 4.5, 0, 156, 8, 5.5, 4], [1.5, 163.5, -1.5, 2, 145.5, -2.5, 7, 7.5]],
}

const BODY: Limb[] = [
  [0, 162.5, -1, 0, 146, -2, 5, 5.5], // neck
  [2.5, 153, -4.5, 12.5, 143.5, -4, 2.5, 3], // slope of the shoulders
  [6, 142, -2.5, 10, 138.5, -1, 6.5, 6], // shoulders
  [4, 131.5, -0.5, 6.5, 92.5, -0.5, 11.5, 13], // trunk
  [17, 139.5, -3.5, 23.5, 115.5, -3, 6, 5], // upper arms
  [23.5, 110, -3, 26.5, 76, 5, 4.5, 3], // forearms and hands
  [9, 92.5, -1, 10, 45.5, 0.5, 9.5, 7], // thighs
  [10.5, 45, 0, 11, 9, -1.5, 7, 5.5], // shins
]

/** The egg: its middle and how far it reaches sideways, up and forwards. */
const EGG = { y: 162.3, z: -3.2, rx: 8, ry: 15.4, rz: 14.8 }

/** A spot on the face, looking straight at it: chin to forehead, cheek to cheek. */
const SPOTS = Array.from({ length: 30 }, (_, i): { p: Vec3; n: Vec3; area: number } => {
  const x = ((i % 5) - 2) * 2.6
  const y = 155.5 + Math.floor(i / 5) * 2.42
  const z = EGG.z + EGG.rz * Math.sqrt(1 - (x / EGG.rx) ** 2 - ((y - EGG.y) / EGG.ry) ** 2)
  const n = norm([x / EGG.rx ** 2, (y - EGG.y) / EGG.ry ** 2, (z - EGG.z) / EGG.rz ** 2])
  // Skin that slopes away covers more than it seems to from the front
  return { p: [x, y, z], n, area: 1 / n[2] }
})

/** Centimetres on the upright figure to metres on set, for its body and for its head. */
function poseOf(s: Subject) {
  const k = s.tall / 175
  const cos = (a: number) => Math.cos(a * RAD)
  const sin = (a: number) => Math.sin(a * RAD)
  /** Nod, then turn, as the figure does */
  const nod = ([x, y, z]: Vec3): Vec3 => {
    const out = z * cos(s.headPitch) - y * sin(s.headPitch)
    return [x * cos(s.headYaw) + out * sin(s.headYaw), y * cos(s.headPitch) + z * sin(s.headPitch), out * cos(s.headYaw) - x * sin(s.headYaw)]
  }
  const face = ([x, y, z]: Vec3): Vec3 => [x * cos(s.yaw) + z * sin(s.yaw), y, z * cos(s.yaw) - x * sin(s.yaw)]
  const onSet = (p: Vec3): Vec3 => {
    const [x, y, z] = face(p)
    return [s.x + x * k, y * k, s.z + z * k]
  }
  const onHead = ([x, y, z]: Vec3): Vec3 => {
    const q = nod([x, y - NECK, z])
    return onSet([q[0], q[1] + NECK, q[2]])
  }
  return { k, onSet, onHead, headWay: (n: Vec3) => face(nod(n)) }
}

/** Spots of skin spread over this person's face: where each is, which way it faces and how much skin it stands for. */
export function faceOf(s: Subject): { at: Vec3; n: Vec3; area: number }[] {
  const { onHead, headWay } = poseOf(s)
  return SPOTS.map(({ p, n, area }) => ({ at: onHead(p), n: headWay(n), area }))
}

/** This person as something that stands in the way of light. */
export function bodyOf(s: Subject): Blocks {
  const { k, onSet, onHead } = poseOf(s)
  /** start, run, run squared, thickness at the start, change in thickness */
  const limbs: number[][] = []
  /** how far any of it is from the middle, seen from above */
  let reach = 0
  const put = ([x1, y1, z1, x2, y2, z2, r1, r2]: Limb, pose: (p: Vec3) => Vec3) => {
    for (const side of x1 || x2 ? [1, -1] : [1]) {
      const a = pose([x1 * side, y1, z1])
      const b = pose([x2 * side, y2, z2])
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      limbs.push([...a, ...d, d[0] * d[0] + d[1] * d[1] + d[2] * d[2], r1 * k, (r2 - r1) * k])
      reach = Math.max(reach, Math.hypot(a[0] - s.x, a[2] - s.z) + r1 * k, Math.hypot(b[0] - s.x, b[2] - s.z) + r2 * k)
    }
  }
  for (const l of HEAD[s.hair] ?? HEAD.short) put(l, onHead)
  for (const l of BODY) put(l, onSet)

  return (from, to) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
    // Most lines pass well clear of them, which shows from above
    const flat = dx * dx + dz * dz
    const near = flat > 1e-12 ? clamp(((s.x - from[0]) * dx + (s.z - from[2]) * dz) / flat, 0, 1) : 0
    if (Math.hypot(from[0] + dx * near - s.x, from[2] + dz * near - s.z) > reach) return false
    const len2 = flat + dy * dy
    for (const [px, py, pz, ex, ey, ez, e2, r, dr] of limbs) {
      // Closest approach of the line and the limb
      const rx = from[0] - px, ry = from[1] - py, rz = from[2] - pz
      const b = dx * ex + dy * ey + dz * ez
      const c = dx * rx + dy * ry + dz * rz
      const f = ex * rx + ey * ry + ez * rz
      const den = len2 * e2 - b * b
      let u = den > 1e-12 ? clamp((b * f - c * e2) / den, 0, 1) : 0
      let v = (b * u + f) / e2
      if (v < 0 || v > 1) {
        v = v < 0 ? 0 : 1
        u = clamp((b * v - c) / len2, 0, 1)
      }
      const x = rx + dx * u - ex * v, y = ry + dy * u - ey * v, z = rz + dz * u - ez * v
      const thick = r + dr * v
      if (x * x + y * y + z * z < thick * thick) return true
    }
    return false
  }
}
