/** The eye of the 3D place, turned round into the set's own axes, so that the photo can be drawn from it. */

import { apertureProfile, entrancePupilRadius, focusDistanceOf } from '../engine/optics.ts'
import { type SetScene, frameTangents, middle } from '../engine/scene.ts'
import { RAD, type Vec3, add } from '../engine/vec.ts'
import type { View } from '../render/assemble.ts'

/** An eye in the 3D place: x west, y up, z north. */
export interface Eye {
  pos: Vec3
  right: Vec3
  up: Vec3
  fwd: Vec3
  /** half-angle tangents of the whole view, which takes in more than the photo's frame */
  tan: [number, number]
}

/** `heading` is the compass bearing the lens points along. */
export function placeView(s: SetScene, eye: Eye, heading: number): View {
  // The set stands in the place turned by this much, with the middle of the people on the pin
  const a = Math.PI - heading * RAD
  const back = (v: Vec3): Vec3 => [v[0] * Math.cos(a) - v[2] * Math.sin(a), v[1], v[0] * Math.sin(a) + v[2] * Math.cos(a)]
  const mid = middle(s)
  const pos = add(back(eye.pos), [mid.x, 0, mid.z])
  const fwd = back(eye.fwd)
  // On a slope the eye stands higher or lower than on set, so it is not as far from their face
  const focus = focusDistanceOf(s, { pos, fwd })
  const iris = apertureProfile(s.camera)
  // The cat's-eye belongs to the corner of the photo's frame, but the shader counts it from the corner of the whole view
  const catEye = (iris.catEye * Math.hypot(...eye.tan)) / Math.hypot(...frameTangents(s.camera))
  return { pos, fwd, right: back(eye.right), up: back(eye.up), tan: eye.tan, lens: entrancePupilRadius(s.camera, focus), focus, aperture: { ...iris, catEye } }
}
