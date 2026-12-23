import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { changes, mainChange } from './engine/boards.ts'
import { buildEmitter } from './engine/emitter.ts'
import { readSet } from './engine/meter.ts'
import { outdoorLight } from './engine/outdoors.ts'
import { buildRecipe, panelAround } from './engine/presets.ts'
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

describe('reflectors and flags', () => {
  const app = useApp.getState
  const does = () => {
    const { scene, plan } = app()
    const ambient = scene.where === 'outdoor' ? outdoorLight(plan, scene.camera).ambient : null
    const p = scene.panels[scene.panels.length - 1]
    return mainChange(p, changes(scene, ambient, scene.lights.map((l) => buildEmitter(l, scene.subject, scene.camera))).get(p.id))
  }
  // Keeping sets is the browser's job, so it does nothing here
  beforeAll(() => void vi.stubGlobal('window', { setTimeout: () => 0 }))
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
