/**
 * Precomputed and live lighting on Catchlight's own bare head (`figure.bin`).
 * Casts shadow rays across an angular disc of diameter `size` (degrees) using `blockedBetween`,
 * weighted by Lambertian surface cosine and emitter solid angle, normalized cleanly to `[0, 1]`.
 */

import { RAD, type Vec3, basis, clamp } from '../engine/vec.ts'
import { blockedBetween } from '../render/bvh.ts'
import type { PosedFigure } from '../render/figure.ts'
import type { Spot } from './face.ts'

/** Direction and angular width of a circular light as seen from the face (all in degrees). */
export interface Place {
  /** degrees round from the nose; positive is camera right (`+head.r`), matching `meter.ts` `fromNose` */
  side: number
  /** degrees above the head (`+head.u`), matching `meter.ts` `rise` */
  rise: number
  /** angular diameter of the light disc as seen from the face (degrees) */
  size: number
}

/** Precomputed light table across `places` and the calibrated bare-skin `SPOTS`. */
export interface HeadLight {
  places: Place[]
  /** Linear light in `0..255` (`share[place * spots + spot] / 255` in `0..1`). */
  share: Uint8Array
}

interface BinaryHeader {
  spots: number
  places: Place[]
}

/** Working distance from head origin to the virtual disc centre (metres). */
const LIGHT_DIST = 2.0
/** Reference front-of-head offset along the light direction (metres) so no spot on the head exceeds 1. */
const REF_OFFSET = 0.13
/** Offset along surface normal to avoid self-intersection on the head mesh (metres), matching `shaders.ts`. */
const RAY_EPS = 1.5e-3

/**
 * Equal-area, 4-fold symmetric concentric disc samples (`RINGS = 5` -> 100 samples, 4*(2r+1) per ring).
 * Exact `x -> -x` reflection symmetry guarantees `+side` and `-side` sample mirror-identical discs.
 */
const DISC_SAMPLES: Float32Array = (() => {
  const rings = 5
  const coords: number[] = []
  for (let r = 0; r < rings; r++) {
    const k = 4 * (2 * r + 1)
    const rad = Math.sqrt((r * r + (r + 1) * (r + 1)) * 0.5) / rings
    const step = (2 * Math.PI) / k
    const phase = r % 2 === 0 ? 0.5 : 0
    for (let j = 0; j < k; j++) {
      const a = (j + phase) * step
      coords.push(rad * Math.cos(a), rad * Math.sin(a))
    }
  }
  return Float32Array.from(coords)
})()

const SAMPLE_COUNT = DISC_SAMPLES.length / 2

/**
 * Computes direct light (0 to 1) arriving at each head-space `Spot` from a circular light at `p`,
 * including self-shadowing from `head` (nose, brow, cheekbones, jaw, chin) via `blockedBetween`.
 */
