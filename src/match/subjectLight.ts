/**
 * Pure photometric fallback for portraits where no frontal bare face is visible
 * (e.g. backlit silhouettes, faces hidden in deep shadow under a cap, or heavy occlusions
 * like large sunglasses and hoods). Operates on a downsampled linear-light buffer (<= 160 px
 * on the longest side) with zero ML dependencies and always reports honest uncertainty.
 */

import { clamp, wrap180 } from '../engine/vec.ts'
import {
  type BackdropTone,
  type EdgeReading,
  type LinearSample,
  backdropHex,
  detectContentRect,
  detectGelFromSamples,
} from './edges.ts'
import type { Found } from './face.ts'
import type { Match, Sure } from './fit.ts'

export interface SubjectReading {
  mode: 'silhouette' | 'shading'
  match: Match
  edges: EdgeReading
  framing: { box: [number, number, number, number]; yaw: number; pitch: number }
  note: string
}

/** Exact IEC 61966-2-1 sRGB byte -> linear light lookup table. */
const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

const LUM_FLOOR = SRGB[2]
const LOG_BIAS = 0.004
const MAX_SIDE = 160
const MIN_BG_SAMPLES = 16

function lumRgb(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const pos = clamp(q, 0, 1) * (sorted.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.min(sorted.length - 1, lo + 1)
  const t = pos - lo
  return sorted[lo] * (1 - t) + sorted[hi] * t
}

interface Downsampled {
  sw: number
  sh: number
  scaleX: number
  scaleY: number
  x0: number
  y0: number
  r: Float32Array
  g: Float32Array
  b: Float32Array
  lum: Float32Array
  valid: Uint8Array
}

/** Downsamples `pixels` inside `[x0, x1) × [y0, y1)` into linear RGB at <= 160 px longest side. */
function downsampleRect(pixels: ImageData, x0: number, y0: number, x1: number, y1: number): Downsampled {
  const cw = x1 - x0
  const ch = y1 - y0
  const scale = Math.min(1, MAX_SIDE / Math.max(cw, ch))
  const sw = Math.max(16, Math.round(cw * scale))
  const sh = Math.max(16, Math.round(ch * scale))
  const scaleX = cw / sw
  const scaleY = ch / sh
  const { width, data } = pixels

  const n = sw * sh
  const r = new Float32Array(n)
  const g = new Float32Array(n)
  const b = new Float32Array(n)
  const lum = new Float32Array(n)
  const valid = new Uint8Array(n)
  const twoTap = scale < 0.75

  for (let sy = 0; sy < sh; sy++) {
    const oy0 = y0 + sy * scaleY
    for (let sx = 0; sx < sw; sx++) {
      const ox0 = x0 + sx * scaleX
      const p = sy * sw + sx
      if (!twoTap) {
        const px = Math.min(x1 - 1, Math.floor(ox0 + scaleX * 0.5))
        const py = Math.min(y1 - 1, Math.floor(oy0 + scaleY * 0.5))
        const o = (py * width + px) * 4
        if (data[o + 3] < 128) continue
        const lr = SRGB[data[o]]
        const lg = SRGB[data[o + 1]]
        const lb = SRGB[data[o + 2]]
        r[p] = lr
        g[p] = lg
        b[p] = lb
        lum[p] = lumRgb(lr, lg, lb)
        valid[p] = 1
      } else {
        let sr = 0
        let sg = 0
        let sb = 0
        let cnt = 0
        for (const ty of [0.25, 0.75]) {
          const py = Math.min(y1 - 1, Math.floor(oy0 + scaleY * ty))
          for (const tx of [0.25, 0.75]) {
            const px = Math.min(x1 - 1, Math.floor(ox0 + scaleX * tx))
            const o = (py * width + px) * 4
            if (data[o + 3] < 128) continue
            sr += SRGB[data[o]]
            sg += SRGB[data[o + 1]]
            sb += SRGB[data[o + 2]]
            cnt++
          }
        }
        if (cnt === 0) continue
        const lr = sr / cnt
        const lg = sg / cnt
        const lb = sb / cnt
        r[p] = lr
        g[p] = lg
        b[p] = lb
        lum[p] = lumRgb(lr, lg, lb)
        valid[p] = 1
      }
    }
  }

  return { sw, sh, scaleX, scaleY, x0, y0, r, g, b, lum, valid }
}

interface BackdropEstimate {
  r: number
  g: number
  b: number
  lum: number
  cr: number
  cg: number
  cb: number
  sum: number
  log2Iqr: number
  chromIqr: number
  count: number
  sure: Sure
  samples: LinearSample[]
}

/** Estimates perimeter backdrop RGB, luminance, and uniformity while skipping bottom corner badges & mid-edge arrows. */
function estimateBackdrop(ds: Downsampled, faceBox?: [number, number, number, number]): BackdropEstimate {
  const { sw, sh, r, g, b, lum, valid } = ds
  const topBand = Math.max(2, Math.round(sh * 0.12))
  const sideBand = Math.max(2, Math.round(sw * 0.12))
  const sideMaxY = Math.floor(sh * 0.88)
  const midY0 = sh * 0.4
  const midY1 = sh * 0.6
  const arrowLeftX = sw * 0.08
  const arrowRightX = sw * 0.92
  const cornerLeftX = sw * 0.2
  const cornerRightX = sw * 0.8
  const bottomCornerY = sh * 0.88

  let fLeft = Infinity
  let fRight = -Infinity
  let fTop = Infinity
  let fBot = -Infinity
  if (faceBox) {
    const [bx, by, bw, bh] = faceBox
    const cx = bx + bw * 0.5
    fLeft = cx - bw * 0.85
    fRight = cx + bw * 0.85
    fTop = by - bh * 0.45
    fBot = by + bh * 1.65
  }

  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  const lums: number[] = []
  const log2s: number[] = []
  const crs: number[] = []
  const cgs: number[] = []
  const cbs: number[] = []
  const samples: LinearSample[] = []

  for (let y = 0; y < sh; y++) {
    const inTop = y < topBand
    if (!inTop && y >= sideMaxY) continue
    const inArrowY = y >= midY0 && y <= midY1
    const inBottom = y >= bottomCornerY
    for (let x = 0; x < sw; x++) {
      const inSide = x < sideBand || x >= sw - sideBand
      if (!inTop && !inSide) continue
      // Skip bottom 12% corners and mid-edge carousel chevrons
      if (inBottom && (x < cornerLeftX || x >= cornerRightX)) continue
      if (inArrowY && (x < arrowLeftX || x >= arrowRightX)) continue
      if (faceBox && x >= fLeft && x <= fRight && y >= fTop && y <= fBot) continue

      const p = y * sw + x
      if (!valid[p]) continue
      const lr = r[p]
      const lg = g[p]
      const lb = b[p]
      const ly = lum[p]
      rs.push(lr)
      gs.push(lg)
      bs.push(lb)
      lums.push(ly)
      log2s.push(Math.log2(Math.max(ly, LUM_FLOOR)))
      const sum = lr + lg + lb
      if (sum > 1e-6) {
        crs.push(lr / sum)
        cgs.push(lg / sum)
        cbs.push(lb / sum)
      }
      if (Math.max(lr, lg, lb) >= 0.02 && !(lr >= 0.97 && lg >= 0.97 && lb >= 0.97)) {
        samples.push({ r: lr, g: lg, b: lb, lum: ly })
      }
    }
  }

  if (lums.length < MIN_BG_SAMPLES) {
    return {
      r: 0.18,
      g: 0.18,
      b: 0.18,
      lum: 0.18,
      cr: 1 / 3,
      cg: 1 / 3,
      cb: 1 / 3,
      sum: 0.54,
      log2Iqr: 4,
      chromIqr: 1,
      count: lums.length,
      sure: 'can’t tell',
      samples,
    }
  }

  rs.sort((a, b) => a - b)
  gs.sort((a, b) => a - b)
  bs.sort((a, b) => a - b)
  lums.sort((a, b) => a - b)
  log2s.sort((a, b) => a - b)

  const bgR = quantile(rs, 0.5)
  const bgG = quantile(gs, 0.5)
  const bgB = quantile(bs, 0.5)
  const bgLum = quantile(lums, 0.5)
  const log2Iqr = quantile(log2s, 0.75) - quantile(log2s, 0.25)

  let chromIqr = 0
  if (bgLum >= 0.03 && crs.length >= MIN_BG_SAMPLES) {
    crs.sort((a, b) => a - b)
    cgs.sort((a, b) => a - b)
    cbs.sort((a, b) => a - b)
    chromIqr = Math.max(
      quantile(crs, 0.75) - quantile(crs, 0.25),
      quantile(cgs, 0.75) - quantile(cgs, 0.25),
      quantile(cbs, 0.75) - quantile(cbs, 0.25),
    )
  }

  const sum = bgR + bgG + bgB
  const sure: Sure =
    log2Iqr > 1.8 || chromIqr > 0.15
      ? 'can’t tell'
      : log2Iqr > 0.9 || chromIqr > 0.07 || lums.length < 40
        ? 'fairly sure'
        : 'sure'

  return {
    r: bgR,
    g: bgG,
    b: bgB,
    lum: bgLum,
    cr: sum > 1e-6 ? bgR / sum : 1 / 3,
    cg: sum > 1e-6 ? bgG / sum : 1 / 3,
    cb: sum > 1e-6 ? bgB / sum : 1 / 3,
    sum,
    log2Iqr,
    chromIqr,
    count: lums.length,
    sure,
    samples,
  }
}

/** Rejects blank images and smooth featureless gradients (horizontal, vertical, or radial) with no subject boundaries. */
function hasLocalizedSubjectEdges(ds: Downsampled): boolean {
  const { sw, sh, r, g, b, lum, valid } = ds
  let strongEdges = 0
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const p = y * sw + x
      if (!valid[p]) continue
      const pL = p - 1
      const pR = p + 1
      const pU = p - sw
      const pD = p + sw
      if (!valid[pL] || !valid[pR] || !valid[pU] || !valid[pD]) continue

      const dxLog = Math.abs(Math.log2((lum[pR] + LOG_BIAS) / (lum[pL] + LOG_BIAS)))
      const dyLog = Math.abs(Math.log2((lum[pD] + LOG_BIAS) / (lum[pU] + LOG_BIAS)))
      if (dxLog >= 0.28 || dyLog >= 0.28) {
        strongEdges++
        if (strongEdges >= 12) return true
        continue
      }

      const sumL = r[pL] + g[pL] + b[pL]
      const sumR = r[pR] + g[pR] + b[pR]
      if (sumL > 0.02 && sumR > 0.02) {
        const dcX = Math.hypot(r[pR] / sumR - r[pL] / sumL, g[pR] / sumR - g[pL] / sumL, b[pR] / sumR - b[pL] / sumL)
        if (dcX >= 0.07) {
          strongEdges++
          if (strongEdges >= 12) return true
          continue
        }
      }
      const sumU = r[pU] + g[pU] + b[pU]
      const sumD = r[pD] + g[pD] + b[pD]
      if (sumU > 0.02 && sumD > 0.02) {
        const dcY = Math.hypot(r[pD] / sumD - r[pU] / sumU, g[pD] / sumD - g[pU] / sumU, b[pD] / sumD - b[pU] / sumU)
        if (dcY >= 0.07) {
          strongEdges++
          if (strongEdges >= 12) return true
        }
      }
    }
  }
  return false
}

