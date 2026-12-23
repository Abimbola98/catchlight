import { describe, expect, it } from 'vitest'
import { type Change, type Part, changes, jobsFor, mainChange, placeFor, standNew } from './boards.ts'
import { buildEmitter } from './emitter.ts'
import { type Ambient, headPoint, panelCard, readSet } from './meter.ts'
import { PANEL_KINDS, RECIPES, buildRecipe, panelAround } from './presets.ts'
import { type PanelItem, type SetScene, bouncePose, cameraFrame, frameTangents } from './scene.ts'
import { type Vec3, add, direction, dot, scale, sub } from './vec.ts'

const lit = (s: SetScene) => s.lights.map((l) => buildEmitter(l, s.subject, s.camera))
const put = (s: SetScene, kind: string, ambient: Ambient | null = null) => standNew(panelAround(kind, 70, 1), s, ambient, lit(s))
const does = (s: SetScene, p: PanelItem, ambient: Ambient | null = null) => changes({ ...s, panels: [...s.panels, p] }, ambient, lit(s)).get(p.id)!
const by = (list: Change[], part: Part) => list.find((c) => c.part === part)?.stops ?? 0
const REFLECTORS = PANEL_KINDS.filter((k) => k.surface !== 'black').map((k) => k.kind)
const FLAGS = PANEL_KINDS.filter((k) => k.surface === 'black').map((k) => k.kind)

/** Is any of the board, or of the stand under it, in the picture? */
function inPicture(s: SetScene, p: PanelItem): boolean {
  const { pos, fwd, right, up } = cameraFrame(s.camera, s.subject)
  const [tx, ty] = frameTangents(s.camera)
  const c = panelCard(p)
  const points: Vec3[] = []
  for (let u = -1; u <= 1; u += 0.1) {
    for (let v = -1; v <= 1; v += 0.1) if (!c.round || u * u + v * v <= 1) points.push(add(add(c.pos, scale(c.right, u * c.hw)), scale(c.up, v * c.hh)))
  }
  for (let y = 0; y < p.height; y += 0.05) points.push([p.x, y, p.z])
  return points.some((q) => {
    const d = sub(q, pos)
    const z = dot(d, fwd)
    return z > 0.05 && Math.abs(dot(d, right)) < z * tx && Math.abs(dot(d, up)) < z * ty
  })
}

describe('adding a reflector or flag', () => {
  it.each(REFLECTORS)('%s opens the shadow side by a good half stop or more, in every one-sided set without a reflector', (kind) => {
    for (const id of ['rembrandt', 'split', 'both-heads', 'hard']) {
      const s = buildRecipe(id)
      const p = put(s, kind)
      const list = does(s, p)
      expect(by(list, 'shadow'), `${id} shadow side`).toBeGreaterThan(0.6)
      expect(mainChange(p, list)?.part, id).toBe('shadow')
    }
  })
  it.each(FLAGS)('%s moves the backdrop reading by about what its label says', (kind) => {
    for (const id of ['loop', 'both-heads', 'window']) {
      const s = buildRecipe(id)
      const p = placeFor('backdrop', panelAround(kind, 70, 1), s, null, lit(s))!
      const says = by(does(s, p), 'backdrop')
      expect(says, id).toBeLessThan(-1)
      // The label claims a little less near black, where a change hardly shows
      const moved = Math.log2(readSet({ ...s, panels: [...s.panels, p] }).background! / readSet(s).background!)
      expect(Math.abs(moved - says), id).toBeLessThan(0.5)
    }
  })
  it.each(FLAGS)('%s darkens something in every set with one main light, and leaves the lit side alone', (kind) => {
    for (const id of ['rembrandt', 'loop', 'split', 'short', 'window', 'both-heads', 'hard']) {
      const s = buildRecipe(id)
      const list = does(s, put(s, kind))
      expect(Math.min(...list.map((c) => c.stops)), `${id} darkest`).toBeLessThan(-0.35)
      expect(by(list, 'lit'), `${id} lit side`).toBeGreaterThan(-0.12)
    }
  })
  it('stays out of the picture, in every set', () => {
    for (const { id } of RECIPES) for (const { kind } of PANEL_KINDS) {
      const s = buildRecipe(id)
      const p = put(s, kind)
      // Where nothing helps it goes to one side, which is allowed to show
      if (mainChange(p, does(s, p))) expect(inPicture(s, p), `${kind} in ${id}`).toBe(false)
    }
  })
  it('never makes the face darker with a reflector', () => {
    for (const { id } of RECIPES) for (const kind of REFLECTORS) {
      const s = buildRecipe(id)
      for (const c of does(s, put(s, kind))) if (c.part !== 'backdrop') expect(c.stops, `${kind} in ${id}, ${c.part}`).toBeGreaterThan(-0.1)
    }
  })
  it('is quick enough not to be noticed', () => {
    const s = buildRecipe('rembrandt')
    for (const { kind } of PANEL_KINDS) put(s, kind)
    const t = performance.now()
    for (const { kind } of PANEL_KINDS) put(s, kind)
    expect((performance.now() - t) / PANEL_KINDS.length).toBeLessThan(150)
  })
  it('copes with nothing switched on, and with nobody near', () => {
    const s = buildRecipe('rembrandt')
    const dark = { ...s, lights: s.lights.map((l) => ({ ...l, on: false })) }
    for (const { kind } of PANEL_KINDS) {
      const p = put(dark, kind)
      expect(mainChange(p, does(dark, p))).toBeNull()
      expect(Number.isFinite(p.x + p.z + p.yaw + p.pitch + p.height)).toBe(true)
    }
    expect(put({ ...s, lights: [] }, 'round-silver').aim).toBe('light')
  })
})

