import { beforeAll, describe, expect, it } from 'vitest'
import { type Emitter, buildEmitter } from '../engine/emitter.ts'
import { MODIFIERS, lightSpec } from '../engine/gear.ts'
import { type Card, cardOf, panelCard } from '../engine/meter.ts'
import { RECIPES, buildRecipe, lightAround, panelAround, personBeside } from '../engine/presets.ts'
import { FRAMINGS, type Framing, type LightItem, NAMES, type SetScene, WHO, cameraPos, frameSubject, people, withSecond } from '../engine/scene.ts'
import { type Vec3, add, dot, norm, scale, sub } from '../engine/vec.ts'
import { quickest } from '../quickest.ts'
import { assemble, buildProps, drawLight, photoView } from './assemble.ts'
import { type Soup, blockedBetween, buildBvh } from './bvh.ts'
import { MeshBuilder } from './gearMesh.ts'
import { inShot, outOfShot } from './inShot.ts'
import { type RealFigure, realFigure } from './realFigure.ts'

let { figureOf } = {} as RealFigure
beforeAll(async () => {
  ({ figureOf } = await realFigure())
})

const both = (s: SetScene) => withSecond(s, personBeside(s))
const framed = (s: SetScene, id: Framing['id']): SetScene => ({ ...s, camera: frameSubject(s.camera, s, id) })
/** Letters of the lights that the app says are in the picture. */
const said = (s: SetScene) => inShot(s).map((l) => l.tag).join('')

/** How far off a light's glowing front is, as in the shader. */
function front(e: Emitter, from: Vec3, way: Vec3): number {
  const to = sub(e.pos, from)
  if (e.shape === 'globe') {
    const near = dot(to, way)
    const deep = e.hw ** 2 - (dot(to, to) - near ** 2)
    return deep > 0 && near > 0 ? near - Math.sqrt(deep) : Infinity
  }
  const at = dot(to, e.fwd) / dot(way, e.fwd)
  const p = sub(scale(way, at), to)
  const [x, y] = [Math.abs(dot(p, e.right) / e.hw), Math.abs(dot(p, e.up) / e.hh)]
  const on = e.shape === 'rect' ? Math.max(x, y) : e.shape === 'octa' ? Math.max(x, y, (x + y) * Math.SQRT1_2) : Math.hypot(x, y)
  return at > 0 && on <= 1 ? at : Infinity
}

/**
 * Does the photo show any of this light? Looks through the lens, so many rays from side to side, at the light as the
 * photo draws it and at everyone on set as it draws them.
 */
function photoShows(s: SetScene, l: LightItem, across = 90): boolean {
  const only = { ...s, lights: [l], panels: [] }
  const r = assemble(only, null)
  const e = r.emitters[0]
  const { pos, idx } = buildProps(only, r, false)
  const v = photoView(s)
  // Its corners, and those of a box round its front, which may be a ball
  const all = [...Array.from({ length: pos.length / 3 }, (_, i): Vec3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]),
    ...[-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => add(add(add(e.pos, scale(e.right, x * e.hw)), scale(e.up, y * e.hh)), scale(e.fwd, z * e.hw)))))].map((p) => sub(p, v.pos))
  // With all of it past the same edge, no ray can reach it
  for (const [to, tan] of [[v.right, v.tan[0]], [v.up, v.tan[1]]] as const) for (const way of [1, -1]) if (all.every((d) => way * dot(d, to) > dot(d, v.fwd) * tan)) return false
  /** How much of the picture its corners take up, from -1 to 1: no ray outside that can reach it. With some of it beside the lens, it could be anywhere. */
  const ahead = all.every((d) => dot(d, v.fwd) > 0.01)
  const [[left, right], [foot, top]] = ([[v.right, v.tan[0]], [v.up, v.tan[1]]] as const).map(([to, tan]) => {
    const at = ahead ? all.map((d) => dot(d, to) / (dot(d, v.fwd) * tan)) : [-1, 1]
    return [Math.min(...at), Math.max(...at)]
  })
  const gear = buildBvh(pos, idx)
  const them = people(s).map(figureOf)
  const down = Math.round((across * v.tan[1]) / v.tan[0])
  for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) {
    const [x, y] = [(2 * j + 1) / across - 1, 1 - (2 * i + 1) / down]
    if (x < left || x > right || y < foot || y > top) continue
    const way = norm(add(add(v.fwd, scale(v.right, x * v.tan[0])), scale(v.up, y * v.tan[1])))
    const within = (far: number) => blockedBetween(gear, pos, idx, v.pos, way, far)
    const floor = way[1] < 0 ? -v.pos[1] / way[1] : 30
    let far = Math.min(front(e, v.pos, way), floor)
    if (within(far)) {
      let near = 0
      for (let k = 0; k < 16; k++) {
        const half = (near + far) / 2
        if (within(half)) far = half
        else near = half
      }
    } else if (far === floor) continue
    if (!them.some((inWay) => inWay(v.pos, add(v.pos, scale(way, far))))) return true
  }
  return false
}

