import { describe, expect, it } from 'vitest'
import { type Change, type Part, changes, jobsFor, mainChange, partName, partPlace, placeFor, standNew } from './boards.ts'
import { buildEmitter } from './emitter.ts'
import { type Ambient, glance, panelCard, readSet } from './meter.ts'
import { PANEL_KINDS, RECIPES, buildRecipe, lightAround, panelAround, personBeside } from './presets.ts'
import { type PanelItem, type SetScene, type Subject, type Who, WHO, aimPoint, bouncePose, cameraFrame, frameSubject, frameTangents, headPoint, middle, people, withSecond } from './scene.ts'
import { type Vec3, add, direction, dot, scale, sub } from './vec.ts'

const lit = (s: SetScene) => s.lights.map((l) => buildEmitter(l, s, s.camera))
const put = (s: SetScene, kind: string, ambient: Ambient | null = null) => standNew(panelAround(kind, 70, 1), s, ambient, lit(s))
const does = (s: SetScene, p: PanelItem, ambient: Ambient | null = null) => changes({ ...s, panels: [...s.panels, p] }, ambient, lit(s)).get(p.id)!
const by = (list: Change[], part: Part) => list.find((c) => c.part === part)?.stops ?? 0
const REFLECTORS = PANEL_KINDS.filter((k) => k.surface !== 'black').map((k) => k.kind)
const FLAGS = PANEL_KINDS.filter((k) => k.surface === 'black').map((k) => k.kind)

