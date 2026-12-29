import { describe, expect, it } from 'vitest'
import { SEEN } from './seen.ts'
import { TRACE } from './shaders.ts'

const uniforms = (code: string) => [...code.matchAll(/^uniform \w+ ([^;]+);/gm)].flatMap(([, names]) => names.split(',').map((n) => n.trim().replace(/\[.*/, '')))
const functions = (code: string) => [...code.matchAll(/^(?:float|int|bool|void|vec\d|uvec\d|Hit|Surf) (\w+)\(/gm)].map(([, name]) => name)

describe('the search for the place through the iris', () => {
  it('brings the two uniforms it needs, and takes the rest from the tracer', () => {
    expect(uniforms(SEEN)).toEqual(['uPlaceDepth', 'uPlaceRange'])
    const used = new Set(SEEN.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').match(/\bu[A-Z]\w*/g))
    const there = [...uniforms(TRACE), ...uniforms(SEEN)]
    expect([...used].filter((u) => !there.includes(u))).toEqual([])
  })
  it('names nothing that the tracer already has', () => {
    expect(functions(SEEN)).toEqual(['nearness', 'spot', 'seen'])
    expect(functions(TRACE.replace(SEEN, '')).filter((f) => functions(SEEN).includes(f))).toEqual([])
  })
  // The same rules as shaders.test.ts has, for the same cards
  it('has no sums that not every graphics card can do', () => {
    expect(SEEN.match(/\b(?:pow|sqrt|log|inversesqrt|normalize|smoothstep|bitfieldReverse|bitfieldExtract|bitfieldInsert|findMSB|findLSB)\s*\(/g) ?? []).toEqual([])
    // The one logarithm is of a share that is 1 or more, because `first` is never less than `sharp`
    expect(SEEN.match(/\blog2\([^)]*\)/g)).toEqual(['log2(first/sharp)'])
    expect(SEEN).toContain('first = max(1./uPlaceRange.x, sharp)')
  })
  it('settles where and how far before every way out', () => {
    const body = SEEN.slice(SEEN.indexOf('bool seen('))
    expect(body.indexOf('z = zMax;')).toBeLessThan(body.indexOf('return'))
    expect(body.indexOf('uv = ')).toBeLessThan(body.indexOf('return'))
  })
})
