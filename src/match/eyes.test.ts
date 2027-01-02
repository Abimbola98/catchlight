import { describe, expect, it } from 'vitest'
import { RAD } from '../engine/vec.ts'
import type { Found } from './face.ts'
import { CORNEA_TO_IRIS, type EyeCatchlight, readEyes } from './eyes.ts'

const W = 240
const H = 320

const RIGHT_EYE_CONTOUR = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246] as const
const LEFT_EYE_CONTOUR = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398] as const

const toSrgbByte = (linear: number): number => {
  const c = Math.max(0, Math.min(1, linear))
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}

interface SynthEyeSpec {
  /** Iris radius in pixels (MediaPipe limbus radius). */
  irisR: number
  /** Vertical eyelid opening as a multiple of `irisR` (normal open ~1.8; closed ~0.2). */
  openness?: number
  /** Light direction in head space (degrees). */
  side?: number
  rise?: number
  /** Angular diameter of the light source (degrees). `0` means no catchlight. */
  sizeDeg?: number
  /** Linear luminance of the catchlight reflection (defaults to physical `0.03 / sin^2(size/2)` clamped to 1). */
  catchLum?: number
  /** Linear luminance of the iris stroma. */
  irisLum?: number
  /** Linear luminance of the sclera. */
  scleraLum?: number
  /** Head yaw in degrees. */
  yaw?: number
  /** Head pitch in degrees. */
  pitch?: number
  /** Global brightness multiplier (tests brightness invariance). */
  exposure?: number
}

/** Places MediaPipe 478 eye & iris landmarks around two synthetic open/closed eyes. */
function makeEyeFace(spec: SynthEyeSpec): {
  face: Found
  eyes: { cx: number; cy: number; r: number; rx: number; ry: number }[]
} {
  const points = new Float32Array(478 * 3)
  const r = spec.irisR
  const openness = spec.openness ?? 1.85
  const rx = r * 2.15
  const ry = r * openness * 0.52
  const cy = H * 0.45
  const sep = Math.max(r * 5.4, 24)
  const leftCx = W * 0.5 - sep * 0.5 // viewer's left (MediaPipe 468..472, contour RIGHT_EYE_CONTOUR)
  const rightCx = W * 0.5 + sep * 0.5 // viewer's right (MediaPipe 473..477, contour LEFT_EYE_CONTOUR)

  const placeEye = (
    cx: number,
    centerIdx: number,
    perimIdxs: readonly number[],
    contour: readonly number[],
    flipX: boolean,
  ) => {
    points[centerIdx * 3] = cx
    points[centerIdx * 3 + 1] = cy
    // 4 perimeter points: right, top, left, bottom
    const offsets: [number, number][] = [
      [r, 0],
      [0, -r],
      [-r, 0],
      [0, r],
    ]
    for (let k = 0; k < 4; k++) {
      points[perimIdxs[k] * 3] = cx + offsets[k][0]
      points[perimIdxs[k] * 3 + 1] = cy + offsets[k][1]
    }
    // 16 contour landmarks forming an almond eye outline (0..8 lower lid outer->inner, 9..15 upper lid inner->outer)
    const dir = flipX ? -1 : 1
    for (let k = 0; k < contour.length; k++) {
      const idx = contour[k]
      let xNorm: number
      let yNorm: number
      if (k <= 8) {
        const t = k / 8 // 0 (corner A) -> 1 (corner B)
        xNorm = dir * (2 * t - 1)
        yNorm = Math.sin(Math.PI * t) // lower lid (+y in image)
      } else {
        const t = (k - 8) / 8 // upper lid back from corner B to corner A
        xNorm = dir * (1 - 2 * t)
        yNorm = -Math.sin(Math.PI * t) // upper lid (-y in image)
      }
      points[idx * 3] = cx + xNorm * rx
      points[idx * 3 + 1] = cy + yNorm * ry
    }
  }

  placeEye(leftCx, 468, [469, 470, 471, 472], RIGHT_EYE_CONTOUR, false)
  placeEye(rightCx, 473, [474, 475, 476, 477], LEFT_EYE_CONTOUR, true)

  const face: Found = {
    points,
    yaw: spec.yaw ?? 0,
    pitch: spec.pitch ?? 0,
    box: [leftCx - rx * 1.5, cy - r * 4, sep + rx * 3, r * 12],
  }
  return {
    face,
    eyes: [
      { cx: leftCx, cy, r, rx, ry },
      { cx: rightCx, cy, r, rx, ry },
    ],
  }
}

