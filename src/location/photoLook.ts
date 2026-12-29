/** The photo's own look for three.js, so that a place drawn by one matches people drawn by the other: its tone curve, its sky, and skylight. */

import { BackSide, Box3, Data3DTexture, FloatType, Light, ShaderChunk, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three'
import { DISPLAY, TRACE } from '../render/shaders.ts'
import type { PlaceLight } from './placeLight.ts'

/** One function out of the photo's shaders, word for word, so that there is only ever one of it. */
function cut(shader: string, head: string) {
  const from = shader.indexOf(head)
  return shader.slice(from, shader.indexOf('\n}', from) + 2)
}

/** Makes three.js's CustomToneMapping the photo's own curve. Call it before anything is drawn with that. */
export function usePhotoTone() {
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `${cut(DISPLAY, 'vec3 tone(vec3 x)')}\nvec3 CustomToneMapping( vec3 color ) { return tone( toneMappingExposure * color ); }`,
  )
}

const SKY_VERT = 'varying vec3 vDir; void main(){ vDir = position; gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww; }'
const SKY_FRAG = `varying vec3 vDir;
uniform vec4 uSun, uSkyA; uniform vec2 uSkyB; uniform vec3 uZenith, uHorizon, uDisc;
const float PI = 3.14159265359, uOutdoor = 1.;
${cut(TRACE, 'vec3 sky(vec3 d)')}
void main(){
  vec3 d = normalize(vDir);
  float chi = acos(clamp(dot(d, uSun.xyz), -1., 1.));
  // Drawn at about twice its real size
  gl_FragColor = vec4(sky(d) + uDisc*(1. - smoothstep(.0092, .0112, chi)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

/** The dome through the lens: the photo's sky, with the sun's face in it. */
export function photoSky() {
  const u = { uSun: { value: new Vector4() }, uSkyA: { value: new Vector4() }, uSkyB: { value: new Vector2() }, uZenith: { value: new Vector3() }, uHorizon: { value: new Vector3() }, uDisc: { value: new Vector3() } }
  return Object.assign(new ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: u, side: BackSide, depthWrite: false }), {
    set({ dir, sky, glow, disc }: PlaceLight) {
      u.uSun.value.set(...dir, 0)
      u.uSkyA.value.set(sky.a, sky.b, sky.c, sky.d)
      u.uSkyB.value.set(sky.e, glow)
      u.uZenith.value.set(...sky.zenith)
      u.uHorizon.value.set(...sky.horizon)
      u.uDisc.value.set(...disc)
    },
  })
}

/**
 * Skylight from every side, on all that is drawn. Three.js stopped reading its LightProbe in r188 but still reads grids of
 * them, so the nine numbers go in as a grid with a single cell, which holds the whole world.
 */
class Skylight extends Light {
  readonly isLightProbeGrid = true
  readonly priority = 0
  readonly resolution = new Vector3(1, 1, 1)
  readonly boundingBox = new Box3(new Vector3().setScalar(-1e7), new Vector3().setScalar(1e7))
  readonly texture: Data3DTexture
  /** seven slices of four numbers, each with a copy of itself before and after it */
  private readonly held = new Float32Array(7 * 3 * 4)

  constructor() {
    super()
    this.texture = new Data3DTexture(this.held, 1, 1, 7 * 3)
    this.texture.type = FloatType
  }

  set({ around }: PlaceLight) {
    const nine = around.flat()
    for (let i = 0; i < this.held.length; i++) this.held[i] = nine[Math.floor(i / 12) * 4 + (i % 4)] ?? 0
    this.texture.needsUpdate = true
  }
}
export const skylight = () => new Skylight()
