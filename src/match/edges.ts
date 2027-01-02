/**
 * Reads backdrop tone/colour and rear rim-light edge peaks from a portrait's pixels,
 * comparing background strips and head/hair/cheek silhouettes against the face's skin brightness
 * in linear light (IEC 61966-2-1).
 */

import { gelById } from '../engine/gear.ts'
import { clamp, wrap180 } from '../engine/vec.ts'
import type { Found } from './face.ts'
import type { Sure } from './fit.ts'
import { SPOTS } from './measure.ts'

export type BackdropTone = 'dark' | 'mid' | 'light'

export interface ContentRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface GelReading {
  id: string
  name: string
  sure: Sure
}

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
  gel?: GelReading | null
}

export interface LinearSample {
  r: number
  g: number
  b: number
  lum: number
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
const MAX_PAPER_LIN = SRGB[MAX_PAPER_BYTE]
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

interface LineStats {
  rMed: number
  gMed: number
  bMed: number
  iqr: number
  span: number
  count: number
}

function sampleLineStats(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  horizontal: boolean,
  fixedIdx: number,
  start: number,
  end: number,
): LineStats {
  const len = end - start
  if (len <= 0 || fixedIdx < 0 || (horizontal ? fixedIdx >= height : fixedIdx >= width)) {
    return { rMed: 0, gMed: 0, bMed: 0, iqr: 255, span: 255, count: 0 }
  }
  const step = Math.max(1, Math.floor(len / 64))
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  for (let p = start; p < end; p += step) {
    const x = horizontal ? p : fixedIdx
    const y = horizontal ? fixedIdx : p
    const o = (y * width + x) * 4
    if (data[o + 3] < 128) continue
    rs.push(data[o])
    gs.push(data[o + 1])
    bs.push(data[o + 2])
  }
  if (rs.length < 4) return { rMed: 0, gMed: 0, bMed: 0, iqr: 255, span: 255, count: rs.length }
  rs.sort((a, b) => a - b)
  gs.sort((a, b) => a - b)
  bs.sort((a, b) => a - b)
  const iqr = Math.max(
    quantile(rs, 0.75) - quantile(rs, 0.25),
    quantile(gs, 0.75) - quantile(gs, 0.25),
    quantile(bs, 0.75) - quantile(bs, 0.25),
  )
  const span = Math.max(
    quantile(rs, 0.85) - quantile(rs, 0.15),
    quantile(gs, 0.85) - quantile(gs, 0.15),
    quantile(bs, 0.85) - quantile(bs, 0.15),
  )
  return {
    rMed: quantile(rs, 0.5),
    gMed: quantile(gs, 0.5),
    bMed: quantile(bs, 0.5),
    iqr,
    span,
    count: rs.length,
  }
}

function lineColorDist(a: LineStats, r: number, g: number, b: number): number {
  return Math.max(Math.abs(a.rMed - r), Math.abs(a.gMed - g), Math.abs(a.bMed - b))
}

function isUniformLine(s: LineStats): boolean {
  return s.count >= 4 && s.iqr <= 14 && s.span <= 18
}

/**
 * Strips solid uniform outer screenshot or magazine borders (up to 14% from each side —
 * e.g. white Instagram frames, black letterbox bars, or solid TIME red borders) while
 * leaving real uniform studio backdrops and smooth gradients untouched.
 * Always keeps at least 72% of width and height.
 */
export function detectContentRect(pixels: ImageData): ContentRect {
  const { width, height, data } = pixels
  if (width < 16 || height < 16 || data.length < width * height * 4) {
    return { x0: 0, y0: 0, x1: Math.max(0, width), y1: Math.max(0, height) }
  }

  const measureSide = (horizontal: boolean, fromEnd: boolean): number => {
    const dim = horizontal ? height : width
    const perp = horizontal ? width : height
    const maxCrop = Math.floor(dim * 0.14)
    const maxScan = Math.floor(dim * 0.28)
    if (maxCrop < 2) return 0

    const pLo = Math.floor(perp * 0.14)
    const pHi = Math.ceil(perp * 0.86)
    const pOuter1End = Math.floor(perp * 0.34)
    const pOuter2Start = Math.ceil(perp * 0.66)

    const lineAt = (offset: number) => {
      const idx = fromEnd ? dim - 1 - offset : offset
      return sampleLineStats(data, width, height, horizontal, idx, pLo, pHi)
    }

    const first = lineAt(0)
    if (!isUniformLine(first)) return 0

    const r0 = first.rMed
    const g0 = first.gMed
    const b0 = first.bMed
    const nearWhite = r0 >= 242 && g0 >= 242 && b0 >= 242
    const nearBlack = r0 <= 12 && g0 <= 12 && b0 <= 12
    const spread0 = Math.max(r0, g0, b0) - Math.min(r0, g0, b0)
    const vividBorder = spread0 >= 65

    let run = 1
    let lastR = r0
    let lastG = g0
    let lastB = b0
    for (let off = 1; off < maxScan; off++) {
      const st = lineAt(off)
      if (!isUniformLine(st) || lineColorDist(st, r0, g0, b0) > 18) break
      run = off + 1
      lastR = st.rMed
      lastG = st.gMed
      lastB = st.bMed
    }

    // Must be a finite border strip (at least 2 px, and not continuing unbroken past 28% like a studio backdrop)
    if (run < 2 || run >= maxScan) return 0

    // Optional thin uniform inner rule (1–4 px, e.g. white hairline inside a red magazine border)
    let totalRun = run
    if (totalRun < maxCrop) {
      let ruleLen = 0
      const ruleFirst = lineAt(totalRun)
      if (isUniformLine(ruleFirst) && lineColorDist(ruleFirst, lastR, lastG, lastB) >= 14) {
        ruleLen = 1
        for (let k = 1; k < 4 && totalRun + k < maxCrop; k++) {
          const rk = lineAt(totalRun + k)
          if (!isUniformLine(rk) || lineColorDist(rk, ruleFirst.rMed, ruleFirst.gMed, ruleFirst.bMed) > 14) break
          ruleLen = k + 1
        }
        // Only consume the hairline if the image immediately past it differs from the hairline too
        const pastRule = lineAt(totalRun + ruleLen + 1)
        if (pastRule.count >= 4 && (lineColorDist(pastRule, ruleFirst.rMed, ruleFirst.gMed, ruleFirst.bMed) >= 14 || pastRule.span >= 24)) {
          totalRun += ruleLen
        }
      }
    }

    // Verify sharp inner frame contrast across BOTH outer flanks (rules out centered heads/shoulders on a uniform backdrop)
    const minJump = nearWhite || nearBlack || vividBorder ? 14 : 22
    let confirmed = false
    for (const delta of [1, 2, 4]) {
      const probeOff = totalRun + delta
      if (probeOff >= dim - 1) continue
      const idx = fromEnd ? dim - 1 - probeOff : probeOff
      const flankA = sampleLineStats(data, width, height, horizontal, idx, pLo, pOuter1End)
      const flankB = sampleLineStats(data, width, height, horizontal, idx, pOuter2Start, pHi)
      if (flankA.count < 4 || flankB.count < 4) continue
      const hitA = lineColorDist(flankA, lastR, lastG, lastB) >= minJump || flankA.span >= 28
      const hitB = lineColorDist(flankB, lastR, lastG, lastB) >= minJump || flankB.span >= 28
      if (hitA && hitB) {
        confirmed = true
        break
      }
    }

    return confirmed ? Math.min(totalRun, maxCrop) : 0
  }

  const top = measureSide(true, false)
  const bottom = measureSide(true, true)
  const left = measureSide(false, false)
  const right = measureSide(false, true)

  return {
    x0: left,
    y0: top,
    x1: width - right,
    y1: height - bottom,
  }
}

/**
 * Converts median linear backdrop RGB into a studio seamless-paper hex colour.
 * Keeps near-neutral backdrops neutral grey (`#141415`..`#e4e4e2`), and preserves
 * genuine hue & saturation on vivid coloured backdrops (clamping luminance softly
 * into realistic matte paper reflectance without desaturating to grey).
 */
export function backdropHex(rMed: number, gMed: number, bMed: number, bgLum: number): string {
  const sum = rMed + gMed + bMed
  const maxC = Math.max(rMed, gMed, bMed)
  const sat =
    sum > 1e-6
      ? Math.hypot(rMed / sum - NEUTRAL, gMed / sum - NEUTRAL, bMed / sum - NEUTRAL)
      : 0

  if (sat < 0.06 || maxC < 0.012) {
    const v = linearToSrgbByte(bgLum)
    if (v <= MIN_PAPER_BYTE) return '#141415'
    if (v >= MAX_PAPER_BYTE) return '#e4e4e2'
    const h = hexByte(v)
    return `#${h}${h}${h}`
  }

  // Uniformly scale linear RGB into realistic seamless paper reflectance to preserve hue & chroma cleanly
  let scale = 1
  if (maxC > MAX_PAPER_LIN) scale = MAX_PAPER_LIN / maxC
  const r8 = linearToSrgbByte(rMed * scale)
  const g8 = linearToSrgbByte(gMed * scale)
  const b8 = linearToSrgbByte(bMed * scale)
  return `#${hexByte(r8)}${hexByte(g8)}${hexByte(b8)}`
}

/**
 * Detects a strong theatrical or warming gel cast from linear RGB samples on lit skin/subject
 * pixels and their brightest 20% highlights. Returns `null` on greyscale/B&W images and across
 * all normal daylight/white-lit human skin tones.
 */
export function detectGelFromSamples(samples: readonly LinearSample[]): GelReading | null {
  if (samples.length < 12) return null

  const sorted = [...samples].sort((a, b) => Math.max(a.r, a.g, a.b) - Math.max(b.r, b.g, b.b))
  const n = sorted.length
  const litStart = Math.floor(n * 0.5)
  const hiStart = Math.max(litStart, Math.floor(n * 0.8))

  const medRgb = (from: number) => {
    const rs: number[] = []
    const gs: number[] = []
    const bs: number[] = []
    for (let i = from; i < n; i++) {
      rs.push(sorted[i].r)
      gs.push(sorted[i].g)
      bs.push(sorted[i].b)
    }
    rs.sort((a, b) => a - b)
    gs.sort((a, b) => a - b)
    bs.sort((a, b) => a - b)
    return [quantile(rs, 0.5), quantile(gs, 0.5), quantile(bs, 0.5)] as const
  }

  const [rMed, gMed, bMed] = medRgb(litStart)
  const [hiR, hiG, hiB] = medRgb(hiStart)

  const sum = rMed + gMed + bMed
  const hiSum = hiR + hiG + hiB
  if (sum < 0.02 || hiSum < 0.02) return null

  const sat = Math.hypot(rMed / sum - NEUTRAL, gMed / sum - NEUTRAL, bMed / sum - NEUTRAL)
  const hiSat = Math.hypot(hiR / hiSum - NEUTRAL, hiG / hiSum - NEUTRAL, hiB / hiSum - NEUTRAL)
  if (sat < 0.03 || hiSat < 0.03) return null

  const rSafe = Math.max(rMed, 1e-6)
  const gSafe = Math.max(gMed, 1e-6)
  const bSafe = Math.max(bMed, 1e-6)
  const hiRSafe = Math.max(hiR, 1e-6)

  const gOverR = gMed / rSafe
  const bOverR = bMed / rSafe
  const bOverG = bMed / gSafe
  const rOverB = rMed / bSafe
  const gOverB = gMed / bSafe
  const hiBOverR = hiB / hiRSafe
  const hiGOverR = hiG / hiRSafe

  // 1. Non-skin hues: blue, teal, green, purple, magenta (clearly outside the human-skin R > G > B sector)
  if (sat >= 0.08 && hiSat >= 0.06) {
    if (bMed > rMed * 1.12 && hiB > hiR * 1.05) {
      let id = 'blue'
      if (rMed > gMed * 1.45 && rOverB >= 0.3) id = 'purple'
      else if (gMed > rMed * 1.15 && gOverB >= 0.55) id = 'teal'
      const sure: Sure = sat >= 0.2 && hiSat >= 0.14 ? 'sure' : 'fairly sure'
      return { id, name: gelById(id).name, sure }
    }

    if (gMed > rMed * 1.12 && hiG > hiR * 1.05) {
      const id = bOverG >= 0.42 || bMed > rMed * 1.05 ? 'teal' : 'green'
      const sure: Sure = sat >= 0.18 && hiSat >= 0.14 ? 'sure' : 'fairly sure'
      return { id, name: gelById(id).name, sure }
    }

    if (rMed >= bMed && bMed > gMed * 1.25 && hiB > hiG * 1.15) {
      const id = bOverR >= 0.72 ? 'purple' : 'magenta'
      const sure: Sure = sat >= 0.2 && hiSat >= 0.14 ? 'sure' : 'fairly sure'
      return { id, name: gelById(id).name, sure }
    }
  }

  // 2. Strong warm/red/amber/CTO gels: must exceed natural skin warmth AND keep the brightest 20% highlights strongly tinted
  if (rMed > gMed && rMed > bMed && bOverR < 0.14 && hiBOverR < 0.16 && hiSat >= 0.26) {
    let id: string
    if ((gOverR < 0.13 || (gOverR < 0.16 && gMed <= bMed * 2.2)) && hiGOverR < 0.24) {
      id = 'red'
    } else if (gOverR < 0.5) {
      id = 'amber'
    } else {
      id = 'cto'
    }
    const sure: Sure = bOverR < 0.08 && hiBOverR < 0.1 && hiSat >= 0.34 ? 'sure' : 'fairly sure'
    return { id, name: gelById(id).name, sure }
  }

  return null
}

/** Collects linear RGB bare-skin samples and 75th-percentile luminance from `SPOTS` or fallback face ellipse. */
function sampleFaceSkin(pixels: ImageData, face: Found): { lum: number; samples: LinearSample[] } | null {
  const { width, height, data } = pixels
  const [bx, by, bw, bh] = face.box
  const lums: number[] = []
  const samples: LinearSample[] = []

  const pushPx = (x: number, y: number) => {
    const o = (y * width + x) * 4
    if (data[o + 3] < 128) return
    const r8 = data[o]
    const g8 = data[o + 1]
    const b8 = data[o + 2]
    const r = SRGB[r8]
    const g = SRGB[g8]
    const b = SRGB[b8]
    const yLin = lumRgb(r, g, b)
    lums.push(yLin)
    // Skip crushed shadows and 3-channel clipped white glare, keeping saturated single-channel gel highlights
    const allClipped = r8 >= 252 && g8 >= 252 && b8 >= 252
    if (!allClipped && Math.max(r, g, b) >= 0.02) {
      samples.push({ r, g, b, lum: yLin })
    }
  }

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
      if (data[(y * width + x) * 4 + 3] < 128) continue
      if (px < minSX) minSX = px
      if (px > maxSX) maxSX = px
      if (py < minSY) minSY = py
      if (py > maxSY) maxSY = py
      pushPx(x, y)
    }
    if (maxSX - minSX < bw * 0.25 || maxSY - minSY < bh * 0.25) {
      lums.length = 0
      samples.length = 0
    }
  }

  if (lums.length < 16) {
    lums.length = 0
    samples.length = 0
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
        pushPx(x, y)
      }
    }
  }

  if (lums.length === 0) return null
  lums.sort((a, b) => a - b)
  return { lum: quantile(lums, 0.75), samples }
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
    gel: null,
  }
}