/** Renders a synthetic portrait with physically modeled cornea catchlights onto an ImageData. */
function renderSyntheticEyes(spec: SynthEyeSpec): { pixels: ImageData; face: Found } {
  const { face, eyes } = makeEyeFace(spec)
  const data = new Uint8ClampedArray(W * H * 4)
  const exposure = spec.exposure ?? 1
  const skinLin = 0.14 * exposure
  const irisLin = (spec.irisLum ?? 0.032) * exposure
  const pupilLin = 0.002 * exposure
  const scleraLin = (spec.scleraLum ?? 0.42) * exposure

  // Fill background with uniform diffuse skin
  const skR = toSrgbByte(skinLin * 1.2)
  const skG = toSrgbByte(skinLin * 0.95)
  const skB = toSrgbByte(skinLin * 0.78)
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = skR
    data[i * 4 + 1] = skG
    data[i * 4 + 2] = skB
    data[i * 4 + 3] = 255
  }

  // Light direction in camera space for cornea reflection
  const sideDeg = (spec.side ?? 25) + (spec.yaw ?? 0)
  const riseDeg = (spec.rise ?? 20) + (spec.pitch ?? 0)
  const sr = sideDeg * RAD
  const rr = riseDeg * RAD
  const lx = Math.sin(sr) * Math.cos(rr)
  const ly = Math.sin(rr)
  const lz = Math.cos(sr) * Math.cos(rr)

  // Half-vector H = normalize(L + V) with V = (0, 0, 1)
  const hx0 = lx
  const hy0 = ly
  const hz0 = lz + 1
  const hLen = Math.hypot(hx0, hy0, hz0) || 1
  const hx = hx0 / hLen
  const hy = hy0 / hLen

  const sizeDeg = spec.sizeDeg ?? 0
  const halfRad = (sizeDeg * 0.5) * RAD
  const sinHalf = Math.sin(halfRad)
  const defaultCatchLin = sizeDeg > 0 ? Math.min(1, 0.032 / Math.max(sinHalf * sinHalf, 1e-4)) : 0
  const catchLin = (spec.catchLum ?? defaultCatchLin) * exposure

  // Paint each eye with 4x4 supersampling so sub-pixel catchlights antialias physically
  const SS = 4
  const invSS = 1 / SS
  const invSS2 = 1 / (SS * SS)

  for (const eye of eyes) {
    const rTrue = eye.r * 0.88 // actual dark iris sits just inside MediaPipe's limbus circle
    const rc = rTrue * CORNEA_TO_IRIS
    const x0 = Math.max(0, Math.floor(eye.cx - eye.rx - 2))
    const x1 = Math.min(W - 1, Math.ceil(eye.cx + eye.rx + 2))
    const y0 = Math.max(0, Math.floor(eye.cy - eye.ry - 2))
    const y1 = Math.min(H - 1, Math.ceil(eye.cy + eye.ry + 2))

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let sumR = 0
        let sumG = 0
        let sumB = 0
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const px = x + (sx + 0.5) * invSS
            const py = y + (sy + 0.5) * invSS
            const ex = (px - eye.cx) / eye.rx
            const ey = (py - eye.cy) / Math.max(eye.ry, 0.01)
            const inEye = Math.abs(ex) < 1 && Math.abs(ey) < Math.sin(Math.PI * (ex * 0.5 + 0.5))
            if (!inEye) {
              sumR += skinLin * 1.2
              sumG += skinLin * 0.95
              sumB += skinLin * 0.78
              continue
            }
            const dx = px - eye.cx
            const dy = py - eye.cy
            const dist = Math.hypot(dx, dy)

            let rC: number
            let gC: number
            let bC: number
            if (dist <= rTrue * 0.34) {
              rC = gC = bC = pupilLin
            } else if (dist <= rTrue) {
              rC = irisLin * 1.25
              gC = irisLin * 0.92
              bC = irisLin * 0.65
            } else {
              rC = scleraLin * 1.03
              gC = scleraLin * 0.99
              bC = scleraLin * 0.95
            }

            // Spherical cornea specular reflection test: ray V=(0,0,1) reflects to R = 2(N·V)N - V
            if (sizeDeg > 0 && dist < rc * 0.98) {
              const nx = dx / rc
              const ny = -dy / rc // image +y is down; world +Y is up
              const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
              const refX = 2 * nz * nx
              const refY = 2 * nz * ny
              const refZ = 2 * nz * nz - 1
              const cosAng = refX * lx + refY * ly + refZ * lz
              if (cosAng >= Math.cos(halfRad)) {
                rC += catchLin
                gC += catchLin
                bC += catchLin
              }
            }
            sumR += rC
            sumG += gC
            sumB += bC
          }
        }
        const o = (y * W + x) * 4
        data[o] = toSrgbByte(sumR * invSS2)
        data[o + 1] = toSrgbByte(sumG * invSS2)
        data[o + 2] = toSrgbByte(sumB * invSS2)
        data[o + 3] = 255
      }
    }
  }

  // Silence unused warning on hx/hy helper variables while keeping geometry explicit
  void hx
  void hy

  return { pixels: { width: W, height: H, data, colorSpace: 'srgb' } as ImageData, face }
}