/** Segments foreground pixels differing clearly from the backdrop, removing UI specks via 3×3 opening + components. */
function segmentForeground(ds: Downsampled, bg: BackdropEstimate): { mask: Uint8Array; count: number } {
  const { sw, sh, r, g, b, lum, valid } = ds
  const n = sw * sh
  const raw = new Uint8Array(n)
  const bgLumB = bg.lum + LOG_BIAS
  const checkBgChrom = bg.sum > 0.015

  const bottomCornerY = sh * 0.88
  const cornerLeftX = sw * 0.14
  const cornerRightX = sw * 0.86
  const arrowY0 = sh * 0.42
  const arrowY1 = sh * 0.58
  const arrowLeftX = sw * 0.05
  const arrowRightX = sw * 0.95

  for (let y = 0; y < sh; y++) {
    const inBot = y >= bottomCornerY
    const inArrow = y >= arrowY0 && y <= arrowY1
    for (let x = 0; x < sw; x++) {
      const p = y * sw + x
      if (!valid[p]) continue
      if (inBot && (x < cornerLeftX || x >= cornerRightX)) continue
      if (inArrow && (x < arrowLeftX || x >= arrowRightX)) continue

      const dLog = Math.abs(Math.log2((lum[p] + LOG_BIAS) / bgLumB))
      let hit = dLog > 0.65
      if (!hit && checkBgChrom) {
        const sum = r[p] + g[p] + b[p]
        if (sum > 0.015) {
          const dChrom = Math.hypot(r[p] / sum - bg.cr, g[p] / sum - bg.cg, b[p] / sum - bg.cb)
          if (dChrom > 0.09) hit = true
        }
      }
      if (hit) raw[p] = 1
    }
  }

  // 3x3 morphological opening (geodesic: preserves exact silhouette boundary while erasing isolated UI specks)
  const eroded = new Uint8Array(n)
  for (let y = 0; y < sh; y++) {
    const yLo = Math.max(0, y - 1)
    const yHi = Math.min(sh - 1, y + 1)
    for (let x = 0; x < sw; x++) {
      const p = y * sw + x
      if (!raw[p]) continue
      const xLo = Math.max(0, x - 1)
      const xHi = Math.min(sw - 1, x + 1)
      let hits = 0
      let total = 0
      for (let yy = yLo; yy <= yHi; yy++) {
        const row = yy * sw
        for (let xx = xLo; xx <= xHi; xx++) {
          total++
          hits += raw[row + xx]
        }
      }
      if (hits >= Math.ceil(total * 0.78)) eroded[p] = 1
    }
  }

  const opened = new Uint8Array(n)
  for (let y = 0; y < sh; y++) {
    const yLo = Math.max(0, y - 1)
    const yHi = Math.min(sh - 1, y + 1)
    for (let x = 0; x < sw; x++) {
      const p = y * sw + x
      if (!raw[p]) continue
      const xLo = Math.max(0, x - 1)
      const xHi = Math.min(sw - 1, x + 1)
      let keep = 0
      for (let yy = yLo; yy <= yHi && !keep; yy++) {
        const row = yy * sw
        for (let xx = xLo; xx <= xHi; xx++) {
          if (eroded[row + xx]) {
            keep = 1
            break
          }
        }
      }
      opened[p] = keep
    }
  }

  // Connected-component cleanup: drop disconnected UI badges/pagination dots smaller than 15% of main subject
  const labels = new Int32Array(n)
  const queue = new Int32Array(n)
  const compSizes: number[] = [0]
  let nextLabel = 1
  let largest = 0

  for (let i = 0; i < n; i++) {
    if (!opened[i] || labels[i]) continue
    const label = nextLabel++
    let head = 0
    let tail = 0
    queue[tail++] = i
    labels[i] = label
    while (head < tail) {
      const cur = queue[head++]
      const cx = cur % sw
      const cy = (cur - cx) / sw
      if (cx > 0 && opened[cur - 1] && !labels[cur - 1]) {
        labels[cur - 1] = label
        queue[tail++] = cur - 1
      }
      if (cx + 1 < sw && opened[cur + 1] && !labels[cur + 1]) {
        labels[cur + 1] = label
        queue[tail++] = cur + 1
      }
      if (cy > 0 && opened[cur - sw] && !labels[cur - sw]) {
        labels[cur - sw] = label
        queue[tail++] = cur - sw
      }
      if (cy + 1 < sh && opened[cur + sw] && !labels[cur + sw]) {
        labels[cur + sw] = label
        queue[tail++] = cur + sw
      }
    }
    compSizes.push(tail)
    if (tail > largest) largest = tail
  }

  const minKeep = Math.max(12, Math.floor(largest * 0.15))
  const mask = new Uint8Array(n)
  let count = 0
  for (let i = 0; i < n; i++) {
    const lbl = labels[i]
    if (lbl > 0 && compSizes[lbl] >= minKeep) {
      mask[i] = 1
      count++
    }
  }

  return { mask, count }
}