/** Goes through every light on these sets, and lists where the app and the photo disagree. A sliver between two rays is looked at more closely. */
function disagree(sets: [what: string, s: SetScene][]) {
  const tally = { shown: 0, clear: 0, wrong: [] as string[] }
  for (const [what, s] of sets) {
    const says = said(s)
    for (const l of s.lights) {
      const told = says.includes(l.tag)
      const shown = photoShows(s, l) || (told && photoShows(s, l, 700))
      tally[shown ? 'shown' : 'clear']++
      if (shown !== told) tally.wrong.push(`${what}: light ${l.tag} is ${shown ? 'there, and the app says nothing' : 'not there, and the app says it is'}`)
    }
  }
  return tally
}

describe('which lights are in the picture', () => {
  it('none of them in the ready-made sets as they come', () => {
    for (const { id } of RECIPES) expect(said(buildRecipe(id)), id).toBe('')
  })

  it.each([
    ['rembrandt', 'B'], ['loop', ''], ['clamshell', 'B'], ['butterfly', ''], ['split', ''], ['short', ''], ['double-rim', 'B'], ['window', ''], ['both-heads', ''], ['hard', ''],
  ])('once Person 2 has made the camera step back, %s: "%s"', (id, tags) => {
    expect(said(both(buildRecipe(id)))).toBe(tags)
  })

  it.each<[string, Partial<Record<Framing['id'], string>>]>([
    ['rembrandt', { full: 'B' }], ['loop', {}], ['clamshell', { half: 'B', three: 'B', full: 'B' }], ['butterfly', {}], ['split', {}],
    ['short', {}], ['double-rim', {}], ['window', {}], ['both-heads', {}], ['hard', {}],
  ])('with one person, however wide the framing: %s', (id, shown) => {
    for (const f of FRAMINGS) expect(said(framed(buildRecipe(id), f.id)), f.name).toBe(shown[f.id] ?? '')
  })

  it('the same ones that the photo shows, in every ready-made set, framing and company', () => {
    const { shown, clear, wrong } = disagree(RECIPES.flatMap(({ id }) => [buildRecipe(id), both(buildRecipe(id))].flatMap((s) =>
      FRAMINGS.map((f): [string, SetScene] => [`${id}, ${people(s).length}, ${f.name}`, framed(s, f.id)]))))
    expect(wrong).toEqual([])
    expect(Math.min(shown, clear)).toBeGreaterThan(15)
  })

  it('the same ones that the photo shows, whatever is on the light and wherever it stands', () => {
    let seed = 5
    const between = (a: number, b: number) => a + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (b - a)
    // The photo draws these three heads differently
    const kinds = ['ad200proii', 'ad400proii', 'sl150iii'].map(lightSpec).flatMap((spec) => [...spec.own, ...MODIFIERS].map((m) => [spec.id, m.id]))
    const sets = [...kinds, ...kinds, ...kinds].map(([spec, m]): [string, SetScene] => {
      const s = framed([(q: SetScene) => q, both][Math.floor(between(0, 2))](buildRecipe('rembrandt')), FRAMINGS[Math.floor(between(0, 5))].id)
      // Some straight behind somebody as the lens sees it, and some round about the edges of the picture
      const who = people(s).at(-1)!
      const far = between(0.3, 1.6)
      const x = between(0, 1) < 0.4 ? who.x * (1 + far / s.camera.z) + between(-0.1, 0.1) : between(1, 2.8) * photoView(s).tan[0] * (s.camera.z + far)
      const l = { ...lightAround(spec, m, 0, 0, between(0.5, 2.6)), x, z: -far, aim: (['subject', 'free'] as const)[Math.floor(between(0, 2))], yaw: between(-180, 180), pitch: between(-40, 40) }
      return [`${spec} with ${m} at ${[x, l.height, -far].map((v) => v.toFixed(2)).join()}, lens ${s.camera.z.toFixed(1)} away`, { ...s, lights: [l], panels: [], backdrop: { ...s.backdrop, on: false } }]
    })
    const { shown, clear, wrong } = disagree(sets)
    // Somebody's outline is not exactly the figure's, so a sliver beside them may go either way
    expect(wrong.length).toBeLessThan(sets.length * 0.02)
    expect(Math.min(shown, clear)).toBeGreaterThan(50)
  })

  /** One small light by itself, so far behind them and so far to the side, in a picture with room beside them. */
  const lone = (behind: number, aside: number, more: Partial<SetScene> = {}): SetScene => {
    const s = buildRecipe('rembrandt')
    return framed({ ...s, camera: { ...s.camera, portrait: false }, lights: [{ ...lightAround('ad200proii', 'reflector', 180, behind, 1.3), x: aside }], ...more }, 'half')
  }

  it('leaves out one that somebody hides, until it steps aside', () => {
    for (const [aside, shown] of [[0, false], [0.6, true]] as const) {
      const s = lone(0.9, aside)
      expect(photoShows(s, s.lights[0], 300)).toBe(shown)
      expect(said(s)).toBe(shown ? 'A' : '')
    }
  })
  it('has one that shows between their arm and their body', () => {
    const s = framed(buildRecipe('rembrandt'), 'half')
    const strip = { ...lightAround('ad200proii', 'box-30x120', 180, 0.6, 0.6), aim: 'free' as const, yaw: 0, pitch: 0 }
    for (const [x, shown] of [[0.14, true], [0, false]] as const) {
      const behind = { ...s, lights: [{ ...strip, x }] }
      expect(photoShows(behind, behind.lights[0], 300)).toBe(shown)
      expect(said(behind)).toBe(shown ? 'A' : '')
    }
  })
  it('notices one that comes out from behind somebody when the photo does, to a couple of centimetres', () => {
    /** How far aside it has to stand to show. */
    const from = (shown: (s: SetScene) => boolean) => {
      let [no, yes] = [0, 0.6]
      while (yes - no > 0.004) {
        const x = (no + yes) / 2
        if (shown(lone(0.9, x))) yes = x
        else no = x
      }
      return yes
    }
    const photo = from((s) => photoShows(s, s.lights[0], 300))
    expect(photo).toBeGreaterThan(0.1)
    expect(Math.abs(from((s) => said(s) === 'A') - photo)).toBeLessThan(0.025)
  })
  it('has a lantern hung over them, when only the glowing ball looks in', () => {
    const s = buildRecipe('rembrandt')
    const hung = (height: number): SetScene => ({ ...s, lights: [lightAround('ad200proii', 'globe-65', 0, 0.2, height)] })
    for (const [height, shown] of [[2.1, true], [2.4, false]] as const) {
      expect(photoShows(hung(height), hung(height).lights[0])).toBe(shown)
      expect(said(hung(height))).toBe(shown ? 'A' : '')
    }
  })
  it('has one that is switched off too, because the photo still draws it', () => {
    const s = both(buildRecipe('rembrandt'))
    expect(said({ ...s, lights: s.lights.map((l) => ({ ...l, on: false })) })).toBe('B')
  })
  it('leaves out one behind a board, unless the board is off the set', () => {
    const flat = { ...panelAround('vflat-black', 0, 0), x: 0.6, z: -0.5 }
    expect(said(lone(0.9, 0.6, { panels: [flat] }))).toBe('')
    expect(said(lone(0.9, 0.6, { panels: [{ ...flat, on: false }] }))).toBe('A')
  })
  it('has one that shows between two boards', () => {
    /** Two boards beside each other with this much between them, and a softbox behind both. */
    const pair = (gap: number): SetScene => {
      const flat = { ...panelAround('vflat-black', 0, 0), z: -0.6 }
      const s = lone(1.2, 0.6, { panels: [-1, 1].map((side) => ({ ...flat, id: `${side}`, x: 0.5 + (side * (flat.w + gap)) / 2 })) })
      return { ...s, lights: s.lights.map((l) => ({ ...l, modifierId: 'box-60x60' })) }
    }
    expect(said(pair(0))).toBe('')
    expect(said(pair(0.04))).toBe('A')
  })
  it('leaves out one behind the paper, which is not there outdoors', () => {
    const { backdrop } = buildRecipe('rembrandt')
    expect(said(lone(2.6, 0.6, { backdrop }))).toBe('')
    expect(said(lone(2.6, 0.6, { backdrop: { ...backdrop, on: false } }))).toBe('A')
    expect(said(lone(2.6, 0.6, { backdrop, where: 'outdoor' }))).toBe('A')
  })
  it('keeps up with a drag while ten big lights stand behind the paper', () => {
    const s = framed(both(buildRecipe('rembrandt')), 'full')
    const lights = Array.from({ length: 10 }, (_, i) => ({ ...lightAround('ad200proii', 'octa-150', 180, 1.8, 1.3), id: `${i}`, x: 0.3 }))
    const behind = { ...s, lights, backdrop: { ...s.backdrop, distance: 1.2 } }
    expect(said(behind)).toBe('')
    // A picture on a screen lasts 16 ms
    expect(quickest(() => inShot(behind), 16)).toBeLessThan(16)
  })
})

