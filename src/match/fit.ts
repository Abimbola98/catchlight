/**
 * Matches measured bare-skin stops (`Falls`) against Catchlight's precomputed head-lighting
 * table (`HeadLight`) in stops space, with non-negative lights, omnidirectional fill (`even`),
 * unknown editing contrast (`0.6..1.6`), and one-sided black-spot constraints.
 */

import { DEG, RAD, clamp, wrap180 } from '../engine/vec.ts'
import type { EyeCatchlight } from './eyes.ts'
import type { Falls } from './face.ts'
import type { HeadLight, Place } from './headLight.ts'
import { SPOTS } from './measure.ts'

export type Sure = 'sure' | 'fairly sure' | 'can’t tell'

export interface Match {
  /** Fitted lights, main light first (share 1), up to three at most. */
  lights: (Place & { share: number })[]
  /** Light from all round, relative to the main light. */
  even: number
  /** Effective editing contrast exponent (1 is none; fitted across 0.6..1.6). */
  contrast: number
  /** Stops between the lit side and the shadow side, matching `meter.ts` `ratio`. */
  depth: number
  sure: { side: Sure; rise: Sure; size: Sure; depth: Sure }
}

const MIN_USABLE_SPOTS = 24
const MIN_MEASURED_SPOTS = 10
const MIN_CONTRAST = 0.6
const MAX_CONTRAST = 1.6
const MAX_FRONT_SIDE = 120
const MAX_CAMERA_FRONT_SIDE = 115
const MAX_LIGHTS = 3
const MIN_SEPARATION_DEG = 35
/** Cauchy robust loss scale (stops): quadratic on normal inliers, bounded on shadow-cliff / hair outliers. */
const CAUCHY_DELTA = 0.55
const CAUCHY_D2 = CAUCHY_DELTA * CAUCHY_DELTA
const BLACK_D2 = CAUCHY_D2
/** Weak physical prior on contrast (`gamma`) around standard camera midtone slope (~1.18) to break the `gamma <-> even` ridge. */
const GAMMA_CENTER = 1.18
const GAMMA_PRIOR = 0.05
/** Weight of corneal catchlight log-octave size likelihood (stops^2 per octave^2 at full confidence). */
const EYE_SIZE_WEIGHT = 0.042
/** One-sided weight when an open front-lit iris shows no resolved catchlight (rules out large softboxes). */
const EYE_ABSENT_WEIGHT = 0.014
/** Shared irradiance floor (12 stops) for measured and black spots so zero-light backlights cannot invent a free contrast cliff. */
const FLOOR_MEAS = 1 / 4096
const FLOOR_BLACK = FLOOR_MEAS
const LOG2_FLOOR_MEAS = -Math.log2(FLOOR_MEAS)
const LOG2_FLOOR_BLACK = -Math.log2(FLOOR_BLACK)

const SCREEN_EVENS = [0, 0.004, 0.012, 0.03, 0.07, 0.15, 0.35, 0.8, 2.0] as const

/** Precomputed `-log2(max(byte / 255 + e, floor))` LUTs for fast stops-space screening. */
const SCREEN_LUTS_MEAS: Float32Array[] = SCREEN_EVENS.map((e) =>
  Float32Array.from({ length: 256 }, (_, b) => {
    const m = b / 255 + e
    return m > FLOOR_MEAS ? -Math.log2(m) : LOG2_FLOOR_MEAS
  }),
)
const SCREEN_LUTS_BLACK: Float32Array[] = SCREEN_LUTS_MEAS

/** Excludes nostril-rim landmarks (`|x| < 1 cm, y in -4.9..-4.2 cm`) whose sharp cavities diverge by 2-3 stops on turned heads. */
const NOSTRIL_MASK: Uint8Array = Uint8Array.from(SPOTS, (s) =>
  Math.abs(s.at[0]) < 0.01 && s.at[1] > -0.049 && s.at[1] < -0.042 ? 1 : 0,
)

/** Four cheek azimuth bands matching `meter.ts` `halfFace` (`[20, 35, 50, 65]` degrees from the nose). */
const CHEEK_BANDS = [
  [15, 27.5],
  [27.5, 42.5],
  [42.5, 57.5],
  [57.5, 72.5],
] as const

interface TableCache {
  nSpots: number
  shareF: Float32Array
  sides: number[]
  rises: number[]
  sizes: number[]
  sideStep: number
  riseStep: number
  isRegularGrid: boolean
  grid: Int32Array
  frontMean: Float32Array
  allMean: Float32Array
  rightBands: number[][]
  leftBands: number[][]
  frontMask: Uint8Array
}

const tableCache = new WeakMap<HeadLight, TableCache>()

