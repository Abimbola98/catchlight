import { describe, expect, it } from 'vitest'
import { TRACE } from './shaders.ts'

const sources = import.meta.glob(['./shaders.ts', '../location/*.ts', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

// GLSL leaves all of these undefined (a swapped smoothstep, and pow of anything below nought). Chrome copes, and Safari painted a black band across the mouth.
describe('shader sums that not every graphics card can do', () => {
  it.each(Object.entries(sources))('%s squares by multiplying, never with pow', (_, code) => {
    expect(code.match(/\bpow\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*,\s*2\.0*\)/g) ?? []).toEqual([])
  })
  it.each(Object.entries(sources))('%s never takes pow of one minus something', (_, code) => {
    expect(code.match(/\bpow\(\s*1\.0*\s*-[^;]*/g) ?? []).toEqual([])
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
