import Pbf from 'pbf'
import { InstancedMesh } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changes, standNew } from '../engine/boards.ts'
import { buildEmitter } from '../engine/emitter.ts'
import { brighter, metered, readSet } from '../engine/meter.ts'
import { OPEN, type OutdoorPlan, WALL, outdoorLight } from '../engine/outdoors.ts'
import { PANEL_KINDS, buildRecipe, panelAround, personBeside } from '../engine/presets.ts'
import { formatShutter } from '../engine/photometry.ts'
import { withSecond } from '../engine/scene.ts'
import { useApp } from '../state.ts'
import { metreAt, toMercator } from './buildings.ts'
import { counted } from './counted.ts'
import { PlainCity } from './plain.ts'
import { type Round, dayLine, naturalNow, outdoorsWith, shadeFrom, survey, useSpot } from './spot.ts'
import type { Stand } from './trees.ts'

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

/** A skyline that stands this high between two bearings. */
const wall = (high: number, from = 0, to = 360) => Float32Array.from({ length: 720 }, (_, i) => (i / 2 >= from && i / 2 <= to ? high : 0))
const oneTree = (drops: boolean): Stand => ({ crowns: [{ e: 0, n: -12, z: 6, reach: 4, half: 5, drops }], woods: [], canopy: () => 0, drops: true })
const round = (r: Partial<Round>): Round => ({ line: wall(0), ridge: null, stand: null, ...r })

describe('what the sun is behind', () => {
  const sun = { azimuth: 180, altitude: 20 }
  it('is nothing in the open, and at night', () => {
    expect(shadeFrom(round({}), sun, true)).toEqual(OPEN)
    expect(shadeFrom(round({ line: wall(60) }), { azimuth: 180, altitude: -5 }, true)).toEqual(OPEN)
  })
  it('is a building before it is a hill, and a hill before it is a tree', () => {
    const stand = oneTree(true)
    expect(shadeFrom(round({ line: wall(30), ridge: wall(30), stand }), sun, true)).toEqual(WALL)
    expect(shadeFrom(round({ ridge: wall(30), stand }), sun, true)).toMatchObject({ by: 'hill', sun: 0 })
    expect(shadeFrom(round({ ridge: wall(10), stand }), sun, true)).toMatchObject({ by: 'tree' })
  })
  it('leaves nearly the whole sky over a hill, and less of it under walls and trees', () => {
    const hill = shadeFrom(round({ ridge: wall(30, 150, 210) }), sun, true)
    expect(hill.sky).toBeCloseTo(1 - (0.25 * 121) / 720, 2)
    expect(shadeFrom(round({ stand: oneTree(false) }), sun, true).sky).toBeCloseTo(0.61, 2)
    expect(shadeFrom(round({ stand: oneTree(true) }), sun, true).sky).toBeCloseTo(0.78, 2)
  })
  it('gives the meter and the words the same story', () => {
    const at = (mapShade: OutdoorPlan['mapShade']) => outdoorLight(plan({ minutes: 720, shade: 'auto', mapShade }), buildRecipe('rembrandt').camera)
    const open = at(null)
    const bare = at(shadeFrom(round({ stand: oneTree(true) }), sun, true))
    expect(bare.ambient.sun / open.ambient.sun).toBeCloseTo(0.45)
    expect(bare.shaded).toBe(false)
    expect(bare.words.name).toBe('Sun through trees')
    expect(at(shadeFrom(round({ stand: oneTree(true) }), sun, false))).toMatchObject({ shaded: true, words: { detail: expect.stringContaining('behind trees') } })
    expect(at(shadeFrom(round({ ridge: wall(40) }), sun, true)).words.detail).toContain('behind a hill')
    expect(at(WALL)).toMatchObject({ ambient: { sun: 0, sky: open.ambient.sky * 0.6 }, words: { detail: expect.stringContaining('behind a building') } })
    // Exposed for less light than in the open, and for more than in shade
    const light = (mapShade: OutdoorPlan['mapShade']) => naturalNow(buildRecipe('rembrandt'), plan({ minutes: 720, shade: 'auto', mapShade })).outdoors!.ambient.sun
    expect(light(WALL)).toBe(0)
  })
})

