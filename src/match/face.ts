/**
 * Finds faces, 478 landmarks and head turn in a picture, using MediaPipe's Face Landmarker
 * hosted from Catchlight's own origin. Kept separate so callers can load it lazily behind `import()`.
 */

import type { FaceLandmarker, FaceLandmarkerResult, Matrix, NormalizedLandmark } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import { DEG, RAD, wrap180, type Vec3 } from '../engine/vec.ts'
import modelAssetPath from './face_landmarker.task?url'

/** 478 points of 3 (x, y, z in picture pixels), head turn in Catchlight degrees, and tight face box. */
export interface Found {
  points: Float32Array
  yaw: number
  pitch: number
  /** Head roll in degrees: right-hand Z-axis (positive tilts top of head CCW / toward camera left). */
  roll?: number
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
const MIN_BOX_PX = 18
const MAX_BOX_ASPECT = 2.4
const MIN_CROP_PX = 32

let standardLoader: Promise<FaceLandmarker> | null = null
let lowConfLoader: Promise<FaceLandmarker> | null = null

async function createLandmarker(minConfidence: number): Promise<FaceLandmarker> {
  const { FaceLandmarker: FL } = await import('@mediapipe/tasks-vision')
  return FL.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    {
      baseOptions: { modelAssetPath, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 4,
      minFaceDetectionConfidence: minConfidence,
      minFacePresenceConfidence: minConfidence,
      outputFacialTransformationMatrixes: true,
      outputFaceBlendshapes: false,
    },
  )
}

function landmarker(): Promise<FaceLandmarker> {
  standardLoader ??= createLandmarker(0.35)
  standardLoader.catch(() => {
    standardLoader = null
  })
  return standardLoader
}

function lowConfLandmarker(): Promise<FaceLandmarker> {
  lowConfLoader ??= createLandmarker(0.25)
  lowConfLoader.catch(() => {
    lowConfLoader = null
  })
  return lowConfLoader
}

/**
 * Extracts Catchlight head `(yaw, pitch, roll)` (degrees) from MediaPipe's column-major 4x4
 * facial transformation matrix (`R = M_yaw(yaw) * M_pitch(pitch) * M_roll(roll)`).
 * - `yaw`: 0 faces the camera (+Z); positive turns the nose toward camera right (+X).
 * - `pitch`: positive tilts the face upward (+Y).
 * - `roll`: right-hand rotation around +Z (positive tilts top of head CCW / toward camera left),
 *   matching `toWorldAngles` un-roll in `read.ts`.
 *
 * When the input image was rotated CW by `rotDeg` on a 2D canvas (camera-space Z-rotation
 * `M_roll(-rotDeg)`), left-multiplying the 3x3 rotation block by `M_roll(+rotDeg)` recovers
 * the exact original-image `(yaw, pitch, roll)`.
 */
export function poseFromMatrix(
  m: Matrix | undefined,
  rotDeg = 0,
): { yaw: number; pitch: number; roll: number } {
  if (!m || m.data.length < 16) return { yaw: 0, pitch: 0, roll: wrap180(rotDeg) }
  const d = m.data
  // MediaPipe's MatrixData stores the 4x4 rigid transform in column-major order:
  // col 0 = (d[0], d[1], d[2]) is head +X, col 1 = (d[4], d[5], d[6]) is head +Y,
  // col 2 = (d[8], d[9], d[10]) is head +Z in camera space (+X right, +Y up, +Z toward camera).
  const cr = rotDeg === 0 ? 1 : Math.cos(rotDeg * RAD)
  const sr = rotDeg === 0 ? 0 : Math.sin(rotDeg * RAD)
  const fx = d[8] * cr - d[9] * sr
  const fy = d[8] * sr + d[9] * cr
  const fz = d[10]
  // For R = M_yaw(y) * M_pitch(p) * M_roll(r), row 1 is (cos(p)*sin(r), cos(p)*cos(r), sin(p)),
  // so atan2(R[1,0], R[1,1]) recovers roll exactly without yaw/pitch cross-coupling.
  const r10 = d[0] * sr + d[1] * cr
  const r11 = d[4] * sr + d[5] * cr
  const roll = Math.hypot(r10, r11) > 1e-4 ? Math.atan2(r10, r11) * DEG : 0
  return {
    yaw: Math.atan2(fx, fz) * DEG,
    pitch: Math.atan2(fy, Math.hypot(fx, fz)) * DEG,
    roll,
  }
}

/** Shadow-lifted LUT (`v^0.42`) used only as a fallback for MediaPipe face detection on very dark portraits. */
const LIFT_LUT = Uint8Array.from({ length: 256 }, (_, i) => Math.min(255, Math.round((i / 255) ** 0.42 * 255)))

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (w <= 0 || h <= 0) return null
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width: w, height: h })
  return null
}

