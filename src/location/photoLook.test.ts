import { ShaderChunk, SphericalHarmonics3, UniformsLib, Vector3 } from 'three'
import grids from 'three/src/renderers/WebGLRenderer.js?raw'
import states from 'three/src/renderers/webgl/WebGLRenderStates.js?raw'
import { describe, expect, it } from 'vitest'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { buildRecipe } from '../engine/presets.ts'
import { assemble, photoScale } from '../render/assemble.ts'
import { DISPLAY, TRACE } from '../render/shaders.ts'
import { photoSky, skylight, usePhotoTone } from './photoLook.ts'
import { placeLight } from './placeLight.ts'
import { towards } from './stance.ts'

const set = buildRecipe('hard')
const plan: OutdoorPlan = { name: 'Here', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-06-21', minutes: 1150, heading: 200, sky: 'clear', ground: 'grass', shade: 'open', mapShade: null }
const light = placeLight(plan, set.camera, false)
const outdoor = assemble({ ...set, where: 'outdoor' }, outdoorLight(plan, set.camera)).outdoor!

describe('the photo’s look in the 3D place', () => {
  it('has the photo’s own tone curve, once, however often it is asked for', () => {
    expect(ShaderChunk.tonemapping_pars_fragment).toContain('vec3 CustomToneMapping( vec3 color ) { return color; }')
    usePhotoTone()
    const once = ShaderChunk.tonemapping_pars_fragment
    const curve = /vec3 tone\(vec3 x\)\{[\s\S]+?\n\}/.exec(DISPLAY)![0]
    expect(once).toContain(`${curve}\nvec3 CustomToneMapping( vec3 color ) { return tone( toneMappingExposure * color ); }`)
    expect(once).not.toContain('{ return color; }')
    usePhotoTone()
    expect(ShaderChunk.tonemapping_pars_fragment).toBe(once)
  })

  it('has the photo’s own sky, with the same numbers in it', () => {
    const m = photoSky()
    m.set(light)
    const text = m.fragmentShader
    expect(text).toContain(/vec3 sky\(vec3 d\)\{[\s\S]+?\n\}/.exec(TRACE)![0])
    // Every value it asks for is one it is given
    const asked = new Set(text.replace('uOutdoor = 1.', '').match(/\bu[A-Z]\w*/g))
    asked.delete('uOutdoor')
    expect([...asked].sort()).toEqual(Object.keys(m.uniforms).sort())
    const { a, b, c, d, e, zenith, horizon } = outdoor.sky
    const given = Object.fromEntries(Object.entries(m.uniforms).map(([k, u]) => [k, u.value.toArray()]))
    expect(given.uSkyA).toEqual([a, b, c, d])
    expect(given.uSkyB[0]).toBe(e)
    expect(given.uSkyB[1] / (outdoor.skyScale * photoScale(set.camera))).toBeCloseTo(1, 9)
    expect([given.uZenith, given.uHorizon, given.uDisc]).toEqual([zenith, horizon, light.disc])
    expect(given.uSun).toEqual([...light.dir, 0])
    // Comes out right both on the screen and in a picture of plain light
    expect(text).toMatch(/#include <tonemapping_fragment>\s+#include <colorspace_fragment>/)
  })
})

describe('skylight on the 3D place', () => {
  const sky = skylight()
  sky.set(light)
  it('goes in the way three.js still reads it, now that it passes over a LightProbe', () => {
    expect(states).toContain('light.isLightProbeGrid')
    const read = new Set([...grids.matchAll(/\bgrid\.(\w+)/g)].map(([, name]) => name))
    expect([...read].sort()).toEqual(['boundingBox', 'intensity', 'resolution', 'texture'])
    for (const name of [...read, 'isLight', 'isLightProbeGrid', 'priority']) expect(sky).toHaveProperty(name)
    expect(UniformsLib.lights).toMatchObject({ probesSH: {}, probesMin: {}, probesMax: {}, probesResolution: {}, probesIntensity: {} })
    expect(ShaderChunk.lights_fragment_begin).toContain('irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal ) * probesIntensity[ i ];')
    // Where its shader looks for each of the seven slices, and how it takes the nine apart
    const text = ShaderChunk.lightprobes_pars_fragment
    for (const words of [
      'float paddedSlices = nz + 2.0;', 'float atlasDepth  = 7.0 * paddedSlices;', 'float uvZBase     = uvw.z * nz + 1.0;',
      'vec3 c0 = s0.xyz;', 'vec3 c1 = vec3( s0.w, s1.xy );', 'vec3 c2 = vec3( s1.zw, s2.x );', 'vec3 c3 = s2.yzw;', 'vec3 c4 = s3.xyz;',
      'vec3 c5 = vec3( s3.w, s4.xy );', 'vec3 c6 = vec3( s4.zw, s5.x );', 'vec3 c7 = s5.yzw;', 'vec3 c8 = s6.xyz;',
    ]) expect(text).toContain(words)
  })
  it('hands over the nine numbers that placeLight worked out', () => {
    const { data, width, height, depth } = sky.texture.image as { data: Float32Array; width: number; height: number; depth: number }
    expect([width, height, depth]).toEqual([1, 1, 21])
    // Read back as the shader does, from the middle of a grid one cell deep
    const s = Array.from({ length: 7 }, (_, t) => { const z = Math.floor(((0.5 + 1 + t * 3) / 21) * depth); return [...data.slice(z * 4, z * 4 + 4)] }).flat()
    const read = new SphericalHarmonics3().fromArray(s)
    const meant = new SphericalHarmonics3().set(light.around.map((c) => new Vector3(...c)))
    for (const n of [[0, 1, 0], towards(30), towards(210), towards(120, 40)] as const) {
      const [got, want] = [read, meant].map((nine) => nine.getIrradianceAt(new Vector3(...n), new Vector3()).toArray())
      got.forEach((v, i) => expect(v / want[i]).toBeCloseTo(1, 5))
    }
    // Slices beside each one hold the same, for chips that blend neighbours
    for (let t = 0; t < 7; t++) for (const z of [0, 2]) expect(data.slice((t * 3 + z) * 4, (t * 3 + z) * 4 + 4)).toEqual(data.slice((t * 3 + 1) * 4, (t * 3 + 1) * 4 + 4))
  })
})
