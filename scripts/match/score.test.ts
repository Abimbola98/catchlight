import { describe, expect, it } from 'vitest'
import { buildEmitter } from '../../src/engine/emitter.ts'
import { readSet } from '../../src/engine/meter.ts'
import { inRoom } from '../../src/engine/space.ts'
import { DEG } from '../../src/engine/vec.ts'
import type { Match } from '../../src/match/fit.ts'
import { inShot } from '../../src/render/inShot.ts'
import { knownSets } from './known.ts'
import { type Truth, score } from './score.ts'

function makeMatch(side: number, rise: number, size: number, depth: number): Match {
  return {
    lights: [{ side, rise, size, share: 1 }],
    even: 0.1,
    contrast: 1,
    depth,
    sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
  }
}

function makeTruth(side = 40, rise = 30, size = 20, depth = 2.5): Truth {
  return { side, rise, size, depth }
}

function nearestSize(deg: number): number {
  const sizes = [5, 20, 45, 80]
  return sizes.reduce((best, s) => (Math.abs(s - deg) < Math.abs(best - deg) ? s : best), sizes[0])
}

describe('score', () => {
  it('counts a row as a hit only when side, rise, depth, and softness band all pass', () => {
    const truth = makeTruth(40, 30, 20, 2.5)
    const rows = [
      // Exact hit
      { truth, got: makeMatch(40, 30, 20, 2.5), tone: 0 },
      // At exact tolerances: |dSide| = 15, |dRise| = 15, |dDepth| = 1.0, same band (medium)
      { truth, got: makeMatch(55, 15, 20, 3.5), tone: 1 },
      // Side misses by 0.1°
      { truth, got: makeMatch(55.1, 30, 20, 2.5), tone: 2 },
      // Rise misses by 0.1°
      { truth, got: makeMatch(40, 45.1, 20, 2.5), tone: 3 },
      // Depth misses by 0.01 stops
      { truth, got: makeMatch(40, 30, 20, 3.51), tone: 4 },
      // Size misses band (hard vs medium)
      { truth, got: makeMatch(40, 30, 5, 2.5), tone: 5 },
      // Null match counts as miss on every metric
      { truth, got: null, tone: 6 },
      // Empty lights array counts as miss
      { truth, got: { ...makeMatch(40, 30, 20, 2.5), lights: [] }, tone: 7 },
    ]

    const res = score(rows)
    expect(res.all).toBeCloseTo(2 / 8, 6)
    expect(res.side).toBeCloseTo(5 / 8, 6)
    expect(res.rise).toBeCloseTo(5 / 8, 6)
    expect(res.depth).toBeCloseTo(5 / 8, 6)
    expect(res.size).toBeCloseTo(5 / 8, 6)
    expect(res.byTone).toEqual([1, 1, 0, 0, 0, 0, 0, 0])
    expect(res.passed).toBe(false)
  })

  it('wraps side angle differences across +/-180 degrees', () => {
    const res = score([
      { truth: makeTruth(-175, 10, 5, 3), got: makeMatch(175, 10, 5, 3), tone: 0 },
      { truth: makeTruth(172, 10, 5, 3), got: makeMatch(-173, 10, 5, 3), tone: 1 },
      { truth: makeTruth(172, 10, 5, 3), got: makeMatch(-172, 10, 5, 3), tone: 2 },
    ])
    expect(res.side).toBeCloseTo(2 / 3, 6)
    expect(res.all).toBeCloseTo(2 / 3, 6)
  })

  it('groups modifier sizes into hard (<=12), medium (12..32), and soft (>32, so 45 and 80 agree)', () => {
    const rows = [
      // 45 and 80 are both soft -> pass
      { truth: makeTruth(30, 20, 45, 2), got: makeMatch(30, 20, 80, 2), tone: 0 },
      { truth: makeTruth(30, 20, 80, 2), got: makeMatch(30, 20, 45, 2), tone: 1 },
      // hard (<= 12) matches hard
      { truth: makeTruth(30, 20, 5, 2), got: makeMatch(30, 20, 12, 2), tone: 2 },
      // medium (12 < size <= 32) matches medium
      { truth: makeTruth(30, 20, 20, 2), got: makeMatch(30, 20, 32, 2), tone: 3 },
      // hard vs medium fails
      { truth: makeTruth(30, 20, 5, 2), got: makeMatch(30, 20, 20, 2), tone: 4 },
      // medium vs soft fails
      { truth: makeTruth(30, 20, 20, 2), got: makeMatch(30, 20, 45, 2), tone: 5 },
    ]
    const res = score(rows)
    expect(res.size).toBeCloseTo(4 / 6, 6)
    expect(res.all).toBeCloseTo(4 / 6, 6)
  })

  it('passes at >= 0.8 overall with no skin tone under 0.7, and fails if either bar is missed', () => {
    const truth = makeTruth(30, 25, 20, 2.0)
    const hit = makeMatch(30, 25, 20, 2.0)
    const miss = makeMatch(60, 25, 20, 2.0)

    // 80 rows (10 per tone): tone 0 at 7/10, tones 1..6 at 8/10, tone 7 at 9/10 -> all = 64/80 = 0.8, min tone = 0.7 -> PASS
    const passing: { truth: Truth; got: Match | null; tone: number }[] = []
    const hitsPerTone = [7, 8, 8, 8, 8, 8, 8, 9]
    for (let t = 0; t < 8; t++) {
      for (let k = 0; k < 10; k++) {
        passing.push({ truth, got: k < hitsPerTone[t] ? hit : miss, tone: t })
      }
    }
    const rPass = score(passing)
    expect(rPass.all).toBeCloseTo(0.8, 6)
    expect(rPass.byTone).toEqual([0.7, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.9])
    expect(rPass.passed).toBe(true)

    // High overall (76/80 = 0.95) except tone 7 is 6/10 = 0.6 -> FAIL
    const darkFail: { truth: Truth; got: Match | null; tone: number }[] = []
    for (let t = 0; t < 8; t++) {
      const keep = t === 7 ? 6 : 10
      for (let k = 0; k < 10; k++) {
        darkFail.push({ truth, got: k < keep ? hit : miss, tone: t })
      }
    }
    const rDarkFail = score(darkFail)
    expect(rDarkFail.all).toBeCloseTo(76 / 80, 6)
    expect(rDarkFail.byTone[7]).toBeCloseTo(0.6, 6)
    expect(rDarkFail.passed).toBe(false)

    // Every tone at 7/10 = 0.7 -> overall 0.7 < 0.8 -> FAIL
    const lowAll: { truth: Truth; got: Match | null; tone: number }[] = []
    for (let t = 0; t < 8; t++) {
      for (let k = 0; k < 10; k++) {
        lowAll.push({ truth, got: k < 7 ? hit : miss, tone: t })
      }
    }
    const rLowAll = score(lowAll)
    expect(rLowAll.all).toBeCloseTo(0.7, 6)
    expect(rLowAll.passed).toBe(false)

    // Empty rows -> FAIL
    const rEmpty = score([])
    expect(rEmpty.passed).toBe(false)
    expect(rEmpty.all).toBe(0)
    expect(rEmpty.byTone).toHaveLength(8)
  })
})