/** Builds a shadow-lifted canvas copy of `picture` with identical pixel dimensions for fallback face detection. */
function shadowLifted(picture: ImageBitmap): HTMLCanvasElement | OffscreenCanvas | null {
  const { width: w, height: h } = picture
  const canvas = makeCanvas(w, h)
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

/** Crops `(sx, sy, sw, sh)` from `picture` into a canvas for multi-scale fallback detection. */
function cropCanvas(
  picture: ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
): HTMLCanvasElement | OffscreenCanvas | null {
  const canvas = makeCanvas(sw, sh)
  if (!canvas) return null
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) return null
  ctx.drawImage(picture, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas
}

/** Draws `picture` rotated CW by `rotDeg` onto a non-clipping bounding canvas for tilted-head fallback. */
function rotatedCanvas(
  picture: ImageBitmap,
  rotDeg: number,
): { canvas: HTMLCanvasElement | OffscreenCanvas; rw: number; rh: number; cos: number; sin: number } | null {
  const { width: w, height: h } = picture
  const rad = rotDeg * RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const rw = Math.ceil(w * Math.abs(cos) + h * Math.abs(sin))
  const rh = Math.ceil(w * Math.abs(sin) + h * Math.abs(cos))
  const canvas = makeCanvas(rw, rh)
  if (!canvas) return null
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) return null
  ctx.translate(rw / 2, rh / 2)
  ctx.rotate(rad)
  ctx.drawImage(picture, -w / 2, -h / 2)
  return { canvas, rw, rh, cos, sin }
}

async function detectCanvas(
  model: FaceLandmarker,
  canvas: HTMLCanvasElement | OffscreenCanvas,
): Promise<FaceLandmarkerResult> {
  const bmp = await createImageBitmap(canvas)
  try {
    return model.detect(bmp)
  } finally {
    bmp.close()
  }
}

/** Rejects tiny, extreme-aspect, or off-frame degenerate boxes. */
function isValidBox(box: [number, number, number, number], imgW: number, imgH: number): boolean {
  const [x, y, bw, bh] = box
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(bw) || !Number.isFinite(bh)) return false
  if (bw < MIN_BOX_PX || bh < MIN_BOX_PX) return false
  if (bw / bh > MAX_BOX_ASPECT || bh / bw > MAX_BOX_ASPECT) return false
  const ix0 = Math.max(0, x)
  const iy0 = Math.max(0, y)
  const ix1 = Math.min(imgW, x + bw)
  const iy1 = Math.min(imgH, y + bh)
  return ix1 - ix0 >= bw * 0.35 && iy1 - iy0 >= bh * 0.35
}

/** Converts a MediaPipe detection result into validated `Found` faces using `mapPoint` into full-image pixels. */
function extractFaces(
  result: FaceLandmarkerResult,
  mapPoint: (lm: NormalizedLandmark) => [number, number, number],
  imgW: number,
  imgH: number,
  rotDeg = 0,
): Found[] {
  const out: Found[] = []
  for (let i = 0; i < result.faceLandmarks.length; i++) {
    const landmarks = result.faceLandmarks[i]
    const points = new Float32Array(LANDMARKS * 3)
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    const count = Math.min(landmarks.length, LANDMARKS)
    for (let j = 0; j < count; j++) {
      const [px, py, pz] = mapPoint(landmarks[j])
      points[j * 3] = px
      points[j * 3 + 1] = py
      points[j * 3 + 2] = pz
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (py < minY) minY = py
      if (py > maxY) maxY = py
    }
    const box: [number, number, number, number] = [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)]
    if (!isValidBox(box, imgW, imgH)) continue
    const { yaw, pitch, roll } = poseFromMatrix(result.facialTransformationMatrixes[i], rotDeg)
    out.push({ points, yaw, pitch, roll, box })
  }
  return out
}

/**
 * Deduplicates overlapping detections (IoU > 0.35 or center distance < 0.4 * min(w, h)),
 * preferring cleaner upright poses (`|roll| < 45°`) and larger box area, then orders results
 * largest box area first.
 */
export function deduplicateFaces(candidates: Found[]): Found[] {
  if (candidates.length <= 1) return [...candidates]
  const ranked = [...candidates].sort((a, b) => {
    const aUpright = Math.abs(a.roll ?? 0) < 45 ? 0 : 1
    const bUpright = Math.abs(b.roll ?? 0) < 45 ? 0 : 1
    if (aUpright !== bUpright) return aUpright - bUpright
    return b.box[2] * b.box[3] - a.box[2] * a.box[3]
  })

  const kept: Found[] = []
  for (const cand of ranked) {
    const [ax, ay, aw, ah] = cand.box
    const acx = ax + aw * 0.5
    const acy = ay + ah * 0.5
    let dup = false
    for (const other of kept) {
      const [bx, by, bw, bh] = other.box
      const ix0 = Math.max(ax, bx)
      const iy0 = Math.max(ay, by)
      const ix1 = Math.min(ax + aw, bx + bw)
      const iy1 = Math.min(ay + ah, by + bh)
      const inter = ix1 > ix0 && iy1 > iy0 ? (ix1 - ix0) * (iy1 - iy0) : 0
      const union = aw * ah + bw * bh - inter
      const iou = union > 0 ? inter / union : 0
      const dist = Math.hypot(acx - (bx + bw * 0.5), acy - (by + bh * 0.5))
      const minDim = Math.min(aw, ah, bw, bh)
      if (iou > 0.35 || dist < 0.4 * minDim) {
        dup = true
        break
      }
    }
    if (!dup) kept.push(cand)
  }

  kept.sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])
  return kept
}