function buildCache(light: HeadLight): TableCache {
  const nPlaces = light.places.length
  const nSpots = nPlaces > 0 ? Math.floor(light.share.length / nPlaces) : 0
  const shareF = new Float32Array(nPlaces * nSpots)
  for (let i = 0; i < shareF.length; i++) shareF[i] = light.share[i] / 255

  const sides = [...new Set(light.places.map((p) => p.side))].sort((a, b) => a - b)
  const rises = [...new Set(light.places.map((p) => p.rise))].sort((a, b) => a - b)
  const sizes = [...new Set(light.places.map((p) => p.size))].sort((a, b) => a - b)

  const sideIndex = new Map(sides.map((v, i) => [v, i]))
  const riseIndex = new Map(rises.map((v, i) => [v, i]))
  const sizeIndex = new Map(sizes.map((v, i) => [v, i]))

  const nS = sides.length
  const nR = rises.length
  const nZ = sizes.length
  const grid = new Int32Array(nS * nR * nZ).fill(-1)
  for (let p = 0; p < nPlaces; p++) {
    const pl = light.places[p]
    const si = sideIndex.get(pl.side)!
    const ri = riseIndex.get(pl.rise)!
    const zi = sizeIndex.get(pl.size)!
    grid[(si * nR + ri) * nZ + zi] = p
  }

  let sideStep = nS > 1 ? sides[1] - sides[0] : 10
  let riseStep = nR > 1 ? rises[1] - rises[0] : 10
  let isRegularGrid = nS >= 4 && nR >= 2 && sideStep > 0 && riseStep > 0 && Math.abs(nS * sideStep - 360) < 1e-3
  if (isRegularGrid) {
    for (let i = 1; i < nS; i++) if (Math.abs(sides[i] - sides[i - 1] - sideStep) > 1e-3) isRegularGrid = false
    for (let i = 1; i < nR; i++) if (Math.abs(rises[i] - rises[i - 1] - riseStep) > 1e-3) isRegularGrid = false
    if (isRegularGrid) {
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] < 0) {
          isRegularGrid = false
          break
        }
      }
    }
  }

  const frontMask = new Uint8Array(nSpots)
  let frontCount = 0
  for (let i = 0; i < nSpots; i++) {
    if (i < SPOTS.length ? SPOTS[i].n[2] > 0.35 : true) {
      frontMask[i] = 1
      frontCount++
    }
  }
  if (frontCount === 0) {
    frontMask.fill(1)
    frontCount = nSpots
  }

  const frontMean = new Float32Array(nPlaces)
  const allMean = new Float32Array(nPlaces)
  for (let p = 0; p < nPlaces; p++) {
    const base = p * nSpots
    let fs = 0
    let as = 0
    for (let i = 0; i < nSpots; i++) {
      const v = shareF[base + i]
      as += v
      if (frontMask[i]) fs += v
    }
    frontMean[p] = frontCount > 0 ? fs / frontCount : 0
    allMean[p] = nSpots > 0 ? as / nSpots : 0
  }

  const pickBands = (sign: 1 | -1): number[][] =>
    CHEEK_BANDS.map(([lo, hi]) => {
      const idxs: number[] = []
      const limit = Math.min(nSpots, SPOTS.length)
      for (let i = 0; i < limit; i++) {
        const s = SPOTS[i]
        const az = sign * Math.atan2(s.n[0], s.n[2]) * DEG
        const el = Math.asin(clamp(s.n[1], -1, 1)) * DEG
        if (az >= lo && az < hi && Math.abs(el) < 30 && s.at[1] > -0.06 && s.at[1] < 0.05) idxs.push(i)
      }
      return idxs
    }).filter((b) => b.length > 0)

  const rightBands = pickBands(1)
  const leftBands = pickBands(-1)

  return {
    nSpots,
    shareF,
    sides,
    rises,
    sizes,
    sideStep,
    riseStep,
    isRegularGrid,
    grid,
    frontMean,
    allMean,
    rightBands,
    leftBands,
    frontMask,
  }
}

function getCache(light: HeadLight): TableCache {
  let c = tableCache.get(light)
  if (!c) {
    c = buildCache(light)
    tableCache.set(light, c)
  }
  return c
}

/** Angular separation (degrees) between two `(side, rise)` directions on the sphere. */
function angularSeparation(a: { side: number; rise: number }, b: { side: number; rise: number }): number {
  const ar = a.rise * RAD
  const br = b.rise * RAD
  const ds = wrap180(a.side - b.side) * RAD
  const cos = clamp(Math.sin(ar) * Math.sin(br) + Math.cos(ar) * Math.cos(br) * Math.cos(ds), -1, 1)
  return Math.acos(cos) * DEG
}

/** Maps a modifier angular diameter to Catchlight's three perceptual softness bands: hard, medium, soft. */
function sizeBand(size: number): number {
  return size <= 12 ? 0 : size <= 32 ? 1 : 2
}