describe('what a board changes', () => {
  const s = buildRecipe('rembrandt')
  it('is nothing for a flag that is in nobody\'s way', () => {
    // Where the app used to put new flags: on the dark side, between nothing and nothing
    const p = panelAround('flag', 86, 2.6, 0.5)
    expect(mainChange(p, does(s, p))).toBeNull()
  })
  it('is nothing for a board that is switched off', () => {
    const p = { ...put(s, 'round-silver'), on: false }
    expect(changes({ ...s, panels: [p] }, null, lit(s)).has(p.id)).toBe(false)
  })
  it('gives each board its own share', () => {
    const a = put(s, 'round-white')
    const one = { ...s, panels: [a] }
    const b = put(one, 'flag')
    const both = changes({ ...one, panels: [a, b] }, null, lit(s))
    expect(mainChange(a, both.get(a.id))?.part).toBe('shadow')
    expect(mainChange(b, both.get(b.id))?.part).toBe('backdrop')
  })
  it('puts first what the board is for', () => {
    const list = (o: Partial<Record<Part, number>>): Change[] => Object.entries(o).map(([part, stops]) => ({ part: part as Part, stops }))
    const white = panelAround('round-white', 60, 1)
    const flag = panelAround('flag', 60, 1)
    expect(mainChange(white, list({ shadow: 1, chin: 1.3, backdrop: -2 }))?.part).toBe('shadow')
    expect(mainChange(white, list({ shadow: 0.1, chin: 0.9 }))?.part).toBe('chin')
    expect(mainChange(flag, list({ lit: -0.1, backdrop: -1.8 }))?.part).toBe('backdrop')
    expect(mainChange(flag, list({ lit: 0.04, backdrop: -0.05 }))).toBeNull()
  })
})

