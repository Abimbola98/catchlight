/**
 * A person, sculpted from smooth primitives. Centimetres.
 * Head space: origin midway between the ears at eye level, x to the sitter's left, y up, z out of the face.
 * Proportions follow standard adult head measurements (22.5 cm tall, 15 cm wide, 63 mm between pupils).
 */
import { clamp, cone, ellipsoid, mix, noise, roundBox, smax, smin, smooth, sphere } from './sdf.ts'

export const EYE_X = 3.15
export const EYE_Y = 0
export const EYE_Z = 6.75
export const EYE_R = 1.2

/** Height of eye level and forward offset of the head, in body space. */
export const HEAD_Y = 163.8
export const HEAD_Z = 1.5

const lidTop = (dx: number) => 0.44 * Math.max(0, 1 - ((dx + 0.02) / 1.55) ** 2) ** 0.72 + 0.03 + 0.045 * dx
const lidLow = (dx: number) => -0.45 * Math.max(0, 1 - ((dx - 0.05) / 1.55) ** 2) ** 0.85 + 0.045 * dx

/** Mouth line height across the lips. */
const mouthY = (ax: number) => -6.5 + 0.07 * Math.cos(ax * 2.4) - 0.02 * ax * ax

/** |x| with the corner at the centre line rounded off, so mirrored halves meet without a crease. */
const soft = (ax: number, r: number) => Math.sqrt(ax * ax + r * r) - r * 0.35

function skull(ax: number, y: number, z: number) {
  let d = ellipsoid(ax, y - 3.3, z + 0.6, 7.35, 7.9, 9.35)
  // Mid-face and jaw, with the underside of the jaw cut on a rising line
  const c = soft(ax, 0.8)
  let face = ellipsoid(ax, y + 3.7, z - 2.5, 5.3, 7.9, 6.45)
  face = smin(face, cone(c, y, z, 4.35, -6.3, 0.9, 1.2, -10.0, 7.5, 1.25, 1.3), 2.6)
  const under = (-11.5 + (8.2 - z) * 0.44 - y) * 0.915
  face = smax(face, under, 1.1)
  d = smin(d, face, 2.2)
  return d
}