/** Bilinearly samples a continuous `(side, rise)` at discrete `size` from the cached grid into `out`. */
function samplePlace(cache: TableCache, light: HeadLight, place: Place, out: Float32Array): void {
  const { nSpots, shareF, sides, rises, sizes, sideStep, riseStep, isRegularGrid, grid } = cache
  if (!isRegularGrid) {
    let best = 0
    let bestD = Infinity
    for (let p = 0; p < light.places.length; p++) {
      const q = light.places[p]
      const d = Math.abs(wrap180(q.side - place.side)) + Math.abs(q.rise - place.rise) + Math.abs(q.size - place.size)
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    out.set(shareF.subarray(best * nSpots, (best + 1) * nSpots))
    return
  }

  let zi = 0
  let bestZ = Infinity
  for (let i = 0; i < sizes.length; i++) {
    const d = Math.abs(sizes[i] - place.size)
    if (d < bestZ) {
      bestZ = d
      zi = i
    }
  }

  const nS = sides.length
  const nR = rises.length
  const nZ = sizes.length
  const rawS = (((wrap180(place.side) - sides[0]) / sideStep) % nS + nS) % nS
  const s0 = Math.floor(rawS) % nS
  const s1 = (s0 + 1) % nS
  const ts = rawS - Math.floor(rawS)

  const clampedR = clamp(place.rise, rises[0], rises[nR - 1])
  const rawR = (clampedR - rises[0]) / riseStep
  const r0 = Math.min(nR - 2, Math.max(0, Math.floor(rawR)))
  const r1 = r0 + 1
  const tr = clamp(rawR - r0, 0, 1)

  const b00 = grid[(s0 * nR + r0) * nZ + zi] * nSpots
  const b10 = grid[(s1 * nR + r0) * nZ + zi] * nSpots
  const b01 = grid[(s0 * nR + r1) * nZ + zi] * nSpots
  const b11 = grid[(s1 * nR + r1) * nZ + zi] * nSpots

  const w00 = (1 - ts) * (1 - tr)
  const w10 = ts * (1 - tr)
  const w01 = (1 - ts) * tr
  const w11 = ts * tr

  for (let i = 0; i < nSpots; i++) {
    out[i] = shareF[b00 + i] * w00 + shareF[b10 + i] * w10 + shareF[b01 + i] * w01 + shareF[b11 + i] * w11
  }
}

/** Cheek-to-cheek stops ratio matching `meter.ts` `ratio` (`[20, 35, 50, 65]` degree bands). */
function mixDepth(cache: TableCache, mix: Float32Array, mainSide: number): number {
  if (cache.rightBands.length === 0 || cache.leftBands.length === 0) return 0
  const on = Math.sign(mainSide) || 1
  const meanBands = (bands: number[][]) => {
    let total = 0
    for (let b = 0; b < bands.length; b++) {
      const idxs = bands[b]
      let sum = 0
      for (let k = 0; k < idxs.length; k++) sum += mix[idxs[k]]
      total += sum / idxs.length
    }
    return total / bands.length
  }
  const lit = meanBands(on > 0 ? cache.rightBands : cache.leftBands)
  const dark = meanBands(on > 0 ? cache.leftBands : cache.rightBands)
  if (dark <= 1e-9) return 8
  return clamp(Math.log2(lit / dark), 0, 8)
}

interface Obs {
  measIdx: Int32Array
  sMeas: Float32Array
  sumSMeas: number
  blackIdx: Int32Array
  sBlack: Float32Array
  uMeas: Float32Array
  uBlack: Float32Array
}

interface FitScore {
  loss: number
  gamma: number
  c: number
}

/**
 * Solves robust `(c, gamma)` (`gamma` in `[0.6, 1.6]`) and evaluates Cauchy stops-space
 * loss (with one-sided Cauchy hinge on violated black spots and a weak prior on `gamma`).
 */
function scoreFromU(obs: Obs, irls = false): FitScore {
  const { sMeas, sumSMeas, sBlack, uMeas, uBlack } = obs
  const n1 = sMeas.length
  const n2 = sBlack.length

  let su = 0
  let suu = 0
  let sus = 0
  for (let k = 0; k < n1; k++) {
    const u = uMeas[k]
    su += u
    suu += u * u
    sus += u * sMeas[k]
  }
  const mu = su / n1
  const ms = sumSMeas / n1
  const varU = suu - n1 * mu * mu
  const covUS = sus - n1 * mu * ms
  const priorInit = GAMMA_PRIOR * n1
  let gamma = varU > 1e-10 ? clamp((covUS + priorInit * GAMMA_CENTER) / (varU + priorInit), MIN_CONTRAST, MAX_CONTRAST) : GAMMA_CENTER
  let c = ms - gamma * mu

  // Iteratively reweighted least squares under Cauchy weights (1 step during fast screening, 3 during refinement)
  const steps = irls ? 3 : 1
  for (let iter = 0; iter < steps; iter++) {
    let sw = 0
    let wSu = 0
    let wSuu = 0
    let wSus = 0
    let wSs = 0
    for (let k = 0; k < n1; k++) {
      const u = uMeas[k]
      const s = sMeas[k]
      const r = c + gamma * u - s
      const w = 1 / (1 + (r * r) / CAUCHY_D2)
      sw += w
      wSu += w * u
      wSuu += w * u * u
      wSus += w * u * s
      wSs += w * s
    }
    for (let k = 0; k < n2; k++) {
      const ub = uBlack[k]
      const sb = sBlack[k]
      const viol = sb - (c + gamma * ub)
      if (viol > 0) {
        const w = 1 / (1 + (viol * viol) / BLACK_D2)
        sw += w
        wSu += w * ub
        wSuu += w * ub * ub
        wSus += w * ub * sb
        wSs += w * sb
      }
    }
    if (sw <= 1e-9) break
    const wmu = wSu / sw
    const wms = wSs / sw
    const wVarU = wSuu - sw * wmu * wmu
    const wCovUS = wSus - sw * wmu * wms
    const priorW = GAMMA_PRIOR * sw
    const nextG = wVarU > 1e-10 ? clamp((wCovUS + priorW * GAMMA_CENTER) / (wVarU + priorW), MIN_CONTRAST, MAX_CONTRAST) : GAMMA_CENTER
    const nextC = wms - nextG * wmu
    const converged = Math.abs(nextG - gamma) < 1e-4 && Math.abs(nextC - c) < 1e-4
    gamma = nextG
    c = nextC
    if (converged) break
  }

  let lossSum = 0
  for (let k = 0; k < n1; k++) {
    const r = c + gamma * uMeas[k] - sMeas[k]
    lossSum += CAUCHY_D2 * Math.log(1 + (r * r) / CAUCHY_D2)
  }
  for (let k = 0; k < n2; k++) {
    const viol = sBlack[k] - (c + gamma * uBlack[k])
    if (viol > 0) lossSum += BLACK_D2 * Math.log(1 + (viol * viol) / BLACK_D2)
  }
  const reg = GAMMA_PRIOR * (gamma - GAMMA_CENTER) * (gamma - GAMMA_CENTER)
  return { loss: lossSum / n1 + reg, gamma, c }
}

/** Evaluates stops-space loss for a linear mix `mix[i] + even`. */
function scoreLinearMix(obs: Obs, mix: Float32Array, even: number, irls = false): FitScore {
  const { measIdx, blackIdx, uMeas, uBlack } = obs
  const n1 = measIdx.length
  const n2 = blackIdx.length
  for (let k = 0; k < n1; k++) {
    const m = mix[measIdx[k]] + even
    uMeas[k] = m > FLOOR_MEAS ? -Math.log2(m) : LOG2_FLOOR_MEAS
  }
  for (let k = 0; k < n2; k++) {
    const m = mix[blackIdx[k]] + even
    uBlack[k] = m > FLOOR_BLACK ? -Math.log2(m) : LOG2_FLOOR_BLACK
  }
  return scoreFromU(obs, irls)
}

/** Evaluates stops-space Cauchy loss for pure even (constant) light across the face. */
function scoreEvenOnly(obs: Obs): number {
  const { sMeas, sumSMeas, sBlack } = obs
  const n1 = sMeas.length
  const n2 = sBlack.length
  let c = sumSMeas / n1
  for (let iter = 0; iter < 3; iter++) {
    let sw = 0
    let wSs = 0
    for (let k = 0; k < n1; k++) {
      const r = c - sMeas[k]
      const w = 1 / (1 + (r * r) / CAUCHY_D2)
      sw += w
      wSs += w * sMeas[k]
    }
    for (let k = 0; k < n2; k++) {
      const viol = sBlack[k] - c
      if (viol > 0) {
        const w = 1 / (1 + (viol * viol) / BLACK_D2)
        sw += w
        wSs += w * sBlack[k]
      }
    }
    if (sw > 1e-9) c = wSs / sw
  }
  let lossSum = 0
  for (let k = 0; k < n1; k++) {
    const r = c - sMeas[k]
    lossSum += CAUCHY_D2 * Math.log(1 + (r * r) / CAUCHY_D2)
  }
  for (let k = 0; k < n2; k++) {
    const viol = sBlack[k] - c
    if (viol > 0) lossSum += BLACK_D2 * Math.log(1 + (viol * viol) / BLACK_D2)
  }
  return lossSum / n1
}

/** Optimizes continuous `even >= 0` for a fixed linear light vector `mix` in stops space. */
function optimizeEven(obs: Obs, mix: Float32Array, seedEven?: number): { even: number; score: FitScore } {
  let bestEven = 0
  let bestScore = scoreLinearMix(obs, mix, 0, true)

  const grid = seedEven !== undefined && seedEven > 0 ? [...SCREEN_EVENS, seedEven] : SCREEN_EVENS
  for (let i = 0; i < grid.length; i++) {
    const e = grid[i]
    if (e === 0) continue
    const sc = scoreLinearMix(obs, mix, e, true)
    if (sc.loss < bestScore.loss) {
      bestScore = sc
      bestEven = e
    }
  }

  // Golden-section refinement in log-even space around the best bracket
  let lo = bestEven > 0 ? Math.log(Math.max(bestEven / 3.5, 1e-4)) : Math.log(1e-4)
  let hi = bestEven > 0 ? Math.log(Math.min(bestEven * 3.5, 12)) : Math.log(0.05)
  const phi = 0.6180339887498949
  let x1 = hi - phi * (hi - lo)
  let x2 = lo + phi * (hi - lo)
  let f1 = scoreLinearMix(obs, mix, Math.exp(x1), true)
  let f2 = scoreLinearMix(obs, mix, Math.exp(x2), true)

  for (let iter = 0; iter < 12; iter++) {
    if (f1.loss < f2.loss) {
      hi = x2
      x2 = x1
      f2 = f1
      x1 = hi - phi * (hi - lo)
      f1 = scoreLinearMix(obs, mix, Math.exp(x1), true)
    } else {
      lo = x1
      x1 = x2
      f1 = f2
      x2 = lo + phi * (hi - lo)
      f2 = scoreLinearMix(obs, mix, Math.exp(x2), true)
    }
  }

  const candEven = f1.loss <= f2.loss ? Math.exp(x1) : Math.exp(x2)
  const candScore = f1.loss <= f2.loss ? f1 : f2
  if (candScore.loss < bestScore.loss) {
    bestEven = candEven
    bestScore = candScore
  }
  // Snap negligible even (< 5e-4) to clean 0 if 0 fits equally well
  if (bestEven < 5e-4) {
    const z = scoreLinearMix(obs, mix, 0, true)
    if (z.loss <= bestScore.loss + 1e-6) {
      bestEven = 0
      bestScore = z
    }
  }
  return { even: bestEven, score: bestScore }
}

interface SingleFit {
  side: number
  rise: number
  size: number
  even: number
  score: FitScore
}

/** Refines continuous `(side, rise, even)` for a fixed `size` via pattern search on the bilinear table. */
function refineSingle(
  cache: TableCache,
  light: HeadLight,
  obs: Obs,
  init: { side: number; rise: number; size: number; even: number },
  scratch: Float32Array,
  sideBound?: { minDistFrom: number; minDeg: number },
  riseBound?: { minDistFrom: number; minDeg: number },
): SingleFit {
  const minRise = cache.rises[0]
  const maxRise = cache.rises[cache.rises.length - 1]
  let side = wrap180(init.side)
  let rise = clamp(init.rise, minRise, maxRise)
  const size = init.size

  const allowed = (s: number, r: number): boolean => {
    if (sideBound && Math.abs(wrap180(s - sideBound.minDistFrom)) < sideBound.minDeg) return false
    if (riseBound && Math.abs(r - riseBound.minDistFrom) < riseBound.minDeg) return false
    return true
  }

  samplePlace(cache, light, { side, rise, size }, scratch)
  let { even, score } = optimizeEven(obs, scratch, init.even)

  if (!cache.isRegularGrid) return { side, rise, size, even, score }

  let logE = Math.log(Math.max(even, 1e-4))
  let stepA = 5
  let stepE = 0.45

  for (let round = 0; round < 4; round++) {
    let improved = true
    let passes = 0
    while (improved && passes < 6) {
      improved = false
      passes++

      // Try stepping side
      for (const ds of [-stepA, stepA]) {
        const ns = wrap180(side + ds)
        if (!allowed(ns, rise)) continue
        samplePlace(cache, light, { side: ns, rise, size }, scratch)
        const sc = scoreLinearMix(obs, scratch, even, true)
        if (sc.loss < score.loss - 1e-7) {
          side = ns
          score = sc
          improved = true
          break
        }
      }

      // Try stepping rise
      for (const dr of [-stepA, stepA]) {
        const nr = clamp(rise + dr, minRise, maxRise)
        if (nr === rise || !allowed(side, nr)) continue
        samplePlace(cache, light, { side, rise: nr, size }, scratch)
        const sc = scoreLinearMix(obs, scratch, even, true)
        if (sc.loss < score.loss - 1e-7) {
          rise = nr
          score = sc
          improved = true
          break
        }
      }

      // Try stepping even (and zero)
      samplePlace(cache, light, { side, rise, size }, scratch)
      for (const candE of [even > 0 ? Math.exp(clamp(logE - stepE, -9.5, 2.5)) : 0, Math.exp(clamp(logE + stepE, -9.5, 2.5)), 0]) {
        if (candE === even) continue
        const sc = scoreLinearMix(obs, scratch, candE, true)
        if (sc.loss < score.loss - 1e-7) {
          even = candE
          logE = Math.log(Math.max(even, 1e-4))
          score = sc
          improved = true
          break
        }
      }
    }
    stepA *= 0.45
    stepE *= 0.5
  }

  samplePlace(cache, light, { side, rise, size }, scratch)
  const finalE = optimizeEven(obs, scratch, even)
  if (finalE.score.loss <= score.loss) {
    even = finalE.even
    score = finalE.score
  }

  return { side, rise, size, even, score }
}

/**
 * Smooth physical log-likelihood penalty (in stops^2 units) from corneal catchlight angular
 * size, faded to zero for grazing side/back lights (> 75° from gaze/front) or angularly
 * inconsistent directions.
 */
function eyeSizePenalty(place: Place, eyes: EyeCatchlight | null | undefined): number {
  if (!eyes || eyes.strength <= 0) return 0
  const sideW = clamp((105 - Math.abs(wrap180(place.side))) / 25, 0, 1)
  if (sideW <= 0) return 0
  if (eyes.absentAtHint) {
    // Open front-lit iris had no resolved catchlight: rules out large softboxes, compatible with hard
    const oct = Math.max(0, Math.log2(Math.max(place.size, 1) / 8))
    return EYE_ABSENT_WEIGHT * eyes.strength * sideW * oct * oct
  }
  const sep = angularSeparation(place, eyes)
  const angW = clamp((80 - sep) / 25, 0, 1)
  if (angW <= 0) return 0
  const oct = Math.log2(Math.max(place.size, 1) / Math.max(eyes.sizeDeg, 1))
  return EYE_SIZE_WEIGHT * eyes.strength * angW * sideW * oct * oct
}

/**
 * Matches bare-skin brightness falls (`Falls`) against the precomputed head-lighting table (`HeadLight`),
 * optionally incorporating corneal catchlight evidence (`eyes`) when selecting modifier softness.
 * Returns `null` when there are too few usable spots, the light is flat/even, or only backlight reaches the head.
 */
export function match(
  falls: Falls,
  light: HeadLight,
  eyes?: EyeCatchlight | null,
  headYaw = 0,
): Match | null {
  const nPlaces = light.places.length
  if (nPlaces === 0) return null
  const cache = getCache(light)
  const nSpots = cache.nSpots
  if (nSpots === 0 || falls.stops.length !== nSpots || falls.use.length !== nSpots) return null

  // Collect usable spots (`use === 1` measured, `use === 2` black)
  let rawUsable = 0
  let rawMeas = 0
  const filterNostrils = nSpots === NOSTRIL_MASK.length
  const measList: number[] = []
  const blackList: number[] = []
  for (let i = 0; i < nSpots; i++) {
    const u = falls.use[i]
    const s = falls.stops[i]
    if (!Number.isFinite(s)) continue
    if (u === 1) {
      rawUsable++
      rawMeas++
      if (!filterNostrils || !NOSTRIL_MASK[i]) measList.push(i)
    } else if (u === 2) {
      rawUsable++
      if (!filterNostrils || !NOSTRIL_MASK[i]) blackList.push(i)
    }
  }
  if (rawUsable < MIN_USABLE_SPOTS || rawMeas < MIN_MEASURED_SPOTS) return null
  const n1 = measList.length
  const n2 = blackList.length
  if (n1 < MIN_MEASURED_SPOTS) return null

  const measIdx = Int32Array.from(measList)
  const blackIdx = Int32Array.from(blackList)
  const sMeas = new Float32Array(n1)
  const sBlack = new Float32Array(n2)
  let sumSMeas = 0
  for (let k = 0; k < n1; k++) {
    const s = falls.stops[measIdx[k]]
    sMeas[k] = s
    sumSMeas += s
  }
  for (let k = 0; k < n2; k++) sBlack[k] = falls.stops[blackIdx[k]]

  const obs: Obs = {
    measIdx,
    sMeas,
    sumSMeas,
    blackIdx,
    sBlack,
    uMeas: new Float32Array(n1),
    uBlack: new Float32Array(n2),
  }

  const evenOnlyLoss = scoreEvenOnly(obs)
  if (Math.sqrt(evenOnlyLoss) < 0.05) return null

  // Stage 1: Exact stops-space screening across all places × 9 even levels using Uint8 log2 LUTs
  const placeLoss = new Float32Array(nPlaces)
  const placeEven = new Float32Array(nPlaces)
  const share = light.share
  const uMeas = obs.uMeas
  const uBlack = obs.uBlack

  for (let p = 0; p < nPlaces; p++) {
    const base = p * nSpots
    let bestL = Infinity
    let bestE = 0
    for (let ei = 0; ei < SCREEN_EVENS.length; ei++) {
      const lutM = SCREEN_LUTS_MEAS[ei]
      for (let k = 0; k < n1; k++) uMeas[k] = lutM[share[base + measIdx[k]]]
      if (n2 > 0) {
        const lutB = SCREEN_LUTS_BLACK[ei]
        for (let k = 0; k < n2; k++) uBlack[k] = lutB[share[base + blackIdx[k]]]
      }
      const sc = scoreFromU(obs, false)
      if (sc.loss < bestL) {
        bestL = sc.loss
        bestE = SCREEN_EVENS[ei]
      }
    }
    placeLoss[p] = bestL
    placeEven[p] = bestE
  }

  // Stage 2: Select diverse top candidates across all 4 sizes and refine continuously in (side, rise, even)
  const order = Array.from({ length: nPlaces }, (_, i) => i).sort((a, b) => placeLoss[a] - placeLoss[b])
  const seeds: number[] = []
  const bySizeCount = new Map<number, number>()
  const addSeed = (idx: number, minSep: number): boolean => {
    const pl = light.places[idx]
    for (const s of seeds) {
      const q = light.places[s]
      if (q.size === pl.size && angularSeparation(q, pl) < minSep) return false
    }
    seeds.push(idx)
    return true
  }

  for (const idx of order) {
    const sz = light.places[idx].size
    const count = bySizeCount.get(sz) ?? 0
    if (count >= 3) continue
    if (addSeed(idx, 20)) bySizeCount.set(sz, count + 1)
    if (seeds.length >= cache.sizes.length * 3) break
  }

  const scratch = new Float32Array(nSpots)
  const refined: SingleFit[] = seeds.map((idx) =>
    refineSingle(
      cache,
      light,
      obs,
      { ...light.places[idx], even: placeEven[idx] },
      scratch,
    ),
  )
  refined.sort((a, b) => a.score.loss - b.score.loss)

  // Also test all 4 modifier sizes right at the top refined direction so a coarse grid mismatch never biases softness
  const topDir = refined[0]
  for (const sz of cache.sizes) {
    if (sz === topDir.size) continue
    refined.push(
      refineSingle(cache, light, obs, { side: topDir.side, rise: topDir.rise, size: sz, even: topDir.even }, scratch),
    )
  }
  refined.sort((a, b) => a.score.loss + eyeSizePenalty(a, eyes) - (b.score.loss + eyeSizePenalty(b, eyes)))
  const best1 = refined[0]

  // Stage 3: Greedy forward multi-light fit (up to 3 lights total) only when it substantially lowers stops error
  const activeLights: (Place & { share: number })[] = [{ side: best1.side, rise: best1.rise, size: best1.size, share: 1 }]
  let activeEven = best1.even
  let activeScore = best1.score

  const lightVecs: Float32Array[] = [new Float32Array(nSpots)]
  samplePlace(cache, light, activeLights[0], lightVecs[0])

  const mixBuf = new Float32Array(nSpots)
  const candBuf = new Float32Array(nSpots)
  const buildMix = (out: Float32Array) => {
    out.fill(0)
    for (let l = 0; l < activeLights.length; l++) {
      const w = activeLights[l].share
      const v = lightVecs[l]
      for (let i = 0; i < nSpots; i++) out[i] += w * v[i]
    }
  }

  while (activeLights.length < MAX_LIGHTS && Math.sqrt(activeScore.loss) >= 0.05) {
    buildMix(mixBuf)
    // Steepest-descent stops-space screening for the next light across all angularly separated places
    const grad = new Float32Array(nSpots)
    for (let k = 0; k < n1; k++) {
      const i = measIdx[k]
      const m = mixBuf[i] + activeEven
      const u = m > FLOOR_MEAS ? -Math.log2(m) : LOG2_FLOOR_MEAS
      const pred = activeScore.c + activeScore.gamma * u
      const r = pred - sMeas[k]
      grad[i] = clamp(r, -2, 2) / Math.max(m, 0.02)
    }
    for (let k = 0; k < n2; k++) {
      const i = blackIdx[k]
      const m = mixBuf[i] + activeEven
      const u = m > FLOOR_BLACK ? -Math.log2(m) : LOG2_FLOOR_BLACK
      const pred = activeScore.c + activeScore.gamma * u
      if (sBlack[k] - pred > -0.5) grad[i] = -2 / Math.max(m, 0.02)
    }

    const candScores: { p: number; score: number }[] = []
    for (let p = 0; p < nPlaces; p++) {
      const pl = light.places[p]
      let tooClose = false
      for (const cur of activeLights) {
        if (angularSeparation(pl, cur) < MIN_SEPARATION_DEG) {
          tooClose = true
          break
        }
      }
      if (tooClose) continue
      const base = p * nSpots
      let dot = 0
      let normSq = 0
      for (let i = 0; i < nSpots; i++) {
        const v = cache.shareF[base + i]
        dot += grad[i] * v
        normSq += v * v
      }
      if (dot > 0 && normSq > 1e-6) candScores.push({ p, score: dot / Math.sqrt(normSq) })
    }
    if (candScores.length === 0) break
    candScores.sort((a, b) => b.score - a.score)

    // Pick up to 10 diverse secondary-light proposals
    const proposals: number[] = []
    for (const c of candScores) {
      const pl = light.places[c.p]
      if (proposals.every((q) => angularSeparation(light.places[q], pl) >= 20)) {
        proposals.push(c.p)
        if (proposals.length >= 10) break
      }
    }

    let bestAdd: { place: Place; weight: number; even: number; score: FitScore } | null = null
    for (const pIdx of proposals) {
      const pl = light.places[pIdx]
      const row = cache.shareF.subarray(pIdx * nSpots, (pIdx + 1) * nSpots)
      for (const w of [0.15, 0.3, 0.55, 0.9]) {
        for (let i = 0; i < nSpots; i++) candBuf[i] = mixBuf[i] + w * row[i]
        for (const e of [0, activeEven * 0.35, activeEven]) {
          const sc = scoreLinearMix(obs, candBuf, e, true)
          if (!bestAdd || sc.loss < bestAdd.score.loss) {
            bestAdd = { place: { ...pl }, weight: w, even: e, score: sc }
          }
        }
      }
    }
    if (!bestAdd) break

    // Jointly refine the added light's (side, rise, weight, even)
    let addSide = bestAdd.place.side
    let addRise = bestAdd.place.rise
    const addSize = bestAdd.place.size
    let addW = bestAdd.weight
    let addEven = bestAdd.even
    let addScore = bestAdd.score
    const minRise = cache.rises[0]
    const maxRise = cache.rises[cache.rises.length - 1]
    const addVec = new Float32Array(nSpots)

    const evalAdd = (s: number, r: number, w: number, e: number): FitScore => {
      samplePlace(cache, light, { side: s, rise: r, size: addSize }, addVec)
      for (let i = 0; i < nSpots; i++) candBuf[i] = mixBuf[i] + w * addVec[i]
      return scoreLinearMix(obs, candBuf, e, true)
    }

    let stepA = 5
    let stepW = 0.2
    for (let round = 0; round < 3; round++) {
      for (const ds of [-stepA, stepA]) {
        const ns = wrap180(addSide + ds)
        if (activeLights.some((cur) => angularSeparation({ side: ns, rise: addRise }, cur) < MIN_SEPARATION_DEG)) continue
        const sc = evalAdd(ns, addRise, addW, addEven)
        if (sc.loss < addScore.loss - 1e-7) {
          addSide = ns
          addScore = sc
        }
      }
      for (const dr of [-stepA, stepA]) {
        const nr = clamp(addRise + dr, minRise, maxRise)
        if (nr === addRise || activeLights.some((cur) => angularSeparation({ side: addSide, rise: nr }, cur) < MIN_SEPARATION_DEG)) continue
        const sc = evalAdd(addSide, nr, addW, addEven)
        if (sc.loss < addScore.loss - 1e-7) {
          addRise = nr
          addScore = sc
        }
      }
      for (const factor of [1 - stepW, 1 + stepW]) {
        const nw = clamp(addW * factor, 0.05, 4)
        const sc = evalAdd(addSide, addRise, nw, addEven)
        if (sc.loss < addScore.loss - 1e-7) {
          addW = nw
          addScore = sc
        }
      }
      samplePlace(cache, light, { side: addSide, rise: addRise, size: addSize }, addVec)
      for (let i = 0; i < nSpots; i++) candBuf[i] = mixBuf[i] + addW * addVec[i]
      const optE = optimizeEven(obs, candBuf, addEven)
      if (optE.score.loss < addScore.loss) {
        addEven = optE.even
        addScore = optE.score
      }
      stepA *= 0.5
      stepW *= 0.5
    }

    // Strict significance gate so single-light photos never split into spurious extra lights
    const maxShare = Math.max(addW, ...activeLights.map((l) => l.share))
    const relShare = addW / maxShare
    const rmseOld = Math.sqrt(activeScore.loss)
    const rmseNew = Math.sqrt(addScore.loss)
    const accepted =
      relShare >= 0.12 &&
      addScore.loss < activeScore.loss * 0.65 &&
      rmseOld - rmseNew >= 0.025 &&
      activeLights.every((cur) => angularSeparation({ side: addSide, rise: addRise }, cur) >= MIN_SEPARATION_DEG)

    if (!accepted) break

    const addedVec = new Float32Array(nSpots)
    samplePlace(cache, light, { side: addSide, rise: addRise, size: addSize }, addedVec)
    activeLights.push({ side: addSide, rise: addRise, size: addSize, share: addW })
    lightVecs.push(addedVec)
    activeEven = addEven
    activeScore = addScore
  }

  // Order lights: strongest front-of-face or camera-front key light first, normalize shares so main light = 1
  const frontContrib = (idx: number): number => {
    const v = lightVecs[idx]
    let fSum = 0
    let fCnt = 0
    for (let i = 0; i < nSpots; i++) {
      if (cache.frontMask[i]) {
        fSum += v[i]
        fCnt++
      }
    }
    let mSum = 0
    for (let k = 0; k < n1; k++) mSum += v[measIdx[k]]
    const fMean = fCnt > 0 ? fSum / fCnt : 0
    const mMean = n1 > 0 ? mSum / n1 : 0
    return activeLights[idx].share * Math.max(fMean, mMean)
  }

  const frontIndices = activeLights
    .map((l, idx) => ({
      idx,
      side: Math.abs(wrap180(l.side)),
      worldSide: Math.abs(wrap180(l.side + headYaw)),
      contrib: frontContrib(idx),
    }))
    .filter((x) => (x.side <= MAX_FRONT_SIDE || x.worldSide <= MAX_CAMERA_FRONT_SIDE) && x.contrib > 1e-4)

  if (frontIndices.length === 0) return null

  frontIndices.sort((a, b) => b.contrib - a.contrib)
  const mainIdx = frontIndices[0].idx

  const orderedIndices = [
    mainIdx,
    ...activeLights
      .map((_, idx) => idx)
      .filter((idx) => idx !== mainIdx)
      .sort((a, b) => activeLights[b].share - activeLights[a].share),
  ].slice(0, MAX_LIGHTS)

  const mainShare = activeLights[mainIdx].share
  if (mainShare <= 1e-9) return null

  const lights = orderedIndices.map((idx) => ({
    side: wrap180(activeLights[idx].side),
    rise: activeLights[idx].rise,
    size: activeLights[idx].size,
    share: activeLights[idx].share / mainShare,
  }))
  const even = activeEven / mainShare

  // Reject even-light-only or noise-only fits where directional light fails to explain the face,
  // while accepting soft frontal / giant-softbox portraits with gentler ~1 stop falloff.
  const evenRmse = Math.sqrt(evenOnlyLoss)
  const bestRmse = Math.sqrt(activeScore.loss)
  const r2 = evenOnlyLoss > 1e-12 ? 1 - activeScore.loss / evenOnlyLoss : 0
  if (r2 < 0.16 || evenRmse - bestRmse < 0.025 || even > 12) return null

  // Compute un-contrasted linear light mix and cheek-to-cheek `depth` matching `meter.ts` `ratio`
  const finalVecs = orderedIndices.map((idx) => lightVecs[idx])
  const finalMix = new Float32Array(nSpots)
  finalMix.fill(even)
  for (let l = 0; l < lights.length; l++) {
    const w = lights[l].share
    const v = finalVecs[l]
    for (let i = 0; i < nSpots; i++) finalMix[i] += w * v[i]
  }
  const depth = mixDepth(cache, finalMix, lights[0].side)

  // Compute confidence (`sure`) from profile-likelihood separation of rival places and shadow depths
  const secondaryMix = new Float32Array(nSpots)
  for (let l = 1; l < lights.length; l++) {
    const w = lights[l].share
    const v = finalVecs[l]
    for (let i = 0; i < nSpots; i++) secondaryMix[i] += w * v[i]
  }
  const main = lights[0]

  const evalRivalMain = (place: Place): number => {
    samplePlace(cache, light, place, scratch)
    if (lights.length > 1) {
      for (let i = 0; i < nSpots; i++) scratch[i] += secondaryMix[i]
    }
    return optimizeEven(obs, scratch, even).score.loss
  }

  // Side confidence: best rival at least 20° away in `side`
  let sideAltLoss = Infinity
  let checkedSide = 0
  for (const idx of order) {
    const pl = light.places[idx]
    if (Math.abs(wrap180(pl.side - main.side)) < 20) continue
    const loss =
      lights.length === 1
        ? refineSingle(cache, light, obs, { ...pl, even: placeEven[idx] }, scratch, { minDistFrom: main.side, minDeg: 20 }).score.loss
        : evalRivalMain(pl)
    if (loss < sideAltLoss) sideAltLoss = loss
    if (++checkedSide >= 3) break
  }

  // Rise confidence: best rival at least 20° away in `rise`
  let riseAltLoss = Infinity
  let checkedRise = 0
  for (const idx of order) {
    const pl = light.places[idx]
    if (Math.abs(pl.rise - main.rise) < 20) continue
    const loss =
      lights.length === 1
        ? refineSingle(cache, light, obs, { ...pl, even: placeEven[idx] }, scratch, undefined, { minDistFrom: main.rise, minDeg: 20 }).score.loss
        : evalRivalMain(pl)
    if (loss < riseAltLoss) riseAltLoss = loss
    if (++checkedRise >= 3) break
  }

  // Size confidence: best rival in a different softness class (hard / medium / soft)
  const mainBand = sizeBand(main.size)
  const mainEyePen = eyeSizePenalty(main, eyes)
  let sizeAltLoss = Infinity
  for (const fit of refined) {
    if (sizeBand(fit.size) !== mainBand) {
      const pen = eyeSizePenalty(fit, eyes)
      if (lights.length === 1) {
        const tot = fit.score.loss + pen
        if (tot < sizeAltLoss) sizeAltLoss = tot
      } else {
        const loss = evalRivalMain(fit) + pen
        if (loss < sizeAltLoss) sizeAltLoss = loss
      }
    }
  }
  if (!Number.isFinite(sizeAltLoss)) {
    for (const idx of order) {
      const pl = light.places[idx]
      if (sizeBand(pl.size) !== mainBand) {
        sizeAltLoss = evalRivalMain(pl) + eyeSizePenalty(pl, eyes)
        break
      }
    }
  }

  // Depth confidence: shift `even` so `depth` moves by ±0.75 stops and measure how much worse the fit gets
  const baseNoEven = new Float32Array(nSpots)
  for (let i = 0; i < nSpots; i++) baseNoEven[i] = finalMix[i] - even
  const depthAtEven = (e: number): number => {
    for (let i = 0; i < nSpots; i++) candBuf[i] = baseNoEven[i] + e
    return mixDepth(cache, candBuf, main.side)
  }

  const findEvenForDepth = (targetDepth: number): number | null => {
    const d0 = depthAtEven(0)
    if (targetDepth > d0 + 1e-3) return null
    let lo = 0
    let hi = Math.max(even * 4, 1)
    while (depthAtEven(hi) > targetDepth && hi < 64) hi *= 2
    if (depthAtEven(hi) > targetDepth + 0.02) return null
    for (let iter = 0; iter < 18; iter++) {
      const mid = 0.5 * (lo + hi)
      if (depthAtEven(mid) > targetDepth) lo = mid
      else hi = mid
    }
    return 0.5 * (lo + hi)
  }

  let depthAltLoss = Infinity
  for (const delta of [-0.75, 0.75]) {
    const target = depth + delta
    if (target < 0 || target > 8) continue
    const altE = findEvenForDepth(target)
    if (altE === null) continue
    const sc = scoreLinearMix(obs, baseNoEven, altE, true)
    if (sc.loss < depthAltLoss) depthAltLoss = sc.loss
  }
  // If shifting `even` alone cannot shift depth by 0.75 stops (e.g. frontal butterfly), test side-shifted rivals
  if (!Number.isFinite(depthAltLoss)) depthAltLoss = sideAltLoss

  const baseLoss = activeScore.loss
  const grade = (altLoss: number, refLoss = baseLoss): Sure => {
    if (!Number.isFinite(altLoss)) return 'can’t tell'
    const delta = Math.max(0, altLoss - refLoss)
    const excess = Math.sqrt(delta)
    const relGain = delta / Math.max(refLoss, 0.004)
    if (excess >= 0.08 && relGain >= 0.32) return 'sure'
    if (excess >= 0.04 && relGain >= 0.11) return 'fairly sure'
    return 'can’t tell'
  }

  return {
    lights,
    even,
    contrast: activeScore.gamma,
    depth,
    sure: {
      side: grade(sideAltLoss),
      rise: grade(riseAltLoss),
      size: grade(sizeAltLoss, baseLoss + mainEyePen),
      depth: grade(depthAltLoss),
    },
  }
}
