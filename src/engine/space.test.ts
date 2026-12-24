import { describe, expect, it } from 'vitest'
import { assemble, buildProps } from '../render/assemble.ts'
import { standNew } from './boards.ts'
import { buildEmitter } from './emitter.ts'
import { panelCard, readSet } from './meter.ts'
import { RECIPES, buildRecipe, panelAround, personBeside } from './presets.ts'
import { FRAMINGS, type PanelItem, type SetScene, asItStands, cameraFrame, frameSubject, frameTangents, headPoint, middle, withSecond } from './scene.ts'
import { shows, takesIn, viewOf } from './space.ts'
import { RAD, type Vec3, add, dot, scale, sub } from './vec.ts'

/** One of every size. */
const REFLECTORS = ['round-silver', 'board-white', 'vflat-white']

/** The set with a board added where the app puts it. */
const adding = (kind: string, s: SetScene): SetScene =>
  ({ ...s, panels: [...s.panels, standNew(panelAround(kind, 62, 0.9), s, null, s.lights.map((l) => buildEmitter(l, s, s.camera)))] })

/** The same set with its main light so many degrees further round, and higher. */
function swung(s: SetScene, by: number, up = 0): SetScene {
  const id = readSet(s).key!.id
  const [sin, cos] = [Math.sin(by * RAD), Math.cos(by * RAD)]
  return { ...s, lights: s.lights.map((l) => (l.id === id ? { ...l, x: l.x * cos + l.z * sin, z: l.z * cos - l.x * sin, height: l.height + up } : l)) }
}

/** The last board as it stands, and how far that is from where it was put. */
const stands = (s: SetScene) => readSet(s).boards.at(-1)!
const apart = (a: PanelItem, b: PanelItem) => Math.hypot(a.x - b.x, a.z - b.z, a.height - b.height)
const moved = (s: SetScene) => apart(stands(s), s.panels.at(-1)!)

/** Tells whether a point is in the picture, worked out without `space.ts`. */
function seen(s: SetScene): (p: Vec3) => boolean {
  const { pos, fwd, right, up } = cameraFrame(s.camera, middle(s))
  const [tx, ty] = frameTangents(s.camera)
  return (p) => {
    const d = sub(p, pos)
    const z = dot(d, fwd)
    return z > 0 && Math.abs(dot(d, right)) < z * tx && Math.abs(dot(d, up)) < z * ty
  }
}

/** Places all over a board, so many from side to side. */
function allOver(p: PanelItem, n = 21): Vec3[] {
  const c = panelCard(p)
  const steps = Array.from({ length: n }, (_, i) => (2 * i) / (n - 1) - 1)
  return steps.flatMap((x) => steps.filter((y) => !c.round || x * x + y * y <= 1).map((y) => add(add(c.pos, scale(c.right, x * c.hw)), scale(c.up, y * c.hh))))
}

/** Every corner of the stands that the photo draws under the boards. */
function drawn(s: SetScene, boards: PanelItem[]): Vec3[] {
  const bare = { ...s, lights: [], panels: boards }
  const { pos } = buildProps(bare, assemble(bare, null), false)
  return Array.from({ length: pos.length / 3 }, (_, i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]])
}

const SETS = RECIPES.map(({ id }) => buildRecipe(id)).filter((s) => readSet(s).key)
const both = (s: SetScene) => [s, withSecond(s, personBeside(s))]

