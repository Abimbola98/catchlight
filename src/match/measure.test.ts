import { describe, expect, it } from 'vitest'
import { SKIN } from '../render/assemble.ts'
import { RAD, len } from '../engine/vec.ts'
import type { Found } from './face.ts'
import { SPOTS, measure } from './measure.ts'

const W = 240
const H = 320

const toSrgbByte = (linear: number): number => {
  const c = Math.max(0, Math.min(1, linear))
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}

/** Projects head-space spots orthographically into a synthetic 240x320 face with generous spacing between spots. */
function syntheticFace(yaw = 0, pitch = 0): Found {
  const points = new Float32Array(478 * 3)
  points.fill(-100)
  const cx = W / 2
  const cy = H / 2
  const scale = 1100 // ~11 px per cm, so a 14 cm face spans ~154 px
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const s of SPOTS) {
    const px = cx + s.at[0] * scale
    const py = cy - s.at[1] * scale
    points[s.point * 3] = px
    points[s.point * 3 + 1] = py
    points[s.point * 3 + 2] = -s.at[2] * scale
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }
  return { points, yaw, pitch, box: [minX, minY, maxX - minX, maxY - minY] }
}

/** Builds a synthetic ImageData by painting a 7x7 patch around each spot with the color returned by `colorAt`. */
function paintSpots(
  face: Found,
  colorAt: (spotIndex: number) => [number, number, number],
  bg: [number, number, number] = [60, 60, 60],
): ImageData {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = bg[0]
    data[i * 4 + 1] = bg[1]
    data[i * 4 + 2] = bg[2]
    data[i * 4 + 3] = 255
  }
  const r = 4
  for (let i = 0; i < SPOTS.length; i++) {
    const pt = SPOTS[i].point
    const cx = Math.round(face.points[pt * 3])
    const cy = Math.round(face.points[pt * 3 + 1])
    const [R, G, B] = colorAt(i)
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        const o = (y * W + x) * 4
        data[o] = R
        data[o + 1] = G
        data[o + 2] = B
        data[o + 3] = 255
      }
    }
  }
  return { width: W, height: H, data, colorSpace: 'srgb' } as ImageData
}

/** Rotates a head-space normal by Catchlight (yaw, pitch) degrees into camera space. */
function camNormalZ(n: [number, number, number], yaw: number, pitch: number): number {
  const cp = Math.cos(pitch * RAD)
  const sp = Math.sin(pitch * RAD)
  const cy = Math.cos(yaw * RAD)
  const sy = Math.sin(yaw * RAD)
  const z1 = -n[1] * sp + n[2] * cp
  return -n[0] * sy + z1 * cy
}

describe('spots.json calibration table', () => {
  it('holds ~150 unique bare-skin face landmarks with unit normals and balanced coverage', () => {
    expect(SPOTS.length).toBeGreaterThanOrEqual(135)
    expect(SPOTS.length).toBeLessThanOrEqual(165)
    const ids = new Set(SPOTS.map((s) => s.point))
    expect(ids.size).toBe(SPOTS.length)
    for (const s of SPOTS) {
      expect(s.point).toBeGreaterThanOrEqual(0)
      expect(s.point).toBeLessThan(468) // excludes iris points 468..477
      expect(Math.abs(len(s.n) - 1)).toBeLessThan(1e-3)
    }
    const left = SPOTS.filter((s) => s.at[0] < -0.005).length
    const right = SPOTS.filter((s) => s.at[0] > 0.005).length
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2)
    expect(SPOTS.filter((s) => s.at[1] > 0.025).length).toBeGreaterThanOrEqual(8) // forehead
    expect(SPOTS.filter((s) => Math.abs(s.at[0]) < 0.022 && s.at[1] > -0.055 && s.at[1] < -0.035).length).toBeGreaterThanOrEqual(5) // under nose / philtrum
  })
})