export function headSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  let d = skull(ax, y, z)

  if (z > -1 && y < 6.5) {
    // Brow ridge, heaviest near the middle, fading to the temple
    d = smin(d, cone(soft(ax, 1.3), y, z, 1.5, 2.0, 8.4, 4.6, 2.25, 6.7, 0.62, 0.5), 2.2)
    // Cheekbone, running back to the ear
    d = smin(d, cone(ax, y, z, 3.85, -2.7, 6.55, 6.05, -1.4, 1.6, 1.35, 0.7), 2.3)
    // The chewing muscle, from the cheekbone down to the corner of the jaw
    d = smin(d, ellipsoid(ax - 4.05, y + 4.5, z - 2.6, 1.75, 3.2, 2.9), 2.2)
    // Fullness of the cheek and round the mouth
    d = smin(d, ellipsoid(ax - 3.05, y + 5.1, z - 5.7, 2.05, 2.7, 2.45), 2.4)
    d = smin(d, ellipsoid(ax, y + 6.3, z - 6.3, 3.1, 2.9, 3.15), 1.8)
    // Chin
    d = smin(d, ellipsoid(ax, y + 9.95, z - 7.75, 1.85, 1.35, 1.45), 1.6)
    // Fold between lower lip and chin
    d = smax(d, -cone(soft(ax, 0.5), y, z, 0.3, -8.42, 10.1, 1.5, -8.3, 9.4, 0.6, 0.45), 1.0)

    // Eye sockets
    d = smax(d, -ellipsoid(ax - 3.05, y + 0.1, z - 9.55, 2.15, 1.3, 1.95), 1.5)
    // Hollow beside the bridge of the nose
    d = smax(d, -ellipsoid(ax - 1.75, y - 0.35, z - 9.4, 0.8, 0.95, 1.2), 0.9)

    // Eyelids: a skin over the eyeball with an almond opening
    const ex = ax - EYE_X, ey = y - EYE_Y, ez = z - EYE_Z
    if (Math.abs(ex) < 3 && Math.abs(ey) < 2.4 && ez > -1) {
      const lid = sphere(ex, ey, ez, EYE_R + 0.15)
      const open = Math.max(ey - lidTop(ex), lidLow(ex) - ey)
      const soft = smin(d, lid, 0.55)
      // Crease above the upper lid
      const crease = Math.hypot(sphere(ex, ey, ez, EYE_R + 0.26), ey - lidTop(ex) - 0.4) - 0.1 + 0.5 * smooth(0.55, 1.35, Math.abs(ex))
      const cut = smax(soft, -crease, 0.3)
      d = smax(cut, -Math.max(open, -(ez - 0.1)), 0.1)
    }

    // Nose: bridge, tip, wings, nostrils
    if (ax < 4 && y < 3 && y > -6.5 && z > 5) {
      let n = cone(ax, y, z, 0, 0.9, 8.15, 0, -1.7, 9.45, 0.72, 0.66)
      n = smin(n, cone(ax, y, z, 0, -1.7, 9.45, 0, -3.35, 10.65, 0.66, 0.78), 0.6)
      n = smin(n, ellipsoid(ax, y + 2.9, z - 8.7, 1.25, 2.0, 1.45), 0.9)
      n = smin(n, sphere(soft(ax, 0.2) - 0.28, y + 3.4, z - 10.62, 0.72), 0.5)
      n = smin(n, cone(ax, y, z, 0, -4.12, 9.2, 0, -3.92, 10.5, 0.36, 0.38), 0.45)
      const wing = ellipsoid(ax - 1.13, y + 3.88, z - 9.5, 0.5, 0.6, 0.84)
      n = smin(n, wing, 0.42)
      d = smin(d, n, 0.75)
      // nostril, tilted towards the tip
      const ny = y + 4.48, nz = z - 9.95
      d = smax(d, -ellipsoid(ax - 0.63 + nz * 0.18, ny * 0.94 + nz * 0.12, nz, 0.33, 0.42, 0.62), 0.16)
    }

    // Groove under the nose
    d = smax(d, -cone(ax, y, z, 0, -4.75, 9.95, 0, -5.6, 10.12, 0.2, 0.3), 0.35)

    // Lips
    if (ax < 4 && y < -4.6 && y > -9 && z > 5) {
      let up = ellipsoid(ax - 0.72, y + 6.12 + (ax - 0.72) * 0.17, z - 8.95 + ax * ax * 0.06, 1.15, 0.42, 0.74)
      up = smin(up, ellipsoid(ax, y + 6.24, z - 9.1, 0.55, 0.36, 0.72), 0.35)
      up = smin(up, cone(ax, y, z, 1.35, -6.32, 8.85, 2.45, -6.56, 7.95, 0.32, 0.16), 0.4)
      let lo = ellipsoid(ax - 0.5, y + 6.93 - ax * 0.06, z - 8.92 + ax * ax * 0.07, 1.25, 0.47, 0.76)
      lo = smin(lo, cone(ax, y, z, 1.3, -6.82, 8.72, 2.4, -6.6, 7.95, 0.34, 0.14), 0.4)
      let lips = smin(up, lo, 0.12)
      d = smin(d, lips, 0.32)
      // The line of the mouth
      const deep = z - (9.35 - ax * ax * 0.17)
      const m = Math.hypot(y - mouthY(ax), Math.min(0, deep), Math.max(0, ax - 2.05)) - 0.06 * (1 - 0.85 * clamp((ax - 0.9) / 1.3))
      d = smax(d, -m, 0.3)
    }
  }

  // Ears
  if (ax > 5 && y < 5 && y > -6 && z < 4 && z > -5) {
    // local frame: u back, v up, w out from the head
    const oy = (y + 0.75) * 1.06, oz = z + 0.3
    const ox = ax - 6.72 - 0.2 * oy + 0.03 * oy * oy
    const flare = 0.42
    let u = -oz * Math.cos(flare) + ox * Math.sin(flare)
    const w = ox * Math.cos(flare) + oz * Math.sin(flare)
    const tilt = 0.2
    const v = oy * Math.cos(tilt) + u * -Math.sin(tilt)
    u = u * Math.cos(tilt) + oy * Math.sin(tilt)
    const taper = 1 + 0.12 * v / 3
    const rim = Math.hypot(u / (1.62 * taper), v / 2.9)
    const plate = Math.max(Math.abs(w - 0.25) - 0.16, (rim - 1) * 1.6)
    let ear = smax(Math.abs(w - 0.25) - 0.17, (rim - 1) * 1.7, 0.2)
    const helix = Math.hypot((rim - 0.97) * 1.75, w - 0.38) - 0.27
    ear = smin(ear, helix + smooth(-0.9, -2.0, v) * 0.35, 0.18)
    const anti = Math.hypot((Math.hypot((u - 0.15) / 1.0, (v + 0.15) / 1.75) - 1) * 1.1, w - 0.36) - 0.17
    ear = smin(ear, anti + smooth(-0.4, 0.4, -u) * 0.4, 0.2)
    ear = smin(ear, ellipsoid(u + 0.55, v + 2.05, w - 0.18, 0.72, 0.7, 0.3), 0.5)
    ear = smin(ear, ellipsoid(u + 1.1, v + 0.75, w - 0.35, 0.3, 0.42, 0.34), 0.25)
    ear = smax(ear, -ellipsoid(u + 0.15, v + 0.55, w - 0.55, 0.72, 0.95, 0.5), 0.2)
    ear = Math.max(ear, -8 - plate)
    d = smin(d, ear, 0.55)
  }
  return d
}

