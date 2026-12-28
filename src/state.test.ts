import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { changes, mainChange } from './engine/boards.ts'
import { buildEmitter } from './engine/emitter.ts'
import { readSet } from './engine/meter.ts'
import { focusDistanceOf } from './engine/optics.ts'
import { outdoorLight } from './engine/outdoors.ts'
import { buildRecipe, panelAround, personBeside } from './engine/presets.ts'
import { FRAMINGS, frameSubject, middle, withSecond, without } from './engine/scene.ts'
import { CITIES, isScene, reopen, useApp } from './state.ts'
import { localDate } from './engine/sun.ts'

const NOW = Date.UTC(2026, 11, 22, 12)
const plan = { name: 'Brockwell Park', lat: 51.4505, lon: -0.1064, zone: 'Europe/London', date: '2027-03-06', minutes: 990, heading: 210, sky: 'hazy', ground: 'grass', shade: 'open', mapShade: true }

describe('opening a kept plan', () => {
  it('leaves a coming shoot alone', () => expect(reopen(plan, NOW)).toEqual({ ...plan, mapShade: null }))
  it('moves a day that has passed to today, by the clock where the shoot is', () => {
    expect(reopen({ ...plan, date: '2026-12-01' }, NOW)!.date).toBe('2026-12-22')
    expect(reopen({ ...plan, date: '2026-12-22', zone: 'Pacific/Auckland' }, NOW)!.date).toBe('2026-12-23')
    expect(reopen({ ...plan, date: '2026-12-01' }, NOW)!.minutes).toBe(990)
  })
  it('takes a pin out of the river', () => {
    const [, lat, lon] = CITIES['Europe/London']
    expect(reopen({ ...plan, name: 'London', lat: 51.5071, lon: -0.077 }, NOW)).toMatchObject({ name: 'London', lat, lon })
  })
  it('turns down damaged plans', () => {
    for (const bad of [undefined, null, 7, {}, { ...plan, lat: null }, { ...plan, lat: 120 }, { ...plan, date: 'soon' }, { ...plan, zone: 'Mars/Base' }, { ...plan, minutes: Number.NaN }]) expect(reopen(bad, NOW)).toBeNull()
  })
})

describe('starting cities', () => {
  it.each(Object.entries(CITIES))('%s is a real time zone with a pin on the earth', (zone, [name, lat, lon]) => {
    expect(localDate(NOW, zone)).toMatch(/^2026-12-2[23]$/)
    expect(name.length).toBeGreaterThan(2)
    expect(Math.abs(lat)).toBeLessThan(60)
    expect(Math.abs(lon)).toBeLessThan(180)
  })
})

const app = useApp.getState
// Keeping sets is the browser's job, so it does nothing here
beforeAll(() => { vi.stubGlobal('window', { setTimeout: () => 0 }) })
afterAll(() => { vi.unstubAllGlobals() })

describe('opening a kept set', () => {
  // As it was written to storage before there could be two people
  const old = JSON.parse(JSON.stringify(buildRecipe('rembrandt')))
  it('takes one from before there could be two people', () => {
    expect('second' in old).toBe(false)
    expect(isScene(old)).toBe(true)
  })
  it('takes a second person, and turns down a damaged one', () => {
    expect(isScene(withSecond(old, personBeside(old)))).toBe(true)
    expect(isScene({ ...old, second: { ...old.subject, x: null } })).toBe(false)
  })
  it('is as it was after a second person comes and goes', () => {
    const back = without(withSecond(old, personBeside(old)), 'second')
    expect('second' in back).toBe(false)
    expect(back.subject).toEqual(old.subject)
    expect(back.lights).toEqual(old.lights)
    expect(back.camera.x).toBeCloseTo(old.camera.x, 6)
    expect(back.camera.z).toBeCloseTo(old.camera.z, 6)
  })
  it('leaves a sensible picture when they moved before they went', () => {
    const away = (s: typeof old) => Math.hypot(s.camera.x - middle(s).x, s.camera.z - middle(s).z)
    const pair = withSecond(old, personBeside(old))
    for (const [x, z] of [[-0.1, 0.7], [0.4, -0.6], [0.6, 0.1], [1.2, 0]]) {
      const back = without({ ...pair, second: { ...pair.second!, x, z } }, 'second')
      expect(away(back) / away(old)).toBeGreaterThan(0.99)
      expect(away(back) / away(old)).toBeLessThan(2.5)
    }
    // A close-up they did ask for comes back as one
    const close = { ...old, camera: frameSubject(old.camera, old, FRAMINGS[0].id) }
    expect(away(without(withSecond(close, personBeside(close)), 'second'))).toBeCloseTo(away(close), 6)
  })
})

