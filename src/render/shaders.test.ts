import { describe, expect, it } from 'vitest'
import { DISPLAY, FILTER, TRACE } from './shaders.ts'

const sources = import.meta.glob(['./shaders.ts', './seen.ts', '../location/*.ts', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** What stands in the brackets that open just before `from`, split at their own commas, and what comes after them. */
function brackets(code: string, from: number): { parts: string[]; rest: string } {
  const parts = ['']
  let at = from
  for (let open = 1; at < code.length; at++) {
    open += code[at] === '(' ? 1 : code[at] === ')' ? -1 : 0
    if (!open) break
    if (code[at] === ',' && open === 1) parts.push('')
    else parts[parts.length - 1] += code[at]
  }
  return { parts: parts.map((p) => p.trim()), rest: code.slice(at + 1) }
}

/**
 * Every `pow` whose own words don't show that it raises nothing below nought, whatever the power is and however that is
 * written. They show it with a `max` round the whole of it, one side of which is a plain number.
 */
function unsure(code: string): string[] {
  // The app's own Math.pow is no shader's
  return [...code.matchAll(/(?<![\w.])pow\(/g)].flatMap(({ index }) => {
    const { parts } = brackets(code, index + 4)
    const most = parts[0].startsWith('max(') ? brackets(parts[0], 4) : null
    const safe = most && /^(?:\/[\d.]+)?$/.test(most.rest) && most.parts.some((p) => /^(?:vec\d\()?[\d.]+(?:e-?\d+)?\)?$/.test(p))
    return safe ? [] : [`pow(${parts.join(', ')})`]
  })
}

/** The ones in `shaders.ts` that are safe all the same, in the order they stand there, and why. */
const SAFE = {
  'pow(-c, s.y)': 'c is nought or less there',
  'pow(c, s.y)': 'the line above has dealt with c of nought or less',
  'pow(th*length(vec2(x/m/s.y, y/m/s.z)), s.w)': 'an angle from acos times a length',
  'pow(c.rgb, vec3(1.05))': 'the colour of someone’s skin',
  'pow(t, 1.3)': 't is held between 0 and 1',
}

// GLSL leaves all of these undefined (a swapped smoothstep, and pow of anything below nought). Chrome copes, and Safari painted a black band across the mouth.
describe('shader sums that not every graphics card can do', () => {
  it.each(Object.entries(sources))('%s squares by multiplying, never with pow', (_, code) => {
    expect(code.match(/\bpow\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*,\s*2\.0*\)/g) ?? []).toEqual([])
  })
  it.each(Object.entries(sources))('%s never takes pow of one minus something', (_, code) => {
    expect(code.match(/\bpow\(\s*1\.0*\s*-[^;]*/g) ?? []).toEqual([])
  })
  it.each(Object.entries(sources))('%s never takes pow of what could be below nought', (file, code) => {
    expect(unsure(code)).toEqual(file === './shaders.ts' ? Object.keys(SAFE) : [])
  })
  it('sees a pow that could go wrong, whatever its power is called', () => {
    expect(unsure('float two = 2., line = exp(-pow(off, two));')).toEqual(['pow(off, two)'])
    expect(unsure('const float SQUARE = 2.0; float s = pow(dot(n, l), SQUARE);')).toEqual(['pow(dot(n, l), SQUARE)'])
    expect(unsure('pow(max(0., a) - max(0., b), GLOSS) + pow(max(a, b), GLOSS) + pow(max(a, -1.), GLOSS)')).toHaveLength(3)
    expect(unsure('pow(max(0., dot(n, l)), SQUARE) + pow(max(c, vec3(1e-6)), vec3(1./2.4)) + pow(max(x, 0.)/.18, K)')).toEqual([])
    expect(unsure('Math.pow(x - 1, 3)')).toEqual([])
  })
  it.each(Object.entries(sources))('%s keeps smoothstep edges in order', (_, code) => {
    const swapped = [...code.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)].filter(([, a, b]) => Number(a) >= Number(b)).map(([m]) => m)
    expect(swapped).toEqual([])
  })
  it.each(Object.entries(sources))('%s sticks to GLSL ES 3.00 builtins (no ES 3.10 bitfield/find ops)', (_, code) => {
    expect(code.match(/\b(?:bitfieldReverse|bitfieldExtract|bitfieldInsert|findMSB|findLSB)\s*\(/g) ?? []).toEqual([])
  })
  it.each(Object.entries(sources))('%s never uses unsafe normalize(g.xyz + 1e-5)', (_, code) => {
    expect(code.match(/\bnormalize\(\s*g\.xyz\s*\+\s*1e-5\s*\)/g) ?? []).toEqual([])
  })
  it('keeps TRACE within the 3-attachment (256-bit) MRT ceiling', () => {
    const locations = [...TRACE.matchAll(/layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*out\b/g)].map(([, n]) => Number(n))
    expect(locations).toEqual([0, 1, 2])
  })
})

/** The text that is left for the Set's photo, which never asks for a place. */
const without = (code: string) => code.replace(/^#ifdef PLACE\n[\s\S]*?^#endif\n/gm, '')
/** A number that changes with any letter of a text. */
const sum = (code: string) => [...code].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)

describe('what is only for drawing people over a real place', () => {
  it.each(Object.entries({ TRACE, FILTER, DISPLAY }))('is all out of the Set’s photo in %s', (_, code) => {
    expect(without(code)).not.toMatch(/PLACE|uPlace|#ifdef|#endif|\b(?:seen|plate|climb|ground)\(/)
  })
  it('left the Set’s photo as it was, to the letter', () => {
    // When that photo is meant to change, put the new numbers here
    expect([TRACE, FILTER, DISPLAY].map((code) => sum(without(code)))).toEqual([3399247633, 1145829683, 912193849])
  })
})