/** Neck, shoulders and upper chest in head space; shared with the shirt so skin never pokes through. */
export function neckSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  let d = cone(ax, y, z, 0, -5.5, -2.2, 0, -18.5, -3.9, 4.75, 5.35)
  d = smin(d, ellipsoid(ax, y + 12.8, z - 1.7, 1.0, 2.1, 1.0), 2.6)
  d = smin(d, cone(soft(ax, 0.4), y, z, 5.0, -4.6, -2.8, 1.5, -20.6, 1.0, 0.95, 0.7), 1.6)
  d = smin(d, cone(soft(ax, 0.8), y, z, 2.6, -9.5, -6.3, 12.5, -21.0, -5.6, 1.4, 1.9), 3.4)
  d = smin(d, cone(ax, y, z, 5.5, -25.6, -5.0, 16.6, -25.6, -4.4, 5.0, 4.8), 4.5)
  d = smin(d, cone(ax, y, z, 1.6, -21.7, 1.1, 14.5, -21.0, -2.8, 0.55, 0.5), 1.8)
  d = smin(d, ellipsoid(ax, y + 37, z + 2.2, 15.2, 17.2, 10.9), 4.0)
  return d
}

export const headAndNeck = (x: number, y: number, z: number) => {
  if (y < -13) return neckSdf(x, y, z)
  return smin(headSdf(x, y, z), neckSdf(x, y, z), 1.9)
}

/** How lip-like (0..1) and how flushed (0..1) the skin is. */
export function lipMask(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  if (z < 7 || ax > 2.6 || y > -5 || y < -8.2) return 0
  const t = clamp(ax / 2.5)
  const top = -5.72 - 0.12 * Math.exp(-((ax / 0.22) ** 2)) - 0.78 * t ** 2.1
  const low = -7.42 + 0.8 * t ** 2.4
  return smooth(-0.05, 0.07, Math.min(top - y, y - low))
}
export function flushMask(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  const cheek = Math.exp(-(((ax - 4.4) / 1.9) ** 2 + ((y + 3.4) / 1.8) ** 2 + ((z - 6) / 3) ** 2))
  const nose = Math.exp(-((ax / 1.4) ** 2 + ((y + 3.6) / 1.1) ** 2 + ((z - 10.8) / 1.6) ** 2))
  const ear = smooth(6.9, 7.8, ax) * smooth(-6, -4, y) * (1 - smooth(3, 4, y))
  return clamp(cheek * 0.8 + nose * 0.8 + ear)
}

/** Lash line along the upper lid. */
export function lashSdf(x: number, y: number, z: number): number {
  const ex = Math.abs(x) - EYE_X
  const edge = Math.hypot(sphere(ex, y - EYE_Y, z - EYE_Z, EYE_R + 0.17), y - EYE_Y - lidTop(ex) + 0.02) - 0.055
  return Math.max(edge, Math.abs(ex + 0.03) - 1.36, -(z - EYE_Z))
}

const hairline = (ax: number, z: number) => 7.4 + 0.93 * (z - 7.4) - 0.05 * Math.max(0, ax - 3) ** 2 * smooth(0, 6, z)

