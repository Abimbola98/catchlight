/**
 * Reads corneal catchlights from the eyes using MediaPipe's 478 iris and eyelid landmarks.
 *
 * Physical model (general to real human eyes and Catchlight's renderer):
 * - Adult human anterior corneal radius of curvature is R_c ≈ 7.8–7.9 mm and anatomical
 *   iris limbus radius is r_iris ≈ 5.85 mm (Gullstrand schematic eye; matches `shaders.ts`),
 *   giving the universal ratio `CORNEA_TO_IRIS = R_c / r_iris ≈ 1.35`.
 * - A circular light of angular diameter θ reflecting off a convex spherical mirror of
 *   radius R_c has projected image-plane area A = (R_c^2 / 4) * Ω = π * R_c^2 * sin^2(θ / 4),
 *   independent of incidence angle α up to limb/eyelid clipping (the cos(α/2) radial
 *   foreshortening cancels the 1/cos(α/2) tangential stretch).
 * - On colored irises (brown, hazel, amber, green, blue), Shafer's dichromatic reflection
 *   model separates neutral dielectric corneal specular reflections (`s * [1,1,1]`) from
 *   diffuse iris stroma shading (`d * c_iris`) cleanly across arbitrary exposure and contrast
 *   curves, falling back to luminance on grey/monochrome eyes.
 */

import { DEG, RAD, clamp, wrap180 } from '../engine/vec.ts'
import type { Found } from './face.ts'

/** Gullstrand schematic adult cornea-radius to iris-radius ratio (7.9 mm / 5.85 mm). */
export const CORNEA_TO_IRIS = 1.35

/** Minimum MediaPipe iris radius (pixels) required to resolve corneal catchlights reliably. */
export const MIN_IRIS_RADIUS = 3.5

/** MediaPipe's iris perimeter sits ~12% outside the dark anatomical limbus edge. */
const IRIS_LIMBUS_RATIO = 0.88

/** Approximate pixel sampling / antialiasing PSF area floor (px^2) for a point catchlight. */
const PSF_AREA_PX = 0.8

/** Corneal Fresnel reflectance (~0.028) divided by human sclera diffuse albedo (~0.56). */
const FRESNEL_OVER_SCLERA = 0.052

/** Exact IEC 61966-2-1 sRGB byte -> linear light lookup table. */
const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

/** MediaPipe viewer's left eye (subject's right eye): iris center 468, perimeter 469..472. */
const VIEWER_LEFT_EYE = {
  center: 468,
  perimeter: [469, 470, 471, 472] as const,
  contour: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246] as const,
  outerCorner: 33,
  innerCorner: 133,
  upperLid: 159,
  lowerLid: 145,
  /** Positive camera-X side of the face (-1 for viewer's left eye). */
  faceSide: -1 as const,
}

/** MediaPipe viewer's right eye (subject's left eye): iris center 473, perimeter 474..477. */
const VIEWER_RIGHT_EYE = {
  center: 473,
  perimeter: [474, 475, 476, 477] as const,
  contour: [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398] as const,
  innerCorner: 362,
  outerCorner: 263,
  upperLid: 386,
  lowerLid: 374,
  /** Positive camera-X side of the face (+1 for viewer's right eye). */
  faceSide: 1 as const,
}

type EyeDef = typeof VIEWER_LEFT_EYE | typeof VIEWER_RIGHT_EYE

export interface EyeHint {
  /** Candidate main-light azimuth in head space (+ camera right, degrees). */
  side: number
  /** Candidate main-light elevation in head space (+ up, degrees). */
  rise: number
}

export interface EyeCatchlight {
  /** Estimated angular diameter of the main light as seen from the eyes (degrees). */
  sizeDeg: number
  /** Estimated light azimuth from head forward (+ camera right, degrees). */
  side: number
  /** Estimated light elevation above horizontal (+ up, degrees). */
  rise: number
  /** Detection confidence in `0..1` (scales with iris size, peak contrast, and inter-eye agreement). */
  strength: number
  /** Number of eyes that contributed a clean catchlight (1 or 2). */
  eyesUsed: 1 | 2
  /** Peak catchlight excess luminance divided by local sclera luminance (`0` if sclera unavailable). */
  peakOverSclera: number
  /** Equivalent catchlight diameter as a fraction of anatomical iris diameter `d_eff / D_iris`. */
  diameterRatio: number
  /** True when `hint` predicted a catchlight cleanly inside an open lit iris, yet no specular peak stood out (sub-pixel hard light). */
  absentAtHint?: boolean
}

interface SingleEyeReading {
  sizeDeg: number
  side: number
  rise: number
  strength: number
  weight: number
  peakOverSclera: number
  diameterRatio: number
}