/**
 * Inspects background regions outside the head/hair/shoulders (inside the border-stripped
 * content rectangle), face skin colour cast for gels, and left/right silhouette strips
 * to estimate backdrop tone/colour, coloured gels, and rear rim lighting.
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

  const skin = sampleFaceSkin(pixels, face)
  if (skin === null) return unknownEdge()
  const faceLum = skin.lum
  const gel = detectGelFromSamples(skin.samples)

  const rect = detectContentRect(pixels)
  const cw = rect.x1 - rect.x0
  const ch = rect.y1 - rect.y0
  const cx = bx + bw / 2
  const hw = bw / 2

  // 1. Backdrop sampling outside head, hair, and shoulders inside the border-stripped content rect
  const leftCut = cx - 1.6 * hw
  const rightCut = cx + 1.6 * hw
  const topCut = by - 0.48 * bh
  const shoulderCut = Math.min(rect.y1 - 1, Math.floor(by + 0.78 * bh))
  const bottomCornerY = rect.y1 - ch * 0.12
  const leftCornerX = rect.x0 + cw * 0.18
  const rightCornerX = rect.x1 - cw * 0.18
  const step = Math.max(4, Math.round(Math.min(cw, ch) / 40))
  const start = Math.floor(step / 2)

  const bgR: number[] = []
  const bgG: number[] = []
  const bgB: number[] = []
  const bgLums: number[] = []
  const bgLog2: number[] = []
  const bgCr: number[] = []
  const bgCg: number[] = []
  const bgCb: number[] = []

  for (let y = rect.y0 + start; y <= shoulderCut; y += step) {
    const aboveHair = y < topCut
    const inBottomBand = y >= bottomCornerY
    for (let x = rect.x0 + start; x < rect.x1; x += step) {
      if (!aboveHair && x >= leftCut && x <= rightCut) continue
      // Skip tiny UI icons/badges in bottom 12% corners
      if (inBottomBand && (x < leftCornerX || x >= rightCornerX)) continue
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
      gel,
    }
  }
  if (hw < 8 || bh < 14) {
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
      gel,
    }
  }

  const hasMain = mainSide !== undefined && Number.isFinite(mainSide)
  const worldMain = hasMain ? wrap180(face.yaw + mainSide) : 0

  const yTop = Math.max(rect.y0 + 1, Math.round(by - 0.35 * bh))
  const yBot = Math.min(rect.y1 - 2, Math.round(by + 0.9 * bh))
  const ySplit = by + 0.15 * bh
  const ySpan = yBot - yTop
  if (ySpan < 6) {
    return {
      backdrop,
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
      gel,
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
        if (x < rect.x0 || x >= rect.x1) {
          validPx[d] = 0
          continue
        }
        let sum = 0
        let cnt = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < rect.y0 || yy >= rect.y1) continue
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
      gel,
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
    gel,
  }
}
