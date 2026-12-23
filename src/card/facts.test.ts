import { describe, expect, it } from 'vitest'
import { buildEmitter } from '../engine/emitter.ts'
import { readSet } from '../engine/meter.ts'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { buildRecipe, personBeside } from '../engine/presets.ts'
import { type SetScene, withSecond } from '../engine/scene.ts'
import { dayLine, naturalNow } from '../location/spot.ts'
import type { Now } from '../studio/reading.ts'
import { type Cell, cardText } from './facts.ts'

const plan: OutdoorPlan = { name: 'Tower Wharf', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 300, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }
const day = dayLine(plan, null)
const nowOf = (scene: SetScene): Now => {
  const outdoors = scene.where === 'outdoor' ? outdoorLight(plan, scene.camera) : null
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  return { scene, emitters, outdoors, reading: readSet(scene, outdoors?.ambient ?? null, emitters) }
}
const get = (cells: Cell[], label: string) => cells.find(([l]) => l === label)?.[1]

describe('the shot card', () => {
  const scene = buildRecipe('rembrandt')
  it('lists each light as it stands on set', () => {
    const t = cardText(nowOf(scene), plan, day, false, 'm')
    expect(t.title).toBe('Rembrandt with a rim')
    expect(t.items.map((i) => i.tag)).toEqual(['A', 'B'])
    expect(t.items[1].detail).toContain('with grid')
    expect(t.items[0].cells.map(([l]) => l)).toEqual(['Power', 'Meters alone', 'To the face', 'From the lens', 'Height'])
    expect(get(t.items[0].cells, 'From the lens')).toMatch(/^\d+° left$/)
    expect(get(t.items[0].cells, 'Height')).toBe('2.20 m')
    expect(get(t.camera, 'Aperture')).toBe('f/8')
    expect(t.place).toBeNull()
    expect(t.people).toEqual([])
  })
  it('gives each of two people a row, and each light a reading on both faces', () => {
    const two = withSecond(scene, personBeside(scene))
    const t = cardText(nowOf({ ...two, lights: two.lights.map((l, i) => ({ ...l, aim: i ? 'second' : 'both' })) }), plan, day, false, 'm')
    expect(t.summary).toMatch(/^Person 1 is \d\.\d stops brighter\. Backdrop/)
    expect(t.people.map((p) => [p.tag, p.name])).toEqual([['1', 'Person 1'], ['2', 'Person 2']])
    expect(get(t.people[0].cells, 'Face meters')).toBe('f/7.1')
    expect(get(t.people[0].cells, 'To Person 2')).toBe(get(t.people[1].cells, 'To Person 1'))
    expect(get(t.people[1].cells, 'Against f/8')).toMatch(/^\d\.\d under$/)
    expect(t.items[0].cells.map(([l]) => l)).toEqual(['Power', 'On Person 1', 'On Person 2', 'To the middle', 'From the lens', 'Height'])
    expect(t.items[1].cells.map(([l]) => l)).toContain('To Person 2')
    expect(t.items[1].detail).toContain('pointed at Person 2')
    expect(get(t.camera, 'Face meters')).toBeUndefined()
  })
  it('leaves out lights that are off, and speaks in feet when asked', () => {
    const t = cardText(nowOf({ ...scene, lights: scene.lights.map((l, i) => ({ ...l, on: i === 0 })) }), plan, day, false, 'ft')
    expect(t.items).toHaveLength(1)
    expect(get(t.items[0].cells, 'Height')).toBe('7′ 3″')
  })
  it('says when the flashes need high-speed sync', () => {
    const quick = { ...scene, camera: { ...scene.camera, shutter: 1 / 1000 } }
    expect(get(cardText(nowOf(quick), plan, day, false, 'm').camera, 'Flash')).toBe('HSS')
    expect(get(cardText(nowOf(scene), plan, day, false, 'm').camera, 'Flash')).toBeUndefined()
  })
  it('adds the place and the sun when the set is outdoors', () => {
    const { place } = cardText(nowOf({ ...scene, where: 'outdoor' }), plan, day, true, 'm')
    expect(place!.name).toBe('Tower Wharf')
    expect(place!.when).toMatch(/22 December 2026, 14:55$/)
    expect(get(place!.facts, 'Sun')).toMatch(/^\d° up in the S/)
    expect(get(place!.facts, 'Camera looks')).toBe('WNW, 300°')
    expect(get(place!.facts, 'Sunset')).toBe('15:52')
    expect(get(place!.facts, 'Sun on the spot')).toMatch(/^\d\d:\d\d–\d\d:\d\d$/)
  })
  it('does not claim to know the shade without building data', () => {
    expect(get(cardText(nowOf({ ...scene, where: 'outdoor' }), plan, day, false, 'm').place!.facts, 'Sun on the spot')).toBeUndefined()
  })
  it('is named after the place when only daylight is used', () => {
    const t = cardText(naturalNow(scene, plan), plan, day, true, 'm')
    expect(t.title).toBe('Tower Wharf')
    expect(t.summary).toMatch(/^Golden hour, from the left\./)
    expect(t.items).toHaveLength(0)
  })
})
