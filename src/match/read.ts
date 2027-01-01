/**
 * Reads the lighting on the main face in a photo, entirely on the device:
 * finds faces, guards against heads turned past 35°, measures bare-skin stops,
 * and matches them against Catchlight's precomputed head-lighting table.
 */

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
  return { face, match: match(falls, light) }
}
