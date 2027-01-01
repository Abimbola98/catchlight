import { beforeAll, describe, expect, it, vi } from 'vitest'
import { type PosedFigure, poseFigure } from '../render/figure.ts'
import { realFigure } from '../render/realFigure.ts'
import type { Spot } from './face.ts'
import { type HeadLight, type Place, lightOnHead, loadHeadLight } from './headLight.ts'
import { SPOTS } from './measure.ts'

const SLOW = 60_000

let head: PosedFigure

beforeAll(async () => {
  const { data } = await realFigure()
  head = poseFigure(data, 'none', 0, 0)
}, SLOW)

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

/** Indices of camera-left and camera-right cheek spots in `SPOTS`. */
const leftCheekIdx = SPOTS.flatMap((s, i) => (s.at[0] < -0.022 && s.at[1] > -0.045 && s.at[1] < -0.012 ? [i] : []))
const rightCheekIdx = SPOTS.flatMap((s, i) => (s.at[0] > 0.022 && s.at[1] > -0.045 && s.at[1] < -0.012 ? [i] : []))
/** Spots on the philtrum, directly beneath the nose tip (between nose base and upper lip). */
const underNoseIdx = SPOTS.flatMap((s, i) =>
  Math.abs(s.at[0]) < 0.01 && s.at[1] > -0.054 && s.at[1] < -0.048 && s.n[2] > 0.8 ? [i] : [],
)

describe('lightOnHead', () => {
  it('returns values in [0, 1] and gives camera-left and camera-right cheeks within 3% straight ahead and level', () => {
    const lit = lightOnHead(SPOTS, { side: 0, rise: 0, size: 20 }, head)
    expect(lit).toBeInstanceOf(Float32Array)
    expect(lit.length).toBe(SPOTS.length)
    for (let i = 0; i < lit.length; i++) {
      expect(lit[i]).toBeGreaterThanOrEqual(0)
      expect(lit[i]).toBeLessThanOrEqual(1)
    }

    expect(leftCheekIdx.length).toBeGreaterThanOrEqual(8)
    expect(rightCheekIdx.length).toBeGreaterThanOrEqual(8)
    const left = mean(leftCheekIdx.map((i) => lit[i]))
    const right = mean(rightCheekIdx.map((i) => lit[i]))
    expect(left).toBeGreaterThan(0.4)
    expect(right).toBeGreaterThan(0.4)
    const relDiff = Math.abs(left - right) / Math.max(left, right)
    expect(relDiff).toBeLessThan(0.03)
  })

  it('mirrors side 40 and side -40 within 5%', () => {
    const pos = lightOnHead(SPOTS, { side: 40, rise: 20, size: 20 }, head)
    const neg = lightOnHead(SPOTS, { side: -40, rise: 20, size: 20 }, head)

    // Cheek averages on `SPOTS` directly: camera-right at +40° matches camera-left at -40°, and vice versa.
    const posNear = mean(rightCheekIdx.map((i) => pos[i]))
    const negNear = mean(leftCheekIdx.map((i) => neg[i]))
    const posFar = mean(leftCheekIdx.map((i) => pos[i]))
    const negFar = mean(rightCheekIdx.map((i) => neg[i]))
    expect(Math.abs(posNear - negNear) / Math.max(posNear, negNear)).toBeLessThan(0.05)
    expect(Math.abs(posFar - negFar) / Math.max(posFar, negFar, 1e-6)).toBeLessThan(0.05)

    // Exact geometric mirror of every spot across x = 0 confirms head mesh + disc sampling symmetry.
    const mirrored: Spot[] = SPOTS.map((s) => ({
      point: s.point,
      at: [-s.at[0], s.at[1], s.at[2]],
      n: [-s.n[0], s.n[1], s.n[2]],
    }))
    const negMirrored = lightOnHead(mirrored, { side: -40, rise: 20, size: 20 }, head)
    let maxDiff = 0
    for (let i = 0; i < SPOTS.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(pos[i] - negMirrored[i]))
    }
    expect(maxDiff).toBeLessThan(0.05)
  })

  it('leaves the far cheek under 0.02 with hard side light at side 90, size 5', () => {
    const pos90 = lightOnHead(SPOTS, { side: 90, rise: 0, size: 5 }, head)
    const farLeft = mean(leftCheekIdx.map((i) => pos90[i]))
    const nearRight = mean(rightCheekIdx.map((i) => pos90[i]))
    expect(farLeft).toBeLessThan(0.02)
    expect(nearRight).toBeGreaterThan(0.3)

    const neg90 = lightOnHead(SPOTS, { side: -90, rise: 0, size: 5 }, head)
    const farRight = mean(rightCheekIdx.map((i) => neg90[i]))
    expect(farRight).toBeLessThan(0.02)
  })

  it('casts a dark nose shadow under the nose at side 0, rise 45, size 5 (< 0.1) that softens at size 60 (> 0.2)', () => {
    expect(underNoseIdx.length).toBeGreaterThanOrEqual(3)
    const hard = lightOnHead(SPOTS, { side: 0, rise: 45, size: 5 }, head)
    const soft = lightOnHead(SPOTS, { side: 0, rise: 45, size: 60 }, head)

    const hardMean = mean(underNoseIdx.map((i) => hard[i]))
    const softMean = mean(underNoseIdx.map((i) => soft[i]))
    expect(hardMean).toBeLessThan(0.1)
    expect(softMean).toBeGreaterThan(0.2)

    // Central philtrum landmark 164 directly beneath the nose tip
    const centerIdx = SPOTS.findIndex((s) => s.point === 164)
    expect(centerIdx).toBeGreaterThanOrEqual(0)
    expect(hard[centerIdx]).toBeLessThan(0.1)
    expect(soft[centerIdx]).toBeGreaterThan(0.2)
  })

  it('gives zero light on front-facing spots from straight behind (side 180)', () => {
    const back = lightOnHead(SPOTS, { side: 180, rise: 0, size: 20 }, head)
    const frontIdx = SPOTS.flatMap((s, i) => (s.n[2] > 0.5 ? [i] : []))
    expect(frontIdx.length).toBeGreaterThan(50)
    for (const i of frontIdx) {
      expect(back[i]).toBe(0)
    }
  })
})

