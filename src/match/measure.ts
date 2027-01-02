/**
 * Measures bare-skin light across the calibrated face landmarks (`spots.json`), in stops below
 * the brightest measured spot. Leaves out spots turned past 70° from the lens, out of bounds,
 * clipped highlights, and specular shine (including unclipped white glare on dark skin).
 */

import { RAD, clamp } from '../engine/vec.ts'
import type { Falls, Found, Spot } from './face.ts'
import rawSpots from './spots.json' with { type: 'json' }

export type { Falls, Found, Spot }

/** Calibrated bare-skin face spots in head space (metres). */
export const SPOTS: readonly Spot[] = rawSpots as Spot[]

/** Exact IEC 61966-2-1 sRGB byte -> linear light lookup table. */
const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

const COS_MAX_ANGLE = Math.cos(70 * RAD)
const CLIP_BYTE = 250
/** Linear luminance floor for crushed shadows (~sRGB 2): anything at or below is marked `2` (black). */
const BLACK_FLOOR = SRGB[2]
const NEUTRAL = 1 / 3

/** Precomputed spatial masks over `SPOTS` (head space metres). */
const IS_CORE_SPOT = Uint8Array.from(SPOTS, (s) =>
  s.at[1] >= -0.045 && s.at[1] <= 0.045 && Math.abs(s.at[0]) <= 0.055 ? 1 : 0,
)
const IS_UPPER_SPOT = Uint8Array.from(SPOTS, (s) => (s.at[1] >= -0.035 ? 1 : 0))
const IS_LOWER_SPOT = Uint8Array.from(SPOTS, (s) => (s.at[1] < -0.045 ? 1 : 0))

const MIN_CORE_REF_SPOTS = 12

/** Middle value of the first `count` entries of `buf` (mutates `buf`). */
function median(buf: Float32Array, count: number): number {
  const slice = buf.subarray(0, count).sort()
  const mid = count >> 1
  return count & 1 ? slice[mid] : 0.5 * (slice[mid - 1] + slice[mid])
}

/** Linearly interpolated quantile `q` in `[0, 1]` of the first `count` entries of `buf` (mutates `buf`). */
function quantile(buf: Float32Array, count: number, q: number): number {
  const slice = buf.subarray(0, count).sort()
  if (count === 1) return slice[0]
  const pos = clamp(q, 0, 1) * (count - 1)
  const lo = Math.floor(pos)
  const hi = Math.min(count - 1, lo + 1)
  const t = pos - lo
  return slice[lo] * (1 - t) + slice[hi] * t
}

/**
 * Measures how light falls across the bare skin of `face` in `pixels`.
 * Returns `stops` below the robust skin peak and `use` flags:
 * - `0`: left out (turned > 70° from lens, out of bounds, clipped, foreign occlusion, or specular shine)
 * - `1`: measured bare skin (`stops[i] >= 0`, `0` at/above the robust skin peak)
 * - `2`: black / crushed shadow (`stops[i]` is at least this many stops below the robust peak)
 */
