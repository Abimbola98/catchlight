/**
 * Finds faces, 478 landmarks and head turn in a picture, using MediaPipe's Face Landmarker
 * hosted from Catchlight's own origin. Kept separate so callers can load it lazily behind `import()`.
 */

import type { FaceLandmarker, Matrix } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import { DEG, type Vec3 } from '../engine/vec.ts'
import modelAssetPath from './face_landmarker.task?url'

/** 478 points of 3 (x, y, z in picture pixels), head turn in Catchlight degrees, and tight face box. */
export interface Found {
  points: Float32Array
  yaw: number
  pitch: number
  box: [x: number, y: number, w: number, h: number]
}

/** Which of the finder's points, and where it sits on the app's head, in head space (metres). */
export interface Spot {
  point: number
  at: Vec3
  n: Vec3
}

/** Stops below the brightest spot; `use` is 0 leave out, 1 measured, 2 black (so at least this far down). */
export interface Falls {
  stops: Float32Array
  use: Uint8Array
}

const LANDMARKS = 478

let loader: Promise<FaceLandmarker> | null = null

function landmarker(): Promise<FaceLandmarker> {
  loader ??= (async () => {
    const { FaceLandmarker: FL } = await import('@mediapipe/tasks-vision')
    return FL.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      {
        baseOptions: { modelAssetPath, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 4,
        outputFacialTransformationMatrixes: true,
        outputFaceBlendshapes: false,
      },
    )
  })()
  loader.catch(() => {
    loader = null
  })
  return loader
}

/**
 * Extracts Catchlight head yaw and pitch (degrees) from MediaPipe's 4x4 facial transformation matrix.
 * Catchlight: yaw 0 faces the camera (+Z), positive yaw turns the nose towards camera right (+X),
 * positive pitch tilts the face up (+Y).
 */
function poseFromMatrix(m: Matrix | undefined): { yaw: number; pitch: number } {
  if (!m || m.data.length < 16) return { yaw: 0, pitch: 0 }
  const d = m.data
  // MediaPipe's MatrixData stores the 4x4 rigid transform in column-major order:
  // column 2 = (d[8], d[9], d[10]) is the canonical +Z face-forward axis in camera space
  // (+X camera right, +Y up, +Z towards camera), matching Catchlight's yaw/pitch convention.
  const fx = d[8]
  const fy = d[9]
  const fz = d[10]
  return {
    yaw: Math.atan2(fx, fz) * DEG,
    pitch: Math.atan2(fy, Math.hypot(fx, fz)) * DEG,
  }
}

/** Shadow-lifted LUT (`v^0.42`) used only as a fallback for MediaPipe face detection on very dark portraits. */
const LIFT_LUT = Uint8Array.from({ length: 256 }, (_, i) => Math.min(255, Math.round((i / 255) ** 0.42 * 255)))

/** Builds a shadow-lifted canvas copy of `picture` with identical pixel dimensions for fallback face detection. */
function shadowLifted(picture: ImageBitmap): HTMLCanvasElement | OffscreenCanvas | null {
  const { width: w, height: h } = picture
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: w, height: h })
        : null
  if (!canvas) return null
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) return null
  ctx.drawImage(picture, 0, 0)
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    d[i] = LIFT_LUT[d[i]]
    d[i + 1] = LIFT_LUT[d[i + 1]]
    d[i + 2] = LIFT_LUT[d[i + 2]]
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

/** Finds up to 4 faces in `picture`, ordered largest box area first. */
export async function findFaces(picture: ImageBitmap): Promise<Found[]> {
  const w = picture.width
  const h = picture.height
  if (w <= 0 || h <= 0) return []
  const model = await landmarker()
  let result = model.detect(picture)
  if (!result.faceLandmarks.length) {
    const lifted = shadowLifted(picture)
    if (lifted) {
      const bmp = await createImageBitmap(lifted)
      try {
        result = model.detect(bmp)
      } finally {
        bmp.close()
      }
    }
  }
  if (!result.faceLandmarks.length) return []

  const found: Found[] = result.faceLandmarks.map((landmarks, i) => {
    const points = new Float32Array(LANDMARKS * 3)
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    const count = Math.min(landmarks.length, LANDMARKS)
    for (let j = 0; j < count; j++) {
      const lm = landmarks[j]
      const px = lm.x * w
      const py = lm.y * h
      const pz = lm.z * w
      points[j * 3] = px
      points[j * 3 + 1] = py
      points[j * 3 + 2] = pz
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (py < minY) minY = py
      if (py > maxY) maxY = py
    }
    const { yaw, pitch } = poseFromMatrix(result.facialTransformationMatrixes[i])
    return {
      points,
      yaw,
      pitch,
      box: [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)],
    }
  })

  found.sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])
  return found
}
