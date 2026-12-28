import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEmitter } from '../engine/emitter.ts'
import { readSet } from '../engine/meter.ts'
import type { OutdoorPlan } from '../engine/outdoors.ts'
import { buildRecipe, personBeside } from '../engine/presets.ts'
import { type SetScene, withSecond } from '../engine/scene.ts'
import { dayLine } from '../location/spot.ts'
import type { Units } from '../state.ts'
import { drawCard } from './draw.ts'
import { cardText } from './facts.ts'

const plan: OutdoorPlan = { name: 'Tower Wharf', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 300, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }

interface Words { words: string; x: number; y: number; end: number }

/** What the card writes and where, on a stand-in for the browser's canvas with every letter as wide as the real ones are on average. */
function written(scene: SetScene, units: Units): Words[] {
  const out: Words[] = []
  const pen = { font: '' }
  const width = (words: string) => words.length * 0.46 * Number(pen.font.match(/(\d+)px/)![1])
  const does: Record<PropertyKey, unknown> = {
    measureText: (words: string) => ({ width: width(words) }),
    fillText: (words: string, x: number, y: number) => { out.push({ words, x, y, end: x + width(words) }) },
  }
  const g = new Proxy(pen, { get: (_, name) => (name === 'font' ? pen.font : does[name] ?? (() => {})) })
  vi.stubGlobal('Path2D', class { ellipse() {} })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => g }) })
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  const now = { scene, emitters, outdoors: null, reading: readSet(scene, null, emitters) }
  drawCard(cardText(now, plan, dayLine(plan, null), false, units), now, plan, null, null, units)
  return out
}
afterEach(() => vi.unstubAllGlobals())

describe('the shot card', () => {
  const one = buildRecipe('rembrandt')
  const two = withSecond(one, personBeside(one))
  // With focus set by hand, a filter and high-speed sync there are as many columns as there can be
  const full = (s: SetScene): SetScene => ({ ...s, camera: { ...s.camera, focus: 'manual', focusDistance: 1.5, nd: 10, shutter: 1 / 8000, iso: 6400 } })

  it.each<[string, SetScene, Units]>([
    ['one person', one, 'm'], ['one person, in feet', one, 'ft'], ['two people', two, 'm'], ['two people, in feet', two, 'ft'],
    ['every setting there is', full(one), 'm'], ['every setting there is, in feet', full(one), 'ft'],
  ])('writes all of the camera’s settings, each clear of the next: %s', (_, scene, units) => {
    const all = written(scene, units)
    const { y } = all.find((w) => w.words === 'Lens')!
    const labels = all.filter((w) => w.y === y)
    const figures = all.filter((w) => w.y > y && w.y < y + 60)
    expect(figures).toHaveLength(labels.length)
    for (const row of [labels, figures]) {
      expect(row.map((w) => w.words).filter((w) => w.endsWith('…'))).toEqual([])
      row.slice(1).forEach((w, i) => expect(w.x - row[i].end, `${row[i].words} to ${w.words}`).toBeGreaterThan(12))
      expect(row.at(-1)!.end).toBeLessThanOrEqual(1500 - 72)
    }
  })
  it('keeps the columns of the lights and people in line', () => {
    const all = written(two, 'm')
    const down = (label: string) => all.filter((w) => w.words === label).map((w) => w.x)
    // The first height is the camera's
    expect(new Set(down('Height').slice(1)).size).toBe(1)
    expect(new Set(down('On Person 2')).size).toBe(1)
  })
})