describe('moving a black board to a job', () => {
  it('darkens what was asked for', () => {
    const s = buildRecipe('hard')
    for (const job of ['backdrop', 'clothes'] as const) {
      const p = placeFor(job, panelAround('flag', 60, 1), s, null, lit(s))
      expect(p, job).not.toBeNull()
      expect(by(does(s, p!), job), job).toBeLessThan(-0.5)
    }
  })
  it('deepens shadows in a small white room, and says so when there is no stray light to stop', () => {
    const wide = buildRecipe('hard')
    const small: SetScene = { ...wide, room: { ...wide.room, on: true, w: 4, d: 5, h: 2.6, color: '#ffffff' } }
    const v = panelAround('vflat-black', 60, 1)
    expect(by(does(small, placeFor('shadow', v, small, null, lit(small))!), 'shadow')).toBeLessThan(-0.4)
    expect(placeFor('shadow', { ...v, on: false }, small, null, lit(small))).toMatchObject({ on: true })
    expect(placeFor('shadow', v, wide, null, lit(wide))).toBeNull()
  })
  it('finds a second reflector something to add, once the first has the best place', () => {
    for (const id of ['rembrandt', 'hard']) {
      const s = buildRecipe(id)
      const one = { ...s, panels: [put(s, 'round-white')] }
      const two = put(one, 'round-silver')
      expect(mainChange(two, does(one, two))!.stops, id).toBeGreaterThan(0.3)
    }
  })
  it('does not count the board itself when it is moved again', () => {
    const s = buildRecipe('rembrandt')
    const p = put(s, 'flag')
    const again = placeFor('backdrop', p, { ...s, panels: [p] }, null, lit(s))
    expect(again).toMatchObject({ x: p.x, z: p.z, height: p.height })
  })
  it('offers jobs that make sense where they are', () => {
    const s = buildRecipe('rembrandt')
    expect(jobsFor(s, null)).toEqual(['backdrop', 'clothes', 'shadow'])
    expect(jobsFor({ ...s, backdrop: { ...s.backdrop, on: false } }, null)).toEqual(['clothes', 'shadow'])
    expect(jobsFor({ ...s, where: 'outdoor' }, { sunDir: [0, 1, 0], sun: 100, sky: 20 })).toEqual(['face', 'clothes', 'shadow'])
    expect(jobsFor({ ...s, where: 'outdoor' }, { sunDir: [0, 1, 0], sun: 0, sky: 20 })).toEqual(['clothes', 'shadow'])
  })
})

describe('outdoors', () => {
  const base = buildRecipe('rembrandt')
  const outside: SetScene = { ...base, where: 'outdoor', lights: [] }
  const day = (yaw: number, up: number): Ambient => ({ sunDir: direction(yaw, up), sun: 160, sky: 22 })
  it.each(REFLECTORS)('%s catches the sun from behind and throws it on the face', (kind) => {
    const sun = day(-178, 28)
    const p = put(outside, kind, sun)
    expect(by(does(outside, p, sun), 'face')).toBeGreaterThan(0.8)
  })
  it('a flag takes the sun off the face', () => {
    const sun = day(40, 35)
    const p = placeFor('face', panelAround('flag', 60, 1), outside, sun, [])!
    expect(by(does(outside, p, sun), 'lit')).toBeLessThan(-2)
    expect(readSet({ ...outside, panels: [p] }, sun).sun).toBe(0)
  })
  it('has something for a reflector to do under a grey sky', () => {
    const grey: Ambient = { sunDir: direction(-150, 28), sun: 0, sky: 21 }
    const p = put(outside, 'round-white', grey)
    expect(by(does(outside, p, grey), 'chin')).toBeGreaterThan(0.3)
  })
})

describe('a board that follows the light', () => {
  const s = buildRecipe('hard')
  const board = { ...panelAround('round-silver', 60, 0.9, 1.4), aim: 'light' as const }
  const shown = (scene: SetScene) => readSet(scene).boards[0]
  it('turns when the light moves', () => {
    const before = shown({ ...s, panels: [board] })
    const after = shown({ ...s, panels: [board], lights: s.lights.map((l) => ({ ...l, x: -2.8, z: -0.5 })) })
    expect(before).toMatchObject(bouncePose([board.x, board.height, board.z], [s.lights[0].x, s.lights[0].height, s.lights[0].z], headPoint(s.subject)))
    expect(Math.abs(after.yaw - before.yaw)).toBeGreaterThan(15)
  })
  it('stays put when its aim is fixed, when it is black, and when the lights are off', () => {
    for (const p of [{ ...board, aim: 'free' as const }, { ...board, aim: undefined }, { ...board, surface: 'black' as const }]) expect(shown({ ...s, panels: [p] })).toBe(p)
    expect(shown({ ...s, panels: [board], lights: s.lights.map((l) => ({ ...l, on: false })) })).toBe(board)
  })
  it('keeps a V-flat upright', () => {
    expect(shown({ ...s, panels: [{ ...panelAround('vflat-white', 60, 1.1), aim: 'light', pitch: 20 }] }).pitch).toBe(0)
  })
})