interface MaskBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
  w: number
  h: number
}

function maskBounds(mask: Uint8Array, sw: number, sh: number): MaskBounds {
  let minX = sw
  let maxX = -1
  let minY = sh
  let maxY = -1
  for (let y = 0; y < sh; y++) {
    const row = y * sw
    for (let x = 0; x < sw; x++) {
      if (!mask[row + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    w: Math.max(1, maxX - minX + 1),
    h: Math.max(1, maxY - minY + 1),
  }
}

/** Estimates a plausible head/face bounding box in original image coordinates from a full/partial figure mask. */
function estimateHeadBox(
  ds: Downsampled,
  mask: Uint8Array,
  bounds: MaskBounds,
  picW: number,
  picH: number,
): [number, number, number, number] {
  const { sw, scaleX, scaleY, x0, y0 } = ds
  const origW = bounds.w * scaleX
  const origH = bounds.h * scaleY
  const origMinY = y0 + bounds.minY * scaleY
  const aspect = origH / Math.max(1, origW)

  // Scale face box proportionally to figure height/aspect: ~18–20% for full-body, larger for half/chest crops
  const frac = aspect >= 2.1 ? 0.18 : aspect >= 1.5 ? 0.22 : aspect >= 1.15 ? 0.28 : 0.36
  const headH = clamp(origH * frac, Math.min(origW * 0.45, picH * 0.45), picH * 0.55)
  const headW = clamp(headH * 0.82, 16, picW * 0.65)

  // Center horizontally on the upper 24% of the foreground mask so extended arms/legs don't skew the head center
  const upperMaxY = Math.min(bounds.maxY, Math.round(bounds.minY + bounds.h * 0.24))
  let sumX = 0
  let cnt = 0
  for (let y = bounds.minY; y <= upperMaxY; y++) {
    const row = y * sw
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      if (!mask[row + x]) continue
      sumX += x
      cnt++
    }
  }
  const headCx =
    cnt > 0
      ? x0 + (sumX / cnt) * scaleX
      : x0 + (bounds.minX + bounds.maxX) * 0.5 * scaleX

  const boxX = clamp(headCx - headW * 0.5, 0, Math.max(0, picW - headW))
  const boxY = clamp(origMinY + headH * 0.12, 0, Math.max(0, picH - headH))
  return [boxX, boxY, headW, headH]
}

/** Estimates profile facing yaw (+70 right, -70 left, or 0 symmetric) from head-to-neck asymmetry in upper 30%. */
function estimateProfileYaw(mask: Uint8Array, sw: number, bounds: MaskBounds): number {
  const { minX, maxX, minY, maxY, h } = bounds
  const upperEnd = Math.min(maxY, Math.round(minY + h * 0.3))
  const crownEnd = Math.min(upperEnd, Math.round(minY + h * 0.11))
  const noseStart = Math.min(upperEnd, Math.round(minY + h * 0.11))
  const noseEnd = Math.min(upperEnd, Math.round(minY + h * 0.25))
  const neckStart = Math.min(maxY, Math.round(minY + h * 0.26))
  const neckEnd = Math.min(maxY, Math.round(minY + h * 0.42))

  const bandStats = (yA: number, yB: number) => {
    let sx = 0
    let cnt = 0
    let minBX = maxX
    let maxBX = minX
    for (let y = yA; y <= yB; y++) {
      const row = y * sw
      for (let x = minX; x <= maxX; x++) {
        if (!mask[row + x]) continue
        sx += x
        cnt++
        if (x < minBX) minBX = x
        if (x > maxBX) maxBX = x
      }
    }
    return { cx: cnt > 0 ? sx / cnt : (minX + maxX) * 0.5, minX: minBX, maxX: maxBX, cnt }
  }

  const crown = bandStats(minY, crownEnd)
  const nose = bandStats(noseStart, noseEnd)
  const neck = bandStats(neckStart, neckEnd)
  if (crown.cnt < 4 || nose.cnt < 6 || neck.cnt < 6) return 0

  const headW = Math.max(4, nose.maxX - nose.minX + 1)
  const rightReach = nose.maxX - crown.cx
  const leftReach = crown.cx - nose.minX
  const reachAsym = (rightReach - leftReach) / headW
  const centerShift = (nose.cx - neck.cx) / headW
  const score = reachAsym * 0.65 + centerShift * 0.85

  if (score > 0.14) return 70
  if (score < -0.14) return -70
  return 0
}

/** Collects interior foreground luminances (eroding 2 px, or 1 px for small figures, so rim edges are excluded). */
function interiorLuminances(ds: Downsampled, mask: Uint8Array, bounds: MaskBounds): number[] {
  const { sw, sh, lum } = ds
  const tryRadius = (rad: number): number[] => {
    const out: number[] = []
    for (let y = Math.max(rad, bounds.minY); y <= Math.min(sh - 1 - rad, bounds.maxY); y++) {
      for (let x = Math.max(rad, bounds.minX); x <= Math.min(sw - 1 - rad, bounds.maxX); x++) {
        const p = y * sw + x
        if (!mask[p]) continue
        if (mask[p - rad] && mask[p + rad] && mask[p - rad * sw] && mask[p + rad * sw]) {
          out.push(lum[p])
        }
      }
    }
    return out
  }

  let lums = bounds.w >= 12 && bounds.h >= 12 ? tryRadius(2) : []
  if (lums.length < 12) lums = tryRadius(1)
  if (lums.length === 0) {
    for (let y = bounds.minY; y <= bounds.maxY; y++) {
      const row = y * sw
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        if (mask[row + x]) lums.push(lum[row + x])
      }
    }
  }
  lums.sort((a, b) => a - b)
  return lums
}

/**
 * Pure photometric light reader for portraits with no detectable frontal face or heavily
 * occluded faces. Returns a backlit `silhouette` or directional `shading` reading, or `null`
 * on blank, featureless, or flat-lit images so manual 4-tap fallback can still run.
 */
export function readSubjectLight(pixels: ImageData, faceHint?: Found | null): SubjectReading | null {
  const { width, height, data } = pixels
  if (width < 16 || height < 16 || data.length < width * height * 4) return null

  const rect = detectContentRect(pixels)
  const cw = rect.x1 - rect.x0
  const ch = rect.y1 - rect.y0
  if (cw < 16 || ch < 16) return null

  const ds = downsampleRect(pixels, rect.x0, rect.y0, rect.x1, rect.y1)
  const { sw, sh, r, g, b, lum, valid } = ds

  let hintBoxDs: [number, number, number, number] | undefined
  if (
    faceHint &&
    Number.isFinite(faceHint.box[0]) &&
    Number.isFinite(faceHint.box[1]) &&
    Number.isFinite(faceHint.box[2]) &&
    Number.isFinite(faceHint.box[3]) &&
    faceHint.box[2] >= 8 &&
    faceHint.box[3] >= 8
  ) {
    hintBoxDs = [
      (faceHint.box[0] - rect.x0) / ds.scaleX,
      (faceHint.box[1] - rect.y0) / ds.scaleY,
      faceHint.box[2] / ds.scaleX,
      faceHint.box[3] / ds.scaleY,
    ]
  }

  const bg = estimateBackdrop(ds, hintBoxDs)
  const { mask: fgMask, count: fgCount } = segmentForeground(ds, bg)
  const fgFrac = fgCount / (sw * sh)

  // Reject blank frames, smooth featureless gradients, and full-frame blobs when no face hint is given
  if (!hintBoxDs) {
    if (fgFrac < 0.03 || fgFrac > 0.96) return null
    if (!hasLocalizedSubjectEdges(ds)) return null
  }

  // Mode A: Backlit Silhouette (uniform bright backdrop + dark interior subject silhouette)
  if (!hintBoxDs && bg.lum >= 0.07 && bg.log2Iqr <= 1.2) {
    const bounds = maskBounds(fgMask, sw, sh)
    const intLums = interiorLuminances(ds, fgMask, bounds)
    if (intLums.length >= 12) {
      const fgIntMed = quantile(intLums, 0.5)
      const fgIntP90 = quantile(intLums, 0.9)
      if (fgIntMed <= bg.lum * 0.25 && fgIntP90 <= bg.lum * 0.65) {
        // Measure bright rim glow on left vs right edge of the foreground mask:
        // checks both (a) bright rim peaks exceeding the local backdrop right outside the silhouette edge,
        // and (b) interior rim wrap 1–2 px inside the silhouette (skipping the 1px subpixel-aliased boundary).
        let inspectedRows = 0
        let leftHits = 0
        let rightHits = 0
        let leftScoreSum = 0
        let rightScoreSum = 0
        const rimSamples: LinearSample[] = []

        for (let y = bounds.minY; y <= bounds.maxY; y++) {
          const row = y * sw
          let xL = -1
          let xR = -1
          for (let x = bounds.minX; x <= bounds.maxX; x++) {
            if (fgMask[row + x]) {
              if (xL < 0) xL = x
              xR = x
            }
          }
          if (xL < 0 || xR - xL < 8) continue
          inspectedRows++

          // Local backdrop luminance 5–8 px outside each edge
          const outerBg = (startX: number, endX: number): number => {
            let s = 0
            let c = 0
            for (let x = Math.max(0, startX); x <= Math.min(sw - 1, endX); x++) {
              if (valid[row + x] && !fgMask[row + x]) {
                s += lum[row + x]
                c++
              }
            }
            return c > 0 ? s / c : bg.lum
          }
          const leftBg = outerBg(xL - 8, xL - 5)
          const rightBg = outerBg(xR + 5, xR + 8)

          // Exterior-boundary rim peak (brighter than local backdrop, e.g. glowing rim matching backdrop hue)
          let leftPeak = 0
          let leftPeakX = xL
          for (let x = Math.max(0, xL - 3); x <= Math.min(xR, xL + 1); x++) {
            if (lum[row + x] > leftPeak) {
              leftPeak = lum[row + x]
              leftPeakX = x
            }
          }
          let rightPeak = 0
          let rightPeakX = xR
          for (let x = Math.max(xL, xR - 1); x <= Math.min(sw - 1, xR + 3); x++) {
            if (lum[row + x] > rightPeak) {
              rightPeak = lum[row + x]
              rightPeakX = x
            }
          }

          // Interior rim wrap (1–2 px inside silhouette vs deep interior 4 px inside; avoids 1px downsampling blur)
          const leftWrap = Math.max(lum[row + Math.min(xL + 1, xR)], lum[row + Math.min(xL + 2, xR)])
          const rightWrap = Math.max(lum[row + Math.max(xR - 1, xL)], lum[row + Math.max(xR - 2, xL)])
          const leftIn = lum[row + Math.min(xL + 4, xR)]
          const rightIn = lum[row + Math.max(xR - 4, xL)]

          const leftBrightOut = leftPeak >= Math.max(0.04, leftBg * 1.07)
          const rightBrightOut = rightPeak >= Math.max(0.04, rightBg * 1.07)
          const leftBrightIn = leftWrap >= Math.max(0.03, leftIn * 2.2) && leftWrap < leftBg * 0.9
          const rightBrightIn = rightWrap >= Math.max(0.03, rightIn * 2.2) && rightWrap < rightBg * 0.9

          if (leftBrightOut || leftBrightIn) {
            leftHits++
            const p = row + (leftBrightOut ? leftPeakX : Math.min(xL + 1, xR))
            if (Math.max(r[p], g[p], b[p]) >= 0.02) rimSamples.push({ r: r[p], g: g[p], b: b[p], lum: lum[p] })
          }
          if (rightBrightOut || rightBrightIn) {
            rightHits++
            const p = row + (rightBrightOut ? rightPeakX : Math.max(xR - 1, xL))
            if (Math.max(r[p], g[p], b[p]) >= 0.02) rimSamples.push({ r: r[p], g: g[p], b: b[p], lum: lum[p] })
          }
          leftScoreSum += Math.max(0, leftPeak - leftBg) + Math.max(0, leftWrap - leftIn)
          rightScoreSum += Math.max(0, rightPeak - rightBg) + Math.max(0, rightWrap - rightIn)
        }

        const leftCov = inspectedRows > 0 ? leftHits / inspectedRows : 0
        const rightCov = inspectedRows > 0 ? rightHits / inspectedRows : 0
        const rimFound = Math.max(leftCov, rightCov) >= 0.14
        const yaw = estimateProfileYaw(fgMask, sw, bounds)
        const rimSide =
          leftCov > rightCov + 0.05
            ? -140
            : rightCov > leftCov + 0.05
              ? 140
              : rightScoreSum > leftScoreSum + 1e-4
                ? 140
                : leftScoreSum > rightScoreSum + 1e-4
                  ? -140
                  : yaw < 0
                    ? -140
                    : 140
        const rimStrength = clamp(Math.max(leftCov, rightCov) * 1.4, 0, 1)
        const stopsFromFace = Math.log2(Math.max(bg.lum, LUM_FLOOR) / Math.max(fgIntMed, LUM_FLOOR))
        const bgTone: BackdropTone =
          stopsFromFace <= -1.5 || bg.lum < 0.04
            ? 'dark'
            : stopsFromFace >= 0.4 || bg.lum > 0.45
              ? 'light'
              : 'mid'
        const bgSure: Sure = bg.sure === 'sure' ? 'fairly sure' : bg.sure
        const bgColor = bg.sure === 'can’t tell' ? null : backdropHex(bg.r, bg.g, bg.b, bg.lum)

        const gelPool = rimSamples.length >= 12 ? [...bg.samples, ...rimSamples] : bg.samples
        const rawGel = detectGelFromSamples(gelPool)
        const gel = rawGel ? { ...rawGel, sure: 'fairly sure' as const } : null

        const match: Match = {
          lights: [{ side: rimSide, rise: 20, size: 20, share: 1 }],
          even: 0.01,
          contrast: 1,
          depth: 6,
          sure: {
            side: rimFound ? 'fairly sure' : 'can’t tell',
            rise: 'can’t tell',
            size: 'can’t tell',
            depth: 'fairly sure',
          },
        }
        const edges: EdgeReading = {
          backdrop: {
            tone: bgTone,
            color: bgColor,
            stopsFromFace,
            sure: bgSure,
          },
          rim: {
            found: rimFound,
            side: rimFound ? rimSide : null,
            rise: rimFound ? 20 : null,
            strength: Math.round(rimStrength * 1000) / 1000,
            sure: rimFound ? 'fairly sure' : 'can’t tell',
          },
          gel,
        }

        return {
          mode: 'silhouette',
          match,
          edges,
          framing: { box: estimateHeadBox(ds, fgMask, bounds, width, height), yaw, pitch: 0 },
          note: 'No clear face was visible, so the setup was read from the backlit silhouette and backdrop.',
        }
      }
    }
  }

  // Mode B: Directional Subject Shading (body/cap highlights or occluded face window)
  const analysisMask = new Uint8Array(sw * sh)
  let cx: number
  let cy: number
  let rx: number
  let ry: number
  let bounds: MaskBounds

  if (hintBoxDs) {
    const [fbx, fby, fbw, fbh] = hintBoxDs
    cx = fbx + fbw * 0.5
    cy = fby + fbh * 0.5
    rx = Math.max(2, fbw * 0.65)
    ry = Math.max(2, fbh * 0.65)
    const wx0 = clamp(Math.floor(fbx - 0.55 * fbw), 0, sw - 1)
    const wx1 = clamp(Math.ceil(fbx + 1.55 * fbw), 1, sw)
    const wy0 = clamp(Math.floor(fby - 0.35 * fbh), 0, sh - 1)
    const wy1 = clamp(Math.ceil(fby + 1.75 * fbh), 1, sh)
    const erx = Math.max(2, fbw * 0.6)
    const ery = Math.max(2, fbh * 0.6)

    for (let y = wy0; y < wy1; y++) {
      const ny = (y - cy) / ery
      const row = y * sw
      for (let x = wx0; x < wx1; x++) {
        const p = row + x
        if (!valid[p]) continue
        const nx = (x - cx) / erx
        if (nx * nx + ny * ny <= 1 || fgMask[p]) analysisMask[p] = 1
      }
    }
    bounds = { minX: wx0, maxX: wx1 - 1, minY: wy0, maxY: wy1 - 1, w: Math.max(1, wx1 - wx0), h: Math.max(1, wy1 - wy0) }
  } else {
    analysisMask.set(fgMask)
    bounds = maskBounds(fgMask, sw, sh)
    cx = (bounds.minX + bounds.maxX) * 0.5
    cy = (bounds.minY + bounds.maxY) * 0.5
    rx = Math.max(2, bounds.w * 0.5)
    ry = Math.max(2, bounds.h * 0.5)
  }

  const fgLums: number[] = []
  const pxIdx: number[] = []
  for (let y = bounds.minY; y <= bounds.maxY; y++) {
    const row = y * sw
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      const p = row + x
      if (!analysisMask[p]) continue
      fgLums.push(lum[p])
      pxIdx.push(p)
    }
  }
  if (fgLums.length < 20) return null

  const sortedLums = [...fgLums].sort((a, b) => a - b)
  const p25 = quantile(sortedLums, 0.25)
  const p50 = quantile(sortedLums, 0.5)
  const p88 = quantile(sortedLums, 0.88)

  let hiLumSum = 0
  let hiWeightSum = 0
  let hxSum = 0
  let hySum = 0
  let hiCount = 0

  for (let i = 0; i < pxIdx.length; i++) {
    const p = pxIdx[i]
    const ly = lum[p]
    if (ly < p88) continue
    const x = p % sw
    const y = (p - x) / sw
    const w = Math.max(ly, LUM_FLOOR)
    hiLumSum += ly
    hiWeightSum += w
    hxSum += x * w
    hySum += y * w
    hiCount++
  }
  if (hiCount === 0 || hiWeightSum <= 0) return null

  const top12Lum = hiLumSum / hiCount
  const contrastMed = Math.log2(Math.max(top12Lum, LUM_FLOOR) / Math.max(p50, LUM_FLOOR))
  const contrastQ25 = Math.log2(Math.max(top12Lum, LUM_FLOOR) / Math.max(p25, LUM_FLOOR))
  const contrastStops = Math.max(contrastMed, contrastQ25)
  if (top12Lum < 0.025 || contrastStops < 1.4) return null

  const hx = hxSum / hiWeightSum
  const hy = hySum / hiWeightSum
  const dx = clamp((hx - cx) / rx, -1, 1)
  const dy = clamp((cy - hy) / ry, -1, 1) // +Y is upward in world coordinates

  const sideWorld = clamp(dx * 85, -80, 80)
  const rise = clamp(12 + dy * 55, -20, 62)
  const yaw = faceHint && Number.isFinite(faceHint.yaw) ? clamp(faceHint.yaw, -75, 75) : 0
  const pitch = faceHint && Number.isFinite(faceHint.pitch) ? clamp(faceHint.pitch, -20, 20) : 0
  const side = wrap180(sideWorld - yaw)

  // Lit-half vs shadow-half brightness ratio -> shadow depth
  const vx = hx - cx
  const vy = hy - cy
  const vLen = Math.hypot(vx, vy)
  const ux = vLen > 0.5 ? vx / vLen : 1
  const uy = vLen > 0.5 ? vy / vLen : 0

  const litLums: number[] = []
  const shadowLums: number[] = []
  for (let i = 0; i < pxIdx.length; i++) {
    const p = pxIdx[i]
    const x = p % sw
    const y = (p - x) / sw
    const proj = (x - cx) * ux + (y - cy) * uy
    if (proj >= 0) litLums.push(lum[p])
    else shadowLums.push(lum[p])
  }

  // On a dark backdrop, completely black shadowed body areas may merge into the backdrop; sample inside the subject box
  if (!hintBoxDs && bg.lum < 0.04 && shadowLums.length < litLums.length * 0.6) {
    for (let y = bounds.minY; y <= bounds.maxY; y++) {
      const row = y * sw
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        const p = row + x
        if (analysisMask[p] || !valid[p]) continue
        if ((x - cx) * ux + (y - cy) * uy < 0) shadowLums.push(lum[p])
      }
    }
  }

  litLums.sort((a, b) => a - b)
  shadowLums.sort((a, b) => a - b)
  const litRef = litLums.length >= 4 ? quantile(litLums, 0.75) : top12Lum
  const shadowRef = shadowLums.length >= 4 ? quantile(shadowLums, 0.35) : p25
  const depth = clamp(Math.log2(Math.max(litRef, LUM_FLOOR) / Math.max(shadowRef, LUM_FLOOR)), 0.5, 6.0)

  // Highlight-to-shadow transition steepness inside the subject (excluding silhouette boundary pixels) -> size
  const fgRadius = Math.max(4, Math.hypot(rx, ry))
  const grads: number[] = []
  for (let y = Math.max(1, bounds.minY); y <= Math.min(sh - 2, bounds.maxY); y++) {
    const row = y * sw
    for (let x = Math.max(1, bounds.minX); x <= Math.min(sw - 2, bounds.maxX); x++) {
      const p = row + x
      if (!analysisMask[p]) continue
      if (!analysisMask[p - 1] || !analysisMask[p + 1] || !analysisMask[p - sw] || !analysisMask[p + sw]) continue
      const ly = lum[p]
      if (ly < top12Lum * 0.03 || ly > top12Lum * 0.94) continue
      const gx = 0.5 * (Math.log2(lum[p + 1] + LOG_BIAS) - Math.log2(lum[p - 1] + LOG_BIAS))
      const gy = 0.5 * (Math.log2(lum[p + sw] + LOG_BIAS) - Math.log2(lum[p - sw] + LOG_BIAS))
      grads.push(Math.hypot(gx, gy) * fgRadius)
    }
  }
  grads.sort((a, b) => a - b)
  const steepness = grads.length >= 8 ? quantile(grads, 0.85) : 6
  const size = steepness >= 11 ? 5 : steepness >= 5 ? 20 : 45

  // Gel detection on brightest foreground pixels (top 40% of valid non-black pixels)
  const fgColorSamples: LinearSample[] = []
  for (let i = 0; i < pxIdx.length; i++) {
    const p = pxIdx[i]
    const lr = r[p]
    const lg = g[p]
    const lb = b[p]
    if (Math.max(lr, lg, lb) < 0.02) continue
    if (lr >= 0.97 && lg >= 0.97 && lb >= 0.97) continue
    fgColorSamples.push({ r: lr, g: lg, b: lb, lum: lum[p] })
  }
  fgColorSamples.sort((a, b) => Math.max(a.r, a.g, a.b) - Math.max(b.r, b.g, b.b))
  const brightSliceStart = fgColorSamples.length > 40 ? Math.floor(fgColorSamples.length * 0.55) : 0
  const rawGel = detectGelFromSamples(fgColorSamples.slice(brightSliceStart))
  const gel = rawGel ? { ...rawGel, sure: 'fairly sure' as const } : null

  const dirMag = Math.hypot(dx, dy)
  const stopsFromFace =
    bg.count >= MIN_BG_SAMPLES ? Math.log2(Math.max(bg.lum, LUM_FLOOR) / Math.max(top12Lum, LUM_FLOOR)) : null
  const bgTone: BackdropTone =
    stopsFromFace !== null && (stopsFromFace <= -1.5 || bg.lum < 0.04)
      ? 'dark'
      : stopsFromFace !== null && (stopsFromFace >= 0.4 || bg.lum > 0.45)
        ? 'light'
        : 'mid'
  const bgSure: Sure = bg.sure === 'sure' ? 'fairly sure' : bg.sure
  const bgColor = bg.sure === 'can’t tell' ? null : backdropHex(bg.r, bg.g, bg.b, bg.lum)

  const match: Match = {
    lights: [{ side, rise, size, share: 1 }],
    even: clamp(2 ** -depth, 0.005, 0.8),
    contrast: 1,
    depth,
    sure: {
      side: dirMag >= 0.22 && contrastStops >= 1.8 ? 'fairly sure' : 'can’t tell',
      rise: Math.abs(dy) >= 0.2 && contrastStops >= 1.8 ? 'fairly sure' : 'can’t tell',
      size: 'can’t tell',
      depth: contrastStops >= 1.8 ? 'fairly sure' : 'can’t tell',
    },
  }

  const edges: EdgeReading = {
    backdrop: {
      tone: bgTone,
      color: bgColor,
      stopsFromFace,
      sure: bgSure,
    },
    rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    gel,
  }

  const framing: SubjectReading['framing'] =
    faceHint && hintBoxDs
      ? { box: [faceHint.box[0], faceHint.box[1], faceHint.box[2], faceHint.box[3]], yaw, pitch }
      : { box: estimateHeadBox(ds, fgMask, bounds, width, height), yaw: 0, pitch: 0 }

  return {
    mode: 'shading',
    match,
    edges,
    framing,
    note: faceHint
      ? 'Most of the face was covered or in deep shadow, so the light was read from the highlights and shadows across the head and shoulders.'
      : 'No clear face was visible, so the light was read from the highlights and shadows across the subject.',
  }
}
