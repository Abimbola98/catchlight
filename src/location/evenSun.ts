/** How sunlight falls on what is drawn in the 3D place: simply there or not while you look round, and as it really does through the lens. */

import { type LineBasicMaterial, type Material, type MeshLambertMaterial, ShaderChunk, Vector2, Vector4 } from 'three'

/** Every material below reads these same few values, so setting them turns the whole place at once, with nothing to build again. */
const shared = { uLens: { value: false }, uWho: { value: new Vector4() }, uShare: { value: new Vector2(0, 1) } }

/** Looking through the lens. The view has to be drawn again after either of these. */
export const throughLens = {
  /**
   * `where` is where the one or two people stand, in the world's metres. By them, no less than `least` of the sun gets
   * through and no more than `most`, whatever the shadows drawn there say. A `least` above 0 also takes away their own shadow.
   */
  on(where: { x: number; z: number }[], least: number, most: number) {
    const [a, b = a] = where
    shared.uLens.value = true
    shared.uWho.value.set(a.x, a.z, b.x, b.z)
    shared.uShare.value.set(least, most)
  },
  off() {
    shared.uLens.value = false
  },
}

/* The words of three.js's own shaders that are changed. evenSun.test.ts makes sure that they are still there. */
const COSINE = 'saturate( dot( geometryNormal, directLight.direction ) )'
const SHADOW = 'getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )'
const INK = 'vec4( diffuse, opacity )'

const OWN = `
uniform vec4 uWho;
uniform vec2 uShare;
float ownShare( float got ) {
	if ( ! uLens ) return got;
	vec2 at = ( cameraPosition - ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz ).xz;
	float off = min( distance( at, uWho.xy ), distance( at, uWho.zw ) );
	return mix( clamp( got, uShare.x, uShare.y ), got, smoothstep( 0.8, 1.6, off ) );
}
`
const LENS = 'uniform bool uLens;\n'
const SHADED = ShaderChunk.lights_fragment_begin.replace(SHADOW, `ownShare( ${SHADOW} )`)
const sunlit = (falloff: string) => LENS + ShaderChunk.lights_lambert_pars_fragment.replace(COSINE, falloff) + OWN

function changed<T extends Material>(m: T, name: string, words: Record<string, string>): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared)
    for (const [was, is] of Object.entries(words)) s.fragmentShader = s.fragmentShader.replace(was, is)
  }
  m.customProgramCacheKey = () => name
  return m
}

/**
 * Looking round, lights a surface as simply in the sun or out of it, however low the sun strikes it. True falloff would leave
 * sunlit ground nearly as dark as shade at golden hour, and where the sun falls is the thing being looked for.
 */
export const evenSun = (m: MeshLambertMaterial) => changed(m, 'even-sun', {
  '#include <lights_lambert_pars_fragment>': sunlit(`uLens ? ${COSINE} : smoothstep( 0.0, 0.16, dot( geometryNormal, directLight.direction ) )`),
  '#include <lights_fragment_begin>': SHADED,
})

/** For the people: the sun always falls off as it really does, and through the lens they get their own share of it. */
export const ownSun = (m: MeshLambertMaterial) => changed(m, 'own-sun', {
  '#include <lights_lambert_pars_fragment>': sunlit(COSINE),
  '#include <lights_fragment_begin>': SHADED,
})

/** For drawn edges: black through the lens, where a line of its own colour would glow at night. */
export const inked = (m: LineBasicMaterial) => changed(m, 'inked', {
  'uniform vec3 diffuse;': `${LENS}uniform vec3 diffuse;`,
  [INK]: 'vec4( uLens ? vec3( 0.0 ) : diffuse, opacity )',
})
