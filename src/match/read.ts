/**
 * Reads the lighting on the main face in a photo, entirely on the device:
 * finds faces, guards against heads turned past 35°, measures bare-skin stops,
 * and matches them against Catchlight's precomputed head-lighting table.
 */

import { DEG, RAD, clamp } from '../engine/vec.ts'
import { readEyes } from './eyes.ts'
import { type Found, findFaces } from './face.ts'
import { type Match, match } from './fit.ts'
import { loadHeadLight } from './headLight.ts'
import { measure } from './measure.ts'

export type { Found, Match }

const MAX_HEAD_YAW = 35

/** Reads RGBA pixels from an `ImageBitmap`, preferring `OffscreenCanvas` with a 2D `<canvas>` fallback. */
function pixelsOf(picture: ImageBitmap): ImageData {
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

/** Rotates head-space `(side, rise)` by the head's pitch tilt back into level world coordinates (`meter.ts` convention). */
function unpitch(m: Match, pitchDeg: number): Match {
  if (Math.abs(pitchDeg) < 0.25) return m
  const p = pitchDeg * RAD
  const cp = Math.cos(p)
  const sp = Math.sin(p)
  return {
    ...m,
    lights: m.lights.map((l) => {
      const sr = l.side * RAD
      const rr = l.rise * RAD
      const cr = Math.cos(rr)
      const x = Math.sin(sr) * cr
      const y = Math.sin(rr)
      const z = Math.cos(sr) * cr
      const yw = y * cp + z * sp
      const zw = -y * sp + z * cp
      return {
        ...l,
        side: Math.atan2(x, zw) * DEG,
        rise: Math.asin(clamp(yw, -1, 1)) * DEG,
      }
    }),
  }
}

/**
 * Finds the largest face in `picture` and matches the lighting on it.
 * Returns `null` when no face is found, or `{ face, match: null }` when the head is turned
 * past 35° either way or no main light can be named.
 */
export async function readPhoto(picture: ImageBitmap): Promise<{ face: Found; match: Match | null } | null> {
  const faces = await findFaces(picture)
  if (faces.length === 0) return null
  const face = faces[0]
  if (Math.abs(face.yaw) > MAX_HEAD_YAW) return { face, match: null }

  const pixels = pixelsOf(picture)
  const [falls, light] = [measure(pixels, face), await loadHeadLight()]
  const skinFit = match(falls, light)
  if (!skinFit) return { face, match: null }

  // Inspect corneal catchlights guided by the head-space main light direction and re-score softness
  const main = skinFit.lights[0]
  const eyes = readEyes(pixels, face, { side: main.side, rise: main.rise })
  const fitted = eyes ? (match(falls, light, eyes) ?? skinFit) : skinFit
  return { face, match: unpitch(fitted, face.pitch) }
}
