import { describe, expect, it } from 'vitest'
import { depthOfField } from '../engine/optics.ts'
import { APERTURES } from '../engine/photometry.ts'
import { formatLength, formatSettings, formatSharpCompact } from './format.ts'

/** What the shot card says is sharp, for a full-frame camera focused this far away. */
const sharp = (focal: number, aperture: number, focus: number, units: 'm' | 'ft' = 'm') => {
  const { near, far } = depthOfField({ focal, aperture, sensor: 36 }, focus)
  return formatSharpCompact(near, far, units)
}

describe('what is sharp, on the shot card', () => {
  it('is given to the metre or the tenth when it runs deep', () => {
    expect(sharp(85, 8, 3.66)).toBe('3.3–4.2 m')
    expect(sharp(35, 8, 4)).toBe('2.3–18 m')
    expect(sharp(135, 8, 20)).toBe('16–27 m')
    expect(sharp(24, 8, 4)).toBe('1.5 m–∞')
    expect(sharp(85, 8, 3.66, 'ft')).toBe('10′ 9″–13′ 8″')
  })
  it('is given more finely when it is shallow, however far away', () => {
    expect(sharp(85, 2.8, 2)).toBe('1.96–2.05 m')
    expect(sharp(400, 2.8, 20)).toBe('19.8–20.2 m')
    expect(sharp(200, 2.8, 12)).toBe('11.7–12.3 m')
    expect(sharp(200, 2.8, 20)).toBe('19.2–20.9 m')
    expect(sharp(135, 2, 9.8)).toBe('9.5–10.1 m')
  })
  it('is given to the millimetre, or the tenth of an inch, when it is thinner than a centimetre or an inch', () => {
    expect(sharp(50, 1.2, 0.6)).toBe('0.595–0.605 m')
    expect(sharp(85, 1.2, 1.4, 'ft')).toBe('4′ 6.8″–4′ 7.5″')
  })
  it('is never the same distance twice', () => {
    for (const units of ['m', 'ft'] as const) {
      for (const focal of [14, 24, 35, 50, 85, 100, 135, 200, 300, 400]) {
        for (const { value } of APERTURES) {
          for (let focus = 0.2; focus <= 30; focus *= 1.05) {
            const said = sharp(focal, value, focus, units)
            const [near, far] = said.replace(/ m\b/, '').split('–')
            expect(near, `${focal} mm at f/${value.toFixed(1)}, ${focus.toFixed(2)} m away: ${said}`).not.toBe(far)
          }
        }
      }
    }
  })
})

describe('a length', () => {
  it('is said as people say it on set', () => {
    expect([1.346, 0, -0.5].map((m) => formatLength(m, 'm'))).toEqual(['1.35 m', '0.00 m', '-0.50 m'])
    expect([1.346, 0, -0.5, 1.5239, 0.3048].map((m) => formatLength(m, 'ft'))).toEqual(['4′ 5″', '0′', '−1′ 8″', '5′', '1′'])
  })
})

describe('the camera’s settings', () => {
  const said = (p: object = {}) => formatSettings({ aperture: 8, shutter: 1 / 200, iso: 100, nd: 0, ...p })
  it('are said as the camera shows them', () => {
    expect(said()).toBe('f/8 · 1/200 · ISO 100')
    expect(said({ aperture: 2.8, shutter: 0.8, iso: 6400 })).toBe('f/2.8 · 0.8" · ISO 6400')
  })
  it('name the filter only when there is one', () => {
    expect(said({ nd: 1 })).toBe('f/8 · 1/200 · ISO 100 · ND 1 stop')
    expect(said({ nd: 10 })).toBe('f/8 · 1/200 · ISO 100 · ND 10 stops')
  })
})
