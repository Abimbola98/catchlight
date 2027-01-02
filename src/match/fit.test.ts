import { beforeAll, describe, expect, it, vi } from 'vitest'
import { DEG, clamp, wrap180 } from '../engine/vec.ts'
import type { Falls, Found } from './face.ts'
import { type Match, match } from './fit.ts'
import { type HeadLight, type Place, loadHeadLight } from './headLight.ts'
import { SPOTS } from './measure.ts'

let table: HeadLight

beforeAll(async () => {
  const { readFileSync } = await vi.importActual<{ readFileSync: (at: URL) => Uint8Array<ArrayBuffer> }>('node:fs')
  const file = readFileSync(new URL('./headLight.bin', import.meta.url))
  vi.stubGlobal('fetch', async () => new Response(file))
  try {
    table = await loadHeadLight()
  } finally {
    vi.unstubAllGlobals()
  }
})

/** Deterministic PRNG (Mulberry32) so noise and dropout tests are reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deterministic standard normal sample via Box-Muller. */
function normal(next: () => number): number {
  const u1 = Math.max(1e-12, next())
  const u2 = next()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/** Bilinearly samples the precomputed `HeadLight` table at any continuous `(side, rise)` and discrete `size`. */
function sampleTable(light: HeadLight, place: Place): Float32Array {
  const n = SPOTS.length
  const out = new Float32Array(n)
  const sWrap = wrap180(place.side)
  const s0 = Math.floor(sWrap / 10) * 10
  const s1 = s0 + 10
  const ts = (sWrap - s0) / 10
  const rClamped = clamp(place.rise, -30, 70)
  const r0 = Math.min(60, Math.floor(rClamped / 10) * 10)
  const r1 = r0 + 10
  const tr = (rClamped - r0) / 10

  const normSide = (s: number) => {
    const w = wrap180(s)
    return w === -180 ? 180 : w
  }
  const row = (s: number, r: number) => {
    const ns = normSide(s)
    const idx = light.places.findIndex((p) => p.side === ns && p.rise === r && p.size === place.size)
    if (idx < 0) throw new Error(`Missing table entry (${ns}, ${r}, ${place.size})`)
    return light.share.subarray(idx * n, (idx + 1) * n)
  }

  const a00 = row(s0, r0)
  const a10 = row(s1, r0)
  const a01 = row(s0, r1)
  const a11 = row(s1, r1)
  for (let i = 0; i < n; i++) {
    const v0 = a00[i] * (1 - ts) + a10[i] * ts
    const v1 = a01[i] * (1 - ts) + a11[i] * ts
    out[i] = (v0 * (1 - tr) + v1 * tr) / 255
  }
  return out
}

/** Cheek azimuth bands matching `meter.ts` `halfFace` (`[20, 35, 50, 65]` degrees from the nose). */
const CHEEK_BANDS = [
  [15, 27.5],
  [27.5, 42.5],
  [42.5, 57.5],
  [57.5, 72.5],
] as const

function cheekBands(sign: 1 | -1): number[][] {
  return CHEEK_BANDS.map(([lo, hi]) =>
    SPOTS.flatMap((s, i) => {
      const az = sign * Math.atan2(s.n[0], s.n[2]) * DEG
      const el = Math.asin(clamp(s.n[1], -1, 1)) * DEG
      return az >= lo && az < hi && Math.abs(el) < 30 && s.at[1] > -0.06 && s.at[1] < 0.05 ? [i] : []
    }),
  )
}

const RIGHT_BANDS = cheekBands(1)
const LEFT_BANDS = cheekBands(-1)

/** Ground-truth stops between lit and shadow halves of the face for a linear mix across `SPOTS`. */
function mixDepth(mix: Float32Array, mainSide: number): number {
  const on = Math.sign(mainSide) || 1
  const meanBands = (bands: number[][]) =>
    bands.reduce((sum, b) => sum + b.reduce((s, i) => s + mix[i], 0) / b.length, 0) / bands.length
  const lit = meanBands(on > 0 ? RIGHT_BANDS : LEFT_BANDS)
  const dark = meanBands(on > 0 ? LEFT_BANDS : RIGHT_BANDS)
  if (dark <= 0) return 8
  return clamp(Math.log2(lit / dark), 0, 8)
}

interface SynthOpts {
  lights: (Place & { share?: number })[]
  even?: number
  contrast?: number
  noiseStops?: number
  dropFraction?: number
  blackFraction?: number
  keepCount?: number
  seed?: number
}

/** Builds synthetic `Falls` (and linear ground-truth mix) directly from the precomputed table. */
function makeFalls(light: HeadLight, opts: SynthOpts): { falls: Falls; mix: Float32Array; depth: number } {
  const n = SPOTS.length
  const mix = new Float32Array(n)
  const even = opts.even ?? 0
  mix.fill(even)
  for (const l of opts.lights) {
    const w = l.share ?? 1
    const s = sampleTable(light, l)
    for (let i = 0; i < n; i++) mix[i] += w * s[i]
  }

  const contrast = opts.contrast ?? 1
  const next = rng(opts.seed ?? 42)
  const use = new Uint8Array(n)
  use.fill(1)

  if (opts.dropFraction && opts.dropFraction > 0) {
    const order = Array.from({ length: n }, (_, i) => i)
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      const tmp = order[i]
      order[i] = order[j]
      order[j] = tmp
    }
    const dropN = Math.round(n * opts.dropFraction)
    for (let k = 0; k < dropN; k++) use[order[k]] = 0
  }

  if (opts.keepCount !== undefined) {
    for (let i = 0; i < n; i++) use[i] = i < opts.keepCount ? 1 : 0
  }

  // Zero-light spots become black (`use = 2`)
  const rawStops = new Float32Array(n)
  let peak = 0
  for (let i = 0; i < n; i++) {
    if (use[i] === 1 && mix[i] > peak) peak = mix[i]
  }

  if (peak <= 0) {
    for (let i = 0; i < n; i++) {
      if (use[i] === 1) {
        use[i] = 2
        rawStops[i] = 10
      }
    }
    return { falls: { stops: rawStops, use }, mix, depth: 0 }
  }

  const noise = opts.noiseStops ?? 0
  for (let i = 0; i < n; i++) {
    if (use[i] !== 1) continue
    if (mix[i] <= 1e-6) {
      use[i] = 2
      rawStops[i] = 12
    } else {
      rawStops[i] = -contrast * Math.log2(mix[i] / peak) + (noise > 0 ? normal(next) * noise : 0)
    }
  }

  // Shift measured spots so the brightest measured spot sits at 0 stops, matching `measure.ts`
  let minStop = Infinity
  for (let i = 0; i < n; i++) {
    if (use[i] === 1 && rawStops[i] < minStop) minStop = rawStops[i]
  }
  const stops = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (use[i] === 1) stops[i] = Math.max(0, rawStops[i] - minStop)
    else if (use[i] === 2) stops[i] = Math.max(0, rawStops[i] - minStop)
  }

  // Crush the darkest fraction of usable spots to black (`use = 2`) at one common black clip threshold,
  // matching a real camera / `measure.ts` where all clipped shadows share the same `blackStop` floor.
  if (opts.blackFraction && opts.blackFraction > 0) {
    const usable: number[] = []
    for (let i = 0; i < n; i++) if (use[i] === 1 || use[i] === 2) usable.push(i)
    usable.sort((a, b) => stops[b] - stops[a]) // darkest first
    const blackN = Math.round(usable.length * opts.blackFraction)
    if (blackN > 0 && blackN < usable.length) {
      const floor = stops[usable[blackN - 1]]
      for (let k = 0; k < usable.length; k++) {
        const idx = usable[k]
        if (k < blackN || use[idx] === 2) {
          use[idx] = 2
          stops[idx] = floor
        }
      }
    }
  }

  const mainSide = opts.lights[0]?.side ?? 0
  return { falls: { stops, use }, mix, depth: mixDepth(mix, mainSide) }
}