export function shortHair(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  // Combed across from a side parting, tapering to nothing at the hairline
  const a = Math.atan2(x + 3.2, y + 3)
  const line = hairline(ax, z) + noise(x * 1.5, z * 1.3, 4) * 0.35 + noise(x * 4, z * 3, 9) * 0.15
  const above = y - line
  const strand = noise(a * 11, z * 0.35 + a * 2, 2) * 0.26 + noise(a * 27, z * 0.6, 7) * 0.12 + noise(a * 60, z * 0.9, 3) * 0.05
  const full = 0.12 + (1.03 + 0.75 * smooth(2, 9, y) + 0.2 * smooth(1, 7, z)) * smooth(0.1, 5.5, above)
  const part = 0.4 * Math.exp(-(((a + 0.02) / 0.035) ** 2)) * smooth(5.5, 8, y) * smooth(-7, -2, z) * smooth(1.2, 4.5, above)
  const d = ellipsoid(ax, y - 3.3, z + 0.65, 7.35 + full * 0.72, 7.9 + full, 9.35 + full * 0.72) - strand * smooth(0, 2, above) + part
  return smax(d, -above * 0.72, 0.35)
}

export function longHair(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  const a = Math.atan2(x, z + 2.6)
  const wave = Math.sin(y * 0.42 + Math.sin(a * 3) * 1.4) * 0.35 * smooth(2, -10, y)
  const strand = noise(a * 9, y * 0.12, 2) * 0.42 + noise(a * 24, y * 0.2, 7) * 0.18 + noise(a * 55, y * 0.3, 4) * 0.07
  const top = ellipsoid(ax, y - 3.0, z + 0.9, 8.5, 9.1, 10.1)
  // Falls to the shoulders, a little fuller towards the ends
  const wide = 8.15 + 0.9 * smooth(0, -13, y)
  const curtain = Math.max(smax((Math.hypot(ax / wide, (z + 2.6) / 8.6) - 1) * 8.2, y - 2.5, 6), -18.5 - y + noise(a * 7, 2, 2) * 0.8)
  let d = smin(top, curtain, 3) - (strand + wave) * smooth(12, 5, y)
  // Room for the face and neck
  d = smax(d, -ellipsoid(ax, y + 3.6, z - 9.6, 6.3, 11.9, 11.6), 0.9)
  d = smax(d, -cone(ax, y, z, 0, -7, 1.5, 0, -30, 5, 5.9, 7.5), 0.9)
  const part = 0.5 * Math.exp(-(((x - 1.4) / 0.28) ** 2)) * smooth(8.6, 10.5, y) * smooth(-6, -1, z)
  return d + part
}

/* ---- Body space: y = 0 at the floor ---- */

const folds = (x: number, y: number, z: number, k: number) =>
  (noise(x * 0.16 + y * 0.05, y * 0.1, z * 0.16) * 0.6 + noise(x * 0.3 - y * 0.12, y * 0.2 + 9, z * 0.3) * 0.3) * k

export function arms(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  let d = cone(ax, y, z, 17.4, 137.8, -3, 23.6, 110, -3.4, 4.6, 3.6)
  d = smin(d, cone(ax, y, z, 23.6, 111, -3.2, 24.8, 101, -1.8, 3.7, 4.0), 2.5)
  d = smin(d, cone(ax, y, z, 24.8, 101, -1.8, 26.9, 86, 2.4, 3.9, 2.45), 2)
  return smin(d, hand(ax, y, z), 1.6)
}

function hand(ax: number, y: number, z: number): number {
  // local: s down the hand, t towards the thumb, n out of the back of the hand
  const px = ax - 27.1, py = y - 85, pz = z - 2.8
  const s = -py * 0.98 + pz * 0.2
  const t = pz * 0.98 + py * 0.2
  const n = px + s * 0.03
  if (Math.hypot(s - 9, t, n) > 18) return Math.hypot(s - 9, t, n) - 12
  let d = roundBox(n, s - 5.2, t - 0.2, 1.35, 5.0, 3.9 - 0.12 * Math.abs(s - 6), 1.25)
  const fingers: [number, number, number][] = [[2.95, 7.0, 0.82], [1.05, 7.9, 0.86], [-0.85, 7.3, 0.82], [-2.6, 5.7, 0.72]]
  fingers.forEach(([ft, l, r], i) => {
    const c = 0.35 + i * 0.13
    const s1 = 9.6 - Math.abs(i - 1) * 0.35
    const a: [number, number, number] = [0, s1, ft]
    const b: [number, number, number] = [-l * 0.48 * Math.sin(c * 0.6), s1 + l * 0.48 * Math.cos(c * 0.6), ft * 1.02]
    const e: [number, number, number] = [b[0] - l * 0.52 * Math.sin(c * 1.9), b[1] + l * 0.52 * Math.cos(c * 1.9), ft * 1.03]
    let f = cone(n, s, t, ...a, ...b, r * 1.02, r * 0.95)
    f = smin(f, cone(n, s, t, ...b, ...e, r * 0.95, r * 0.78), 0.3)
    d = smin(d, f, 0.5)
  })
  let thumb = cone(n, s, t, -0.3, 2.2, 2.6, -1.2, 6.0, 5.0, 1.5, 1.05)
  thumb = smin(thumb, cone(n, s, t, -1.2, 6.0, 5.0, -1.9, 9.6, 5.6, 1.02, 0.8), 0.4)
  return smin(d, thumb, 1.2)
}