describe('adding and removing a person', () => {
  it('adds one more at most, and takes it back in one step', () => {
    app().load(buildRecipe('rembrandt'))
    const before = app().scene
    app().addPerson()
    const two = app().scene
    expect(two.second).toBeDefined()
    expect(app().selected).toEqual({ kind: 'second' })
    app().addPerson()
    expect(app().scene).toBe(two)
    app().undo()
    expect(app().scene).toBe(before)
    expect(app().selected).toBeNull()
  })
  it('makes whoever stays the subject, and keeps the lights on them', () => {
    app().load(buildRecipe('rembrandt'))
    app().addPerson()
    app().edit((s) => ({ ...s, lights: s.lights.map((l, i) => ({ ...l, aim: i ? 'second' : 'both' })) }))
    const stays = app().scene.second
    app().removePerson('subject')
    expect(app().scene.subject).toEqual(stays)
    expect('second' in app().scene).toBe(false)
    expect(app().scene.lights.map((l) => l.aim)).toEqual(['subject', 'subject'])
    // The last one cannot be taken off
    app().removePerson('subject')
    app().select({ kind: 'subject' })
    app().removeSelected()
    expect(app().scene.subject).toEqual(stays)
  })
})

describe('boards for two people', () => {
  const two = () => {
    app().load(buildRecipe('rembrandt'))
    app().addPerson()
  }
  const last = () => app().scene.panels[app().scene.panels.length - 1]
  it('looks after both, or after the other one when it is mirrored', () => {
    two()
    app().addPanel('round-white')
    expect(last()).toMatchObject({ aim: 'light', onto: 'both' })
    app().duplicate()
    expect(last().onto).toBe('both')
    app().edit((s) => ({ ...s, panels: s.panels.map((p) => ({ ...p, onto: 'second' as const })) }))
    app().duplicate()
    expect(last().onto).toBe('subject')
  })
  it('follows the face of whoever stays', () => {
    two()
    app().addPanel('round-white')
    app().removePerson('subject')
    expect('onto' in last()).toBe(false)
    expect(isScene(JSON.parse(JSON.stringify(app().scene)))).toBe(true)
  })
  it('is never put where somebody stands, even when there is nothing for it to do', () => {
    two()
    app().edit((s) => ({ ...s, subject: { ...s.subject, x: -0.75 }, second: { ...s.second!, x: 0.75, z: 0 }, lights: s.lights.map((l) => ({ ...l, on: false })) }))
    for (const kind of ['flag', 'round-silver', 'vflat-black', 'vflat-white']) {
      app().addPanel(kind)
      const p = last()
      for (const s of [app().scene.subject, app().scene.second!]) expect(Math.hypot(p.x - s.x, p.z - s.z), kind).toBeGreaterThan(0.7)
    }
  })
})