interface EyeInspection {
  reading: SingleEyeReading | null
  /** True when a guided `hint` landed cleanly inside an open, lit iris with no resolved catchlight. */
  clearAbsence: boolean
  /** Iris radius (px) for weighting absence confidence. */
  rMp: number
}

interface EyePixel {
  x: number
  y: number
  lum: number
  spec: number
  dist: number
  inCore: boolean
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  const idx = clamp(Math.floor(sorted.length * q), 0, sorted.length - 1)
  return sorted[idx]
}

function pointInPoly(x: number, y: number, poly: readonly [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const yi = poly[i][1]
    const xj = poly[j][0]
    const yj = poly[j][1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/**
 * Anatomical distance from the iris plane back to the cornea sphere's center of curvature,
 * as a fraction of anatomical iris radius (Gullstrand adult eye ~0.77, Catchlight ~0.97 -> 0.85).
 */
const CORNEA_DEPTH_RATIO = 0.85

/**
 * Projects a head-space light direction `(side, rise)` onto the spherical cornea in camera space,
 * returning half-vector `(hx, hy)`, camera-Z cosine `lzCam`, cornea-cap cosine `dot(H, gaze)`,
 * and the projected offset `(dcx, dcy)` of the cornea sphere center behind the iris center (in units of `rTrue`).
 */
function hintCorneaGeometry(
  face: Found,
  hint: EyeHint,
): { hx: number; hy: number; lzCam: number; cosCap: number; dcx: number; dcy: number } {
  const sr = hint.side * RAD
  const rr = hint.rise * RAD
  const cr = Math.cos(rr)
  const lxH = Math.sin(sr) * cr
  const lyH = Math.sin(rr)
  const lzH = Math.cos(sr) * cr

  // Rotate head space -> camera space (pitch around X, then yaw around Y, matching `figure.ts` `turn()`)
  const cp = Math.cos(face.pitch * RAD)
  const sp = Math.sin(face.pitch * RAD)
  const ly1 = lyH * cp + lzH * sp
  const lz1 = -lyH * sp + lzH * cp

  const cy = Math.cos(face.yaw * RAD)
  const sy = Math.sin(face.yaw * RAD)
  const lxCam = lxH * cy + lz1 * sy
  const lzCam = -lxH * sy + lz1 * cy

  // Half-vector H = normalize(L_cam + V) with V = (0, 0, 1)
  const hx0 = lxCam
  const hy0 = ly1
  const hz0 = lzCam + 1
  const hLen = Math.hypot(hx0, hy0, hz0) || 1
  const hx = hx0 / hLen
  const hy = hy0 / hLen
  const hz = hz0 / hLen

  // Eyes stay slightly more toward the camera than the head turn (~0.72 * yaw, ~0.70 * pitch)
  const gy = face.yaw * 0.72 * RAD
  const gp = face.pitch * 0.7 * RAD
  const gx = Math.sin(gy) * Math.cos(gp)
  const gyy = Math.sin(gp)
  const gz = Math.cos(gy) * Math.cos(gp)
  const cosCap = hx * gx + hy * gyy + hz * gz

  // Cornea sphere center sits `CORNEA_DEPTH_RATIO * rTrue` behind the iris center along `-gaze`
  const dcx = -CORNEA_DEPTH_RATIO * gx
  const dcy = CORNEA_DEPTH_RATIO * gyy // image +y is down
  return { hx, hy, lzCam, cosCap, dcx, dcy }
}

/** Measures catchlight angular diameter, direction, and confidence inside one open eye. */
function inspectEye(pixels: ImageData, face: Found, def: EyeDef, hint?: EyeHint): EyeInspection {
  const empty: EyeInspection = { reading: null, clearAbsence: false, rMp: 0 }
  const { width: w, height: h, data } = pixels
  const pts = face.points
  if (pts.length < 478 * 3) return empty

  const cx = pts[def.center * 3]
  const cy = pts[def.center * 3 + 1]
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return empty

  let rSum = 0
  for (const idx of def.perimeter) {
    const px = pts[idx * 3]
    const py = pts[idx * 3 + 1]
    if (!Number.isFinite(px) || !Number.isFinite(py)) return empty
    rSum += Math.hypot(px - cx, py - cy)
  }
  const rMp = rSum / def.perimeter.length
  if (rMp < MIN_IRIS_RADIUS) return empty

  // Verify the eye is open using corner width and upper/lower lid separation
  const ox = pts[def.outerCorner * 3]
  const oy = pts[def.outerCorner * 3 + 1]
  const ix = pts[def.innerCorner * 3]
  const iy = pts[def.innerCorner * 3 + 1]
  const ux = pts[def.upperLid * 3]
  const uy = pts[def.upperLid * 3 + 1]
  const lx = pts[def.lowerLid * 3]
  const ly = pts[def.lowerLid * 3 + 1]
  if (
    !Number.isFinite(ox) ||
    !Number.isFinite(oy) ||
    !Number.isFinite(ix) ||
    !Number.isFinite(iy) ||
    !Number.isFinite(ux) ||
    !Number.isFinite(uy) ||
    !Number.isFinite(lx) ||
    !Number.isFinite(ly)
  ) {
    return empty
  }
  const eyeW = Math.hypot(ox - ix, oy - iy)
  const eyeH = Math.hypot(ux - lx, uy - ly)
  const openRatio = eyeH / Math.max(eyeW, 1)
  if (eyeH < 0.85 * rMp || openRatio < 0.14) return empty

  // Build eye polygon slightly inset vertically (~0.35 px) to exclude eyelid skin edge pixels
  const midY = 0.5 * (uy + ly)
  const poly: [number, number][] = []
  let polyMinX = Infinity
  let polyMaxX = -Infinity
  let polyMinY = Infinity
  let polyMaxY = -Infinity
  for (const idx of def.contour) {
    const px = pts[idx * 3]
    const py = pts[idx * 3 + 1]
    if (!Number.isFinite(px) || !Number.isFinite(py)) return empty
    const dy = py - midY
    const insetY = Math.abs(dy) > 0.7 ? py - Math.sign(dy) * 0.35 : py
    poly.push([px, insetY])
    if (px < polyMinX) polyMinX = px
    if (px > polyMaxX) polyMaxX = px
    if (insetY < polyMinY) polyMinY = insetY
    if (insetY > polyMaxY) polyMaxY = insetY
  }
  if (!pointInPoly(cx, cy, poly)) return empty

  const x0 = Math.max(0, Math.floor(Math.min(polyMinX, cx - rMp * 1.4)))
  const x1 = Math.min(w - 1, Math.ceil(Math.max(polyMaxX, cx + rMp * 1.4)))
  const y0 = Math.max(0, Math.floor(Math.min(polyMinY, cy - rMp * 1.4)))
  const y1 = Math.min(h - 1, Math.ceil(Math.max(polyMaxY, cy + rMp * 1.4)))
  if (x1 <= x0 || y1 <= y0) return empty

  const rTrue = rMp * IRIS_LIMBUS_RATIO
  const rc = rTrue * CORNEA_TO_IRIS
  const coreLimbus = rMp * 0.82
  const outerLimbus = rMp * 1.08
  const pupilR = rTrue * 0.36
  const gridW = x1 - x0 + 1
  const gridH = y1 - y0 + 1

  // If guided by a candidate main-light direction, compute expected reflection spot on this cornea
  let predX = cx
  let predY = cy
  let searchRad = Infinity
  let hintInOpenIris = false
  if (hint) {
    const cg = hintCorneaGeometry(face, hint)
    // Cornea cap spans arcsin(5.85/7.9) ≈ 48° around gaze; reject grazing/back lights (> 80° from camera)
    if (cg.lzCam < Math.cos(80 * RAD) || cg.cosCap < Math.cos(46 * RAD)) return { reading: null, clearAbsence: false, rMp }
    predX = cx + cg.dcx * rTrue + rc * cg.hx
    predY = cy + cg.dcy * rTrue - rc * cg.hy
    const predDist = Math.hypot(predX - cx, predY - cy)
    if (predDist > rMp * 1.05) return { reading: null, clearAbsence: false, rMp }
    // High overhead lights whose predicted corneal spot sits at/above the upper eyelid margin are lid-occluded
    if (hint.rise > 42 && predY <= polyMinY + 1.8) return { reading: null, clearAbsence: false, rMp }
    searchRad = Math.max(2.6, rMp * 0.54)
    const noseShadowed = def.faceSide * hint.side < -40
    hintInOpenIris =
      !noseShadowed &&
      rMp >= 4.0 &&
      Math.abs(hint.side) <= 46 &&
      hint.rise >= -5 &&
      hint.rise <= 40 &&
      predDist <= rMp * 0.52 &&
      predY >= polyMinY + 1.25 &&
      predY <= polyMaxY - 1.4 &&
      pointInPoly(predX, predY, poly)
  }

  const pixelLum = (px: number, py: number): number => {
    const ixPx = clamp(Math.round(px), 0, w - 1)
    const iyPx = clamp(Math.round(py), 0, h - 1)
    const o = (iyPx * w + ixPx) * 4
    return 0.2126 * SRGB[data[o]] + 0.7152 * SRGB[data[o + 1]] + 0.0722 * SRGB[data[o + 2]]
  }

  /**
   * True when a pixel near the iris rim or eyelid boundary is bright sclera or eyelid
   * skin encroaching inward (luminance stays high or rises radially outward).
   */
  const isOutwardBleed = (px: number, py: number, dist: number, lum: number): boolean => {
    const nearRim = dist > rMp * 0.65
    const nearLowerLid = polyMaxY - py < 1.8
    const nearUpperLid = py - polyMinY < 1.2
    if (!nearRim && !nearLowerLid && !nearUpperLid) return false
    const uxDir = dist > 1e-3 ? (px - cx) / dist : 0
    const uyDir = dist > 1e-3 ? (py - cy) / dist : py < cy ? -1 : 1
    const out1 = pixelLum(px + uxDir * 1.5, py + uyDir * 1.5)
    const out2 = pixelLum(px + uxDir * 2.5, py + uyDir * 2.5)
    const lowerOut = nearLowerLid ? Math.max(pixelLum(px, py + 1.5), pixelLum(px, py + 2.5)) : 0
    const upperOut = nearUpperLid ? pixelLum(px, py - 1.8) : 0
    return Math.max(out1, out2, lowerOut, upperOut) >= lum * 0.84
  }

  // First pass: gather linear RGB inside open eye polygon and estimate iris stroma chromaticity
  const lumGrid = new Float32Array(gridW * gridH).fill(-1)
  const rGrid = new Float32Array(gridW * gridH)
  const bGrid = new Float32Array(gridW * gridH)
  const inPolyMask = new Uint8Array(gridW * gridH)

  const coreLums: number[] = []
  const stromaLums: number[] = []
  const scleraLums: number[] = []
  const stromaBR: number[] = []
  const rawIris: { x: number; y: number; gi: number; dist: number; inCore: boolean }[] = []

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5
      const py = y + 0.5
      if (!pointInPoly(px, py, poly)) continue
      const o = (y * w + x) * 4
      const R = SRGB[data[o]]
      const G = SRGB[data[o + 1]]
      const B = SRGB[data[o + 2]]
      const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B
      const gi = (y - y0) * gridW + (x - x0)
      lumGrid[gi] = lum
      rGrid[gi] = R
      bGrid[gi] = B
      inPolyMask[gi] = 1
      const dist = Math.hypot(px - cx, py - cy)
      if (dist <= outerLimbus) {
        const inCore = dist <= coreLimbus
        rawIris.push({ x, y, gi, dist, inCore })
        if (inCore) {
          coreLums.push(lum)
          if (dist >= pupilR) {
            stromaLums.push(lum)
            if (Math.max(R, B) > 0.004) stromaBR.push(B / Math.max(R, 1e-5))
          }
        }
      } else {
        scleraLums.push(lum)
      }
    }
  }

  if (coreLums.length < 10) return { reading: null, clearAbsence: false, rMp }
  coreLums.sort((a, b) => a - b)
  stromaLums.sort((a, b) => a - b)
  scleraLums.sort((a, b) => a - b)
  stromaBR.sort((a, b) => a - b)

  const scleraMed = scleraLums.length >= 3 ? percentile(scleraLums, 0.5) : 0
  const scleraHi = scleraLums.length >= 3 ? percentile(scleraLums, 0.85) : 0
  const scleraTop = scleraLums.length >= 3 ? percentile(scleraLums, 0.96) : 0
  const scleraRef = scleraHi > 0 ? scleraHi : scleraMed
  const medStromaLum = stromaLums.length >= 6 ? percentile(stromaLums, 0.5) : percentile(coreLums, 0.5)

  // Shafer dichromatic specular map: on colored irises (warm brown/hazel/amber `B/R < 0.85` or
  // cool blue `B/R > 1.18`), neutral white corneal specular separates cleanly from diffuse iris shading
  // even across arbitrary exposure and editing contrast. Falls back to luminance on grey/B&W eyes.
  const brStroma = stromaBR.length >= 6 ? percentile(stromaBR, 0.35) : 1
  const brStromaHi = stromaBR.length >= 6 ? percentile(stromaBR, 0.65) : 1
  const warmIris = stromaBR.length >= 6 && brStroma < 0.82
  const coolIris = !warmIris && stromaBR.length >= 6 && brStromaHi > 1.22
  const useDichromatic = warmIris || coolIris
  const kChroma = warmIris ? brStroma : coolIris ? 1 / brStromaHi : 1

  const specGrid = new Float32Array(gridW * gridH)
  const irisPixels: EyePixel[] = []
  const stromaSpecs: number[] = []

  for (const p of rawIris) {
    const R = rGrid[p.gi]
    const B = bGrid[p.gi]
    const lum = lumGrid[p.gi]
    let spec: number
    if (warmIris) spec = Math.max(0, (B - kChroma * R) / (1 - kChroma))
    else if (coolIris) spec = Math.max(0, (R - kChroma * B) / (1 - kChroma))
    else spec = lum
    specGrid[p.gi] = spec
    irisPixels.push({ x: p.x, y: p.y, lum, spec, dist: p.dist, inCore: p.inCore })
    if (p.inCore && p.dist >= pupilR) stromaSpecs.push(spec)
  }

  stromaSpecs.sort((a, b) => a - b)
  const bgSpecInit = stromaSpecs.length >= 5 ? percentile(stromaSpecs, 0.35) : 0
  const medStromaSpec = stromaSpecs.length >= 5 ? percentile(stromaSpecs, 0.5) : 0

  // Minimum genuine specular prominence above diffuse iris noise and physical Fresnel lower bound
  // (even a 90° softbox reflects F / (rho_sclera * sin^2(45°)) ≈ 0.10 of lit sclera luminance)
  const scleraSpecFloor = scleraRef > 0 ? scleraRef * 0.095 : 0
  const minSeedSpec = useDichromatic
    ? Math.max(bgSpecInit * 2.5, medStromaSpec * 2.0, scleraSpecFloor, 0.016)
    : Math.max(bgSpecInit * 2.1, medStromaSpec * 1.75, scleraSpecFloor, bgSpecInit + 0.016)

  let seed: EyePixel | null = null
  for (const p of irisPixels) {
    if (p.spec <= minSeedSpec) continue
    const px = p.x + 0.5
    const py = p.y + 0.5
    if (hint && Math.hypot(px - predX, py - predY) > searchRad) continue
    const clippedLimbus = !p.inCore && p.dist <= rMp * 1.05 && p.lum >= 0.96 && scleraMed < 0.85
    if (!clippedLimbus && isOutwardBleed(px, py, p.dist, p.lum)) continue
    if (!p.inCore && !clippedLimbus) {
      if (scleraTop > 0 && p.lum <= Math.max(scleraTop * 1.18, scleraRef * 1.32, medStromaLum + 0.025)) continue
      if (scleraTop === 0 && p.spec <= Math.max(minSeedSpec * 1.3, 0.025)) continue
    }
    if (!seed || p.spec > seed.spec) seed = p
  }
  if (!seed) {
    const litEye = scleraRef >= 0.04 || medStromaLum >= 0.012
    return { reading: null, clearAbsence: hintInOpenIris && litEye, rMp }
  }

  // On monochrome/grey eyes (no dichromatic color separation), verify one-sidedness vs opposite iris stroma
  if (!useDichromatic) {
    const sdx = seed.x + 0.5 - cx
    const sdy = seed.y + 0.5 - cy
    const oppLums: number[] = []
    for (const p of irisPixels) {
      if (!p.inCore || p.dist < pupilR) continue
      if (seed.dist > pupilR) {
        if ((p.x + 0.5 - cx) * sdx + (p.y + 0.5 - cy) * sdy <= 0) oppLums.push(p.spec)
      } else if (p.dist >= rTrue * 0.55) {
        oppLums.push(p.spec)
      }
    }
    if (oppLums.length >= 5) {
      oppLums.sort((a, b) => a - b)
      const oppRef = percentile(oppLums, 0.7)
      if (seed.spec < Math.max(oppRef * 1.75, oppRef + 0.016)) {
        const litEye = scleraRef >= 0.04 || medStromaLum >= 0.012
        return { reading: null, clearAbsence: hintInOpenIris && litEye, rMp }
      }
    }
  }

  // 8-connected flood-fill in specular space inside the iris
  const visited = new Uint8Array(gridW * gridH)
  const inComp = new Uint8Array(gridW * gridH)
  const comp: EyePixel[] = []
  const queue: number[] = [(seed.y - y0) * gridW + (seed.x - x0)]
  visited[queue[0]] = 1

  const growThresh = Math.max((useDichromatic ? 0.18 : 0.24) * (seed.spec - bgSpecInit), bgSpecInit * 0.8, 0.008)
  const limbusFloor = scleraTop > 0 ? Math.min(0.95, Math.max(scleraTop * 1.12, scleraRef * 1.24)) : medStromaLum + growThresh * 1.2

  while (queue.length > 0) {
    const cur = queue.pop()!
    const gx = cur % gridW
    const gy = (cur - gx) / gridW
    const x = x0 + gx
    const y = y0 + gy
    const lum = lumGrid[cur]
    const spec = specGrid[cur]
    const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
    inComp[cur] = 1
    comp.push({ x, y, lum, spec, dist, inCore: dist <= coreLimbus })

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = gx + dx
        const ny = gy + dy
        if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue
        const ni = ny * gridW + nx
        if (visited[ni] || !inPolyMask[ni]) continue
        visited[ni] = 1
        const npx = x0 + nx + 0.5
        const npy = y0 + ny + 0.5
        const nDist = Math.hypot(npx - cx, npy - cy)
        if (nDist > outerLimbus) continue
        if (polyMaxY - npy < 1.1 && pixelLum(npx, npy + 1.8) >= lumGrid[ni] * 0.85) continue
        const nSpec = specGrid[ni]
        if (nSpec - bgSpecInit < growThresh) continue
        if (nDist > coreLimbus && (lumGrid[ni] <= limbusFloor || isOutwardBleed(npx, npy, nDist, lumGrid[ni]))) continue
        queue.push(ni)
      }
    }
  }

  // Refine background specular floor using non-pupil iris pixels strictly outside the catchlight
  const bgSpecs: number[] = []
  for (const p of irisPixels) {
    if (!p.inCore || p.dist < pupilR) continue
    const gi = (p.y - y0) * gridW + (p.x - x0)
    if (!inComp[gi]) bgSpecs.push(p.spec)
  }
  const bg = bgSpecs.length >= 5 ? percentile(bgSpecs.sort((a, b) => a - b), 0.5) : bgSpecInit
  const peakEx = seed.spec - bg
  if (peakEx < (useDichromatic ? Math.max(bg * 1.5, scleraSpecFloor, 0.015) : Math.max(bg * 1.15, scleraSpecFloor, 0.015))) {
    const litEye = scleraRef >= 0.04 || medStromaLum >= 0.012
    return { reading: null, clearAbsence: hintInOpenIris && litEye, rMp }
  }

  // Robust plateau excess (62nd percentile accounts for softbox center-to-edge falloff without letting 1 hot pixel shrink area)
  const compSpecs = comp.map((p) => p.spec).sort((a, b) => a - b)
  const plateauSpec = comp.length >= 4 ? percentile(compSpecs, 0.62) : seed.spec
  const normEx = Math.max(plateauSpec - bg, peakEx * 0.48, 1e-4)

  // Include immediate 4-connected fringe pixels inside the core iris for sub-pixel antialiasing accuracy
  const measured = new Uint8Array(inComp)
  for (const p of comp) {
    const gx = p.x - x0
    const gy = p.y - y0
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const nx = gx + dx
      const ny = gy + dy
      if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue
      const ni = ny * gridW + nx
      if (measured[ni] || !inPolyMask[ni]) continue
      const npx = x0 + nx + 0.5
      const npy = y0 + ny + 0.5
      const nDist = Math.hypot(npx - cx, npy - cy)
      if (nDist > coreLimbus) continue
      if (specGrid[ni] > bg + normEx * 0.12 && !isOutwardBleed(npx, npy, nDist, lumGrid[ni])) measured[ni] = 1
    }
  }

  // Integrate continuous plateau-normalized equivalent area and excess-weighted centroid
  let effArea = 0
  let sumW = 0
  let sumX = 0
  let sumY = 0
  let minCompY = Infinity
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const gi = gy * gridW + gx
      if (!measured[gi]) continue
      const ex = specGrid[gi] - bg
      if (ex <= 0) continue
      const wNorm = clamp(ex / normEx, 0, 1)
      effArea += wNorm
      const px = x0 + gx + 0.5
      const py = y0 + gy + 0.5
      sumW += ex
      sumX += ex * px
      sumY += ex * py
      if (inComp[gi] && py < minCompY) minCompY = py
    }
  }
  if (effArea <= 0 || sumW <= 0) return empty

  const mx = sumX / sumW
  const my = sumY / sumW

  // Reject if flood-fill drifted onto a different light (e.g. opposite-side soft fill light)
  if (hint && Math.hypot(mx - predX, my - predY) > Math.max(2.7, rMp * 0.58)) {
    return { reading: null, clearAbsence: false, rMp }
  }

  // Guard against upper-eyelid truncation on high lights (small clipped slivers cannot recover true modifier size),
  // while wide clipped softboxes recover unclipped area from horizontal variance
  const lidMargin = hint && hint.rise >= 42 ? 1.55 : 0.75
  const touchesUpperLid = minCompY <= polyMinY + lidMargin
  if (touchesUpperLid) {
    if (hint && hint.rise >= 42 && effArea < 6.5) {
      return { reading: null, clearAbsence: false, rMp }
    }
    if (effArea >= 3) {
      let varX = 0
      for (let gy = 0; gy < gridH; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
          const gi = gy * gridW + gx
          if (!measured[gi]) continue
          const ex = specGrid[gi] - bg
          if (ex <= 0) continue
          const dx = x0 + gx + 0.5 - mx
          varX += ex * dx * dx
        }
      }
      const dHoriz = 4 * Math.sqrt(varX / sumW)
      const unclippedArea = 0.72 * (Math.PI * 0.25) * dHoriz * dHoriz
      if (unclippedArea > effArea) effArea = unclippedArea
    }
  }

  // Deconvolve discrete pixel PSF floor (tapering to 0 on large resolved discs where symmetric PSF preserves integral area)
  // and account for slight bloom on saturated pinpoint reflections
  let psfFloor: number
  if (comp.length === 1 || (comp.length === 2 && seed.lum < 0.35 && effArea <= 2.2)) {
    psfFloor = Math.min(effArea - 0.08, 1.35)
  } else if (seed.lum >= 0.97 && comp.length <= 3 && effArea <= 2.4) {
    psfFloor = Math.min(effArea - 0.12, 1.15)
  } else {
    const resolvedTaper = clamp((8.5 - effArea) / 5.5, 0, 1)
    psfFloor = PSF_AREA_PX * resolvedTaper
  }
  const aGeom = Math.max(0.05, effArea - Math.max(0, psfFloor))
  const dGeom = 2 * Math.sqrt(aGeom / Math.PI)
  const diameterRatio = dGeom / (2 * rTrue)
  const sizeDegGeom = 4 * Math.asin(clamp(diameterRatio / CORNEA_TO_IRIS, 0.015, 0.985)) * DEG

  // Gentle radiometric confirmation (F / (rho_sclera * sin^2(theta/2))) ONLY on resolved
  // (>= 2.2 px^2) unclipped catchlights against lit sclera (`scleraRef`)
  const peakOverSclera = scleraRef >= 0.025 ? normEx / scleraRef : 0
  let sizeDeg = sizeDegGeom
  if (effArea >= 2.2 && seed.lum < 0.88 && scleraRef >= 0.03 && scleraRef < 0.94 && rMp < 8) {
    const sinHalfRad = clamp(Math.sqrt(FRESNEL_OVER_SCLERA / Math.max(peakOverSclera, 0.04)), 0.03, 0.95)
    const sizeDegRad = 2 * Math.asin(sinHalfRad) * DEG
    const wRad = clamp((8 - rMp) / 4.5, 0, 1) * 0.34
    sizeDeg = Math.exp((1 - wRad) * Math.log(sizeDegGeom) + wRad * Math.log(sizeDegRad))
  }
  sizeDeg = clamp(sizeDeg, 3, 95)

  // Infer camera-space light direction from reflection off the spherical cornea (accounting for cornea depth behind iris)
  const gy = face.yaw * 0.72 * RAD
  const gp = face.pitch * 0.7 * RAD
  const ccx = cx - CORNEA_DEPTH_RATIO * rTrue * Math.sin(gy) * Math.cos(gp)
  const ccy = cy + CORNEA_DEPTH_RATIO * rTrue * Math.sin(gp)
  const hx = clamp((mx - ccx) / rc, -0.92, 0.92)
  const hy = clamp(-(my - ccy) / rc, -0.92, 0.92)
  const hz = Math.sqrt(Math.max(0.04, 1 - hx * hx - hy * hy))
  const lxCam = 2 * hz * hx
  const lyCam = 2 * hz * hy
  const lzCam = 2 * hz * hz - 1

  const cyYaw = Math.cos(-face.yaw * RAD)
  const syYaw = Math.sin(-face.yaw * RAD)
  const lx1 = lxCam * cyYaw + lzCam * syYaw
  const lz1 = -lxCam * syYaw + lzCam * cyYaw
  const cpPitch = Math.cos(-face.pitch * RAD)
  const spPitch = Math.sin(-face.pitch * RAD)
  const lyHead = lyCam * cpPitch + lz1 * spPitch
  const lzHead = -lyCam * spPitch + lz1 * cpPitch

  const side = Math.atan2(lx1, lzHead) * DEG
  const rise = Math.asin(clamp(lyHead, -1, 1)) * DEG

  // Confidence scales with iris size (tapered sharply below 4.2 px), specular prominence, and eye openness
  const resScore = clamp((rMp - 3.3) / 2.6, 0.12, 1)
  const contrastScore = clamp(Math.log2(1 + peakEx / Math.max(bg, 0.008)) / 3.2, 0.3, 1)
  const openScore = clamp((openRatio - 0.14) / 0.18, 0.3, 1)
  const strength = clamp(resScore * (0.45 + 0.55 * contrastScore) * (0.65 + 0.35 * openScore), 0.1, 0.95)

  const nearFactor = 1 - clamp((def.faceSide * face.yaw) / 90, -0.3, 0.35)
  const litSideFactor = hint ? 1 + clamp((def.faceSide * hint.side) / 140, -0.35, 0.35) : 1
  const weight = rMp * openScore * contrastScore * nearFactor * litSideFactor

  return {
    reading: { sizeDeg, side, rise, strength, weight, peakOverSclera, diameterRatio },
    clearAbsence: false,
    rMp,
  }
}

