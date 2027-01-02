/**
 * Lazy-loaded photo-reading pipeline. Bundles face finding, lighting matching, set building,
 * plain-English summaries, and 4-tap manual fallback behind a single dynamic `import()` boundary
 * so neither MediaPipe nor the precomputed head-lighting table enters the initial app bundle.
 */

import type { SetScene } from '../engine/scene.ts'
import { type PhotoSummary, describeReading } from './describe.ts'
import type { Found } from './face.ts'
import { type ManualTaps, foundFromTaps } from './manual.ts'
import { type FaceRead, inspectPhoto, readFace } from './read.ts'
import { setFrom } from './set.ts'

export type BuiltPhoto =
  | { kind: 'ready'; face: Found; scene: SetScene; summary: PhotoSummary }
  | { kind: 'too-turned'; face: Found }
  | { kind: 'no-match'; face: Found }

export interface InspectedPhoto {
  pixels: ImageData
  faces: Found[]
  result: BuiltPhoto | null
}

function finishFace(
  read: FaceRead,
  picture: { w: number; h: number },
  kit: Record<string, number>,
): BuiltPhoto {
  if (read.tooTurned) return { kind: 'too-turned', face: read.face }
  if (!read.match) return { kind: 'no-match', face: read.face }
  const scene = setFrom(read.match, read.face, picture, kit, read.edges)
  const summary = describeReading(read.match, read.edges, scene, kit, read.face)
  return { kind: 'ready', face: read.face, scene, summary }
}

/** Finds faces in `picture` and, if any are found, reads the largest face and builds a matching set. */
export async function runInspectPhoto(
  picture: ImageBitmap,
  kit: Record<string, number>,
): Promise<InspectedPhoto> {
  const { pixels, faces, read } = await inspectPhoto(picture)
  if (!read) return { pixels, faces, result: null }
  return {
    pixels,
    faces,
    result: finishFace(read, { w: pixels.width, h: pixels.height }, kit),
  }
}

/** Re-reads one already-detected face from cached `pixels` without re-running face finding. */
export async function runReadFace(
  pixels: ImageData,
  face: Found,
  kit: Record<string, number>,
): Promise<BuiltPhoto> {
  const read = await readFace(pixels, face)
  return finishFace(read, { w: pixels.width, h: pixels.height }, kit)
}

/** Builds a synthetic face from 4 manual taps (`leftEye`, `rightEye`, `noseTip`, `chin`) and reads its light. */
export async function runManualTaps(
  pixels: ImageData,
  taps: ManualTaps,
  kit: Record<string, number>,
): Promise<BuiltPhoto | null> {
  const face = foundFromTaps(taps, pixels.width, pixels.height)
  if (!face) return null
  return runReadFace(pixels, face, kit)
}