/**
 * Finds faces in `picture`, ordered largest box area first.
 * Runs fast single-pass detection on normal portraits, falling back sequentially to:
 * 2. Shadow-lifted full frame (`v^0.42`) for very dark/low-key portraits
 * 3. Multi-scale crop pyramid at lower confidence for small/full-body editorial faces
 * 4. Rotated frames (`+30°`, `-30°`) for steeply tilted/rolled heads
 */
export async function findFaces(picture: ImageBitmap): Promise<Found[]> {
  const w = picture.width
  const h = picture.height
  if (w <= 0 || h <= 0) return []

  const fullMap = (lm: NormalizedLandmark): [number, number, number] => [lm.x * w, lm.y * h, lm.z * w]

  // Pass 1: standard full-frame detection
  const model = await landmarker()
  let found = extractFaces(model.detect(picture), fullMap, w, h)
  if (found.length > 0) return deduplicateFaces(found)

  // Pass 2: shadow-lifted full-frame detection for very dark portraits
  const lifted = shadowLifted(picture)
  if (lifted) {
    found = extractFaces(await detectCanvas(model, lifted), fullMap, w, h)
    if (found.length > 0) return deduplicateFaces(found)
  }

  // Pass 3: multi-scale crop pyramid for full-body / small faces (standard confidence first to avoid false garment hits)
  const rawCrops: [sx: number, sy: number, sw: number, sh: number][] = [
    [0, 0, w, Math.round(h * 0.55)], // topHalf
    [Math.round(w * 0.2), 0, Math.round(w * 0.6), Math.round(h * 0.55)], // topCenter
    [0, 0, Math.round(w * 0.58), Math.round(h * 0.55)], // topLeft
    [Math.round(w * 0.42), 0, Math.round(w * 0.58), Math.round(h * 0.55)], // topRight
    [Math.round(w * 0.15), Math.round(h * 0.15), Math.round(w * 0.7), Math.round(h * 0.6)], // midCenter
  ]
  const runCrops = async (detector: FaceLandmarker): Promise<Found[]> => {
    const hitsAll: Found[] = []
    for (const [rawSx, rawSy, rawSw, rawSh] of rawCrops) {
      const sx = Math.max(0, Math.min(w - 1, rawSx))
      const sy = Math.max(0, Math.min(h - 1, rawSy))
      const sw = Math.min(rawSw, w - sx)
      const sh = Math.min(rawSh, h - sy)
      if (sw < MIN_CROP_PX || sh < MIN_CROP_PX) continue
      const crop = cropCanvas(picture, sx, sy, sw, sh)
      if (!crop) continue
      const res = await detectCanvas(detector, crop)
      if (!res.faceLandmarks.length) continue
      const hits = extractFaces(
        res,
        (lm) => [sx + lm.x * sw, sy + lm.y * sh, lm.z * sw],
        w,
        h,
      )
      hitsAll.push(...hits)
    }
    return hitsAll
  }
  let cropHits = await runCrops(model)
  if (cropHits.length > 0) return deduplicateFaces(cropHits)

  const lowModel = await lowConfLandmarker()
  cropHits = await runCrops(lowModel)
  if (cropHits.length > 0) return deduplicateFaces(cropHits)

  // Pass 4: rotated fallback (+30°, -30° CW on canvas) for steeply rolled heads
  const rotHits: Found[] = []
  for (const rotDeg of [30, -30] as const) {
    const rot = rotatedCanvas(picture, rotDeg)
    if (!rot) continue
    const res = await detectCanvas(lowModel, rot.canvas)
    if (!res.faceLandmarks.length) continue
    const { rw, rh, cos, sin } = rot
    const hits = extractFaces(
      res,
      (lm) => {
        // Inverse-rotate rotated-canvas pixel (rx, ry) back into original image pixel space
        const ux = lm.x * rw - rw / 2
        const uy = lm.y * rh - rh / 2
        return [w / 2 + ux * cos + uy * sin, h / 2 - ux * sin + uy * cos, lm.z * rw]
      },
      w,
      h,
      rotDeg,
    )
    rotHits.push(...hits)
  }
  return deduplicateFaces(rotHits)
}