const angleDiff = (a: number, b: number) => Math.abs(wrap180(a - b))
const sizeClass = (size: number) => (size <= 12 ? 'hard' : size <= 32 ? 'medium' : 'soft')

describe('match', () => {
  it('recovers a single light at side 45, rise 30, size 20 within 10° and the exact same size', () => {
    const { falls, depth } = makeFalls(table, {
      lights: [{ side: 45, rise: 30, size: 20 }],
    })
    const got = match(falls, table)
    expect(got).not.toBeNull()
    const m = got as Match
    expect(m.lights.length).toBe(1)
    expect(m.lights[0].share).toBeCloseTo(1, 5)
    expect(angleDiff(m.lights[0].side, 45)).toBeLessThanOrEqual(10)
    expect(Math.abs(m.lights[0].rise - 30)).toBeLessThanOrEqual(10)
    expect(m.lights[0].size).toBe(20)
    expect(Math.abs(m.depth - depth)).toBeLessThanOrEqual(0.3)
    expect(m.sure.side).toBe('sure')
    expect(m.sure.rise).toBe('sure')
    expect(m.sure.size).toBe('sure')
  })

  it.each([1, 2, 3])('recovers depth within 0.3 stops with even light %i stops under main light', (evenStops) => {
    const even = 2 ** -evenStops
    const { falls, depth } = makeFalls(table, {
      lights: [{ side: 45, rise: 30, size: 20 }],
      even,
    })
    const got = match(falls, table)
    expect(got).not.toBeNull()
    const m = got as Match
    expect(angleDiff(m.lights[0].side, 45)).toBeLessThanOrEqual(10)
    expect(Math.abs(m.lights[0].rise - 30)).toBeLessThanOrEqual(10)
    expect(m.lights[0].size).toBe(20)
    expect(Math.abs(m.depth - depth)).toBeLessThanOrEqual(0.3)
    expect(m.even).toBeGreaterThan(0)
  })

  it.each([0.7, 1.4])(
    'stays within 15° and 1 stop with contrast %s, 0.15 stops noise, a third left out, and darkest fifth black',
    (contrast) => {
      for (const [seed, even] of [
        [11, 0.125],
        [23, 0.25],
        [37, 0.05],
      ] as const) {
        const { falls, depth } = makeFalls(table, {
          lights: [{ side: 45, rise: 30, size: 20 }],
          even,
          contrast,
          noiseStops: 0.15,
          dropFraction: 1 / 3,
          blackFraction: 0.2,
          seed,
        })
        const got = match(falls, table)
        expect(got).not.toBeNull()
        const m = got as Match
        expect(angleDiff(m.lights[0].side, 45)).toBeLessThanOrEqual(15)
        expect(Math.abs(m.lights[0].rise - 30)).toBeLessThanOrEqual(15)
        expect(Math.abs(m.depth - depth)).toBeLessThanOrEqual(1.0)
        expect(m.contrast).toBeGreaterThanOrEqual(0.6)
        expect(m.contrast).toBeLessThanOrEqual(1.6)
      }
    },
  )

  it('returns null for even light alone (clean and noisy)', () => {
    const clean = makeFalls(table, { lights: [], even: 1 })
    expect(match(clean.falls, table)).toBeNull()

    for (const seed of [1, 2, 3, 4, 5]) {
      const noisy = makeFalls(table, { lights: [], even: 1, noiseStops: 0.15, seed })
      expect(match(noisy.falls, table)).toBeNull()
    }
  })

  it('returns null for light from side 170 alone', () => {
    const cases: SynthOpts[] = [
      { lights: [{ side: 170, rise: 20, size: 20 }], even: 0 },
      { lights: [{ side: 170, rise: 20, size: 20 }], even: 0.1 },
      { lights: [{ side: 170, rise: 30, size: 45 }], even: 0 },
      { lights: [{ side: 170, rise: 30, size: 80 }], even: 0 },
      { lights: [{ side: 170, rise: 30, size: 80 }], even: 0.05 },
      { lights: [{ side: 170, rise: 60, size: 80 }], even: 0.05 },
    ]
    for (const c of cases) {
      const { falls } = makeFalls(table, c)
      expect(match(falls, table)).toBeNull()
    }
  })

  it('returns null when fewer than 40 usable spots remain', () => {
    const { falls: thirtyNine } = makeFalls(table, {
      lights: [{ side: 45, rise: 30, size: 20 }],
      even: 0.1,
      keepCount: 39,
    })
    expect(match(thirtyNine, table)).toBeNull()

    const { falls: none } = makeFalls(table, {
      lights: [{ side: 45, rise: 30, size: 20 }],
      keepCount: 0,
    })
    expect(match(none, table)).toBeNull()
  })

  it('handles butterfly, hard split, and soft loop lighting accurately', () => {
    const scenarios: { label: string; place: Place; even: number }[] = [
      { label: 'butterfly', place: { side: 0, rise: 40, size: 20 }, even: 0.1 },
      { label: 'hard split', place: { side: -80, rise: 10, size: 5 }, even: 0.1 },
      { label: 'soft loop', place: { side: -30, rise: 20, size: 80 }, even: 0.15 },
    ]
    for (const { place, even } of scenarios) {
      const { falls, depth } = makeFalls(table, { lights: [place], even })
      const got = match(falls, table)
      expect(got).not.toBeNull()
      const m = got as Match
      expect(angleDiff(m.lights[0].side, place.side)).toBeLessThanOrEqual(10)
      expect(Math.abs(m.lights[0].rise - place.rise)).toBeLessThanOrEqual(10)
      expect(sizeClass(m.lights[0].size)).toBe(sizeClass(place.size))
      expect(Math.abs(m.depth - depth)).toBeLessThanOrEqual(0.35)
    }
  })

  it('recovers a two-light mix with main light first and at most three lights', () => {
    const { falls, depth } = makeFalls(table, {
      lights: [
        { side: 50, rise: 30, size: 20, share: 1 },
        { side: -70, rise: -10, size: 45, share: 0.45 },
      ],
      even: 0.05,
    })
    const got = match(falls, table)
    expect(got).not.toBeNull()
    const m = got as Match
    expect(m.lights.length).toBeGreaterThanOrEqual(2)
    expect(m.lights.length).toBeLessThanOrEqual(3)
    expect(m.lights[0].share).toBeCloseTo(1, 5)
    expect(angleDiff(m.lights[0].side, 50)).toBeLessThanOrEqual(12)
    expect(Math.abs(m.lights[0].rise - 30)).toBeLessThanOrEqual(12)
    expect(Math.abs(m.depth - depth)).toBeLessThanOrEqual(0.4)
  })

  it('uses the curly apostrophe "can’t tell" when shadow depth or rise is genuinely ambiguous', () => {
    // Crushing the entire shadow half to black makes deeper shadows indistinguishable from the floor
    const { falls } = makeFalls(table, {
      lights: [{ side: 60, rise: 20, size: 20 }],
      even: 0,
      blackFraction: 0.45,
      noiseStops: 0.15,
      seed: 99,
    })
    const got = match(falls, table)
    expect(got).not.toBeNull()
    const m = got as Match
    expect(['sure', 'fairly sure', 'can’t tell']).toContain(m.sure.side)
    expect(['sure', 'fairly sure', 'can’t tell']).toContain(m.sure.rise)
    expect(['sure', 'fairly sure', 'can’t tell']).toContain(m.sure.size)
    expect(['fairly sure', 'can’t tell']).toContain(m.sure.depth)
  })

  it('uses corneal catchlight size evidence to disambiguate noisy frontal softness while ignoring >75° side lights', () => {
    // Noisy frontal portrait where bare skin alone is close between medium (20°) and soft (45°)
    const { falls } = makeFalls(table, {
      lights: [{ side: 20, rise: 20, size: 20 }],
      even: 0.25,
      noiseStops: 0.2,
      seed: 17,
    })
    const medEyes = { sizeDeg: 20, side: 20, rise: 20, strength: 0.8, eyesUsed: 2 as const, peakOverSclera: 1.5, diameterRatio: 0.12 }
    const gotMed = match(falls, table, medEyes)
    expect(gotMed).not.toBeNull()
    expect(sizeClass(gotMed!.lights[0].size)).toBe('medium')

    // On a 90° hard split light, an unrelated frontal catchlight hint (>75° away) must not override bare skin
    const split = makeFalls(table, {
      lights: [{ side: -90, rise: 10, size: 5 }],
      even: 0.08,
    })
    const unrelatedSoftEyes = { sizeDeg: 70, side: 10, rise: 10, strength: 0.9, eyesUsed: 2 as const, peakOverSclera: 0.3, diameterRatio: 0.4 }
    const gotSplit = match(split.falls, table, unrelatedSoftEyes)
    expect(gotSplit).not.toBeNull()
    expect(sizeClass(gotSplit!.lights[0].size)).toBe('hard')
  })
})

describe('readPhoto', () => {
  it('returns null when no face is found, and { face, match: null } when head yaw exceeds 35°', async () => {
    const faceMod = await import('./face.ts')
    const { readPhoto } = await import('./read.ts')

    const spy = vi.spyOn(faceMod, 'findFaces')
    const fakeBitmap = { width: 100, height: 100, close() {} } as unknown as ImageBitmap

    try {
      spy.mockResolvedValueOnce([])
      expect(await readPhoto(fakeBitmap)).toBeNull()

      const turnedRight: Found = { points: new Float32Array(478 * 3), yaw: 36, pitch: 0, box: [10, 10, 50, 60] }
      spy.mockResolvedValueOnce([turnedRight])
      expect(await readPhoto(fakeBitmap)).toEqual({ face: turnedRight, match: null })

      const turnedLeft: Found = { points: new Float32Array(478 * 3), yaw: -42, pitch: 5, box: [10, 10, 50, 60] }
      spy.mockResolvedValueOnce([turnedLeft])
      expect(await readPhoto(fakeBitmap)).toEqual({ face: turnedLeft, match: null })
    } finally {
      spy.mockRestore()
    }
  })
})
