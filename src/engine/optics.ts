/** Thin-lens optics: focus distance, depth of field, entrance pupil size and iris shape. All lengths are in metres. */

import { type CameraRig, type SetScene, type Subject, cameraFrame, facePoint, middle } from './scene.ts'
import { type Vec3, clamp, dot, sub } from './vec.ts'

export interface DepthOfField {
  /** axial focus distance used (clamped to >= minFocus), metres */
  focus: number
  /** near limit of acceptable sharpness, metres */
  near: number
  /** far limit of acceptable sharpness, metres (Infinity at or past hyperfocal) */
  far: number
  /** total depth of the sharp zone (far - near), metres */
  total: number
  /** sharp zone in front of the focus plane (focus - near), metres */
  inFront: number
  /** sharp zone behind the focus plane (far - focus), metres */
  behind: number
  /** hyperfocal distance from the lens front principal plane, metres */
  hyperfocal: number
  /** circle of confusion on the sensor, metres */
  coc: number
}

export interface ApertureProfile {
  /** diaphragm blade count: 0 is circular, 5..15 is polygonal */
  blades: number
  /** 1 for circular; 0..1 rounding of polygon sides (rounder wide open, crisper stopped down) */
  roundness: number
  /** iris rotation in radians */
  rot: number
  /** mechanical cat's-eye corner clipping (0..0.35), peaking wide open and gone by f/4 */
  catEye: number
}

/** Acceptable blur disc on the sensor (metres): 0.030 mm on 36 mm full frame, scaling linearly with sensor width. */
export const circleOfConfusion = (sensorMm: number) => sensorMm / 1_200_000

/** Shortest focus distance the thin-lens model allows, keeping subject distance safely past the focal length. */
export const minFocus = (focalMm: number) => Math.max(0.2, (focalMm / 1000) * 1.25)

/** Axial focus distance along the lens axis, in metres. `f` is where the lens is, if that is not where it stands on set. */
export function focusDistanceOf(s: Pick<SetScene, 'camera' | 'subject' | 'second'>, f: { pos: Vec3; fwd: Vec3 } = cameraFrame(s.camera, middle(s))): number {
  const c = s.camera
  const axial = (p: Subject) => dot(sub(facePoint(p), f.pos), f.fwd)
  const d1 = axial(s.subject)
  const d2 = s.second ? axial(s.second) : null
  const nearest = d2 !== null ? Math.min(d1, d2) : d1
  let raw: number
  switch (c.focus) {
    case 'subject':
      raw = d1
      break
    case 'second':
      raw = d2 ?? d1
      break
    case 'both':
      raw = d2 !== null ? (d1 > 0 && d2 > 0 ? (2 * d1 * d2) / (d1 + d2) : Math.max(d1, d2)) : d1
      break
    case 'manual':
      raw = c.focusDistance !== undefined && Number.isFinite(c.focusDistance) && c.focusDistance > 0 ? c.focusDistance : nearest
      break
    default:
      raw = nearest
  }
  return Math.max(minFocus(c.focal), raw)
}

/** Thin-lens depth of field and hyperfocal distance, in metres. */
export function depthOfField(c: Pick<CameraRig, 'focal' | 'aperture' | 'sensor'>, focus: number): DepthOfField {
  const f = c.focal / 1000
  const s = Math.max(minFocus(c.focal), focus)
  const coc = circleOfConfusion(c.sensor)
  const hf = (f * f) / (c.aperture * coc)
  const hyperfocal = hf + f
  const near = (s * hf) / (hf + s - f)
  const far = hyperfocal - s <= 1e-9 * hyperfocal ? Infinity : (s * hf) / (hyperfocal - s)
  const finite = Number.isFinite(far)
  return {
    focus: s,
    near,
    far,
    total: finite ? far - near : Infinity,
    inFront: s - near,
    behind: finite ? far - s : Infinity,
    hyperfocal,
    coc,
  }
}

/** Widest f-number that keeps two faces at axial distances `d1` and `d2` sharp when focused at their harmonic mean. */
export function apertureForBoth(c: Pick<CameraRig, 'focal' | 'sensor'>, d1: number, d2: number): number {
  const min = minFocus(c.focal)
  const a = Math.max(min, d1)
  const b = Math.max(min, d2)
  if (Math.abs(a - b) < 1e-6) return 0
  const f = c.focal / 1000
  const coc = circleOfConfusion(c.sensor)
  const s = (2 * a * b) / (a + b)
  return ((f * f) / (coc * (s - f))) * (Math.abs(b - a) / (a + b))
}

/**
 * Effective entrance pupil radius in metres for a fixed-FOV thin-lens camera (`uCamTan = sensor / 2f`),
 * including close-focus bellows magnification `s / (s - f)` capped safely at 3x for degenerate inputs.
 */
export function entrancePupilRadius(c: Pick<CameraRig, 'focal' | 'aperture'>, focus: number): number {
  const f = c.focal / 1000
  const s = Math.max(minFocus(c.focal), focus)
  return (f / (2 * c.aperture)) * (s / Math.max(s - f, f * 0.5))
}

/** Diaphragm shape and mechanical cat's-eye profile for bokeh rendering. */
export function apertureProfile(c: Pick<CameraRig, 'aperture' | 'blades'>): ApertureProfile {
  const raw = c.blades ?? 0
  const blades = Number.isInteger(raw) && raw >= 5 && raw <= 15 ? raw : 0
  const t = clamp(Math.log2(c.aperture / 1.8) / Math.log2(4 / 1.8), 0, 1)
  const roundness = blades === 0 ? 1 : 0.45 + (0.22 - 0.45) * t
  const rot = blades === 0 ? 0 : Math.PI / (2 * blades)
  const catEye = clamp(Math.log2(4 / c.aperture) / 1.5, 0, 1) * 0.35
  return { blades, roundness, rot, catEye }
}