const torso = (x: number, y: number, z: number) => {
  const ax = Math.abs(x)
  let d = neckSdf(x, y - HEAD_Y, z - HEAD_Z)
  d = smin(d, ellipsoid(ax, y - 106, z + 0.6, 13.4, 16, 9.6), 6)
  return smin(d, ellipsoid(ax, y - 94, z + 0.8, 16.4, 11.5, 11), 6)
}

function shirtBody(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  // Cloth hangs from the chest instead of following the waist in, and clears the trousers at the hem
  let d = torso(x, y, z) - 0.9
  const low = smooth(130, 90, y)
  const rx = mix(16.6, 18.7, low), rz = mix(11.4, 13.2, low)
  const hang = smax((Math.hypot(ax / rx, (z + 0.9) / rz) - 1) * rz, (y - 124) * 0.8, 14)
  d = smin(d, hang, 5)
  const sleeve = smax(cone(ax, y, z, 16.9, 138.6, -3, 22.6, 114, -3.2, 6.2, 5.9), -((ax - 21.6) * 0.23 + (y - 119.5) * 0.973), 0.4)
  d = smin(d, sleeve, 2.6)
  const gather = smooth(128, 96, y)
  return d - folds(x, y, z, 0.5 + 0.7 * gather) - noise(x * 0.32, y * 0.05, z * 0.32) * 0.4 * gather
}

export function shirt(x: number, y: number, z: number): number {
  let d = shirtBody(x, y, z)
  // hem
  d = smax(d, 86.5 + 0.5 * Math.sin(x * 0.3) - y, 0.6)
  // crew neck: a ribbed band round the base of the neck, dipping at the front
  const line = 146.6 - 0.36 * (z + 2.2) + 0.02 * x * x
  const under = (y - line) * 0.92
  d -= 0.2 * smooth(-2.9, -1.5, under)
  return smax(d, under, 0.4)
}

export function trousers(x: number, y: number, z: number): number {
  const ax = Math.abs(x)
  let leg = cone(ax, y, z, 9.0, 88, -0.8, 10.2, 49, 0.6, 9.6, 6.9)
  leg = smin(leg, cone(ax, y, z, 10.2, 49, 0.6, 11.0, 9, -1.4, 6.9, 5.6), 3)
  leg = smin(leg, ellipsoid(ax - 10.6, y - 32, z + 2.6, 5.9, 13, 6.4), 3)
  let d = smin(ellipsoid(ax, y - 94, z + 0.8, 17.1, 12, 11.6), leg, 5)
  d = smax(d, y - 102, 1)
  const stack = smooth(24, 8, y) + 0.7 * smooth(12, 0, Math.abs(y - 49)) + 0.6 * smooth(12, 0, Math.abs(y - 84))
  d -= folds(x * 1.1, y * 1.6, z, 0.45 + 0.6 * stack)
  d = smax(d, 6.5 - y, 0.5)
  if (y > 82) d = smax(d, shirtBody(x, y, z) + 0.75 - 6 * smooth(89, 82, y), 0.5)
  return smax(d, 0.35 - ax, 0.6)
}

export function shoes(x: number, y: number, z: number): number {
  const ax = Math.abs(x) - 11.2
  const turn = 0.12
  const u = ax * Math.cos(turn) - (z + 1) * Math.sin(turn)
  const v = (z + 1) * Math.cos(turn) + ax * Math.sin(turn)
  let d = ellipsoid(u, y - 2.6, v - 4.4, 4.5, 4.4, 12.6)
  d = smin(d, cone(u, y, v, 0, 4, -0.4, 0, 11, -2.2, 4.4, 4.1), 3)
  d = smax(d, 1.2 - y, 0.8)
  const print = (Math.hypot(u / (4.7 - 0.06 * Math.abs(v - 6)), (v - 4.4) / 13) - 1) * 4.6
  return smin(d, smax(print, Math.abs(y - 1.1) - 1.1, 0.5), 0.2)
}
