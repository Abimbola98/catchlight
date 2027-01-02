/**
 * Reads the lighting on the main face in a photo, entirely on the device:
 * finds faces, guards against heads turned past 70°, measures bare-skin stops,
 * and matches them against Catchlight's precomputed head-lighting table.
 */

import { DEG, RAD, clamp, wrap180 } from '../engine/vec.ts'
import { type EdgeReading, readEdges } from './edges.ts'
import { readEyes } from './eyes.ts'
import { type Found, findFaces } from './face.ts'
import { type Match, match } from './fit.ts'
import { loadHeadLight } from './headLight.ts'
import { measure } from './measure.ts'

export type { EdgeReading, Found, Match }

export interface FaceRead {
  face: Found
  match: Match | null
  edges: EdgeReading
  tooTurned: boolean
}

const MAX_HEAD_YAW = 70

/** Reads RGBA pixels from an `ImageBitmap`, preferring `OffscreenCanvas` with a 2D `<canvas>` fallback. */
export function pixelsOf(picture: ImageBitmap): ImageData {
  const { width, height } = picture
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(picture, 0, 0)
      return ctx.getImageData(0, 0, width, height)
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not read the pixels of this photo.')
  ctx.drawImage(picture, 0, 0)
  return ctx.getImageData(0, 0, width, height)
}

/**
 * Rotates a head-space light direction `(sideDeg, riseDeg)` by the head's roll and pitch back
 * into level coordinates (`M_pitch(pitch) * M_roll(roll) * v_head`), and optionally adds `yawDeg`
 * to yield full camera-world `(side, rise)`.
 *
 * Sign conventions (matching `face.ts` `poseFromMatrix` and `figure.ts` `turn`):
 * - `R_head->cam = M_yaw(yaw) * M_pitch(pitch) * M_roll(roll)`.
 * - `rollDeg > 0`: right-hand Z-axis (head rolled CCW on screen / crown tilts camera left).
 *   A world light straight above the camera `(0, +45°)` sits at head-right-above (`side > 0, rise > 0`),
 *   and applying `M_roll(+rollDeg)` (`xr = x*cos - y*sin`, `yr = x*sin + y*cos`) rotates it back to `(0, +45°)`.
 * - `pitchDeg > 0`: face tilts upward (`+Z` toward `+Y`); applying `M_pitch(+pitchDeg)`
 *   (`yw = y*cos + z*sin`, `zw = -y*sin + z*cos`) restores level world elevation.
 * - With `yawDeg = 0`, `rise` is true world elevation and `wrap180(face.yaw + side)` is true world
 *   azimuth (the convention expected by `set.ts`, `describe.ts`, and `edges.ts`).
 */
export function toWorldAngles(
  sideDeg: number,
  riseDeg: number,
  pitchDeg: number,
  rollDeg = 0,
  yawDeg = 0,
): { side: number; rise: number } {
  const sr = sideDeg * RAD
  const rr = riseDeg * RAD
  const cr = Math.cos(rr)
  let x = Math.sin(sr) * cr
  let y = Math.sin(rr)
  let z = Math.cos(sr) * cr

  if (Math.abs(rollDeg) >= 0.25) {
    const r = rollDeg * RAD
    const cRoll = Math.cos(r)
    const sRoll = Math.sin(r)
    const xr = x * cRoll - y * sRoll
    const yr = x * sRoll + y * cRoll
    x = xr
    y = yr
  }

  if (Math.abs(pitchDeg) >= 0.25) {
    const p = pitchDeg * RAD
    const cp = Math.cos(p)
    const sp = Math.sin(p)
    const yw = y * cp + z * sp
    const zw = -y * sp + z * cp
    y = yw
    z = zw
  }

  return {
    side: wrap180(Math.atan2(x, z) * DEG + yawDeg),
    rise: Math.asin(clamp(y, -1, 1)) * DEG,
  }
}

/** Rotates head-space `(side, rise)` by the head's roll and pitch tilt back into level yaw-relative coordinates. */
function levelMatch(m: Match, pitchDeg: number, rollDeg: number): Match {
  if (Math.abs(pitchDeg) < 0.25 && Math.abs(rollDeg) < 0.25) return m
  return {
    ...m,
    lights: m.lights.map((l) => {
      const { side, rise } = toWorldAngles(l.side, l.rise, pitchDeg, rollDeg, 0)
      return { ...l, side, rise }
    }),
  }
}

/**
 * Reads lighting, catchlights, backdrop tone, and rear rim light for a single detected or
 * manually tapped face in `pixels`. Always returns a complete `FaceRead` with `edges`,
 * even when the head is turned past 70° (`tooTurned`) or no face lighting match succeeds.
 */
export async function readFace(pixels: ImageData, face: Found): Promise<FaceRead> {
  const tooTurned = Math.abs(face.yaw) > MAX_HEAD_YAW
  if (tooTurned) {
    return { face, match: null, edges: readEdges(pixels, face), tooTurned: true }
  }

  const [falls, light] = [measure(pixels, face), await loadHeadLight()]
  const skinFit = match(falls, light, null, face.yaw)
  if (!skinFit) {
    return { face, match: null, edges: readEdges(pixels, face), tooTurned: false }
  }

  // Inspect corneal catchlights guided by the head-space main light direction and re-score softness
  const main = skinFit.lights[0]
  const eyes = readEyes(pixels, face, { side: main.side, rise: main.rise })
  const fitted = eyes ? (match(falls, light, eyes, face.yaw) ?? skinFit) : skinFit
  const leveled = levelMatch(fitted, face.pitch, face.roll ?? 0)
  const edges = readEdges(pixels, face, leveled.lights[0]?.side)
  return { face, match: leveled, edges, tooTurned: false }
}

/**
 * Decodes pixels and finds all faces in `picture`, reading the largest face if any are found.
 * Returns `pixels` even when no face is found so callers can follow up with manual taps.
 */
export async function inspectPhoto(
  picture: ImageBitmap,
): Promise<{ pixels: ImageData; faces: Found[]; read: FaceRead | null }> {
  const pixels = pixelsOf(picture)
  const faces = await findFaces(picture)
  if (faces.length === 0) return { pixels, faces, read: null }
  const read = await readFace(pixels, faces[0])
  return { pixels, faces, read }
}

/**
 * Finds the largest face in `picture` and matches the lighting on it.
 * Returns `null` when no face is found, or `{ face, match: null }` when the head is turned
 * past 70° either way or no main light can be named.
 */
export async function readPhoto(picture: ImageBitmap): Promise<{ face: Found; match: Match | null } | null> {
  const faces = await findFaces(picture)
  if (faces.length === 0) return null
  const face = faces[0]
  if (Math.abs(face.yaw) > MAX_HEAD_YAW) return { face, match: null }
  const res = await readFace(pixelsOf(picture), face)
  return { face: res.face, match: res.match }
}
