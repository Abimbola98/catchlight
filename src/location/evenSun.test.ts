import { LineBasicMaterial, type Material, MeshLambertMaterial, ShaderChunk, ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import { evenSun, inked, ownSun, throughLens } from './evenSun.ts'

const pieces = ShaderChunk as Record<string, string>
const whole = (text: string): string => text.replace(/#include <(\w+)>/g, (_, name) => whole(pieces[name]))
/** The shader that three.js would build for a material, in one piece, and the values that go with it. */
function built(m: Material, of: 'lambert' | 'basic') {
  const s = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: ShaderLib[of].fragmentShader }
  m.onBeforeCompile(s as never, null as never)
  return { uniforms: s.uniforms, text: whole(s.fragmentShader) }
}
const plain = (of: 'lambert' | 'basic') => whole(ShaderLib[of].fragmentShader)
const times = (text: string, part: string) => text.split(part).length - 1

const COSINE = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );'
const EVEN = 'float dotNL = smoothstep( 0.0, 0.16, dot( geometryNormal, directLight.direction ) );'

/** What is left of a shader's words with the lens switch off. */
const off = (text: string) => text
  .replace('uniform bool uLens;\n', '').replace(/\nuniform vec4 uWho;[\s\S]*?\n}\n/, '')
  .replace(/uLens \? .+? : (?=smoothstep|diffuse)/, '').replace(/ownShare\( (getShadow\( .+?\[ i \] \)) \)/, '$1')

describe('sunlight in the 3D place', () => {
  const walls = built(evenSun(new MeshLambertMaterial()), 'lambert')
  const figure = built(ownSun(new MeshLambertMaterial()), 'lambert')
  const edges = built(inked(new LineBasicMaterial()), 'basic')

  it('finds the words of three.js that it changes, each of them once', () => {
    expect(times(plain('lambert'), COSINE)).toBe(1)
    expect(times(plain('lambert'), 'getShadow( directionalShadowMap[ i ]')).toBe(1)
    expect(times(plain('basic'), 'vec4 diffuseColor = vec4( diffuse, opacity );')).toBe(1)
    // These are three.js's own, and `ownShare` finds the spot on the ground with them
    expect(plain('lambert')).toContain('varying vec3 vViewPosition;')
    expect(ShaderLib.lambert.vertexShader).toContain('vViewPosition = - mvPosition.xyz;')
  })
  it('is what it was before while you look round', () => {
    expect(off(walls.text)).toBe(plain('lambert').replace(COSINE, EVEN))
    expect(off(figure.text)).toBe(plain('lambert'))
    expect(off(edges.text)).toBe(plain('basic'))
  })
  it('falls off as it really does through the lens, and passes the people’s own share', () => {
    expect(walls.text).toContain(`float dotNL = uLens ? ${COSINE.slice('float dotNL = '.length, -1)} : smoothstep(`)
    expect(figure.text).toContain(COSINE)
    for (const { text } of [walls, figure]) expect(text).toMatch(/directLight\.visible && receiveShadow \) \? ownShare\( getShadow\( directionalShadowMap\[ i \].+\) \) : 1\.0;/)
  })
  it('leaves drawn edges black through the lens, so that they do not glow at night', () => {
    expect(edges.text).toContain('vec4 diffuseColor = vec4( uLens ? vec3( 0.0 ) : diffuse, opacity );')
  })
  it('turns with one switch, however many materials there are and whenever they were made', () => {
    throughLens.on([{ x: 1, z: 2 }, { x: 3, z: 4 }], 0.2, 0.7)
    const later = built(evenSun(new MeshLambertMaterial()), 'lambert')
    for (const { uniforms } of [figure, edges, later]) for (const k of ['uLens', 'uWho', 'uShare']) expect(uniforms[k]).toBe(walls.uniforms[k])
    expect(walls.uniforms).toMatchObject({ uLens: { value: true }, uWho: { value: { x: 1, y: 2, z: 3, w: 4 } }, uShare: { value: { x: 0.2, y: 0.7 } } })
    throughLens.on([{ x: 5, z: 6 }], 0, 0)
    expect(walls.uniforms.uWho.value).toMatchObject({ x: 5, y: 6, z: 5, w: 6 })
    throughLens.off()
    expect(walls.uniforms.uLens.value).toBe(false)
    // Each kind is built once and shared by all of its kind
    const names = [evenSun(new MeshLambertMaterial()), ownSun(new MeshLambertMaterial()), inked(new LineBasicMaterial())].map((m) => m.customProgramCacheKey())
    expect(new Set(names).size).toBe(3)
  })

  /** `ownShare` as written, for a spot on the ground given outright. */
  const share = (got: number, x: number, z: number, lens = true) => {
    const code = /float ownShare\( float got \) \{([\s\S]*?)\n\}/.exec(walls.text)![1].replace(/vec2 at = .+;/, '').replace(/float (?=off)/, 'let ')
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
    const sums = {
      got, uLens: lens, at: [x, z], uWho: { xy: [0, 0], zw: [3, 0] }, uShare: { x: 0.3, y: 0.6 }, clamp, min: Math.min,
      distance: (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]),
      mix: (a: number, b: number, t: number) => a * (1 - t) + b * t,
      smoothstep: (a: number, b: number, v: number) => ((t) => t * t * (3 - 2 * t))(clamp((v - a) / (b - a), 0, 1)),
    }
    return new Function(...Object.keys(sums), code)(...Object.values(sums)) as number
  }
  it('gives the ground by either person their own share, and fades back to what is drawn', () => {
    for (const x of [0, 3]) for (const z of [0, 0.5, -0.8]) {
      expect(share(0, x, z)).toBeCloseTo(0.3, 9)
      expect(share(1, x, z)).toBeCloseTo(0.6, 9)
      expect(share(0.5, x, z)).toBeCloseTo(0.5, 9)
    }
    expect(share(1, 0, 1.2)).toBeCloseTo(0.8, 9)
    expect([share(1, 0, 1.6), share(0, -4, 0)]).toEqual([1, 0])
    expect([share(1, 0, 0, false), share(0, 0, 0, false)]).toEqual([1, 0])
  })
})