/** Is any of the board, or of the stand under it, in the picture? */
function inPicture(s: SetScene, p: PanelItem): boolean {
  const { pos, fwd, right, up } = cameraFrame(s.camera, middle(s))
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

describe('with two people', () => {
  /** A starting set with a second person beside the first, or with both moved. */
  const pair = (id: string, a?: Partial<Subject>, b?: Partial<Subject>): SetScene => {
    const one = { ...buildRecipe(id), panels: [] }
    const two = withSecond(one, personBeside(one))
    if (!a && !b) return two
    const moved = { ...two, subject: { ...two.subject, ...a }, second: { ...two.second!, ...b } }
    return { ...moved, camera: frameSubject(moved.camera, moved, 'chest') }
  }
  const POSES: [string, Partial<Subject>?, Partial<Subject>?][] = [
    ['side by side'], ['apart', { x: -0.75 }, { x: 0.75, z: 0 }], ['face to face', { x: -0.3, yaw: 60 }, { x: 0.3, z: 0, yaw: -60 }], ['one behind', { x: 0 }, { x: 0.35, z: -0.6 }],
  ]
  /** The most it opens the dark side of this face, or the shadow under the chin. */
  const helps = (list: Change[], who: Who) => Math.max(...list.filter((c) => c.who === who && c.part !== 'lit' && c.part !== 'clothes').map((c) => c.stops))
  /** Metres on the floor from someone to the nearest part of a board below the top of their head. */
  const clear = (p: PanelItem, q: Subject) => {
    const c = panelCard(p)
    let least = Infinity
    for (let u = -1; u <= 1; u += 0.1) {
      for (let v = -1; v <= 1; v += 0.1) {
        const [x, y, z] = add(add(c.pos, scale(c.right, u * c.hw)), scale(c.up, v * c.hh))
        if ((!c.round || u * u + v * v <= 1) && y < q.tall) least = Math.min(least, Math.hypot(x - q.x, z - q.z))
      }
    }
    return least
  }

  it.each(REFLECTORS)('a new %s looks after both faces when one place does that', (kind) => {
    for (const id of ['rembrandt', 'split', 'window']) {
      const s = pair(id)
      const p = put(s, kind)
      expect(p, id).toMatchObject({ aim: 'light', onto: 'both' })
      const list = does(s, p)
      for (const who of WHO) expect(helps(list, who), `${id}, ${who}`).toBeGreaterThan(0.3)
      // And it is not much worse for either than a place found for them alone
      for (const who of WHO) expect(helps(list, who), `${id}, ${who}`).toBeGreaterThan(0.6 * helps(does(s, placeFor('fill', panelAround(kind, 70, 1), s, null, lit(s), who)!), who))
    }
  })
  it('looks after the one it helps more when no place does both', () => {
    // One light between them, so each has the dark side on the outside
    const s = pair('hard', { x: -0.75 }, { x: 0.75, z: 0 })
    const between = { ...s, lights: [lightAround('ad200proii', 'octa-85', 10, 1.4, 2, { aim: 'both' })] }
    const p = put(between, 'round-white')
    const other = WHO.find((who) => who !== p.onto)!
    expect(p.onto).not.toBe('both')
    expect(helps(does(between, p), p.onto as Who)).toBeGreaterThan(0.3)
    expect(helps(does(between, p), other)).toBeLessThan(0.3)
  })
  it.each(POSES)('never stands in anybody, in the picture or in the light of a face: %s', (_, a, b) => {
    for (const id of ['rembrandt', 'split', 'window', 'double-rim']) for (const kind of ['vflat-white', 'vflat-black', 'round-silver', 'flag']) {
      const s = pair(id, a, b)
      const start = panelAround(kind, 70, 1)
      const p = standNew(start, s, null, lit(s))
      // Where nothing helps it goes to one side, which is allowed to show
      if (p.x === start.x && p.z === start.z) continue
      const list = does(s, p)
      const what = `${kind} in ${id}`
      expect(inPicture(s, p), what).toBe(false)
      for (const q of people(s)) expect(clear(p, q), what).toBeGreaterThan(0.2)
      for (const c of list) if (c.part === 'lit' || (p.surface !== 'black' && c.part !== 'backdrop')) expect(c.stops, `${what}, ${partName(c)}`).toBeGreaterThan(-0.13)
    }
  })
  it('gives each of them their own changes, and says whose they are', () => {
    const s = pair('rembrandt')
    const list = does(s, put(s, 'round-white'))
    expect(list.filter((c) => c.part === 'shadow').map((c) => c.who)).toEqual(WHO)
    expect(list.filter((c) => !c.who).map((c) => c.part)).toEqual(['backdrop'])
    expect(partPlace({ part: 'shadow', who: 'second' })).toBe('on Person 2’s shadow side')
    expect(partPlace({ part: 'chin', who: 'subject' })).toBe('under Person 1’s chin')
    // One person needs no name
    const alone = buildRecipe('rembrandt')
    expect(does(alone, put(alone, 'round-white')).every((c) => !('who' in c))).toBe(true)
    expect(partPlace({ part: 'shadow' })).toBe('on the shadow side')
    expect(partPlace({ part: 'chin' })).toBe('under the chin')
  })
  it('says so first when a reflector stands in the light of the other one', () => {
    const s = pair('rembrandt')
    const p = put(s, 'round-silver')
    expect(mainChange(p, does(s, p))!.stops).toBeGreaterThan(1)
    // Person 2 steps behind it, where the light no longer gets to them
    const behind = { ...s, second: { ...s.second!, x: 1.3, z: 0.45 } }
    const list = does(behind, p)
    expect(list.some((c) => c.who === 'subject' && c.part === 'shadow' && c.stops > 0.2)).toBe(true)
    expect(mainChange(p, list)).toMatchObject({ who: 'second', part: 'lit' })
    expect(mainChange(p, list)!.stops).toBeLessThan(-2)
  })
  it('darkens the clothes of whoever it is asked to', () => {
    const s = pair('hard', { x: -0.45 }, { x: 0.45, z: 0 })
    for (const who of WHO) {
      const p = placeFor('clothes', panelAround('flag', 60, 1), s, null, lit(s), who)!
      expect(does(s, p).find((c) => c.who === who && c.part === 'clothes')!.stops, who).toBeLessThan(-0.5)
      for (const c of does(s, p)) if (c.part === 'lit') expect(c.stops, `${who}, ${partName(c)}`).toBeGreaterThan(-0.13)
    }
  })
  it('turns to throw the light where it is told', () => {
    const s = pair('hard', { x: -0.45 }, { x: 0.45, z: 0 })
    const board = { ...panelAround('round-silver', 60, 1.4, 1.4), aim: 'light' as const }
    const l = s.lights[0]
    for (const onto of ['subject', 'both', 'second'] as const) {
      const [shown] = readSet({ ...s, panels: [{ ...board, onto }] }).boards
      expect(shown, onto).toMatchObject(bouncePose([board.x, board.height, board.z], [l.x, l.height, l.z], aimPoint(onto, s)!))
    }
    // Left out, it is for the first person, as in a set from before there were two
    expect(readSet({ ...s, panels: [board] }).boards[0].yaw).toBe(readSet({ ...s, panels: [{ ...board, onto: 'subject' }] }).boards[0].yaw)
  })
  it('catches the light that falls on the one it is for', () => {
    // Each has a light of their own
    const lights = [lightAround('ad200proii', 'snoot', -60, 1.6, 1.8, { id: 'a', aim: 'subject' }), lightAround('ad200proii', 'snoot', 60, 1.6, 1.8, { id: 'b', aim: 'second', power: -4 })]
    const s = { ...pair('hard', { x: -0.6 }, { x: 0.6, z: 0 }), lights }
    const all = readSet(s).everyone
    const from = (onto: Who | 'both') => glance({ ...panelAround('round-silver', 0, 1), aim: 'light', onto }, s, all)?.from.id
    expect([from('subject'), from('second'), from('both')]).toEqual(['a', 'b', 'a'])
    const dark = { ...s, lights: lights.map((l) => ({ ...l, on: false })) }
    expect(glance({ ...panelAround('round-silver', 0, 1), aim: 'light', onto: 'both' }, dark, readSet(dark).everyone)).toBeNull()
  })
  it('is quick enough not to be noticed', () => {
    const s = pair('rembrandt')
    for (const { kind } of PANEL_KINDS) put(s, kind)
    const t = performance.now()
    for (const { kind } of PANEL_KINDS) put(s, kind)
    expect((performance.now() - t) / PANEL_KINDS.length).toBeLessThan(200)
  })
})