describe('a reflector that follows the light', () => {
  it.each(REFLECTORS)('%s never turns into the picture, wherever the main light goes', (kind) => {
    let had = 0
    for (const s of SETS.flatMap(both)) {
      const set = adding(kind, s)
      for (const by of [-60, -40, -20, 0, 20, 40, 60]) {
        const now = swung(set, by, by / 100)
        const b = stands(now)
        expect(allOver(b).some(seen(now)), `${s.name}, ${by}°`).toBe(false)
        if (moved(now)) had++
      }
    }
    // Otherwise this proves nothing
    expect(had).toBeGreaterThan(5)
  })
  it('moves only as far as it has to, and smoothly', () => {
    const set = adding('round-silver', buildRecipe('rembrandt'))
    let before = stands(swung(set, -60))
    let most = 0
    for (let by = -59; by <= 60; by++) {
      const now = stands(swung(set, by))
      expect(apart(now, before), `${by}°`).toBeLessThan(0.04)
      most = Math.max(most, moved(swung(set, by)))
      before = now
    }
    expect(most).toBeGreaterThan(0.1)
    expect(most).toBeLessThan(0.4)
  })
  it('stands where it was put again when the light goes back', () => {
    const set = adding('round-silver', buildRecipe('rembrandt'))
    const away = swung(set, 60)
    expect(moved(away)).toBeGreaterThan(0.1)
    expect(away.panels).toEqual(set.panels)
    expect(moved(swung(away, -60))).toBe(0)
  })
  it('comes to the same place when it is worked out again', () => {
    for (const s of both(buildRecipe('rembrandt'))) for (const kind of REFLECTORS) for (const by of [-50, 50]) {
      const now = swung(adding(kind, s), by)
      const { boards } = readSet(now)
      expect(readSet({ ...now, panels: boards }).boards, `${kind}, ${by}°`).toEqual(boards)
    }
  })
  it('makes way for a wider picture, and comes back for a closer one', () => {
    const set = adding('round-silver', buildRecipe('rembrandt'))
    const framed = (id: (typeof FRAMINGS)[number]['id']) => ({ ...set, camera: frameSubject(set.camera, set, id) })
    for (const { id } of FRAMINGS) expect(allOver(stands(framed(id))).some(seen(framed(id))), id).toBe(false)
    expect(moved(framed('full'))).toBeGreaterThan(0.3)
    expect(moved(framed('chest'))).toBe(0)
  })
  it('stays out of it with every light switched off', () => {
    const near = adding('round-silver', buildRecipe('rembrandt'))
    const set = { ...near, camera: frameSubject(near.camera, near, 'full'), lights: near.lights.map((l) => ({ ...l, on: false })) }
    expect(readSet(set).key).toBeNull()
    expect(moved(set)).toBeGreaterThan(0.2)
    expect(allOver(stands(set)).some(seen(set))).toBe(false)
  })
  it('stays, and shows, where a wall or a person leaves no room', () => {
    const set = swung(adding('vflat-white', buildRecipe('rembrandt')), -40)
    const b = set.panels.at(-1)!
    expect(moved(set)).toBeGreaterThan(0.05)
    const wall = { ...set, room: { ...set.room, on: true, w: 2 * (Math.abs(b.x) + 0.3) } }
    const person = { ...set, second: { ...set.subject, x: b.x + Math.sign(b.x) * 0.25, z: b.z } }
    for (const s of [wall, person]) {
      expect(moved(s)).toBe(0)
      expect(shows(viewOf(s), stands(s))).toBe(true)
    }
  })
  it('does not go through a light, even one that is switched off', () => {
    const near = adding('vflat-white', buildRecipe('rembrandt'))
    const set = { ...near, camera: frameSubject(near.camera, near, 'full') }
    const { x, z } = stands(set)
    expect(moved(set)).toBeGreaterThan(0.2)
    const s = { ...set, lights: [...set.lights, { ...set.lights[0], id: 'spare', on: false, x, z }] }
    expect(moved(s)).toBe(0)
    expect(shows(viewOf(s), stands(s))).toBe(true)
  })
  it('is left alone once its aim is fixed', () => {
    const set = swung(adding('round-silver', buildRecipe('rembrandt')), 60)
    const now = stands(set)
    const held: SetScene = { ...set, panels: [{ ...set.panels.at(-1)!, ...asItStands(now) }] }
    expect(moved(set)).toBeGreaterThan(0.1)
    // It keeps the place it had moved to, whatever the light does then
    for (const s of [held, swung(held, -60), swung(held, 20)]) expect(stands(s)).toEqual({ ...now, aim: 'free' })
    // And may be put in the picture on purpose
    const [x, , z] = headPoint(set.subject)
    const inside: SetScene = { ...held, panels: [{ ...held.panels[0], x: x + 0.1, z: z + 0.5 }] }
    expect(moved(inside)).toBe(0)
    expect(shows(viewOf(inside), stands(inside))).toBe(true)
  })
})

describe('what the picture takes in', () => {
  it('has the board and its stand as the photo draws them', () => {
    let clear = 0
    let show = 0
    for (const { id } of FRAMINGS) for (const s of both(buildRecipe('rembrandt'))) {
      const set = { ...s, camera: frameSubject(s.camera, s, id) }
      const inside = seen(set)
      for (const kind of ['round-white', 'board-white', 'flag', 'vflat-white']) for (const angle of [-110, -75, -50, 0, 40, 80, 130]) for (const away of [0.5, 0.8, 1.2]) for (const turn of [0, 70]) {
        const p = panelAround(kind, angle, away, kind === 'vflat-white' ? undefined : 1.2)
        const b = { ...p, yaw: p.yaw + turn, aim: 'free' as const }
        const visible = [...allOver(b, 81), ...drawn(set, [b])].some(inside)
        const what = `${kind} at ${angle}°, ${away} m, turned ${turn}°, ${id}`
        // Points can miss a thin corner, so one just inside the edge does not count
        if (visible) expect(shows(viewOf(set, 1.02), b), what).toBe(true)
        else expect(shows(viewOf(set, 0.8), b), what).toBe(false)
        if (visible) show++
        else clear++
      }
    }
    expect(Math.min(clear, show)).toBeGreaterThan(200)
  })
  it('has what shows through a gap 3 cm wide, wherever that is, but nothing that is hidden altogether', () => {
    const v = viewOf(buildRecipe('rembrandt'))
    const flat: Vec3[] = [[-0.15, 1.3, 0], [0.15, 1.3, 0], [0.15, 1.7, 0], [-0.15, 1.7, 0]]
    /** With something on all four sides of a square gap. */
    const past = (left: number, low: number, gap: number) => {
      const around: ((p: Vec3) => boolean)[] = [([x]) => x < left, ([x]) => x >= left + gap, ([, y]) => y < low, ([, y]) => y >= low + gap]
      return takesIn(v, [flat], (_, spots) => around.some((hides) => spots.every(hides)))
    }
    for (let left = -0.15; left < 0.12; left += 0.01) for (let low = 1.3; low < 1.67; low += 0.01) {
      expect([past(left, low, 0.03), past(left, low, 0)], `${left}, ${low}`).toEqual([true, false])
    }
    expect(takesIn(v, [flat.map(([x, y, z]) => [x + 1, y, z])], () => false)).toBe(false)
  })
  it('keeps the whole stand out when a board is added, whatever the framing', () => {
    for (const { id } of FRAMINGS) for (const s of both(buildRecipe('rembrandt'))) for (const kind of ['round-silver', 'board-white', 'flag']) {
      const set = adding(kind, { ...s, camera: frameSubject(s.camera, s, id) })
      expect(drawn(set, [stands(set)]).some(seen(set)), `${kind}, ${id}`).toBe(false)
    }
  })
})