export function lightOnHead(spots: readonly Spot[], p: Place, head: PosedFigure): Float32Array {
  const out = new Float32Array(spots.length)
  if (spots.length === 0) return out

  const sideRad = p.side * RAD
  const riseRad = p.rise * RAD
  const cosRise = Math.cos(riseRad)
  const localDir: Vec3 = [Math.sin(sideRad) * cosRise, Math.sin(riseRad), Math.cos(sideRad) * cosRise]
  const { right: localR, up: localU } = basis(localDir)

  const { o, r, u, f } = head.head
  const toWorld = (v: Vec3): Vec3 => {
    const x = r[0] * v[0] + u[0] * v[1] + f[0] * v[2]
    const y = r[1] * v[0] + u[1] * v[1] + f[1] * v[2]
    const z = r[2] * v[0] + u[2] * v[1] + f[2] * v[2]
    const l = Math.hypot(x, y, z) || 1
    return [x / l, y / l, z / l]
  }

  const dir = toWorld(localDir)
  const discR = toWorld(localR)
  const discU = toWorld(localU)

  const cx = o[0] + dir[0] * LIGHT_DIST
  const cy = o[1] + dir[1] * LIGHT_DIST
  const cz = o[2] + dir[2] * LIGHT_DIST

  const halfAngle = clamp(p.size, 0.5, 175) * 0.5 * RAD
  const radius = LIGHT_DIST * Math.tan(halfAngle)

  // Precompute world positions of all disc samples and normal-incidence reference irradiance.
  const qx = new Float64Array(SAMPLE_COUNT)
  const qy = new Float64Array(SAMPLE_COUNT)
  const qz = new Float64Array(SAMPLE_COUNT)

  const refX = o[0] + dir[0] * REF_OFFSET
  const refY = o[1] + dir[1] * REF_OFFSET
  const refZ = o[2] + dir[2] * REF_OFFSET

  let refIrr = 0
  for (let j = 0; j < SAMPLE_COUNT; j++) {
    const sx = DISC_SAMPLES[j * 2] * radius
    const sy = DISC_SAMPLES[j * 2 + 1] * radius
    const px = cx + discR[0] * sx + discU[0] * sy
    const py = cy + discR[1] * sx + discU[1] * sy
    const pz = cz + discR[2] * sx + discU[2] * sy
    qx[j] = px
    qy[j] = py
    qz[j] = pz

    const dx = px - refX
    const dy = py - refY
    const dz = pz - refZ
    const d2 = dx * dx + dy * dy + dz * dz
    const d = Math.sqrt(d2)
    const cosTheta = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / d
    if (cosTheta > 0) {
      // Surface faces `dir` and emitter faces `-dir`, so both cosines equal `cosTheta`.
      refIrr += (cosTheta * cosTheta) / d2
    }
  }
  if (refIrr <= 0) return out
  const invRef = 1 / refIrr

  const { bvh, soup } = head
  const { pos, idx } = soup
  const origin: [number, number, number] = [0, 0, 0]
  const rayDir: [number, number, number] = [0, 0, 0]

  for (let i = 0; i < spots.length; i++) {
    const s = spots[i]
    const ax = s.at[0]
    const ay = s.at[1]
    const az = s.at[2]
    const wx = o[0] + r[0] * ax + u[0] * ay + f[0] * az
    const wy = o[1] + r[1] * ax + u[1] * ay + f[1] * az
    const wz = o[2] + r[2] * ax + u[2] * ay + f[2] * az

    let nx = r[0] * s.n[0] + u[0] * s.n[1] + f[0] * s.n[2]
    let ny = r[1] * s.n[0] + u[1] * s.n[1] + f[1] * s.n[2]
    let nz = r[2] * s.n[0] + u[2] * s.n[1] + f[2] * s.n[2]
    const nl = Math.hypot(nx, ny, nz) || 1
    nx /= nl
    ny /= nl
    nz /= nl

    origin[0] = wx + nx * RAY_EPS
    origin[1] = wy + ny * RAY_EPS
    origin[2] = wz + nz * RAY_EPS

    let irr = 0
    for (let j = 0; j < SAMPLE_COUNT; j++) {
      const dx = qx[j] - wx
      const dy = qy[j] - wy
      const dz = qz[j] - wz
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, 1e-4)
      const dist = Math.sqrt(d2)
      const invD = 1 / dist
      const lx = dx * invD
      const ly = dy * invD
      const lz = dz * invD

      const ndotl = nx * lx + ny * ly + nz * lz
      if (ndotl <= 0) continue

      const edot = dir[0] * lx + dir[1] * ly + dir[2] * lz
      if (edot <= 0) continue

      rayDir[0] = lx
      rayDir[1] = ly
      rayDir[2] = lz
      if (blockedBetween(bvh, pos, idx, origin, rayDir, dist - 2e-3)) continue

      irr += (ndotl * edot) / d2
    }

    out[i] = clamp(irr * invRef, 0, 1)
  }

  return out
}

let loading: Promise<HeadLight> | null = null

/** Loads and caches the precomputed head-lighting table (`src/match/headLight.bin`). */
export function loadHeadLight(): Promise<HeadLight> {
  loading ??= (async () => {
    const { default: headLightUrl } = await import('./headLight.bin?url')
    const res = await fetch(headLightUrl).catch(() => null)
    if (!res?.ok || !res.body) throw new Error('The head light table could not be downloaded. Check your internet connection, then reload the page.')
    const buf = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    const len = new DataView(buf).getUint32(0, true)
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as BinaryHeader
    const expected = header.places.length * header.spots
    const share = new Uint8Array(buf, 4 + len, expected)
    return { places: header.places, share }
  })()
  loading.catch(() => {
    loading = null
  })
  return loading
}