describe('readEyes', () => {
  it('distinguishes hard pinpoint (5°), medium dot (20°), and soft large patches (45° / 80°)', () => {
    const hard = renderSyntheticEyes({ irisR: 8, side: 20, rise: 18, sizeDeg: 5 })
    const med = renderSyntheticEyes({ irisR: 8, side: 20, rise: 18, sizeDeg: 20 })
    const soft45 = renderSyntheticEyes({ irisR: 8, side: 20, rise: 18, sizeDeg: 45 })
    const soft80 = renderSyntheticEyes({ irisR: 8, side: 20, rise: 18, sizeDeg: 80 })

    const rHard = readEyes(hard.pixels, hard.face)
    const rMed = readEyes(med.pixels, med.face)
    const rSoft45 = readEyes(soft45.pixels, soft45.face)
    const rSoft80 = readEyes(soft80.pixels, soft80.face)

    expect(rHard).not.toBeNull()
    expect(rMed).not.toBeNull()
    expect(rSoft45).not.toBeNull()
    expect(rSoft80).not.toBeNull()

    const h = rHard as EyeCatchlight
    const m = rMed as EyeCatchlight
    const s45 = rSoft45 as EyeCatchlight
    const s80 = rSoft80 as EyeCatchlight

    expect(h.sizeDeg).toBeLessThan(14)
    expect(m.sizeDeg).toBeGreaterThanOrEqual(13)
    expect(m.sizeDeg).toBeLessThanOrEqual(32)
    expect(s45.sizeDeg).toBeGreaterThan(32)
    expect(s45.sizeDeg).toBeLessThan(65)
    expect(s80.sizeDeg).toBeGreaterThan(55)

    // Strict monotonic ordering across all four sizes
    expect(h.sizeDeg).toBeLessThan(m.sizeDeg)
    expect(m.sizeDeg).toBeLessThan(s45.sizeDeg)
    expect(s45.sizeDeg).toBeLessThan(s80.sizeDeg)
    expect(m.eyesUsed).toBe(2)
    expect(m.strength).toBeGreaterThan(0.5)
  })

  it('also separates hard, medium, and soft on realistic compact irises (r_iris = 5.2 px) and equal-peak discs', () => {
    const hard = renderSyntheticEyes({ irisR: 5.2, side: -18, rise: 22, sizeDeg: 5, catchLum: 0.95 })
    const med = renderSyntheticEyes({ irisR: 5.2, side: -18, rise: 22, sizeDeg: 20, catchLum: 0.95 })
    const soft = renderSyntheticEyes({ irisR: 5.2, side: -18, rise: 22, sizeDeg: 50, catchLum: 0.95 })

    const rHard = readEyes(hard.pixels, hard.face)
    const rMed = readEyes(med.pixels, med.face)
    const rSoft = readEyes(soft.pixels, soft.face)

    expect(rHard).not.toBeNull()
    expect(rMed).not.toBeNull()
    expect(rSoft).not.toBeNull()

    expect(rHard!.sizeDeg).toBeLessThan(14)
    expect(rMed!.sizeDeg).toBeGreaterThanOrEqual(13)
    expect(rMed!.sizeDeg).toBeLessThanOrEqual(32)
    expect(rSoft!.sizeDeg).toBeGreaterThan(34)
  })

  it('recovers catchlight side and rise direction on the spherical cornea', () => {
    const rightHigh = renderSyntheticEyes({ irisR: 9, side: 35, rise: 28, sizeDeg: 20 })
    const leftLevel = renderSyntheticEyes({ irisR: 9, side: -40, rise: 5, sizeDeg: 20 })

    const rh = readEyes(rightHigh.pixels, rightHigh.face)
    const ll = readEyes(leftLevel.pixels, leftLevel.face)

    expect(rh).not.toBeNull()
    expect(ll).not.toBeNull()
    expect(Math.abs(rh!.side - 35)).toBeLessThan(15)
    expect(Math.abs(rh!.rise - 28)).toBeLessThan(15)
    expect(Math.abs(ll!.side - -40)).toBeLessThan(15)
    expect(Math.abs(ll!.rise - 5)).toBeLessThan(15)
  })

  it('stays invariant when image brightness is halved', () => {
    const full = renderSyntheticEyes({ irisR: 8, side: 20, rise: 20, sizeDeg: 35, catchLum: 0.5, exposure: 1.0 })
    const half = renderSyntheticEyes({ irisR: 8, side: 20, rise: 20, sizeDeg: 35, catchLum: 0.5, exposure: 0.5 })

    const a = readEyes(full.pixels, full.face)
    const b = readEyes(half.pixels, half.face)
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(Math.abs(a!.sizeDeg - b!.sizeDeg)).toBeLessThan(5)
  })

  it('returns null when eyes are too small (r_iris < 3.5 px)', () => {
    const tiny = renderSyntheticEyes({ irisR: 2.8, side: 15, rise: 15, sizeDeg: 20 })
    expect(readEyes(tiny.pixels, tiny.face)).toBeNull()
  })

  it('returns null when eyes are closed', () => {
    const closed = renderSyntheticEyes({ irisR: 8, openness: 0.2, side: 15, rise: 15, sizeDeg: 20 })
    expect(readEyes(closed.pixels, closed.face)).toBeNull()
  })

  it('returns null on bright uniform sclera with no catchlight on the iris', () => {
    const noCatch = renderSyntheticEyes({ irisR: 8, sizeDeg: 0, scleraLum: 0.65, irisLum: 0.035 })
    expect(readEyes(noCatch.pixels, noCatch.face)).toBeNull()
  })

  it('uses a guided direction hint to measure the main light catchlight and ignore opposite-side reflections', () => {
    const scene = renderSyntheticEyes({ irisR: 8, side: 25, rise: 20, sizeDeg: 20 })
    const guided = readEyes(scene.pixels, scene.face, { side: 28, rise: 18 })
    expect(guided).not.toBeNull()
    expect(guided!.sizeDeg).toBeGreaterThanOrEqual(13)
    expect(guided!.sizeDeg).toBeLessThanOrEqual(32)
    expect(guided!.absentAtHint).toBeUndefined()

    // Looking on the opposite side of an open lit iris where there is no catchlight flags absence
    const opposite = readEyes(scene.pixels, scene.face, { side: -35, rise: -5 })
    expect(opposite).not.toBeNull()
    expect(opposite!.absentAtHint).toBe(true)
    expect(opposite!.sizeDeg).toBeLessThan(12)
  })
})
