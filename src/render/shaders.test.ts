import { describe, expect, it } from 'vitest'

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
})
