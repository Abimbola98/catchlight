/**
 * Reads backdrop tone/colour and rear rim-light edge peaks from a portrait's pixels,
 * comparing background strips and head/hair/cheek silhouettes against the face's skin brightness
 * in linear light (IEC 61966-2-1).
 */

import { clamp, wrap180 } from '../engine/vec.ts'
import type { Found } from './face.ts'
import type { Sure } from './fit.ts'
import { SPOTS } from './measure.ts'

export type BackdropTone = 'dark' | 'mid' | 'light'

export interface EdgeReading {
  backdrop: {
    tone: BackdropTone
    color: string | null
    stopsFromFace: number | null
    sure: Sure
  }
  rim: {
    found: boolean
    side: number | null
    rise: number | null
    strength: number
    sure: Sure
  }
}

/** Exact IEC 61966-2-1 sRGB byte -> linear light lookup table. */
const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

const LUM_FLOOR = SRGB[2]
const MIN_BG_SAMPLES = 16
const MIN_PAPER_BYTE = 20 // #141415
const MAX_PAPER_BYTE = 228 // #e4e4e2
const NEUTRAL = 1 / 3

function linearToSrgbByte(lin: number): number {
  const c = clamp(lin, 0, 1)
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(clamp(s * 255, 0, 255))
}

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

function hexByte(v: number): string {
  return clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
}

/** Converts median linear backdrop RGB into a clamped matte studio backdrop hex (`#141415`..`#e4e4e2`). */
function backdropHex(rMed: number, gMed: number, bMed: number, bgLum: number): string {
  const sum = rMed + gMed + bMed
  const sat =
    sum > 1e-6
      ? Math.hypot(rMed / sum - NEUTRAL, gMed / sum - NEUTRAL, bMed / sum - NEUTRAL)
      : 0

  if (sat < 0.035 || bgLum < 0.02) {
    const v = linearToSrgbByte(bgLum)
    if (v <= MIN_PAPER_BYTE) return '#141415'
    if (v >= MAX_PAPER_BYTE) return '#e4e4e2'
    const h = hexByte(v)
    return `#${h}${h}${h}`
  }

  // Keep subtle colour tint while gently softening extreme chroma to look like matte paper
  const blend = sat > 0.12 ? 0.22 : 0.08
  const rLin = rMed * (1 - blend) + bgLum * blend
  const gLin = gMed * (1 - blend) + bgLum * blend
  const bLin = bMed * (1 - blend) + bgLum * blend
  const r8 = clamp(linearToSrgbByte(rLin), MIN_PAPER_BYTE, MAX_PAPER_BYTE)
  const g8 = clamp(linearToSrgbByte(gLin), MIN_PAPER_BYTE, MAX_PAPER_BYTE)
  const b8 = clamp(linearToSrgbByte(bLin), MIN_PAPER_BYTE, MAX_PAPER_BYTE)
  return `#${hexByte(r8)}${hexByte(g8)}${hexByte(b8)}`
}

/** Estimates lit-skin reference linear luminance (75th percentile) from `SPOTS` or fallback face ellipse. */
function measureFaceLuminance(pixels: ImageData, face: Found): number | null {
  const { width, height, data } = pixels
  const [bx, by, bw, bh] = face.box
  const lums: number[] = []

  if (face.points.length >= 3) {
    let minSX = Infinity
    let maxSX = -Infinity
    let minSY = Infinity
    let maxSY = -Infinity
    for (let i = 0; i < SPOTS.length; i++) {
      const po = SPOTS[i].point * 3
      if (po + 1 >= face.points.length) continue
      const px = face.points[po]
      const py = face.points[po + 1]
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue
      if (px < bx - 2 || px > bx + bw + 2 || py < by - 2 || py > by + bh + 2) continue
      const x = Math.round(px)
      const y = Math.round(py)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const o = (y * width + x) * 4
      if (data[o + 3] < 128) continue
      if (px < minSX) minSX = px
      if (px > maxSX) maxSX = px
      if (py < minSY) minSY = py
      if (py > maxSY) maxSY = py
      lums.push(lumRgb(SRGB[data[o]], SRGB[data[o + 1]], SRGB[data[o + 2]]))
    }
    if (maxSX - minSX < bw * 0.25 || maxSY - minSY < bh * 0.25) lums.length = 0
  }

  if (lums.length < 16) {
    lums.length = 0
    const cx = bx + bw / 2
    const cy = by + bh / 2
    const rx = Math.max(2, bw * 0.36)
    const ry = Math.max(2, bh * 0.36)
    const step = Math.max(2, Math.round(Math.min(bw, bh) / 16))
    const x0 = Math.max(0, Math.floor(cx - rx))
    const x1 = Math.min(width - 1, Math.ceil(cx + rx))
    const y0 = Math.max(0, Math.floor(cy - ry))
    const y1 = Math.min(height - 1, Math.ceil(cy + ry))
    for (let y = y0; y <= y1; y += step) {
      const ny = (y - cy) / ry
      for (let x = x0; x <= x1; x += step) {
        const nx = (x - cx) / rx
        if (nx * nx + ny * ny > 1) continue
        const o = (y * width + x) * 4
        if (data[o + 3] < 128) continue
        lums.push(lumRgb(SRGB[data[o]], SRGB[data[o + 1]], SRGB[data[o + 2]]))
      }
    }
  }

  if (lums.length === 0) return null
  lums.sort((a, b) => a - b)
  return quantile(lums, 0.75)
}