describe('a board under trees', () => {
  const s = { ...buildRecipe('rembrandt'), where: 'outdoor' as const, lights: [], panels: [] }
  /** December noon, with the sun on one side of the face and this much of it coming through. */
  const under = (sun: number) => outdoorLight(plan({ minutes: 720, shade: 'auto', mapShade: sun < 1 ? { by: 'tree', sun, sky: 0.6 + 0.4 * sun } : OPEN }), s.camera).ambient
  it.each(['round-white', 'round-silver', 'flag'])('%s still works, and does less the thicker they are', (kind) => {
    const b = standNew(panelAround(kind, 60, 0.8, 1.35), s, under(1), [])
    const most = (sun: number) => Math.max(...changes({ ...s, panels: [b] }, under(sun), []).get(b.id)!.map((c) => (b.surface === 'black' ? -c.stops : c.stops)))
    const [open, bare, leaves] = [1, 0.45, 0.03].map(most)
    expect(open).toBeGreaterThan(bare)
    expect(bare).toBeGreaterThan(leaves + 0.3)
    expect(leaves).toBeGreaterThan(0.1)
  })
})

describe('the sun through a day', () => {
  const place = { lat: 51.5072, lon: -0.0765, zone: 'Europe/London' }
  const minutes = (r: Partial<Round>, date = '2026-12-22') => dayLine({ ...place, date }, round(r))
  const long = (spans: [number, number][]) => spans.reduce((t, [a, b]) => t + b - a, 0)
  it('is the same as before where the land is level and nothing grows', () => {
    const roofs = wall(20, 150, 200)
    const before = dayLine({ ...place, date: '2026-12-22' }, { line: roofs, ridge: null, stand: null })
    const level = minutes({ line: roofs, ridge: wall(0), stand: { crowns: [], woods: [], canopy: () => 13.4, drops: true } })
    expect(level.lit).toEqual(before.lit)
    // Times from the app as it was when it knew only buildings
    expect(before.lit).toEqual([[490, 585], [810, 950]])
    expect(level.thin).toEqual([])
  })
  it('ends early behind a hill to the west', () => {
    const open = minutes({}).lit
    const valley = minutes({ ridge: wall(8, 200, 300) }).lit
    expect(valley).toHaveLength(1)
    expect(valley[0][0]).toBe(open[0][0])
    expect(valley[0][1]).toBeLessThan(open[0][1] - 45)
  })
  it('comes through a bare tree in winter and goes behind it in summer', () => {
    const winter = minutes({ stand: oneTree(true) })
    expect(winter.bare).toBe(true)
    expect(long(winter.thin)).toBeGreaterThan(90)
    // A tree this close reaches up to a summer sun if it is tall
    const tall: Stand = { ...oneTree(true), crowns: [{ e: 0, n: -9, z: 14, reach: 5, half: 9, drops: true }] }
    const summer = minutes({ stand: tall }, '2027-06-21')
    expect(summer.thin).toEqual([])
    expect(long(summer.lit)).toBeLessThan(long(minutes({}, '2027-06-21').lit) - 60)
  })
  it('stays behind an evergreen all year', () => expect(minutes({ stand: oneTree(false) }).thin).toEqual([]))
})

