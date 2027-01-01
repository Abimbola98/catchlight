/**
 * Scoring and error metrics for the known-lights photo-reader benchmark.
 * A row passes when side and rise are each within 15°, shadow depth is within 1 stop,
 * and softness falls in the same band (hard <= 12°, medium 12..32°, soft > 32°).
 * The benchmark passes at >= 80% overall with no skin tone below 70%.
 */

import { wrap180 } from '../../src/engine/vec.ts'
import type { Match } from '../../src/match/fit.ts'
import type { Place } from '../../src/match/headLight.ts'

export type Truth = Place & { depth: number }

export type Softness = 'hard' | 'medium' | 'soft'

export interface ScoreRow {
  truth: Truth
  got: Match | null
  tone: number
}

export interface RowCheck {
  hit: boolean
  sideOk: boolean
  riseOk: boolean
  depthOk: boolean
  sizeOk: boolean
  sideErr: number
  riseErr: number
  depthErr: number
  sizeBandErr: number
  /** Higher means worse; misses always outrank hits and `null` ranks highest. */
  severity: number
}

export interface ScoreSummary {
  passed: boolean
  all: number
  byTone: number[]
  side: number
  rise: number
  depth: number
  size: number
}

export const SIDE_LIMIT_DEG = 15
export const RISE_LIMIT_DEG = 15
export const DEPTH_LIMIT_STOPS = 1.0
export const PASS_ALL = 0.8
export const PASS_TONE = 0.7
const TONES = 8

/** Maps angular diameter (degrees) to Catchlight's three softness bands: 0 hard, 1 medium, 2 soft. */
export function sizeBand(size: number): 0 | 1 | 2 {
  return size <= 12 ? 0 : size <= 32 ? 1 : 2
}

/** Human-readable softness label for an angular diameter (degrees). */
export function sizeLabel(size: number): Softness {
  const b = sizeBand(size)
  return b === 0 ? 'hard' : b === 1 ? 'medium' : 'soft'
}

/** Evaluates a single known-light prediction against its meter ground truth. */
export function checkRow(truth: Truth, got: Match | null): RowCheck {
  if (!got || got.lights.length === 0) {
    return {
      hit: false,
      sideOk: false,
      riseOk: false,
      depthOk: false,
      sizeOk: false,
      sideErr: Infinity,
      riseErr: Infinity,
      depthErr: Infinity,
      sizeBandErr: 2,
      severity: 1000,
    }
  }

  const main = got.lights[0]
  const sideErr = Math.abs(wrap180(main.side - truth.side))
  const riseErr = Math.abs(main.rise - truth.rise)
  const depthErr = Math.abs(got.depth - truth.depth)
  const sizeBandErr = Math.abs(sizeBand(main.size) - sizeBand(truth.size))

  const sideOk = sideErr <= SIDE_LIMIT_DEG + 1e-9
  const riseOk = riseErr <= RISE_LIMIT_DEG + 1e-9
  const depthOk = depthErr <= DEPTH_LIMIT_STOPS + 1e-9
  const sizeOk = sizeBandErr === 0
  const hit = sideOk && riseOk && depthOk && sizeOk

  const sN = sideErr / SIDE_LIMIT_DEG
  const rN = riseErr / RISE_LIMIT_DEG
  const dN = depthErr / DEPTH_LIMIT_STOPS
  const zN = sizeBandErr * 1.25
  const base = Math.max(sN, rN, dN, zN) + 0.1 * (sN + rN + dN + zN)
  const severity = hit ? base : 10 + base

  return { hit, sideOk, riseOk, depthOk, sizeOk, sideErr, riseErr, depthErr, sizeBandErr, severity }
}

/** Aggregates known-light marks overall, per metric, and across all eight skin tones. */
export function score(rows: ScoreRow[]): ScoreSummary {
  const n = rows.length
  if (n === 0) {
    return { passed: false, all: 0, byTone: Array(TONES).fill(0), side: 0, rise: 0, depth: 0, size: 0 }
  }

  let hits = 0
  let sideHits = 0
  let riseHits = 0
  let depthHits = 0
  let sizeHits = 0
  const toneTotal = new Array<number>(TONES).fill(0)
  const toneHits = new Array<number>(TONES).fill(0)

  for (const row of rows) {
    const c = checkRow(row.truth, row.got)
    if (c.hit) hits++
    if (c.sideOk) sideHits++
    if (c.riseOk) riseHits++
    if (c.depthOk) depthHits++
    if (c.sizeOk) sizeHits++
    const t = row.tone
    if (Number.isInteger(t) && t >= 0 && t < TONES) {
      toneTotal[t]++
      if (c.hit) toneHits[t]++
    }
  }

  const byTone = toneTotal.map((tot, t) => (tot > 0 ? toneHits[t] / tot : 1))
  const allOk = hits * 5 >= n * 4 // exact integer check for >= 0.8
  const tonesOk = toneTotal.every((tot, t) => tot === 0 || toneHits[t] * 10 >= tot * 7) // exact >= 0.7

  return {
    passed: allOk && tonesOk,
    all: hits / n,
    byTone,
    side: sideHits / n,
    rise: riseHits / n,
    depth: depthHits / n,
    size: sizeHits / n,
  }
}