describe('knownSets', () => {
  it('is deterministic for a given seed and cycles through all 8 skin tones in turn', () => {
    const a = knownSets(42, 16)
    const b = knownSets(42, 16)
    const c = knownSets(43, 16)

    expect(a).toHaveLength(16)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)

    for (let i = 0; i < a.length; i++) {
      expect(a[i].scene.subject.skin).toBe(i % 8)
    }
  })

  it('covers head turns, light angles, modifiers, shadow depths, contrast, and matches readSet truth', () => {
    const sets = knownSets(1, 40)
    expect(sets).toHaveLength(40)

    let minYaw = Infinity
    let maxYaw = -Infinity
    let minSide = Infinity
    let maxSide = -Infinity
    let minRise = Infinity
    let maxRise = -Infinity
    let minDepth = Infinity
    let maxDepth = -Infinity
    let minContrast = Infinity
    let maxContrast = -Infinity
    const sizes = new Set<number>()
    const hairs = new Set<string>()
    const mods = new Set<string>()

    for (const { scene, contrast, truth } of sets) {
      const s = scene.subject
      expect(s.headYaw).toBeGreaterThanOrEqual(-35)
      expect(s.headYaw).toBeLessThanOrEqual(35)
      minYaw = Math.min(minYaw, s.headYaw)
      maxYaw = Math.max(maxYaw, s.headYaw)
      hairs.add(s.hair)

      expect(contrast).toBeGreaterThanOrEqual(0.8)
      expect(contrast).toBeLessThanOrEqual(1.4)
      minContrast = Math.min(minContrast, contrast)
      maxContrast = Math.max(maxContrast, contrast)

      expect(truth.side).toBeGreaterThanOrEqual(-100)
      expect(truth.side).toBeLessThanOrEqual(100)
      expect(truth.rise).toBeGreaterThanOrEqual(-10)
      expect(truth.rise).toBeLessThanOrEqual(65)
      expect([5, 20, 45, 80]).toContain(truth.size)
      expect(truth.depth).toBeGreaterThanOrEqual(0)
      expect(truth.depth).toBeLessThanOrEqual(8)

      minSide = Math.min(minSide, truth.side)
      maxSide = Math.max(maxSide, truth.side)
      minRise = Math.min(minRise, truth.rise)
      maxRise = Math.max(maxRise, truth.rise)
      minDepth = Math.min(minDepth, truth.depth)
      maxDepth = Math.max(maxDepth, truth.depth)
      sizes.add(truth.size)

      // Verify meter ground truth and physical validity
      const reading = readSet(scene)
      expect(reading.key).not.toBeNull()
      expect(reading.key!.role).toBe('key')
      expect(reading.ratio).not.toBeNull()
      expect(truth.side).toBeCloseTo(reading.key!.fromNose, 4)
      expect(truth.rise).toBeCloseTo(reading.key!.rise, 4)
      expect(truth.depth).toBeCloseTo(reading.ratio!, 4)

      const keyLight = scene.lights.find((l) => l.id === reading.key!.id)!
      expect(keyLight).toBeDefined()
      mods.add(keyLight.modifierId)

      const em = buildEmitter(keyLight, scene, scene.camera)
      const area =
        em.shape === 'rect'
          ? 4 * em.hw * em.hh
          : em.shape === 'octa'
            ? 3.3137085 * em.hw * em.hh
            : Math.PI * em.hw * em.hh
      const angDeg = 2 * Math.atan(Math.sqrt(area / Math.PI) / Math.max(reading.key!.distance, 0.05)) * DEG
      expect(truth.size).toBe(nearestSize(angDeg))

      // No light blocks the camera view or sits outside the room
      const fits = inRoom(scene)
      for (const l of scene.lights) {
        expect(fits([l.x, l.height, l.z])).toBe(true)
      }
      expect(inShot(scene)).toHaveLength(0)
    }

    // Coverage checks across 40 sets
    expect(minYaw).toBeLessThan(-20)
    expect(maxYaw).toBeGreaterThan(20)
    expect(minSide).toBeLessThan(-60)
    expect(maxSide).toBeGreaterThan(60)
    expect(minRise).toBeLessThan(5)
    expect(maxRise).toBeGreaterThan(45)
    expect(minDepth).toBeLessThan(1.0)
    expect(maxDepth).toBeGreaterThan(4.5)
    expect(minContrast).toBeLessThan(0.95)
    expect(maxContrast).toBeGreaterThan(1.25)
    expect(sizes.has(5)).toBe(true)
    expect(sizes.has(20)).toBe(true)
    expect(sizes.has(45) || sizes.has(80)).toBe(true)
    expect(hairs.size).toBe(3)
    expect(mods.size).toBeGreaterThanOrEqual(6)
  })
})
