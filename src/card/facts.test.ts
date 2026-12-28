import { describe, expect, it } from 'vitest'
import { buildEmitter } from '../engine/emitter.ts'
import { faces, readSet } from '../engine/meter.ts'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { buildRecipe, panelAround, personBeside } from '../engine/presets.ts'
import { type SetScene, withSecond } from '../engine/scene.ts'
import { dayLine, naturalNow } from '../location/spot.ts'
import { type Now, patternOf } from '../studio/reading.ts'
import { type Cell, cardText } from './facts.ts'

const plan: OutdoorPlan = { name: 'Tower Wharf', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 300, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }
const day = dayLine(plan, null)
const nowOf = (scene: SetScene, at = plan): Now => {
  const outdoors = scene.where === 'outdoor' ? outdoorLight(at, scene.camera) : null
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
  describe('under trees', () => {
    const daylit: SetScene = { ...scene, where: 'outdoor', lights: [], panels: [panelAround('round-white', 60, 1)] }
    const under = (sun: number, s = daylit) => {
      const p: OutdoorPlan = { ...plan, minutes: 720, shade: 'auto', mapShade: { by: 'tree', sun, sky: 0.6 + 0.4 * sun } }
      const now = nowOf(s, p)
      return { now, card: cardText(now, p, day, true, 'm'), named: faces(now.reading).map((f) => patternOf(f, now.outdoors)) }
    }
    it('names a pattern from the sun through bare branches, but calls it shade under leaves, as Location does', () => {
      const bare = under(0.45)
      expect(bare.named).toEqual([bare.now.reading.pattern])
      expect(bare.card.summary).toContain('from the sun')
      const leaves = under(0.03)
      // The meter still counts the little that comes through
      expect(leaves.now.reading.key!.id).toBe('sun')
      expect(leaves.named).toEqual([null])
      expect(leaves.card.summary).not.toContain('from the sun')
      expect(get(leaves.card.place!.facts, 'On them')).toBe('in shade')
    })
    it('says the same of each of two people', () => {
      const pair = withSecond(daylit, personBeside(daylit))
      expect(under(0.45, pair).card.people.map((p) => p.detail.includes('from the sun'))).toEqual([true, true])
      const leaves = under(0.03, pair)
      expect(faces(leaves.now.reading).map((f) => f.key!.id)).toEqual(['sun', 'sun'])
      expect(leaves.named).toEqual([null, null])
      expect(leaves.card.people.map((p) => p.detail)).toEqual(['', ''])
    })
    it('still names what a flash does there', () => {
      const lit = withSecond({ ...daylit, lights: scene.lights }, personBeside(scene))
      const { now, named } = under(0.03, lit)
      expect(named).toEqual(faces(now.reading).map((f) => f.pattern))
      expect(named[0]!.name).toBe('Rembrandt')
    })
  })
  it('says who the sun is on when one of two people stands in the shadow of the other', () => {
    const pair = withSecond({ ...scene, where: 'outdoor' }, personBeside(scene))
    const on = (heading: number) => {
      const p: OutdoorPlan = { ...plan, date: '2026-12-23', minutes: 630, heading }
      const now = naturalNow(pair, p)
      return cardText(now, p, day, true, 'm').place!.facts.filter(([l]) => l.startsWith('On ')).map((c) => c.join(': '))
    }
    expect(on(245)).toEqual(['On Person 1: sun from the left', 'On Person 2: in shade'])
    expect(on(300)).toEqual(['On them: sun from the front left'])
  })
  it('is named after the place when only daylight is used', () => {
    const t = cardText(naturalNow(scene, plan), plan, day, true, 'm')
    expect(t.title).toBe('Tower Wharf')
    expect(t.summary).toMatch(/^Golden hour, from the left\./)
    expect(t.items).toHaveLength(0)
  })
  it('gives the sharp range, and notes non-default focus', () => {
    const base = cardText(nowOf(scene), plan, day, false, 'm')
    expect(get(base.camera, 'Sharp')).toMatch(/^\d+\.\d+–\d+\.\d+ m$/)
    expect(get(base.camera, 'Focus')).toBeUndefined()

    const ft = cardText(nowOf(scene), plan, day, false, 'ft')
    expect(get(ft.camera, 'Sharp')).toContain('′')

    const manual = cardText(nowOf({ ...scene, camera: { ...scene.camera, focus: 'manual', focusDistance: 2.35 } }), plan, day, false, 'm')
    expect(get(manual.camera, 'Focus')).toBe('2.35 m')

    const two = withSecond(scene, personBeside(scene))
    expect(get(cardText(nowOf({ ...two, camera: { ...two.camera, focus: 'second' } }), plan, day, false, 'm').camera, 'Focus')).toBe('Person 2')
    expect(get(cardText(nowOf({ ...two, camera: { ...two.camera, focus: 'both' } }), plan, day, false, 'm').camera, 'Focus')).toBe('Between')
  })
})
