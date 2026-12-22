import { type MeshLambertMaterial, ShaderChunk } from 'three'

const COSINE = 'saturate( dot( geometryNormal, directLight.direction ) )'
const LIGHTS = ShaderChunk.lights_lambert_pars_fragment.replace(COSINE, 'smoothstep( 0.0, 0.16, dot( geometryNormal, directLight.direction ) )')

/**
 * Lights a surface as simply in the sun or out of it, however low the sun strikes it. True falloff would leave
 * sunlit ground nearly as dark as shade at golden hour, and where the sun falls is the thing being looked for.
 */
export function evenSun(m: MeshLambertMaterial) {
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_lambert_pars_fragment>', LIGHTS) }
  m.customProgramCacheKey = () => 'even-sun'
  return m
}
