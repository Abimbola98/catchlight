import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CITIES, isScene, reopen, useApp } from './state.ts'
import { buildRecipe, personBeside } from './engine/presets.ts'
import { FRAMINGS, frameSubject, middle, withSecond, without } from './engine/scene.ts'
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
  const app = () => useApp.getState()
  // Nothing to write to here
  beforeAll(() => { vi.stubGlobal('window', { setTimeout: () => 0 }) })
  afterAll(() => { vi.unstubAllGlobals() })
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