describe('measure', () => {
  it('halving the whole picture linear brightness moves no measured spot by more than 0.05 stops', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[3].rgb // Medium
    // Realistic side-lit gradient from ~1.0 down to ~0.18 across the face
    const irr = (i: number) => 0.18 + 0.82 * Math.max(0, 0.55 * SPOTS[i].n[0] + 0.35 * SPOTS[i].n[1] + 0.75 * SPOTS[i].n[2])
    const full = paintSpots(face, (i) => {
      const k = irr(i) * 1.1
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })
    const half = paintSpots(face, (i) => {
      const k = irr(i) * 0.55
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })

    const a = measure(full, face)
    const b = measure(half, face)

    let compared = 0
    for (let i = 0; i < SPOTS.length; i++) {
      expect(a.use[i]).toBe(b.use[i])
      if (a.use[i] === 1) {
        compared++
        expect(Math.abs(a.stops[i] - b.stops[i])).toBeLessThanOrEqual(0.05)
      }
    }
    expect(compared).toBeGreaterThan(100)
    // Brightest measured spot must be at 0 stops
    const minStop = Math.min(...Array.from(a.stops).filter((_, i) => a.use[i] === 1))
    expect(minStop).toBeCloseTo(0, 4)
  })

  it.each(SKIN.map((s, idx) => [idx, s.name, s.rgb] as const))(
    'leaves out a clipped white patch [255,255,255] on skin %i (%s)',
    (_, __, rgb) => {
      const face = syntheticFace(0, 0)
      // Pick a clean front-facing spot (closest to [0, 0, 1] normal)
      const target = SPOTS.reduce((best, s, i) => (s.n[2] > SPOTS[best].n[2] ? i : best), 0)
      // Normalize diffuse exposure so every skin tone sits cleanly in midtones (Y ~ 0.18 at peak)
      const skinY = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
      const gain = 0.22 / skinY
      const img = paintSpots(face, (i) => {
        if (i === target) return [255, 255, 255]
        const shade = 0.45 + 0.55 * Math.max(0, SPOTS[i].n[2])
        const k = gain * shade
        return [toSrgbByte(rgb[0] * k), toSrgbByte(rgb[1] * k), toSrgbByte(rgb[2] * k)]
      })

      const got = measure(img, face)
      expect(got.use[target]).toBe(0)
      // Other front-facing skin spots stay measured
      const measuredCount = Array.from(got.use).filter((u) => u === 1).length
      expect(measuredCount).toBeGreaterThan(100)
    },
  )

  it.each(SKIN.map((s, idx) => [idx, s.name, s.rgb] as const))(
    'leaves out an unclipped bright neutral shine patch [210,210,210] on skin %i (%s)',
    (_, __, rgb) => {
      const face = syntheticFace(0, 0)
      const target = SPOTS.reduce((best, s, i) => (s.n[2] > SPOTS[best].n[2] ? i : best), 0)
      const skinY = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
      const gain = 0.2 / skinY
      const img = paintSpots(face, (i) => {
        if (i === target) return [210, 210, 210]
        const shade = 0.45 + 0.55 * Math.max(0, SPOTS[i].n[2])
        const k = gain * shade
        return [toSrgbByte(rgb[0] * k), toSrgbByte(rgb[1] * k), toSrgbByte(rgb[2] * k)]
      })

      const got = measure(img, face)
      expect(got.use[target]).toBe(0)
      const measuredCount = Array.from(got.use).filter((u) => u === 1).length
      expect(measuredCount).toBeGreaterThan(100)
    },
  )

  it('leaves out realistic unclipped specular shine mixed onto dark skin while keeping diffuse skin', () => {
    const face = syntheticFace(0, 0)
    const rgb = SKIN[7].rgb // Deep skin
    const target = SPOTS.reduce((best, s, i) => (s.n[2] > SPOTS[best].n[2] ? i : best), 0)
    const img = paintSpots(face, (i) => {
      const shade = 0.45 + 0.55 * Math.max(0, SPOTS[i].n[2])
      const d = [rgb[0] * shade * 1.4, rgb[1] * shade * 1.4, rgb[2] * shade * 1.4]
      // Add dielectric white specular reflection onto the single shiny spot (unclipped!)
      const spec = i === target ? 0.14 : 0
      return [toSrgbByte(d[0] + spec), toSrgbByte(d[1] + spec), toSrgbByte(d[2] + spec)]
    })

    const got = measure(img, face)
    expect(got.use[target]).toBe(0)
    const measuredCount = Array.from(got.use).filter((u) => u === 1).length
    expect(measuredCount).toBeGreaterThan(100)
  })

  it('still measures cleanly on a neutral greyscale face without falsely rejecting lit skin', () => {
    const face = syntheticFace(0, 0)
    const img = paintSpots(face, (i) => {
      const y = 0.08 + 0.28 * Math.max(0, SPOTS[i].n[2])
      const b = toSrgbByte(y)
      return [b, b, b]
    })

    const got = measure(img, face)
    const measuredCount = Array.from(got.use).filter((u) => u === 1).length
    expect(measuredCount).toBeGreaterThan(100)
  })

  it('marks pure black spots as 2 with stops giving at least that far below the brightest spot', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[4].rgb
    // Mark all right-cheek spots (at[0] > 0.03) as pure black [0, 0, 0]
    const blackIndices = SPOTS.map((s, i) => (s.at[0] > 0.03 && camNormalZ(s.n, 0, 0) >= Math.cos(70 * RAD) ? i : -1)).filter((i) => i >= 0)
    expect(blackIndices.length).toBeGreaterThan(5)

    const img = paintSpots(face, (i) => {
      if (blackIndices.includes(i)) return [0, 0, 0]
      return [toSrgbByte(skin[0]), toSrgbByte(skin[1]), toSrgbByte(skin[2])]
    })

    const got = measure(img, face)
    for (const i of blackIndices) {
      expect(got.use[i]).toBe(2)
      expect(got.stops[i]).toBeGreaterThan(6) // well below the lit midtone skin
    }
  })

  it('leaves out every spot turned more than 70 degrees from the lens', () => {
    const cos70 = Math.cos(70 * RAD)
    for (const [yaw, pitch] of [
      [0, 0],
      [30, 0],
      [-30, 0],
      [0, 25],
    ] as const) {
      const face = syntheticFace(yaw, pitch)
      const skin = SKIN[2].rgb
      const img = paintSpots(face, () => [toSrgbByte(skin[0] * 0.6), toSrgbByte(skin[1] * 0.6), toSrgbByte(skin[2] * 0.6)])
      const got = measure(img, face)

      let grazing = 0
      let visible = 0
      for (let i = 0; i < SPOTS.length; i++) {
        const nz = camNormalZ(SPOTS[i].n, yaw, pitch)
        if (nz < cos70 - 1e-4) {
          grazing++
          expect(got.use[i]).toBe(0)
        } else if (nz > cos70 + 1e-4) {
          visible++
          expect(got.use[i]).toBe(1)
        }
      }
      expect(grazing).toBeGreaterThan(0)
      expect(visible).toBeGreaterThan(70)
    }
  })

  it('leaves out out-of-bounds spots and resists a single stray hot pixel via patch median', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[3].rgb
    const img = paintSpots(face, () => [toSrgbByte(skin[0] * 0.7), toSrgbByte(skin[1] * 0.7), toSrgbByte(skin[2] * 0.7)])

    // Push spot 0 outside the image bounds
    face.points[SPOTS[0].point * 3] = -5
    face.points[SPOTS[0].point * 3 + 1] = 10

    // Inject a single stray [255,255,255] pixel right at the center of a clean front-facing spot
    const cleanIdx = SPOTS.findIndex((s, i) => i > 0 && s.n[2] > 0.9)
    expect(cleanIdx).toBeGreaterThan(0)
    const cx = Math.round(face.points[SPOTS[cleanIdx].point * 3])
    const cy = Math.round(face.points[SPOTS[cleanIdx].point * 3 + 1])
    const o = (cy * W + cx) * 4
    img.data[o] = 255
    img.data[o + 1] = 255
    img.data[o + 2] = 255

    const got = measure(img, face)
    expect(got.use[0]).toBe(0)
    expect(got.use[cleanIdx]).toBe(1)
    expect(got.stops[cleanIdx]).toBeLessThan(0.05)
  })

  it('rejects a bright beige collar covering the chin on dark skin without shifting skin stops', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[7].rgb // Deep skin
    const shadeAt = (i: number) => 0.35 + 0.65 * Math.max(0, 0.45 * SPOTS[i].n[0] + 0.25 * SPOTS[i].n[1] + 0.85 * SPOTS[i].n[2])
    const collarTopY = Math.round(H / 2 + 0.05 * 1100) // spatially covers lower jaw/chin (at[1] < -0.05)
    const collarIndices = SPOTS.map((s, i) =>
      face.points[s.point * 3 + 1] >= collarTopY + 3 && camNormalZ(s.n, 0, 0) >= Math.cos(70 * RAD) ? i : -1,
    ).filter((i) => i >= 0)
    expect(collarIndices.length).toBeGreaterThan(15)

    const cleanImg = paintSpots(face, (i) => {
      const k = shadeAt(i) * 1.3
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })
    const collarImg = paintSpots(face, (i) => {
      const k = shadeAt(i) * 1.3
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })
    // Paint an actual bright beige jacket collar band across the lower face
    for (let y = collarTopY; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4
        collarImg.data[o] = 215
        collarImg.data[o + 1] = 195
        collarImg.data[o + 2] = 165
      }
    }

    const clean = measure(cleanImg, face)
    const withCollar = measure(collarImg, face)

    for (const i of collarIndices) {
      expect(withCollar.use[i]).toBe(0)
    }
    let kept = 0
    for (let i = 0; i < SPOTS.length; i++) {
      if (face.points[SPOTS[i].point * 3 + 1] <= collarTopY - 4 && clean.use[i] === 1) {
        expect(withCollar.use[i]).toBe(1)
        expect(Math.abs(withCollar.stops[i] - clean.stops[i])).toBeLessThanOrEqual(0.05)
        kept++
      }
    }
    expect(kept).toBeGreaterThan(70)
  })

  it('rejects foreign-colour gold sunglasses and red hood spots while keeping bare and warm-gelled skin', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[4].rgb // Tan skin
    const shadeAt = (i: number) => 0.35 + 0.65 * Math.max(0, 0.5 * SPOTS[i].n[0] + 0.25 * SPOTS[i].n[1] + 0.82 * SPOTS[i].n[2])

    const isSunglass = (i: number) =>
      SPOTS[i].at[1] > -0.01 && SPOTS[i].at[1] < 0.02 && Math.abs(SPOTS[i].at[0]) > 0.015 && Math.abs(SPOTS[i].at[0]) < 0.048
    const isRedHood = (i: number) => SPOTS[i].at[1] > 0.04 || Math.abs(SPOTS[i].at[0]) > 0.052

    const foreignIndices = SPOTS.map((s, i) =>
      (isSunglass(i) || isRedHood(i)) && camNormalZ(s.n, 0, 0) >= Math.cos(70 * RAD) ? i : -1,
    ).filter((i) => i >= 0)
    expect(foreignIndices.length).toBeGreaterThan(8)

    const img = paintSpots(face, (i) => {
      if (isSunglass(i)) return [215, 175, 55] // gold mirrored sunglasses
      if (isRedHood(i)) return [190, 32, 28] // red puffer hood
      const k = shadeAt(i) * 1.1
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })

    const got = measure(img, face)
    for (const i of foreignIndices) {
      expect(got.use[i]).toBe(0)
    }
    const keptSkin = Array.from(got.use).filter((u) => u === 1).length
    expect(keptSkin).toBeGreaterThan(60)

    // Uniformly warm/gelled skin across the whole face stays intact
    const gelImg = paintSpots(face, (i) => {
      const k = shadeAt(i) * 0.9
      return [toSrgbByte(skin[0] * k * 1.35), toSrgbByte(skin[1] * k * 0.95), toSrgbByte(skin[2] * k * 0.55)]
    })
    const gel = measure(gelImg, face)
    expect(Array.from(gel.use).filter((u) => u === 1).length).toBeGreaterThan(100)
  })

  it('prevents a single stray bright outlier spot from distorting the rest of the face stops', () => {
    const face = syntheticFace(0, 0)
    const skin = SKIN[3].rgb // Medium skin
    const shadeAt = (i: number) => 0.2 + 0.5 * Math.max(0, 0.5 * SPOTS[i].n[0] + 0.3 * SPOTS[i].n[1] + 0.8 * SPOTS[i].n[2])
    const outlier = SPOTS.findIndex((s) => s.n[2] > 0.95)
    expect(outlier).toBeGreaterThanOrEqual(0)

    const cleanImg = paintSpots(face, (i) => {
      const k = shadeAt(i)
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })
    const outlierImg = paintSpots(face, (i) => {
      // Single skin-chromaticity outlier ~2.5x brighter than normal peak (unclipped)
      const k = i === outlier ? 1.85 : shadeAt(i)
      return [toSrgbByte(skin[0] * k), toSrgbByte(skin[1] * k), toSrgbByte(skin[2] * k)]
    })

    const clean = measure(cleanImg, face)
    const withOutlier = measure(outlierImg, face)

    let compared = 0
    for (let i = 0; i < SPOTS.length; i++) {
      if (i === outlier || clean.use[i] !== 1) continue
      expect(withOutlier.use[i]).toBe(1)
      expect(Math.abs(withOutlier.stops[i] - clean.stops[i])).toBeLessThanOrEqual(0.08)
      compared++
    }
    expect(compared).toBeGreaterThan(100)
  })

  it('measures a B&W portrait cleanly without chromaticity pruning while still guarding bright lower collars', () => {
    const face = syntheticFace(0, 0)
    const shadeAt = (i: number) => 0.04 + 0.14 * Math.max(0, 0.6 * SPOTS[i].n[0] + 0.2 * SPOTS[i].n[1] + 0.77 * SPOTS[i].n[2])
    const collarTopY = Math.round(H / 2 + 0.05 * 1100)
    const img = paintSpots(face, (i) => {
      const b = toSrgbByte(shadeAt(i))
      return [b, b, b]
    })
    const collar = toSrgbByte(0.65) // > 2.2x brighter than upper-face skin (~0.17)
    for (let y = collarTopY; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4
        img.data[o] = collar
        img.data[o + 1] = collar
        img.data[o + 2] = collar
      }
    }

    const got = measure(img, face)
    let keptUpper = 0
    let rejectedLower = 0
    for (let i = 0; i < SPOTS.length; i++) {
      if (camNormalZ(SPOTS[i].n, 0, 0) < Math.cos(70 * RAD)) continue
      const py = face.points[SPOTS[i].point * 3 + 1]
      if (py >= collarTopY + 3) {
        expect(got.use[i]).toBe(0)
        rejectedLower++
      } else if (py <= collarTopY - 4) {
        expect(got.use[i]).toBe(1)
        keptUpper++
      }
    }
    expect(rejectedLower).toBeGreaterThan(15)
    expect(keptUpper).toBeGreaterThan(70)
    const upperStops = Array.from(got.stops).filter((_, i) => got.use[i] === 1)
    expect(Math.max(...upperStops)).toBeGreaterThan(1.2)
  })
})