describe('loading what stands round the pin', () => {
  const at = { lat: 51.5, lon: -0.1 }
  const page = (text: string, status = 200) => new Response(text, { status })
  /** The outside world: whatever is given for the land, the trees and each map tile, which holds nothing if not given. */
  const world = (land: () => Response, trees: () => Response, tile = () => page('', 404)) => {
    const asked: string[] = []
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('fetch', async (u: string) => {
      asked.push(u)
      if (u.endsWith('/planet')) return page(JSON.stringify({ tiles: ['https://tiles.openfreemap.org/{z}/{x}/{y}.pbf'] }))
      return u.includes('openfreemap') ? tile() : u.includes('mapterhorn') ? land() : trees()
    })
    return asked
  }
  afterEach(() => vi.unstubAllGlobals())

  const level = () => page('', 404)
  /** A map tile that is all wood from 30 m south of any pin at this latitude. */
  const wood = () => {
    const across = 4096 * 2 ** 14
    const from = Math.round(((toMercator(0, at.lat)[1] + 30 * metreAt(at.lat)) * across) % 4096)
    const step = (n: number) => (n << 1) ^ (n >> 31)
    const tile = new Pbf()
    tile.writeMessage(3, (_, layer) => {
      layer.writeVarintField(15, 2)
      layer.writeStringField(1, 'landcover')
      layer.writeMessage(2, (_, area) => {
        area.writePackedVarint(2, [0, 0])
        area.writeVarintField(3, 3)
        area.writePackedVarint(4, [9, step(0), step(from), 26, step(4096), 0, 0, step(4096 - from), step(-4096), 0, 15])
      }, null)
      layer.writeStringField(3, 'class')
      layer.writeMessage(4, (_, value) => value.writeStringField(1, 'wood'), null)
      layer.writeVarintField(5, 4096)
    }, null)
    return new Response(new Uint8Array(tile.finish()))
  }
  /** Two trees to the south, with the noon sun of December behind both: one 11 m off, and a taller one 44 m off, in that wood. */
  const two = (lon: number) => () => page(JSON.stringify({ result: [{ trees: [[lon, 51.4999, {}], [lon, 51.4996, { h: '20' }]] }] }))

  it('keeps the answer from the buildings when the hills and trees do not come, and then tries only those again', async () => {
    // One kind of server trouble is a page of apology with a cheerful 200
    world(() => page('', 503), () => page('<html>busy</html>'))
    useApp.getState().setPlan({ ...at, zone: 'Europe/London', date: '2026-12-22', minutes: 720 })
    const { stamps } = useApp.getState()
    await survey(at)
    expect(useSpot.getState()).toMatchObject({ state: 'ready', hills: 'failed', trees: 'failed' })
    expect(useApp.getState().plan.mapShade).toEqual(OPEN)

    const asked = world(() => page('', 404), () => page(JSON.stringify({ result: [{ trees: [[-0.1, 51.4999, {}]] }] })))
    await survey(at)
    expect(useSpot.getState()).toMatchObject({ state: 'ready', hills: 'ready', trees: 'ready' })
    expect(asked.some((u) => u.includes('openfreemap'))).toBe(false)
    // 11 m to the south, with the December sun behind it
    expect(useApp.getState().plan.mapShade).toMatchObject({ by: 'tree', sun: 0.45 })
    // They changed nothing meanwhile, so nothing is dated and nothing goes to their other devices
    expect(useApp.getState().stamps).toBe(stamps)
  })
  it('counts a tree in a wood once, though the wood only comes after “Try again”', async () => {
    const pin = { ...at, lon: -0.2 }
    const now = () => ({ singles: useSpot.getState().singles, shade: useApp.getState().plan.mapShade, words: counted(useSpot.getState(), pin.lat) })
    // With no map there is no wood to go by, so both trees count by themselves
    world(level, two(pin.lon), () => page('', 503))
    useApp.getState().setPlan({ ...pin, zone: 'Europe/London', date: '2026-12-22', minutes: 720 })
    await survey(pin)
    expect(useSpot.getState()).toMatchObject({ state: 'failed', trees: 'ready' })
    expect(now().singles).toHaveLength(2)

    const asked = world(level, two(pin.lon), wood)
    await survey(pin)
    const late = now()
    expect(useSpot.getState()).toMatchObject({ state: 'ready', trees: 'ready' })
    expect(asked.some((u) => u.includes('postpass'))).toBe(false)

    // Away and back, everything comes at once, and the wood is there before the trees
    await survey(at)
    await survey(pin)
    expect(late).toEqual(now())
    // Only the near tree is left. It lets 45% through, and 20 m of bare wood lets two thirds of that through
    expect(late.singles.map((t) => t.top)).toEqual([10])
    expect(late.shade).toMatchObject({ by: 'tree', sun: expect.closeTo(0.3, 2) })
    expect(late.words.notes.join(' ')).toContain('1 tree within 350 m and woods within 600 m.')
  })
  it('takes that tree out of the 3D place as well', async () => {
    const pin = { ...at, lon: -0.3 }
    world(level, two(pin.lon), () => page('', 503))
    await survey(pin)
    // The map is back when they open the 3D place, but nobody has pressed “Try again” beside the times yet
    world(level, two(pin.lon), wood)
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) })
    const city = new PlainCity()
    let drawn = 0
    city.changed = () => { drawn++ }
    // Every tree has a trunk, and all the trunks are one mesh
    const trees = () => Math.max(...city.group.children.map((o) => (o instanceof InstancedMesh ? o.count : 0)))
    city.goTo(pin.lat, pin.lon)
    await vi.waitFor(() => expect(drawn).toBe(1))
    const before = trees()
    await survey(pin)
    expect(trees()).toBe(before - 1)
    expect(drawn).toBe(2)
    city.dispose()
  })
  it('does not send the pin itself to the tree server', async () => {
    const asked = world(() => page('', 404), () => page(JSON.stringify({ result: [{ trees: null }] })))
    await survey({ lat: 48.123456, lon: 11.654321 })
    const sent = decodeURIComponent(asked.find((u) => u.includes('postpass'))!)
    expect(sent).not.toContain('48.1234')
    expect(sent).not.toContain('11.6543')
    // Close by, the same answer does
    await survey({ lat: 48.12346, lon: 11.65433 })
    expect(asked.filter((u) => u.includes('postpass'))).toHaveLength(1)
  })
})
