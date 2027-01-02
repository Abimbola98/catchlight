/**
 * Builds a synthetic 478-landmark `Found` face from 4 manual user taps (both eyes, nose tip, chin)
 * when automatic face finding finds no face. Projects all 149 calibrated bare-skin spots from
 * `spots.json` using the exact `(pitch, yaw)` head rotation convention as `figure.ts` and `measure.ts`.
 */

import { DEG, RAD, clamp } from '../engine/vec.ts'
import type { Found } from './face.ts'
import { SPOTS } from './measure.ts'

export interface ManualTaps {
  leftEye: [number, number]
  rightEye: [number, number]
  noseTip: [number, number]
  chin: [number, number]
}

const LANDMARKS = 478
const MIN_EYE_DIST_PX = 6

/** Catchlight head-space proportions (metres, origin between the ears at eye level `y = 1.638 m`). */
const INTER_EYE_M = 0.064
const EYE_TO_CHIN_M = 0.1155
const EYE_Z_M = 0.0795 // cornea front: eyes.z (0.0825) + eyes.r (0.012) - ears (0.015)
const CHIN_Y_M = -EYE_TO_CHIN_M
const CHIN_Z_M = 0.0779
const CHIN_OFFSET_Z_M = CHIN_Z_M - EYE_Z_M

const NOSE_SPOT = SPOTS.find((s) => s.point === 4)
const NOSE_Y_M = NOSE_SPOT ? NOSE_SPOT.at[1] : -0.03434
const NOSE_Z_M = NOSE_SPOT ? NOSE_SPOT.at[2] : 0.11504
const NOSE_PROTRUSION_M = NOSE_Z_M - EYE_Z_M

function inBounds(p: [number, number], w: number, h: number): boolean {
  return (
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    p[0] >= 0 &&
    p[0] <= w &&
    p[1] >= 0 &&
    p[1] <= h
  )
}

/**
 * Estimates head roll, scale, yaw, and pitch from 4 manual taps and projects the 149 calibrated
 * bare-skin spots plus key contour anchors (`10`, `152`, `4`, `468`, `473`) into image pixels.
 * Returns `null` for degenerate, out-of-bounds, or non-finite taps.
 */