describe('moving a light out of the picture', () => {
  const lit = (s: SetScene, tag: string) => s.lights.find((l) => l.tag === tag)!
  /** The set after pressing the button for this light, or null when there is nowhere for it to go. */
  function press(s: SetScene, tag: string): SetScene | null {
    const to = outOfShot(s, lit(s, tag).id)
    return to && { ...s, lights: s.lights.map((l) => (l.tag === tag ? to : l)) }
  }
  /** How far that takes it: to camera right, up and towards the lens, in whole centimetres. */
  function goes(s: SetScene, tag: string) {
    const [a, b] = [lit(s, tag), lit(press(s, tag) ?? s, tag)]
    return [b.x - a.x, b.height - a.height, b.z - a.z].map((m) => Math.round(m * 100))
  }

  /** Every ready-made set, framing and company in which a light shows. */
  const showing = RECIPES.flatMap(({ id }) => [buildRecipe(id), both(buildRecipe(id))].flatMap((s) => FRAMINGS.flatMap((f) => {
    const set = framed(s, f.id)
    return inShot(set).map((l): [string, SetScene, string] => [`${id}, ${people(s).length}, ${f.name}, light ${l.tag}`, set, l.tag])
  })))

  it('leaves none of it in the photo, and brings no other light in', () => {
    expect(showing.length).toBeGreaterThan(18)
    for (const [what, s, tag] of showing) {
      const then = press(s, tag)
      expect(then, what).not.toBeNull()
      expect(photoShows(then!, lit(then!, tag), 300), what).toBe(false)
      expect(said(then!), what).toBe(said(s).replace(tag, ''))
    }
  })
  it('changes nothing but where that light stands', () => {
    for (const [what, s, tag] of showing) {
      const then = press(s, tag)!
      const { x, z, height } = lit(s, tag)
      expect({ ...lit(then, tag), x, z, height }, what).toEqual(lit(s, tag))
    }
  })
  it('takes it no further than it has to, with a little to spare', () => {
    for (const [what, set, tag] of showing) {
      // By itself, so that nothing else can send it further
      const s = { ...set, lights: [lit(set, tag)] }
      const [from, to] = [lit(s, tag), lit(press(s, tag)!, tag)]
      const far = Math.hypot(to.x - from.x, to.height - from.height, to.z - from.z)
      /** Is it in a picture 6% wider when it stops this much short? */
      const short = (by: number) => {
        const k = 1 - by / far
        const l = { ...from, x: from.x + (to.x - from.x) * k, height: from.height + (to.height - from.height) * k, z: from.z + (to.z - from.z) * k }
        return photoShows({ ...s, lights: [l], camera: { ...s.camera, sensor: s.camera.sensor * 1.06 } }, l, 200)
      }
      expect([short(0), short(0.03)], what).toEqual([false, true])
    }
  })

  const [rembrandt, clamshell, loop] = ['rembrandt', 'clamshell', 'loop'].map((id) => buildRecipe(id))
  const room = (s: SetScene, r: Partial<SetScene['room']>): SetScene => ({ ...s, room: { ...s.room, ...r } })

  it('takes the shortest way: to either side, up or down', () => {
    expect(goes(both(rembrandt), 'B')).toEqual([25, 0, 0])
    expect(goes(framed(both(clamshell), 'chest'), 'B')).toEqual([-59, 0, 0])
    expect(goes(framed(both(loop), 'half'), 'A')).toEqual([0, 5, 0])
    expect(goes(framed(clamshell, 'half'), 'B')).toEqual([0, -6, 0])
  })
  it('stays in the room, and says so when there is no way out', () => {
    const s = both(rembrandt)
    // The back of the box ends up 1.63 m from the middle of the room
    expect(goes(room(s, { w: 3.4 }), 'B')).toEqual([25, 0, 0])
    // The other side of the picture is clear, but that would turn the light round
    expect(press(room(s, { w: 3.2 }), 'B')).toBeNull()
    expect(goes(room({ ...s, where: 'outdoor' }, { w: 3.2 }), 'B')).toEqual([25, 0, 0])
    // Up is shut under a low ceiling
    const low = goes(room(framed(both(loop), 'half'), { h: 2.4 }), 'A')
    expect([low[0] < 0, low[1]]).toEqual([true, 0])
    // One that is through the ceiling already may still step aside
    expect(goes(room(s, { h: 2 }), 'B')).toEqual([25, 0, 0])
  })
  it('goes to whichever side is free from the middle of the picture', () => {
    const s = framed({ ...clamshell, lights: [lit(clamshell, 'B')] }, 'full')
    const flat = (x: number): SetScene => ({ ...s, panels: [{ ...panelAround('vflat-black', 0, 0), x, z: 0.75, yaw: 90 }] })
    expect(goes(flat(1), 'B')[0]).toBeLessThan(-80)
    expect(goes(flat(-1), 'B')[0]).toBeGreaterThan(80)
  })
  it('keeps clear of the stand of another light', () => {
    // A flash high up on a pole, right where the box would go
    const pole = { ...lightAround('ad200proii', 'reflector', 0, 0, 2.7), x: 1.25, z: -1.15 }
    expect(goes({ ...both(rembrandt), lights: [...rembrandt.lights, pole] }, 'B')[0]).toBeGreaterThan(40)
  })

  /** All the corners of what a light is drawn from, three to a triangle: the light itself, with its front, and then its stand. */
  function drawn(s: SetScene, l: LightItem): [light: Vec3[], stand: Vec3[]] {
    const [light, stand] = [new MeshBuilder(), new MeshBuilder()]
    const e = buildEmitter(l, s, s.camera)
    drawLight(light, s, l, e, stand)
    const corners = ({ pos }: Soup) => Array.from({ length: pos.length / 3 }, (_, i): Vec3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]])
    return [[...corners(light.soup()), ...flat(cardOf(e))], corners(stand.soup())]
  }
  /** Something flat as two triangles, a little inside its edge if it is round. */
  function flat({ pos, right, up, hw, hh, round }: Card): Vec3[] {
    const k = round ? Math.SQRT1_2 : 1
    return [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].map(([x, y]) => add(add(pos, scale(right, x * k * hw)), scale(up, y * k * hh)))
  }
  const edges = (tri: Vec3[]) => tri.map((p, i): [Vec3, Vec3] => [p, tri[i % 3 === 2 ? i - 2 : i + 1]])
  /** Do two things made of triangles go through each other? */
  function cross(a: Vec3[], b: Vec3[]): boolean {
    const cuts = (lines: [Vec3, Vec3][], tri: Vec3[]) => {
      const [pos, idx] = [Float32Array.from(tri.flat()), Uint32Array.from(tri.keys())]
      const tree = buildBvh(pos, idx)
      return lines.some(([p, q]) => blockedBetween(tree, pos, idx, p, norm(sub(q, p)), Math.hypot(...sub(q, p))))
    }
    return cuts(edges(a), b) || cuts(edges(b), a)
  }
  const throughWall = (s: SetScene, l: LightItem) =>
    drawn(s, l)[0].some(([x, y, z]) => Math.abs(x) > s.room.w / 2 || y < 0 || y > s.room.h || (Math.abs(x) < s.backdrop.width / 2 && z < -s.backdrop.distance))
  /** Who and what else a light goes through. The legs of two stands may cross, or go round a shoe. */
  function goesThrough(s: SetScene, l: LightItem): string[] {
    const [light, stand] = drawn(s, l)
    const [lens, foot]: Vec3[] = [cameraPos(s.camera), [s.camera.x, 0, s.camera.z]]
    return [
      ...people(s).flatMap((p, i) => {
        const real = figureOf(p)
        return edges([...light, ...stand]).some(([a, b]) => a[1] > 0.12 && b[1] > 0.12 && real(a, b)) ? [NAMES[WHO[i]]] : []
      }),
      ...s.panels.filter((p) => cross([...light, ...stand], flat(panelCard(p)))).map((p) => p.name),
      ...s.lights.filter((x) => x.id !== l.id).flatMap((x) => {
        const [its, itsStand] = drawn(s, x)
        return cross(light, its) || cross(light, itsStand) || cross(stand, its) ? [x.tag] : []
      }),
      ...(cross(light, [lens, foot, foot]) ? ['the tripod'] : []),
    ]
  }

  it('walks into nobody, even somebody who is out of the picture', () => {
    // A long lens looks between two people, at a flash there. Straight out of the picture is where Person 2 stands
    const s = both(rembrandt)
    const close = { ...s, camera: { ...s.camera, focal: 300, portrait: false }, lights: [{ ...lightAround('ad200proii', 'reflector', 0, 0, 1.2), x: 0.33 }] }
    expect(said(close)).toBe('A')
    const then = press(close, 'A')!
    expect(goesThrough(then, lit(then, 'A'))).toEqual([])
  })
  it('lands on the tripod no more than on anything else', () => {
    // Just in front of the lens the shortest way is down, where the back of the box would meet the tripod
    const s = { ...rembrandt, lights: [lightAround('ad200proii', 'box-60x60', 0, rembrandt.camera.z - 0.3, rembrandt.camera.height - 0.05)] }
    const [right, up] = goes(s, 'A')
    expect(Math.abs(right)).toBeGreaterThan(20)
    expect(up).toBe(0)
  })
  it('goes through nothing on a crowded set, and is not always out of luck', () => {
    let seed = 11
    const between = (a: number, b: number) => a + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (b - a)
    const any = <T,>(list: readonly T[]) => list[Math.floor(between(0, list.length))]
    const count = { moved: 0, stuck: 0 }
    const starts = [rembrandt, clamshell, buildRecipe('butterfly'), buildRecipe('double-rim')]
    for (let k = 0; k < 70; k++) {
      const start = framed(any([(s: SetScene) => s, both])(any(starts)), any(FRAMINGS).id)
      const l = { ...lightAround('ad200proii', any(MODIFIERS).id, 0, 0, between(0.6, 2.4)), tag: 'X', x: between(-1.2, 1.2), z: between(-1.4, 1.2) }
      const panels = ['vflat-white', 'round-silver', 'board-white'].map((kind) => ({ ...panelAround(kind, 0, 0), x: between(-2, 2), z: between(-1.4, 1.4), yaw: between(-180, 180) }))
      const s = room({ ...start, lights: [...start.lights, l], panels }, { w: between(3, 6), h: between(2.4, 3) })
      if (!said(s).includes('X')) continue
      const then = press(s, 'X')
      count[then ? 'moved' : 'stuck']++
      if (!then) continue
      const x = lit(then, 'X')
      expect(photoShows(then, x, 200)).toBe(false)
      expect(goesThrough(then, x), `set ${k}, ${l.modifierId}`).toEqual([])
      expect(throughWall(then, x) && !throughWall(s, l), `set ${k}, ${l.modifierId}`).toBe(false)
    }
    expect(count.moved).toBeGreaterThan(25)
    expect(count.stuck).toBeGreaterThan(2)
  })
})