interface RimCandidate {
  dir: -1 | 1
  crownHits: number
  cheekHits: number
  totalHits: number
  inspected: number
  crownInspected: number
  cheekInspected: number
  excessStops: number[]
}

function unknownEdge(): EdgeReading {
  return {
    backdrop: { tone: 'mid', color: null, stopsFromFace: null, sure: 'can’t tell' },
    rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
  }
}

/**
 * Inspects background regions outside the head/hair/shoulders and left/right silhouette strips
 * to estimate backdrop tone/colour and rear rim lighting.
 */
export function readEdges(pixels: ImageData, face: Found, mainSide?: number): EdgeReading {
  const { width, height, data } = pixels
  const [bx, by, bw, bh] = face.box
  if (
    width <= 0 ||
    height <= 0 ||
    data.length < width * height * 4 ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(bw) ||
    !Number.isFinite(bh) ||
    bw < 4 ||
    bh < 4
  ) {
    return unknownEdge()
  }

  const faceLum = measureFaceLuminance(pixels, face)
  if (faceLum === null) return unknownEdge()

  const cx = bx + bw / 2
  const hw = bw / 2

  // 1. Backdrop sampling outside head, hair, and shoulders (upper left, upper right, above hair)
  const leftCut = cx - 1.6 * hw
  const rightCut = cx + 1.6 * hw
  const topCut = by - 0.48 * bh
  const shoulderCut = Math.min(height - 1, Math.floor(by + 0.78 * bh))
  const step = Math.max(4, Math.round(Math.min(width, height) / 40))
  const start = Math.floor(step / 2)

  const bgR: number[] = []
  const bgG: number[] = []
  const bgB: number[] = []
  const bgLums: number[] = []
  const bgLog2: number[] = []
  const bgCr: number[] = []
  const bgCg: number[] = []
  const bgCb: number[] = []

  for (let y = start; y <= shoulderCut; y += step) {
    const aboveHair = y < topCut
    for (let x = start; x < width; x += step) {
      if (!aboveHair && x >= leftCut && x <= rightCut) continue
      const o = (y * width + x) * 4
      if (data[o + 3] < 128) continue
      const r = SRGB[data[o]]
      const g = SRGB[data[o + 1]]
      const b = SRGB[data[o + 2]]
      const yLin = lumRgb(r, g, b)
      bgR.push(r)
      bgG.push(g)
      bgB.push(b)
      bgLums.push(yLin)
      bgLog2.push(Math.log2(Math.max(yLin, LUM_FLOOR)))
      const sum = r + g + b
      if (sum > 1e-6) {
        bgCr.push(r / sum)
        bgCg.push(g / sum)
        bgCb.push(b / sum)
      }
    }
  }

  let backdrop: EdgeReading['backdrop']
  if (bgLums.length < MIN_BG_SAMPLES) {
    backdrop = { tone: 'mid', color: null, stopsFromFace: null, sure: 'can’t tell' }
  } else {
    bgR.sort((a, b) => a - b)
    bgG.sort((a, b) => a - b)
    bgB.sort((a, b) => a - b)
    bgLums.sort((a, b) => a - b)
    bgLog2.sort((a, b) => a - b)

    const rMed = quantile(bgR, 0.5)
    const gMed = quantile(bgG, 0.5)
    const bMed = quantile(bgB, 0.5)
    const bgLum = quantile(bgLums, 0.5)
    const stopsFromFace = Math.log2(Math.max(bgLum, LUM_FLOOR) / Math.max(faceLum, LUM_FLOOR))
    const iqrStops = quantile(bgLog2, 0.75) - quantile(bgLog2, 0.25)

    let chromIqr = 0
    if (bgLum >= 0.03 && bgCr.length >= MIN_BG_SAMPLES) {
      bgCr.sort((a, b) => a - b)
      bgCg.sort((a, b) => a - b)
      bgCb.sort((a, b) => a - b)
      chromIqr = Math.max(
        quantile(bgCr, 0.75) - quantile(bgCr, 0.25),
        quantile(bgCg, 0.75) - quantile(bgCg, 0.25),
        quantile(bgCb, 0.75) - quantile(bgCb, 0.25),
      )
    }

    const sure: Sure =
      iqrStops > 1.8 || chromIqr > 0.15
        ? 'can’t tell'
        : iqrStops > 0.9 || chromIqr > 0.07 || bgLums.length < 40
          ? 'fairly sure'
          : 'sure'

    const tone: BackdropTone =
      stopsFromFace <= -1.5 || bgLum < 0.04
        ? 'dark'
        : stopsFromFace >= 0.4 || bgLum > 0.45
          ? 'light'
          : 'mid'

    backdrop = {
      tone,
      color: sure === 'can’t tell' ? null : backdropHex(rMed, gMed, bMed, bgLum),
      stopsFromFace,
      sure,
    }
  }

  // 2. Rim light detection along left and right head/hair/cheek silhouettes
  if (backdrop.tone === 'light' && backdrop.sure !== 'can’t tell') {
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    }
  }
  if (hw < 8 || bh < 14) {
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    }
  }

  const hasMain = mainSide !== undefined && Number.isFinite(mainSide)
  const worldMain = hasMain ? wrap180(face.yaw + mainSide) : 0

  const yTop = Math.max(1, Math.round(by - 0.35 * bh))
  const yBot = Math.min(height - 2, Math.round(by + 0.9 * bh))
  const ySplit = by + 0.15 * bh
  const ySpan = yBot - yTop
  if (ySpan < 6) {
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    }
  }
  const yStep = Math.max(1, Math.floor(ySpan / 40))

  const dStripLo = Math.max(2, Math.floor(0.85 * hw))
  const dStripHi = Math.ceil(1.45 * hw)
  const dMax = Math.ceil(1.95 * hw)
  const minPeakLum = Math.max(0.02, faceLum * 0.15)
  const maxNarrowWidth = Math.max(3, Math.round(0.42 * hw))

  const profile = new Float32Array(dMax + 1)
  const validPx = new Uint8Array(dMax + 1)
  const innerBuf: number[] = []
  const outerBuf: number[] = []

  const inspectSide = (dir: -1 | 1): RimCandidate | null => {
    // Suppress false positives from the key light wrapping onto the lit silhouette
    if (hasMain) {
      const sameHeadSide = dir * mainSide > 0 && Math.abs(mainSide) >= 60
      const sameWorldSide = dir * worldMain > 0 && Math.abs(worldMain) >= 60
      if (sameHeadSide || sameWorldSide) return null
    }
    const mildKeySide =
      hasMain &&
      ((dir * mainSide > 0 && Math.abs(mainSide) >= 35) ||
        (dir * worldMain > 0 && Math.abs(worldMain) >= 35))
    const minGainIn = mildKeySide ? 1.2 : 0.8
    const minGainOut = 0.8

    const cand: RimCandidate = {
      dir,
      crownHits: 0,
      cheekHits: 0,
      totalHits: 0,
      inspected: 0,
      crownInspected: 0,
      cheekInspected: 0,
      excessStops: [],
    }

    for (let y = yTop; y <= yBot; y += yStep) {
      const isCrown = y <= ySplit
      // Sample 3-row vertically averaged radial luminance profile from face center outward
      for (let d = 0; d <= dMax; d++) {
        const x = Math.round(cx + dir * d)
        if (x < 0 || x >= width) {
          validPx[d] = 0
          continue
        }
        let sum = 0
        let cnt = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= height) continue
          const o = (yy * width + x) * 4
          if (data[o + 3] < 128) continue
          sum += lumRgb(SRGB[data[o]], SRGB[data[o + 1]], SRGB[data[o + 2]])
          cnt++
        }
        if (cnt > 0) {
          profile[d] = sum / cnt
          validPx[d] = 1
        } else {
          validPx[d] = 0
        }
      }

      // Find peak inside [0.85, 1.45] * hw
      let peakD = -1
      let peakL = -1
      for (let d = dStripLo; d <= dStripHi && d <= dMax; d++) {
        if (!validPx[d]) continue
        if (profile[d] > peakL) {
          peakL = profile[d]
          peakD = d
        }
      }
      if (peakD < 0) continue

      // Interior adjacent window: [max(0.20*hw, peakD - 0.42*hw), peakD - max(2, 0.14*hw)]
      const inLo = Math.max(Math.round(0.2 * hw), peakD - Math.round(0.42 * hw))
      const inHi = peakD - Math.max(2, Math.round(0.14 * hw))
      // Outer background window: [peakD + max(2, 0.14*hw), min(dMax, peakD + 0.50*hw)]
      const outLo = peakD + Math.max(2, Math.round(0.14 * hw))
      const outHi = Math.min(dMax, peakD + Math.round(0.5 * hw))

      innerBuf.length = 0
      for (let d = inLo; d <= inHi; d++) {
        if (d >= 0 && d <= dMax && validPx[d]) innerBuf.push(profile[d])
      }
      outerBuf.length = 0
      for (let d = outLo; d <= outHi; d++) {
        if (d >= 0 && d <= dMax && validPx[d]) outerBuf.push(profile[d])
      }
      if (innerBuf.length < 2 || outerBuf.length < 2) continue

      cand.inspected++
      if (isCrown) cand.crownInspected++
      else cand.cheekInspected++

      if (peakL < minPeakLum) continue

      innerBuf.sort((a, b) => a - b)
      outerBuf.sort((a, b) => a - b)
      const lIn = quantile(innerBuf, 0.5)
      const lOut = quantile(outerBuf, 0.5)

      const gainIn = Math.log2(peakL / Math.max(lIn, LUM_FLOOR))
      const gainOut = Math.log2(peakL / Math.max(lOut, LUM_FLOOR))
      if (gainIn < minGainIn || gainOut < minGainOut) continue

      // Verify the peak is a narrow edge highlight rather than a broad side-lit face
      const halfThresh = peakL * 0.65
      let leftRun = peakD
      while (leftRun > 0 && validPx[leftRun - 1] && profile[leftRun - 1] >= halfThresh) leftRun--
      let rightRun = peakD
      while (rightRun < dMax && validPx[rightRun + 1] && profile[rightRun + 1] >= halfThresh) rightRun++
      if (rightRun - leftRun + 1 > maxNarrowWidth) continue

      cand.totalHits++
      if (isCrown) cand.crownHits++
      else cand.cheekHits++
      cand.excessStops.push(Math.min(gainIn, gainOut))
    }

    return cand
  }

  const sides: RimCandidate[] = []
  let totalInspected = 0
  for (const dir of [-1, 1] as const) {
    const res = inspectSide(dir)
    if (!res) continue
    totalInspected += res.inspected
    const minHits = Math.max(3, Math.round(res.inspected * 0.14))
    const crownCov = res.crownInspected >= 3 ? res.crownHits / res.crownInspected : 0
    const cheekCov = res.cheekInspected >= 3 ? res.cheekHits / res.cheekInspected : 0
    if (res.totalHits >= minHits && Math.max(crownCov, cheekCov) >= 0.2) {
      sides.push(res)
    }
  }

  if (sides.length === 0) {
    const sure: Sure =
      totalInspected < 6
        ? 'can’t tell'
        : backdrop.sure === 'can’t tell'
          ? 'fairly sure'
          : backdrop.sure
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure },
    }
  }

  const scoreOf = (c: RimCandidate) => {
    const sorted = [...c.excessStops].sort((a, b) => a - b)
    const medExcess = quantile(sorted, 0.5)
    const crownCov = c.crownInspected >= 3 ? c.crownHits / c.crownInspected : 0
    const cheekCov = c.cheekInspected >= 3 ? c.cheekHits / c.cheekInspected : 0
    const bandCov = Math.max(crownCov, cheekCov)
    const strength = clamp(
      0.5 * clamp(bandCov / 0.45, 0, 1) + 0.5 * clamp((medExcess - 0.8) / 1.4, 0, 1),
      0,
      1,
    )
    return { c, medExcess, bandCov, strength, score: strength * medExcess }
  }

  const scored = sides.map(scoreOf).sort((a, b) => b.score - a.score)
  const best = scored[0]
  const crownCov = best.c.crownInspected >= 3 ? best.c.crownHits / best.c.crownInspected : 0
  const cheekCov = best.c.cheekInspected >= 3 ? best.c.cheekHits / best.c.cheekInspected : 0
  const rise = best.c.crownHits > best.c.cheekHits * 1.15 || (crownCov > cheekCov * 1.3 && best.c.crownHits >= 3) ? 30 : 20
  const sure: Sure =
    best.strength >= 0.55 && best.medExcess >= 1.2 && best.bandCov >= 0.35 ? 'sure' : 'fairly sure'

  return {
    backdrop,
    rim: {
      found: true,
      side: best.c.dir > 0 ? 140 : -140,
      rise,
      strength: Math.round(best.strength * 1000) / 1000,
      sure,
    },
  }
}