export function foundFromTaps(taps: ManualTaps, w: number, h: number): Found | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  if (
    !inBounds(taps.leftEye, w, h) ||
    !inBounds(taps.rightEye, w, h) ||
    !inBounds(taps.noseTip, w, h) ||
    !inBounds(taps.chin, w, h)
  ) {
    return null
  }

  // Normalize eye taps by X (tie-break by Y) so either viewer- or subject-left/right order is identical
  const swapEyes =
    taps.leftEye[0] > taps.rightEye[0] ||
    (taps.leftEye[0] === taps.rightEye[0] && taps.leftEye[1] > taps.rightEye[1])
  const eyeL = swapEyes ? taps.rightEye : taps.leftEye
  const eyeR = swapEyes ? taps.leftEye : taps.rightEye

  const ex = eyeR[0] - eyeL[0]
  const ey = eyeR[1] - eyeL[1]
  const eyeDist = Math.hypot(ex, ey)
  if (eyeDist < MIN_EYE_DIST_PX) return null

  const roll = Math.atan2(ey, ex)
  const cr = Math.cos(roll)
  const sr = Math.sin(roll)
  const mx = (eyeL[0] + eyeR[0]) / 2
  const my = (eyeL[1] + eyeR[1]) / 2

  // Unroll nose and chin into eye-centered local coordinates (+u right along eyes, +v down)
  const toLocal = (p: [number, number]): [number, number] => {
    const dx = p[0] - mx
    const dy = p[1] - my
    return [dx * cr + dy * sr, -dx * sr + dy * cr]
  }
  const [nu, nv] = toLocal(taps.noseTip)
  const [cu, cv] = toLocal(taps.chin)

  // Reject degenerate geometry: nose and chin must sit sensibly below the eye line
  if (nv <= 0 || cv <= 0) return null
  if (nv <= cv * 0.05 || nv >= cv * 0.9) return null
  if (cv < eyeDist * 0.45 || cv > eyeDist * 4.5) return null
  if (Math.abs(nu) > eyeDist * 2.2 || Math.abs(cu) > eyeDist * 2.2) return null

  // Pitch from vertical nose-to-chin ratio relative to neutral (0.03434 / 0.1155)
  const ratio = nv / cv
  const pitchDenom = NOSE_PROTRUSION_M - ratio * CHIN_OFFSET_Z_M
  const tanPitch = (-NOSE_Y_M - ratio * EYE_TO_CHIN_M) / Math.max(0.005, pitchDenom)
  const pitchRad = clamp(Math.atan(tanPitch), -30 * RAD, 30 * RAD)
  const pitch = pitchRad * DEG

  // Yaw from horizontal nose offset relative to eye midpoint using nose protrusion
  const cp = Math.cos(pitchRad)
  const sp = Math.sin(pitchRad)
  const z1Nose = -NOSE_Y_M * sp + NOSE_PROTRUSION_M * cp
  const tanYaw = (nu / eyeDist) * (INTER_EYE_M / Math.max(0.01, z1Nose))
  const yawRad = clamp(Math.atan(tanYaw), -60 * RAD, 60 * RAD)
  const yaw = yawRad * DEG

  const cy = Math.cos(yawRad)
  const sy = Math.sin(yawRad)

  // Blend vertical (eye-to-chin) and foreshortened horizontal (inter-eye) scales
  const vertSpanM = EYE_TO_CHIN_M * cp - CHIN_OFFSET_Z_M * sp
  const scaleV = cv / Math.max(0.02, vertSpanM)
  const scaleH = eyeDist / (INTER_EYE_M * Math.max(0.35, cy))
  const scale = 0.5 * (scaleV + scaleH)

  const points = new Float32Array(LANDMARKS * 3)
  points.fill(Number.NaN)

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  const writePoint = (idx: number, px: number, py: number, pz: number) => {
    const o = idx * 3
    points[o] = px
    points[o + 1] = py
    points[o + 2] = pz
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }

  const project3D = (at: readonly [number, number, number]): [number, number, number] => {
    const dx = at[0]
    const dy = at[1]
    const dz = at[2] - EYE_Z_M
    // Pitch around X, then yaw around Y (matching `figure.ts` `turn()` and `measure.ts`)
    const y1 = dy * cp + dz * sp
    const z1 = -dy * sp + dz * cp
    const x2 = dx * cy + z1 * sy
    const z2 = -dx * sy + z1 * cy
    const u = x2 * scale
    const v = -y1 * scale
    return [mx + u * cr - v * sr, my + u * sr + v * cr, -z2 * scale]
  }

  // Project all 149 calibrated spots (includes forehead `10` and nose tip `4`)
  for (let i = 0; i < SPOTS.length; i++) {
    const spot = SPOTS[i]
    const [px, py, pz] = project3D(spot.at)
    writePoint(spot.point, px, py, pz)
  }

  // Populate key contour anchors directly aligned with the user's taps
  const [, , eyeLPz] = project3D([-INTER_EYE_M / 2, 0, EYE_Z_M])
  const [, , eyeRPz] = project3D([INTER_EYE_M / 2, 0, EYE_Z_M])
  const [, , chinPz] = project3D([0, CHIN_Y_M, CHIN_Z_M])
  writePoint(468, eyeL[0], eyeL[1], eyeLPz)
  writePoint(473, eyeR[0], eyeR[1], eyeRPz)
  writePoint(152, taps.chin[0], taps.chin[1], chinPz)

  return {
    points,
    yaw,
    pitch,
    roll: -roll * DEG,
    box: [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)],
  }
}