describe('loadHeadLight', () => {
  it('loads the precomputed binary table and matches live lightOnHead within quantization error', async () => {
    const { readFileSync } = await vi.importActual<{ readFileSync: (at: URL) => Uint8Array<ArrayBuffer> }>('node:fs')
    const file = readFileSync(new URL('./headLight.bin', import.meta.url))
    vi.stubGlobal('fetch', async () => new Response(file))
    let table: HeadLight
    try {
      table = await loadHeadLight()
    } finally {
      vi.unstubAllGlobals()
    }

    // 36 sides (-170..180 by 10) × 11 rises (-30..70 by 10) × 4 sizes (5, 20, 45, 80) = 1584 places
    expect(table.places.length).toBe(1584)
    expect(table.share).toBeInstanceOf(Uint8Array)
    expect(table.share.length).toBe(1584 * SPOTS.length)

    const checks: Place[] = [
      { side: 0, rise: 0, size: 20 },
      { side: 40, rise: 30, size: 5 },
      { side: -60, rise: 20, size: 45 },
      { side: 90, rise: -10, size: 80 },
      { side: 180, rise: 50, size: 20 },
    ]
    const n = SPOTS.length
    for (const p of checks) {
      const idx = table.places.findIndex((q) => q.side === p.side && q.rise === p.rise && q.size === p.size)
      expect(idx).toBeGreaterThanOrEqual(0)
      const live = lightOnHead(SPOTS, p, head)
      const base = idx * n
      for (let i = 0; i < n; i++) {
        const stored = table.share[base + i] / 255
        expect(Math.abs(stored - live[i])).toBeLessThanOrEqual(1 / 255 + 1e-6)
      }
    }
  })
})
