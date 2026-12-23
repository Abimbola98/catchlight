import { describe, expect, it } from 'vitest'
import { changes, standNew } from '../engine/boards.ts'
import { buildEmitter } from '../engine/emitter.ts'
import { brighter, metered, readSet } from '../engine/meter.ts'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { PANEL_KINDS, buildRecipe, panelAround, personBeside } from '../engine/presets.ts'
import { formatShutter } from '../engine/photometry.ts'
import { withSecond } from '../engine/scene.ts'
import { naturalNow, outdoorsWith } from './spot.ts'

const plan = (over: Partial<OutdoorPlan> = {}): OutdoorPlan => ({ name: 'Here', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 300, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null, ...over })
/** Stops over or under the camera setting. */
const over = (lux: number, s: ReturnType<typeof buildRecipe>) => 2 * Math.log2(metered(lux, s.camera) / s.camera.aperture)

describe('taking the lights outdoors', () => {
  const studio = buildRecipe('rembrandt')

  it.each([['a low sun', plan()], ['an overcast noon', plan({ minutes: 720, sky: 'overcast' })], ['open shade', plan({ minutes: 720, shade: 'shade' })], ['a low sun behind them', plan({ heading: 228 })]] as const)('is on exposure under %s, with daylight a stop under the lights', (_, p) => {
    const s = outdoorsWith(studio, p)
    const r = readSet(s, outdoorLight(p, s.camera).ambient)
    expect(Math.abs(over(r.total, s))).toBeLessThan(0.12)
    expect(Math.abs(Math.log2((r.total - r.ambient) / r.ambient) - 1)).toBeLessThan(0.35)
    expect(s.lights[1].power - s.lights[0].power).toBeCloseTo(studio.lights[1].power - studio.lights[0].power, 1)
    expect(s.camera.shutter).toBe(studio.camera.sync)
    expect(s.where).toBe('outdoor')
  })
  it.each(PANEL_KINDS.map((k) => k.kind))('%s still shows beside the lights, though daylight fills the shadows already', (kind) => {
    for (const p of [plan({ minutes: 720, sky: 'overcast' }), plan({ minutes: 720, shade: 'shade' }), plan({ heading: 228 }), plan({ heading: 228, ground: 'grass' })]) {
      const s = { ...outdoorsWith(studio, p), panels: [] }
      const { ambient } = outdoorLight(p, s.camera)
      const lamps = s.lights.map((l) => buildEmitter(l, s, s.camera))
      const b = standNew(panelAround(kind, 70, 1), s, ambient, lamps)
      const does = changes({ ...s, panels: [b] }, ambient, lamps).get(b.id)!
      const shadow = does.find((c) => c.part === 'shadow')!.stops
      if (b.surface !== 'black') expect(shadow, `${p.sky} ${p.shade}`).toBeGreaterThan(0.3)
      else expect(Math.min(...does.map((c) => c.stops)), `${p.sky} ${p.shade}`).toBeLessThan(-0.35)
    }
  })
  it('slows the shutter and raises the ISO at dusk, so the sky still shows', () => {
    const p = plan({ minutes: 965 })
    const s = outdoorsWith(studio, p)
    const r = readSet(s, outdoorLight(p, s.camera).ambient)
    expect(s.camera.aperture).toBeGreaterThanOrEqual(2.5)
    expect(formatShutter(s.camera.shutter)).toBe('1/60')
    expect(Math.abs(over(r.total, s))).toBeLessThan(0.12)
    expect(over(r.ambient, s)).toBeGreaterThan(-1.9)
  })
  it.each(['rembrandt', 'clamshell', 'butterfly', 'hard'])('exposes %s properly late in the evening, when the lights cannot go lower', (id) => {
    const p = plan({ minutes: 985 })
    const s = outdoorsWith(buildRecipe(id), p)
    expect(Math.abs(over(readSet(s, outdoorLight(p, s.camera).ambient).total, s))).toBeLessThan(0.2)
  })
  it('exposes for the brighter of two faces, whichever that is', () => {
    const two = withSecond(studio, personBeside(studio))
    const p = plan({ heading: 330 })
    for (const pair of [two, { ...two, subject: two.second!, second: two.subject }]) {
      const s = outdoorsWith(pair, p)
      const r = readSet(s, outdoorLight(p, s.camera).ambient)
      expect(r.gap).not.toBeCloseTo(0, 1)
      expect(Math.abs(over(brighter(r).total, s))).toBeLessThan(0.12)
      const day = naturalNow(pair, p)
      expect(Math.abs(over(brighter(day.reading).total, day.scene))).toBeLessThan(0.2)
    }
  })
  it('leaves the settings alone at midnight', () => {
    const s = outdoorsWith(studio, plan({ minutes: 0 }))
    expect(s.where).toBe('outdoor')
    expect(s.camera).toEqual(studio.camera)
    s.lights.forEach((l, i) => expect(l.power).toBeCloseTo(studio.lights[i].power, 9))
  })
  it('leaves the face to daylight when every light is behind them', () => {
    const rims = buildRecipe('double-rim')
    const p = plan({ minutes: 720, sky: 'overcast' })
    const s = outdoorsWith(rims, p)
    const r = readSet(s, outdoorLight(p, s.camera).ambient)
    expect(Math.abs(over(r.ambient, s))).toBeLessThan(0.3)
    expect(over(r.lights[0].lux, s)).toBeCloseTo(over(readSet(rims).lights[0].lux, rims), 0)
  })
  it('stops at full power against a midday sun', () => {
    const p = plan({ date: '2026-06-21', minutes: 780 })
    for (const l of outdoorsWith(studio, p).lights) expect(l.power).toBeLessThanOrEqual(0)
  })
  it('exposes for daylight when no light is on', () => {
    const p = plan()
    const s = outdoorsWith({ ...studio, lights: studio.lights.map((l) => ({ ...l, on: false })) }, p)
    expect(Math.abs(over(readSet(s, outdoorLight(p, s.camera).ambient).total, s))).toBeLessThan(0.3)
  })
  it('gives the same answer when it is done twice', () => {
    const p = plan({ minutes: 720, sky: 'overcast' })
    const once = outdoorsWith(studio, p)
    const twice = outdoorsWith(once, p)
    expect(twice.camera).toEqual(once.camera)
    twice.lights.forEach((l, i) => expect(l.power).toBeCloseTo(once.lights[i].power, 5))
  })
})
