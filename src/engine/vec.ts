import type { Vec3 } from './color.ts'

export type { Vec3 }
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

export const RAD = Math.PI / 180
export const DEG = 180 / Math.PI
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Set coordinates: metres, x to camera right, y up, z towards the camera.
 * Yaw 0 faces the camera; positive yaw turns towards camera right.
 */
export const direction = (yaw: number, pitch = 0): Vec3 => [
  Math.sin(yaw * RAD) * Math.cos(pitch * RAD),
  Math.sin(pitch * RAD),
  Math.cos(yaw * RAD) * Math.cos(pitch * RAD),
]

export const yawOf = (d: Vec3) => Math.atan2(d[0], d[2]) * DEG
export const pitchOf = (d: Vec3) => Math.atan2(d[1], Math.hypot(d[0], d[2])) * DEG

/** Right and up vectors for something facing `f`. */
export function basis(f: Vec3): { right: Vec3; up: Vec3 } {
  const ref: Vec3 = Math.abs(f[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]
  const right = norm(cross(ref, f))
  return { right, up: cross(f, right) }
}

export const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180
