import { afterEach, describe, expect, it, vi } from 'vitest'
import layouts from '../../scripts/check/layouts.json'
import { buildEmitter } from '../engine/emitter.ts'
import { readSet } from '../engine/meter.ts'
import type { OutdoorPlan } from '../engine/outdoors.ts'
import { RECIPES, buildRecipe, personBeside } from '../engine/presets.ts'
import { type SetScene, middle, withSecond } from '../engine/scene.ts'
import { dayLine } from '../location/spot.ts'
import type { Units } from '../state.ts'
import { drawCard } from './draw.ts'
import { cardText } from './facts.ts'

const plan: OutdoorPlan = { name: 'Tower Wharf', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 300, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }

interface Words { words: string; x: number; y: number; end: number }
interface Label { x: number; y: number; w: number; h: number }

/** What the card writes and where, and the labels on its plan, on a stand-in for the browser's canvas with every letter as wide as the real ones are on average. */
function drawn(scene: SetScene, units: Units): { out: Words[]; labels: Label[] } {
  const out: Words[] = []
  const labels: Label[] = []
  const pen = { font: '' }
  const width = (words: string) => words.length * 0.46 * Number(pen.font.match(/(\d+)px/)![1])
  const does: Record<PropertyKey, unknown> = {
    measureText: (words: string) => ({ width: width(words) }),
    fillText: (words: string, x: number, y: number) => {
      out.push({ words, x, y, end: x + width(words) })
      if (/^Each square/.test(words)) labels.push({ x, y: y - 16, w: width(words), h: 20 })
    },
    // Nothing else on the card is a round box of this height
    roundRect: (x: number, y: number, w: number, h: number) => { if (h === 38) labels.push({ x, y, w, h }) },
  }
  const g = new Proxy(pen, { get: (_, name) => (name === 'font' ? pen.font : does[name] ?? (() => {})) })
  vi.stubGlobal('Path2D', class { ellipse() {} })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => g }) })
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  const now = { scene, emitters, outdoors: null, reading: readSet(scene, null, emitters) }
  drawCard(cardText(now, plan, dayLine(plan, null), false, units), now, plan, null, null, units)
  return { out, labels }
}
const written = (scene: SetScene, units: Units) => drawn(scene, units).out
afterEach(() => vi.unstubAllGlobals())

describe('the shot card', () => {
  const one = buildRecipe('rembrandt')
  const two = withSecond(one, personBeside(one))
  // With focus set by hand, a filter and high-speed sync there are as many columns as there can be
  const full = (s: SetScene): SetScene => ({ ...s, camera: { ...s.camera, focus: 'manual', focusDistance: 1.5, nd: 10, shutter: 1 / 8000, iso: 6400 } })

  const thin: SetScene = { ...full(one), camera: { ...full(one).camera, focal: 400, aperture: 1, focusDistance: 6 } }

  it.each<[string, SetScene, Units]>([
    ['one person', one, 'm'], ['one person, in feet', one, 'ft'], ['two people', two, 'm'], ['two people, in feet', two, 'ft'],
    ['every setting there is', full(one), 'm'], ['every setting there is, in feet', full(one), 'ft'],
    ['every setting there is, and a sharp range of half an inch', thin, 'm'], ['every setting there is, and a sharp range of half an inch, in feet', thin, 'ft'],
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
  it.each([
    ...RECIPES.flatMap(({ id, name }): [string, SetScene][] => {
      const alone = buildRecipe(id)
      return [[name, alone], [`${name}, two people`, withSecond(alone, personBeside(alone))]]
    }),
    // The checks' own, with four lights and four boards
    ...(['one', 'two'] as const).map((name): [string, SetScene] => [`the checks’ “${name}”`, layouts[name].scene as SetScene]),
  ])('puts no label on its plan over another: %s', (_, scene) => {
    for (const units of ['m', 'ft'] as const) {
      const { out, labels } = drawn(scene, units)
      const says = (l: Label) => out.filter((t) => t.x >= l.x && t.x <= l.x + l.w && t.y >= l.y && t.y <= l.y + l.h).map((t) => t.words).join(' ')
      // How far off the camera is, the power of each light, a reading for each of two people, and how large the squares are
      expect(labels.length).toBeGreaterThanOrEqual(2 + scene.lights.length + (scene.second ? 2 : 0))
      const over = labels.flatMap((a, i) => labels.slice(i + 1)
        .filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${says(a)} / ${says(b)}`))
      expect(over).toEqual([])
    }
  })
  /** With its first light in line with the camera and the people, this much of the way to the camera. */
  const inLine = (s: SetScene, on: number): SetScene => {
    const mid = middle(s)
    const [first, ...rest] = s.lights
    return { ...s, lights: [{ ...first, aim: s.second ? 'both' : 'subject', x: mid.x + (s.camera.x - mid.x) * on, z: mid.z + (s.camera.z - mid.z) * on }, ...rest] }
  }
  it.each<[string, SetScene, RegExp]>([
    ['one person', one, /° left$/], ['two people', two, /° left$/], ['every setting there is', full(two), /° left$/],
    ['a light over the lens', buildRecipe('clamshell'), /^over the lens$/], ['a light and a reflector over the lens', buildRecipe('butterfly'), /^over the lens$/],
    ['a light over the lens, two people', inLine(two, 0.4), /^over the lens$/],
    ['a light straight behind', inLine(one, -0.4), /^straight behind$/], ['a light straight behind, two people', inLine(two, -0.4), /^straight behind$/],
  ])('writes the lights, people and reflectors out in full, in the same columns: %s', (_, scene, from) => {
    for (const units of ['m', 'ft'] as const) {
      const all = written(scene, units)
      // The figures of each row stand to the right of the names, and the first of them are the camera's
      const top = all.find((w) => w.words === 'Lens')!.y + 60
      const last = Math.max(...all.filter((w) => w.words === 'Height').map((w) => w.y)) + 60
      const cells = all.filter((w) => w.x >= 572 && w.y > top && w.y < last)
      expect(cells.some((w) => from.test(w.words))).toBe(true)
      expect(cells.map((w) => w.words).filter((w) => w.endsWith('…'))).toEqual([])
      for (const y of new Set(cells.map((w) => w.y))) {
        const row = cells.filter((w) => w.y === y)
        row.slice(1).forEach((w, i) => expect(w.x - row[i].end, `${row[i].words} to ${w.words}`).toBeGreaterThan(12))
        expect(row.at(-1)!.end).toBeLessThanOrEqual(1500 - 72)
      }
      expect(new Set(cells.map((w) => w.x)).size).toBe(scene.second ? 6 : 5)
    }
  })
})
