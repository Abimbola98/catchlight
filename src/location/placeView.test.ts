import { Group, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { apertureProfile, entrancePupilRadius } from '../engine/optics.ts'
import { type CameraRig, type SetScene, type Subject, facePoint, frameTangents, middle } from '../engine/scene.ts'
import { RAD, type Vec3, dot, sub } from '../engine/vec.ts'
import { type View, photoView } from '../render/assemble.ts'
import { type Eye, placeView } from './placeView.ts'
import { finder } from './stance.ts'

const subject: Subject = { x: 0.35, z: -0.2, yaw: 10, tall: 1.72, headYaw: -8, headPitch: 0, skin: 3, hair: 'none', hairColor: '#222222', top: '#444444' }
const second: Subject = { ...subject, x: -0.5, z: -0.9, tall: 1.83 }
const camera: CameraRig = {
  x: 0.6, z: 2.9, height: 1.35, aimHeight: 1.5, focal: 85, sensor: 36, portrait: true,
  iso: 100, aperture: 1.8, shutter: 1 / 200, nd: 0, wb: 5600, sync: 1 / 200, hssLoss: 1, blades: 9,
}
const scene = (more: Partial<CameraRig> = {}, two = false) => ({ camera: { ...camera, ...more }, subject, ...(two ? { second } : {}) }) as SetScene

/** The set and the eye as `city.ts` stands them in the place, with the photographer `lift` metres above the people's level. */
function stand(s: SetScene, heading: number, lift = 0, aspect = 1.6) {
  const mid = middle(s)
  const set = new Group()
  set.rotation.y = Math.PI - heading * RAD
  set.updateMatrixWorld()
  const there = (p: Vec3) => set.localToWorld(new Vector3(p[0] - mid.x, p[1], p[2] - mid.z))
  const { high } = finder(frameTangents(s.camera), aspect, 1)
  const cam = new PerspectiveCamera((2 * Math.atan(high)) / RAD, aspect)
  cam.position.copy(there([s.camera.x, s.camera.height + lift, s.camera.z]))
  cam.lookAt(0, s.camera.aimHeight, 0)
  cam.updateMatrixWorld()
  const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()]
  cam.matrixWorld.extractBasis(x, y, z)
  const eye: Eye = { pos: cam.position.toArray(), right: x.toArray(), up: y.toArray(), fwd: z.negate().toArray(), tan: [high * aspect, high] }
  return { eye, cam, there }
}
/** Where a point falls, as tangents from the middle of the frame. */
const falls = (v: View, p: Vec3) => {
  const d = sub(p, v.pos)
  return [dot(d, v.right) / dot(d, v.fwd), dot(d, v.up) / dot(d, v.fwd)]
}
const same = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))

describe('the eye in the place, as the photo needs it', () => {
  it.each([0, 37, 145, 300])('is the photo’s own lens on level ground, looking along %i°', (heading) => {
    for (const s of [scene(), scene({}, true), scene({ focus: 'second' }, true)]) {
      const v = placeView(s, stand(s, heading).eye, heading)
      const photo = photoView(s)
      for (const k of ['pos', 'fwd', 'right', 'up'] as const) same(v[k], photo[k])
      expect(v.focus).toBeCloseTo(photo.focus, 6)
      expect(v.lens).toBeCloseTo(photo.lens, 9)
      const mid = middle(s)
      for (const h of [0, 1, 1.7]) same(falls(v, [mid.x, h, mid.z]), falls(photo, [mid.x, h, mid.z]))
    }
  })
  it.each([0, 37, 145, 300])('puts everything where the 3D view shows it, on a slope as well, along %i°', (heading) => {
    const s = scene({}, true)
    for (const lift of [0, 1.4, -0.8]) {
      const { eye, cam, there } = stand(s, heading, lift)
      const v = placeView(s, eye, heading)
      for (const p of [[0.35, 0, -0.2], [-1.2, 1.7, 0.4], [2, 0.5, -6]] as Vec3[]) {
        const shown = there(p).project(cam)
        same(falls(v, p), [shown.x * eye.tan[0], shown.y * eye.tan[1]])
      }
    }
  })
  it('focuses on their face from where it really stands, and leaves a distance they set alone', () => {
    const s = scene()
    const { eye, cam, there } = stand(s, 145, 1.4)
    const v = placeView(s, eye, 145)
    expect(v.focus).toBeCloseTo(-there(facePoint(subject)).applyMatrix4(cam.matrixWorldInverse).z, 6)
    expect(Math.abs(v.focus - photoView(s).focus)).toBeGreaterThan(0.1)
    expect(v.lens).toBeCloseTo(entrancePupilRadius(s.camera, v.focus), 9)
    expect(placeView(scene({ focus: 'manual', focusDistance: 2.2 }), eye, 145).focus).toBe(2.2)
  })
  it('cuts the iris at the corner of the photo’s frame as the photo does, though the view takes in more', () => {
    const s = scene()
    const { eye } = stand(s, 37)
    const iris = placeView(s, eye, 37).aperture!
    const corner = Math.hypot(...frameTangents(s.camera)) / Math.hypot(...eye.tan)
    expect(corner).toBeLessThan(0.7)
    expect(iris.catEye * corner).toBeCloseTo(apertureProfile(s.camera).catEye, 9)
    expect({ ...iris, catEye: 0 }).toEqual({ ...apertureProfile(s.camera), catEye: 0 })
  })
})