/**
 * Inspects both eyes in `pixels` using `face`'s MediaPipe 478 landmarks.
 * When `hint` (candidate head-space main light direction) is supplied, searches around the
 * predicted corneal reflection point so opposite-side fill lights, reflectors, and eyelid
 * edges are ignored.
 * Returns `null` when both eyes are too small (`r_iris < 3.5` px), closed, or show no
 * clear specular catchlight above the dark iris (unless `hint` cleanly proves absence on
 * a front-lit open iris, in which case `absentAtHint` is `true` with small hard `sizeDeg`).
 */
export function readEyes(pixels: ImageData, face: Found, hint?: EyeHint): EyeCatchlight | null {
  if (pixels.width <= 0 || pixels.height <= 0 || face.points.length < 478 * 3) return null

  const leftInsp = inspectEye(pixels, face, VIEWER_LEFT_EYE, hint)
  const rightInsp = inspectEye(pixels, face, VIEWER_RIGHT_EYE, hint)
  const left = leftInsp.reading
  const right = rightInsp.reading

  if (!left && !right) {
    if (hint && (leftInsp.clearAbsence || rightInsp.clearAbsence)) {
      const rMax = Math.max(leftInsp.clearAbsence ? leftInsp.rMp : 0, rightInsp.clearAbsence ? rightInsp.rMp : 0)
      if (rMax >= 3.5) {
        const bothAbsent = leftInsp.clearAbsence && rightInsp.clearAbsence
        return {
          sizeDeg: 6,
          side: wrap180(hint.side),
          rise: hint.rise,
          strength: clamp((rMax - 3.0) / 3.5, 0.25, 0.72) * (bothAbsent ? 1 : 0.72),
          eyesUsed: bothAbsent ? 2 : 1,
          peakOverSclera: 0,
          diameterRatio: 0.03,
          absentAtHint: true,
        }
      }
    }
    return null
  }

  if (left && !right) {
    return {
      sizeDeg: left.sizeDeg,
      side: wrap180(left.side),
      rise: left.rise,
      strength: left.strength * 0.88,
      eyesUsed: 1,
      peakOverSclera: left.peakOverSclera,
      diameterRatio: left.diameterRatio,
    }
  }
  if (right && !left) {
    return {
      sizeDeg: right.sizeDeg,
      side: wrap180(right.side),
      rise: right.rise,
      strength: right.strength * 0.88,
      eyesUsed: 1,
      peakOverSclera: right.peakOverSclera,
      diameterRatio: right.diameterRatio,
    }
  }

  const a = left!
  const b = right!
  const wSum = a.weight + b.weight || 1
  const wa = a.weight / wSum
  const wb = b.weight / wSum

  const sizeDeg = Math.exp(wa * Math.log(a.sizeDeg) + wb * Math.log(b.sizeDeg))

  const dirOf = (side: number, rise: number): [number, number, number] => {
    const sr = side * RAD
    const rr = rise * RAD
    const cr = Math.cos(rr)
    return [Math.sin(sr) * cr, Math.sin(rr), Math.cos(sr) * cr]
  }
  const da = dirOf(a.side, a.rise)
  const db = dirOf(b.side, b.rise)
  const dx = wa * da[0] + wb * db[0]
  const dy = wa * da[1] + wb * db[1]
  const dz = wa * da[2] + wb * db[2]
  const dLen = Math.hypot(dx, dy, dz) || 1
  const side = Math.atan2(dx / dLen, dz / dLen) * DEG
  const rise = Math.asin(clamp(dy / dLen, -1, 1)) * DEG

  const sizeAgree = Math.abs(Math.log2(a.sizeDeg / b.sizeDeg))
  const agreeBonus = sizeAgree < 0.6 ? 1.08 : sizeAgree < 1.1 ? 0.96 : 0.8
  const strength = clamp((wa * a.strength + wb * b.strength) * agreeBonus, 0.18, 0.98)

  const peakOverSclera =
    a.peakOverSclera > 0 && b.peakOverSclera > 0
      ? wa * a.peakOverSclera + wb * b.peakOverSclera
      : Math.max(a.peakOverSclera, b.peakOverSclera)
  const diameterRatio = wa * a.diameterRatio + wb * b.diameterRatio

  return {
    sizeDeg,
    side: wrap180(side),
    rise,
    strength,
    eyesUsed: 2,
    peakOverSclera,
    diameterRatio,
  }
}
