/** Pictures of the place through the lens with nobody in it, for the photo to be drawn over. */

import {
  Color, DepthTexture, type DirectionalLight, type Fog, FramebufferTexture, HalfFloatType, type Light, type Line, LineBasicMaterial, LinearFilter, type Mesh, type Object3D, type PerspectiveCamera, type Scene,
  type ShaderMaterial, type Texture, WebGLRenderTarget, type WebGLRenderer,
} from 'three'
import type { RGB } from '../engine/color.ts'
import type { Place } from '../render/pathtracer.ts'
import { throughLens } from './evenSun.ts'
import type { photoSky } from './photoLook.ts'
import { type PlaceLight, untone } from './placeLight.ts'

/** What three.js draws the 3D place with. */
export interface Stage {
  renderer: WebGLRenderer
  scene: Scene
  eye: PerspectiveCamera
  sun: DirectionalLight
  /** light from all round, for looking round and for through the lens */
  air: Light
  skylight: Light & { set: (l: PlaceLight) => void }
  dome: Mesh<Mesh['geometry'], ShaderMaterial>
  /** the people, and in it a group for each of them */
  set: Object3D
  people: Object3D
  /** the sun's path across the sky, which through the lens is lines of the one colour */
  path: Object3D
}

export interface Plates extends Place {
  /** how many times brighter than it is the place was taken */
  gain: number
  /** gives back the room they take */
  letGo: () => void
}

/** The colour of the sun's path. */
export const PATH = new Color(0xffb52e)
/** The same as a picture value, so that the photo's tone curve turns it back into that colour. */
const INK = new LineBasicMaterial({ color: new Color(untone(PATH.r), untone(PATH.g), untone(PATH.b)), fog: false })

const MOST = 2.5e6
/** Two pixels each way for every one of the page, whatever the screen, or as many as a phone has room for. */
export function plateSize(w: number, h: number): [number, number] {
  const k = Math.min(2, Math.sqrt(MOST / (w * h)))
  return [Math.max(1, Math.floor(w * k)), Math.max(1, Math.floor(h * k))]
}

/** Has the graphics card build the shaders that the pictures need. Left until they are taken, the page would stop for it. */
export function prepare({ renderer, scene, eye }: Stage): Promise<unknown> {
  const target = new WebGLRenderTarget(1, 1)
  renderer.setRenderTarget(target)
  const built = renderer.compileAsync(scene, eye)
  renderer.setRenderTarget(null)
  target.dispose()
  return built
}

/** `sky` is what the dome wears, and `who` is where the people stand, in the world's metres. Leaves everything as the quick view needs it. */
export function takePlates({ renderer, scene, eye, sun, skylight, dome, set, path }: Stage, sky: ReturnType<typeof photoSky>, light: PlaceLight, who: { x: number; z: number }[]): Plates {
  const [w, h] = plateSize(renderer.domElement.clientWidth, renderer.domElement.clientHeight)
  // Bare trees are only as thick as the share of a pixel's samples that their twigs cover, so it takes a few
  const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 4, depthTexture: new DepthTexture(w, h) })
  const depth = target.depthTexture!
  const taken: Texture[] = [depth]
  const take = (what: Object3D) => {
    const plate = Object.assign(new FramebufferTexture(w, h), { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter })
    // Each copy lets go of the target
    renderer.setRenderTarget(target)
    renderer.render(what, eye)
    renderer.copyTextureToTexture(target.texture, plate)
    taken.push(plate)
    return plate
  }

  // Cleared to the path's own colour with no cover, so that along its edges only the cover falls away and never the colour
  const alone = path.clone()
  for (const l of alone.children as Line[]) l.material = INK
  renderer.setRenderTarget(target)
  renderer.state.buffers.color.setClear(INK.color.r, INK.color.g, INK.color.b, 0, false)
  renderer.clear()
  renderer.autoClear = false
  const marks = take(alone)
  renderer.autoClear = true

  // These pictures cannot hold anything as dark as a night, so it is taken brighter and the photo turns it down again.
  // Without that a flash would find no colours in the ground
  const gain = Math.max(1, 0.1 / Math.max(Math.min(...light.flat), 1e-12))
  const more = (c: RGB) => c.map((v) => Math.min(v * gain, 6e4)) as RGB
  const fog = scene.fog as Fog
  const quick = { sun: sun.intensity, skylight: skylight.intensity, haze: fog.color.clone() }
  set.visible = path.visible = dome.visible = false
  renderer.shadowMap.needsUpdate = true
  // The photo works out their shadow itself, so the ground by them takes the sun that they do and no shadow of theirs
  throughLens.on(who, light.share, light.share)
  // Lights are turned down and not taken away, or three.js would have to build its shaders again
  sun.intensity = quick.sun * gain
  skylight.intensity = 0
  fog.color.setScalar(0)
  const sunlit = take(scene)

  dome.visible = true
  sky.set({ ...light, glow: light.glow * gain, disc: more(light.disc) })
  sun.intensity = 0
  skylight.intensity = quick.skylight * gain
  fog.color.setRGB(...more(light.haze))
  // Last, as the distances that stay are those of the last one drawn
  const rest = take(scene)

  sky.set(light)
  sun.intensity = quick.sun
  skylight.intensity = quick.skylight
  fog.color.copy(quick.haze)
  set.visible = path.visible = true
  renderer.shadowMap.needsUpdate = true
  throughLens.on(who, 0, light.share)
  renderer.setRenderTarget(null)
  // The distances outlive the target, which takes far more room than all that is kept
  target.depthTexture = null
  target.dispose()

  const held = (t: Texture) => (renderer.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture
  return {
    sun: held(sunlit), rest: held(rest), marks: held(marks), depth: held(depth), near: eye.near, far: eye.far, flat: more(light.flat), gain,
    letGo: () => { for (const t of taken) t.dispose() },
  }
}