describe('reflectors and flags', () => {
  const does = () => {
    const { scene, plan } = app()
    const ambient = scene.where === 'outdoor' ? outdoorLight(plan, scene.camera).ambient : null
    const p = scene.panels[scene.panels.length - 1]
    return mainChange(p, changes(scene, ambient, scene.lights.map((l) => buildEmitter(l, scene, scene.camera))).get(p.id))
  }
  beforeEach(() => app().load(buildRecipe('rembrandt')))

  it.each([['round-silver', 'shadow', 1], ['vflat-white', 'shadow', 1], ['flag', 'backdrop', -1], ['vflat-black', 'backdrop', -1]])('a new %s does something straight away', (kind, part, way) => {
    app().addPanel(kind)
    expect(app().selected).toEqual({ kind: 'panel', id: app().scene.panels[0].id })
    expect(does()?.part).toBe(part)
    expect(does()!.stops * way).toBeGreaterThan(0.8)
    app().undo()
    expect(app().scene.panels).toEqual([])
  })
  it('works outdoors with no lights, too', () => {
    app().setPlan({ ...plan, sky: 'clear', date: '2027-06-22', minutes: 1080, heading: 275 } as never)
    app().edit((s) => ({ ...s, where: 'outdoor', lights: [] }))
    app().addPanel('round-white')
    expect(does()!.stops).toBeGreaterThan(0.8)
  })
  it('opens sets from before boards could follow the light or be switched off, just as they were', () => {
    const old = { ...buildRecipe('rembrandt'), panels: [panelAround('round-silver', 62, 0.8, 1.35), panelAround('flag', 86, 0.8, 1.35)] }
    for (const p of old.panels) expect(Object.keys(p)).not.toContain('aim')
    const file = JSON.parse(JSON.stringify(old))
    expect(isScene(file)).toBe(true)
    expect(readSet(file).boards).toEqual(old.panels)
    expect(readSet(file).panels).toHaveLength(2)
  })
})

describe('camera focus and optics compatibility', () => {
  const old = JSON.parse(JSON.stringify(buildRecipe('rembrandt')))

  it('opens legacy sets with no focus or blade fields and focuses on the face', () => {
    expect('focus' in old.camera).toBe(false)
    expect('focusDistance' in old.camera).toBe(false)
    expect('blades' in old.camera).toBe(false)
    expect(isScene(old)).toBe(true)
    expect(focusDistanceOf(old)).toBeGreaterThan(0.5)
  })

  it('accepts valid focus modes and blade counts', () => {
    for (const camera of [
      { ...old.camera, focus: 'subject' },
      { ...old.camera, focus: 'second' },
      { ...old.camera, focus: 'both' },
      { ...old.camera, focus: 'manual', focusDistance: 2.1 },
      { ...old.camera, blades: 0 },
      { ...old.camera, blades: 5 },
      { ...old.camera, blades: 9 },
      { ...old.camera, blades: 11 },
      { ...old.camera, blades: 15 },
    ]) expect(isScene({ ...old, camera })).toBe(true)
  })

  it('rejects damaged camera focus, distance, blade, or lens values', () => {
    for (const bad of [
      { ...old.camera, focus: 'bogus' },
      { ...old.camera, focus: 'manual' },
      { ...old.camera, focus: 'manual', focusDistance: 0 },
      { ...old.camera, focus: 'manual', focusDistance: -1.5 },
      { ...old.camera, focus: 'manual', focusDistance: Number.NaN },
      { ...old.camera, focusDistance: -2 },
      { ...old.camera, blades: 3 },
      { ...old.camera, blades: 4 },
      { ...old.camera, blades: 16 },
      { ...old.camera, blades: 6.5 },
      { ...old.camera, blades: -7 },
      { ...old.camera, aperture: 0 },
      { ...old.camera, focal: -50 },
      { ...old.camera, sensor: 0 },
    ]) expect(isScene({ ...old, camera: bad })).toBe(false)
  })

  it('clears person-targeted focus when a second person leaves, while keeping manual focus', () => {
    const pair = withSecond(old, personBeside(old))
    for (const focus of ['subject', 'second', 'both'] as const) {
      const back = without({ ...pair, camera: { ...pair.camera, focus } }, 'second')
      expect('focus' in back.camera).toBe(false)
      expect(isScene(JSON.parse(JSON.stringify(back)))).toBe(true)
    }
    const manual = without({ ...pair, camera: { ...pair.camera, focus: 'manual', focusDistance: 2.35 } }, 'second')
    expect(manual.camera.focus).toBe('manual')
    expect(manual.camera.focusDistance).toBe(2.35)
    expect(isScene(JSON.parse(JSON.stringify(manual)))).toBe(true)
  })
})