export function measure(pixels: ImageData, face: Found): Falls {
  const n = SPOTS.length
  const stops = new Float32Array(n)
  const use = new Uint8Array(n)
  const { width, height, data } = pixels
  if (width <= 0 || height <= 0 || face.points.length < 3) return { stops, use }

  const rollRad = (face.roll ?? 0) * RAD
  const cRoll = Math.cos(rollRad)
  const sRoll = Math.sin(rollRad)
  const cp = Math.cos(face.pitch * RAD)
  const sp = Math.sin(face.pitch * RAD)
  const cy = Math.cos(face.yaw * RAD)
  const sy = Math.sin(face.yaw * RAD)

  const radius = clamp(Math.round(face.box[2] * 0.015), 1, 5)
  const side = radius * 2 + 1
  const patchCount = side * side
  const bufR = new Float32Array(patchCount)
  const bufG = new Float32Array(patchCount)
  const bufB = new Float32Array(patchCount)
  const bufR8 = new Float32Array(patchCount)
  const bufGB8 = new Float32Array(patchCount)

  const lum = new Float32Array(n)
  const medR = new Float32Array(n)
  const medG = new Float32Array(n)
  const medB = new Float32Array(n)
  const cr = new Float32Array(n)
  const cg = new Float32Array(n)
  const cb = new Float32Array(n)
  const sat = new Float32Array(n)
  const redOnlyClip = new Uint8Array(n)

  let validCount = 0
  let coreValidCount = 0

  for (let i = 0; i < n; i++) {
    const spot = SPOTS[i]
    // Rotate head-space normal by (roll, pitch, yaw) into camera space (`R = M_yaw * M_pitch * M_roll`)
    const [nx, ny, nz] = spot.n
    const nx0 = nx * cRoll - ny * sRoll
    const ny0 = nx * sRoll + ny * cRoll
    const z1 = -ny0 * sp + nz * cp
    const nzCam = -nx0 * sy + z1 * cy
    if (nzCam < COS_MAX_ANGLE) continue

    const po = spot.point * 3
    if (po + 1 >= face.points.length) continue
    const px = face.points[po]
    const py = face.points[po + 1]
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue
    const cx = Math.round(px)
    const cyPx = Math.round(py)
    if (cx < radius || cyPx < radius || cx >= width - radius || cyPx >= height - radius) continue

    let k = 0
    for (let dy = -radius; dy <= radius; dy++) {
      let row = ((cyPx + dy) * width + (cx - radius)) * 4
      for (let dx = -radius; dx <= radius; dx++) {
        const r8 = data[row]
        const g8 = data[row + 1]
        const b8 = data[row + 2]
        bufR[k] = SRGB[r8]
        bufG[k] = SRGB[g8]
        bufB[k] = SRGB[b8]
        bufR8[k] = r8
        bufGB8[k] = g8 >= b8 ? g8 : b8
        k++
        row += 4
      }
    }

    const gbMax = median(bufGB8, patchCount)
    if (gbMax >= CLIP_BYTE) continue
    const rMax = median(bufR8, patchCount)

    const rM = median(bufR, patchCount)
    const gM = median(bufG, patchCount)
    const bM = median(bufB, patchCount)
    if (rMax >= CLIP_BYTE) {
      // Fair skin under strong contrast can clip R while G and B stay cleanly unclipped;
      // defer reconstruction until we know the face's diffuse skin chromaticity.
      if (gbMax < 245 && gM > bM) {
        redOnlyClip[i] = 1
        medG[i] = gM
        medB[i] = bM
      }
      continue
    }

    const y = 0.2126 * rM + 0.7152 * gM + 0.0722 * bM
    if (y <= BLACK_FLOOR) {
      use[i] = 2
      continue
    }

    const sum = rM + gM + bM
    const rC = rM / sum
    const gC = gM / sum
    const bC = bM / sum
    use[i] = 1
    lum[i] = y
    medR[i] = rM
    medG[i] = gM
    medB[i] = bM
    cr[i] = rC
    cg[i] = gC
    cb[i] = bC
    sat[i] = Math.hypot(rC - NEUTRAL, gC - NEUTRAL, bC - NEUTRAL)
    validCount++
    if (IS_CORE_SPOT[i]) coreValidCount++
  }

  if (validCount === 0) return { stops, use }

  // Prefer central mid/upper face spots (least affected by collars, beards, hoods) for skin chromaticity
  // and reference luminance, falling back to all measured spots when fewer than 12 core spots remain.
  const useCoreRef = coreValidCount >= MIN_CORE_REF_SPOTS
  const lumScratch = new Float32Array(useCoreRef ? coreValidCount : validCount)
  let li = 0
  for (let i = 0; i < n; i++) {
    if (use[i] === 1 && (!useCoreRef || IS_CORE_SPOT[i])) lumScratch[li++] = lum[i]
  }
  const lumMed = median(lumScratch, li)

  const refIdx = new Int32Array(validCount)
  const crScratch = new Float32Array(validCount)
  const cgScratch = new Float32Array(validCount)
  const cbScratch = new Float32Array(validCount)
  let ci = 0
  const minRefLum = lumMed * 0.25
  for (let i = 0; i < n; i++) {
    if (use[i] === 1 && (!useCoreRef || IS_CORE_SPOT[i]) && lum[i] >= minRefLum) {
      refIdx[ci] = i
      crScratch[ci] = cr[i]
      cgScratch[ci] = cg[i]
      cbScratch[ci] = cb[i]
      ci++
    }
  }
  if (useCoreRef && ci < MIN_CORE_REF_SPOTS) {
    ci = 0
    for (let i = 0; i < n; i++) {
      if (use[i] === 1 && IS_CORE_SPOT[i]) {
        refIdx[ci] = i
        crScratch[ci] = cr[i]
        cgScratch[ci] = cg[i]
        cbScratch[ci] = cb[i]
        ci++
      }
    }
  }
  if (ci < 5) {
    ci = 0
    for (let i = 0; i < n; i++) {
      if (use[i] === 1) {
        refIdx[ci] = i
        crScratch[ci] = cr[i]
        cgScratch[ci] = cg[i]
        cbScratch[ci] = cb[i]
        ci++
      }
    }
  }
  const cMedR = median(crScratch, ci)
  const cMedG = median(cgScratch, ci)
  const cMedB = median(cbScratch, ci)
  const cMedSum = cMedR + cMedG + cMedB || 1
  const rRef = cMedR / cMedSum
  const gRef = cMedG / cMedSum
  const bRef = cMedB / cMedSum
  const satMed = Math.hypot(rRef - NEUTRAL, gRef - NEUTRAL, bRef - NEUTRAL)

  if (satMed >= 0.03) {
    // Foreign-colour occlusion pruning (colour images only): reject collars, hoods, sunglasses,
    // hair, and logos whose chromaticity diverges well beyond the face's natural skin spread.
    const dcRef = new Float32Array(ci)
    const dcScratch = new Float32Array(ci)
    for (let k = 0; k < ci; k++) {
      const idx = refIdx[k]
      const dC = Math.hypot(cr[idx] - rRef, cg[idx] - gRef, cb[idx] - bRef)
      dcRef[k] = dC
      dcScratch[k] = dC
    }
    const medDC = median(dcScratch, ci)
    for (let k = 0; k < ci; k++) dcScratch[k] = Math.abs(dcRef[k] - medDC)
    const madC = median(dcScratch, ci)
    const maxDC = Math.max(0.065, 3.2 * madC + medDC)
    const minColorLum = lumMed * 0.15

    for (let i = 0; i < n; i++) {
      if (use[i] !== 1 || lum[i] < minColorLum) continue
      const dC = Math.hypot(cr[i] - rRef, cg[i] - gRef, cb[i] - bRef)
      if (dC > maxDC) use[i] = 0
    }

    // Reconstruct red-only clipped fair-skin highlights from unclipped green & blue channels
    if (rRef > gRef && gRef > bRef + 0.01) {
      const rPerG = rRef / gRef
      const bPerG = bRef / gRef
      for (let i = 0; i < n; i++) {
        if (!redOnlyClip[i]) continue
        // Guard against bright neutral glare masquerading as red-only clip
        if (medB[i] / medG[i] > Math.min(0.95, bPerG * 1.35)) continue
        const rEst = medG[i] * rPerG
        lum[i] = 0.2126 * rEst + 0.7152 * medG[i] + 0.0722 * medB[i]
        use[i] = 1
      }
    }

    // Shafer dichromatic reflection model applied only to bright desaturated specular highlights
    // below the highlight shoulder (`medR <= 0.45`), leaving normal diffuse skin and shadows untouched.
    const canSeparate = rRef > bRef + 0.05
    const kBR = canSeparate ? bRef / rRef : 1
    for (let i = 0; i < n; i++) {
      if (use[i] !== 1 || redOnlyClip[i]) continue
      const desaturatedShine = sat[i] < satMed * 0.55 && lum[i] > lumMed * 1.05
      const neutralPatch = sat[i] < satMed * 0.35 && lum[i] > lumMed * 0.5
      if (desaturatedShine || neutralPatch) {
        use[i] = 0
        continue
      }
      if (canSeparate && medR[i] <= 0.45 && sat[i] < satMed * 0.88 && lum[i] > lumMed * 0.6) {
        const spec = Math.max(0, (medB[i] - kBR * medR[i]) / (1 - kBR))
        if (spec > lum[i] * 0.65) {
          use[i] = 0
        } else if (spec > 0) {
          const diff = lum[i] - spec
          if (diff <= BLACK_FLOOR) use[i] = 0
          else lum[i] = diff
        }
      }
    }
  }

  // Bright lower-face collar guard (applies to both colour and B&W): reject jaw/chin spots that are
  // > 2.2x brighter than the upper-face 90th-percentile luminance (bright collars covering dark skin).
  const upperScratch = new Float32Array(n)
  let upperCount = 0
  for (let i = 0; i < n; i++) {
    if (use[i] === 1 && IS_UPPER_SPOT[i]) upperScratch[upperCount++] = lum[i]
  }
  if (upperCount >= 5) {
    const upperP90 = quantile(upperScratch, upperCount, 0.9)
    const maxLowerLum = upperP90 * 2.2
    for (let i = 0; i < n; i++) {
      if (use[i] === 1 && IS_LOWER_SPOT[i] && lum[i] > maxLowerLum) use[i] = 0
    }
  }

  // Robust ~97th-percentile peak so a single stray bright speck or edge cannot shift the entire face
  const peakScratch = new Float32Array(n)
  let measCount = 0
  for (let i = 0; i < n; i++) {
    if (use[i] === 1) peakScratch[measCount++] = lum[i]
  }
  if (measCount === 0) return { stops, use }
  peakScratch.subarray(0, measCount).sort()
  const peak =
    measCount >= 25
      ? peakScratch[measCount - 3]
      : measCount >= 10
        ? peakScratch[measCount - 2]
        : peakScratch[measCount - 1]
  if (peak <= 0) return { stops, use }

  const blackStop = Math.max(0, Math.log2(peak / BLACK_FLOOR))
  for (let i = 0; i < n; i++) {
    if (use[i] === 1) stops[i] = Math.max(0, Math.log2(peak / lum[i]))
    else if (use[i] === 2) stops[i] = blackStop
  }

  return { stops, use }
}
