import { describe, expect, it } from 'vitest'
import { buildEmitter } from '../engine/emitter.ts'
import { faces, readSet } from '../engine/meter.ts'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { buildRecipe, lightAround, personBeside } from '../engine/presets.ts'
import { type Framing, type LightItem, type SetScene, frameSubject, headPoint, withSecond } from '../engine/scene.ts'
import { outOfShot } from '../render/inShot.ts'
import type { Units } from '../state.ts'
import { type Now, evenness, inTheWay, lightsShown, movedOut, patternOf, readLight } from './reading.ts'
import { type Box, labelSpot, nearby, noteSpot, settle } from './silhouette.ts'

const one = buildRecipe('hard')
const bare = (angle: number) => lightAround('ad200proii', 'fresnel', angle, 2, 1.65, { tag: 'A' })
const pair = (x: number, z: number, angle: number): SetScene => ({ ...one, lights: [bare(angle)], second: { ...one.subject, x, z } })
const nowOf = (scene: SetScene, plan?: OutdoorPlan): Now => {
  const outdoors = plan ? outdoorLight(plan, scene.camera) : null
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  return { scene, emitters, outdoors, reading: readSet(scene, outdoors?.ambient ?? null, emitters) }
}

describe('what the app says about two people', () => {
  it('names who stands in whose light', () => {
    expect(inTheWay(nowOf(pair(-0.6, 0, -90))).map((w) => w.words)).toEqual(['Person 2 blocks light A from Person 1.'])
    expect(inTheWay(nowOf(pair(0.6, 0, -90))).map((w) => w.words)).toEqual(['Person 1 blocks light A from Person 2.'])
    expect(inTheWay(nowOf(pair(0.8, 0, 0)))).toEqual([])
    expect(inTheWay(nowOf({ ...one, lights: [bare(-90)] }))).toEqual([])
  })
  it('names who stands in the sun of the other', () => {
    // The sun low on camera left, along the line of the two faces
    const plan: OutdoorPlan = { name: 'Here', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-12-22', minutes: 895, heading: 310, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }
    const { sunDir } = outdoorLight(plan, one.camera)
    const scene: SetScene = { ...one, where: 'outdoor', lights: [], second: { ...one.subject, x: sunDir[0] * 0.6, z: sunDir[2] * 0.6 + 0.08 } }
    expect(inTheWay(nowOf(scene, plan)).map((w) => w.words)).toEqual(['Person 2 hides the sun from Person 1.'])
    const under = (sun: number) => inTheWay(nowOf(scene, { ...plan, shade: 'auto', mapShade: { by: 'tree', sun, sky: 0.6 + 0.4 * sun } })).map((w) => w.words)
    expect(under(0.45)).toEqual(['Person 2 hides the sun from Person 1.'])
    // Leaves have taken it from both already
    expect(under(0.03)).toEqual([])
  })
  describe('gives nobody a pattern from a light once the other person has taken three stops of it', () => {
    /** Goes by the words: who has lost some of a light, and how much of it. */
    const check = (sets: Now[]) => {
      const seen = { kept: 0, lost: 0 }
      for (const now of sets) {
        for (const { words } of inTheWay(now)) {
          const f = faces(now.reading)[Number(words.match(/(?:from|so) Person (\d)/)![1]) - 1]
          // With nothing of it left, the meter finds no main light either
          if (!f.key) continue
          const stops = Number(words.match(/(\d+\.\d) stop/)?.[1])
          if (/blocks|hides the/.test(words) || stops > 3.1) {
            expect(patternOf(f, now.outdoors), words).toBeNull()
            seen.lost++
          } else if (/hides part/.test(words) || stops < 3) {
            expect(patternOf(f, now.outdoors), words).toBe(f.pattern)
            seen.kept++
          }
        }
      }
      return seen
    }
    const spots = [0.45, 0.6, 0.8].flatMap((x) => [-0.3, 0, 0.3].map((z) => [x, z]))
    it('a flash', () => {
      const angles = Array.from({ length: 69 }, (_, i) => i * 5 - 170)
      const { kept, lost } = check(angles.flatMap((a) => spots.map(([x, z]) => nowOf(pair(x, z, a)))))
      expect(kept).toBeGreaterThan(20)
      expect(lost).toBeGreaterThan(20)
    })
    it('the sun', () => {
      const plan: OutdoorPlan = { name: 'Here', lat: 51.5055, lon: -0.1605, zone: 'Europe/London', date: '2026-12-23', minutes: 630, heading: 0, sky: 'clear', ground: 'grass', shade: 'open', mapShade: null }
      const headings = Array.from({ length: 240 }, (_, i) => i * 1.5)
      const { kept, lost } = check(headings.flatMap((heading) => spots.map(([x, z]) => nowOf({ ...one, where: 'outdoor', lights: [], second: { ...personBeside(one), x, z } }, { ...plan, heading }))))
      expect(kept).toBeGreaterThan(20)
      expect(lost).toBeGreaterThan(0)
    })
  })
  it('says how even the two faces are', () => {
    expect(evenness(nowOf(pair(-0.6, 0, -90)).reading)).toBe('No light on Person 1')
    const [subject, second] = [-0.4, 0.4].map((x) => ({ ...one.subject, x }))
    const from = (angle: number) => evenness(nowOf({ ...one, subject, second, lights: [{ ...bare(angle), aim: 'both' }] }).reading)
    expect(from(0)).toBe('Even light on both faces')
    expect(from(40)).toMatch(/^Person 2 is \d\.\d stops brighter$/)
  })
  it('measures a light from what it points at', () => {
    const scene = pair(0.8, 0, 30)
    const to = (aim: SetScene['lights'][0]['aim']) => readLight(nowOf({ ...scene, lights: [{ ...scene.lights[0], aim }] }), 0).from
    expect(to('subject')).toEqual(headPoint(scene.subject))
    expect(to('second')).toEqual(headPoint(scene.second!))
    expect(to('both')[0]).toBeCloseTo(0.4, 9)
  })
})

describe('what the app says about lights in the picture', () => {
  const both = (s: SetScene) => withSecond(s, personBeside(s))
  const framed = (s: SetScene, id: Framing['id']): SetScene => ({ ...s, camera: frameSubject(s.camera, s, id) })
  const lit = (s: SetScene, tag: string) => s.lights.find((l) => l.tag === tag)!
  /** This set with a light changed. */
  const having = (s: SetScene, tag: string, p: Partial<LightItem>): SetScene => ({ ...s, lights: s.lights.map((l) => (l.tag === tag ? { ...l, ...p } : l)) })

  it('names them', () => {
    const s = both(buildRecipe('rembrandt'))
    const more = (tags: string) => ({ ...s, lights: [...s.lights, ...[...tags].map((tag, i) => ({ ...lit(s, 'B'), id: tag, tag, x: 0.6 - i * 0.2 }))] })
    expect(lightsShown(nowOf(buildRecipe('rembrandt')))).toBeNull()
    expect(lightsShown(nowOf(s))).toBe('Light B is in the picture.')
    expect(lightsShown(nowOf(more('C')))).toBe('Lights B and C are in the picture.')
    expect(lightsShown(nowOf(more('CD')))).toBe('Lights B, C and D are in the picture.')
  })

  describe('says what moving one out has done', () => {
    /** The words after pressing the button. */
    const said = (s: SetScene, tag: string, units: Units = 'm') => movedOut(nowOf(s), nowOf(having(s, tag, outOfShot(s, lit(s, tag).id)!)), lit(s, tag).id, units)

    it('to the person it lights', () => {
      expect(said(framed(buildRecipe('clamshell'), 'half'), 'B')).toBe('It has moved 0.06 m down, so they get 0.1 stops less of it.')
      expect(said(framed(buildRecipe('clamshell'), 'full'), 'B')).toBe('It has moved 0.97 m to camera right, so they get 0.9 stops less of it.')
    })
    it('to each of two people, if they would notice', () => {
      // Person 2 gets a twenty-fifth of a stop more, which nobody would see
      expect(said(both(buildRecipe('double-rim')), 'B')).toBe('It has moved 0.17 m to camera right, so Person 1 gets 0.2 stops less of it.')
      expect(said(framed(both(buildRecipe('clamshell')), 'full'), 'B')).toBe('It has moved 0.72 m to camera left, so Person 1 gets 0.6 stops less of it and Person 2 gets 1.0 stop less.')
    })
    it('when they get more', () => {
      const s = buildRecipe('hard')
      const { x, z } = lit(s, 'A')
      // Half as far away is two stops more
      expect(movedOut(nowOf(s), nowOf({ ...s, lights: [{ ...lit(s, 'A'), height: 1.62, x: x / 2, z: z / 2 }] }), lit(s, 'A').id, 'm')).toMatch(/, so they get [12]\.\d stops more of it\.$/)
    })
    it('in feet and inches', () => {
      expect(said(both(buildRecipe('double-rim')), 'B', 'ft')).toMatch(/^It has moved 0′ 7″ to camera right, /)
    })
    it('and no more than that when next to none of its light is on them', () => {
      const s = both(buildRecipe('rembrandt'))
      for (const p of [{ on: false }, { power: -8 }]) expect(said(having(s, 'B', p), 'B')).toBe('It has moved 0.25 m to camera right.')
      expect(said(having(s, 'B', { aim: 'free', yaw: 180, pitch: 0 }), 'B')).toMatch(/^It has moved 0\.\d\d m to camera right\.$/)
    })
  })
})

describe('labels on the plan', () => {
  it('stand on the far side of the other person', () => expect(labelSpot([100, 100], [160, 100], [], 60, 30)).toEqual([40, 100]))
  it('move when a light is there', () => {
    const [x, y] = labelSpot([100, 100], [160, 100], [[45, 105]], 60, 30)
    expect(Math.hypot(x - 45, y - 105)).toBeGreaterThan(25)
    expect(Math.hypot(x - 160, y - 100)).toBeGreaterThan(40)
  })
  it('write a distance on its line, unless someone stands there', () => {
    expect(noteSpot([0, 0], [300, 0], 0.56, [], 50)).toEqual([300 * 0.56, 0])
    expect(noteSpot([0, 0], [300, 0], 0.56, [[0, 0], [250, 0]], 50)).toEqual([300 * 0.56, 0])
    const [x, y] = noteSpot([0, 0], [300, 0], 0.56, [[0, 0], [160, 0]], 50)
    expect(Math.hypot(x - 160, (y - 0) * 1.8)).toBeGreaterThan(45)
    expect(Math.abs(x - 168)).toBeLessThan(50)
  })
  describe('move off anything else that is there', () => {
    const page: [number, number] = [390, 374]
    const clear = ([x, y]: number[], w: number, h: number, busy: Box[]) => busy.every(([bx, by, bw, bh]) => Math.abs(x - bx) >= w + bw - 1e-6 || Math.abs(y - by) >= h + bh - 1e-6)
    it('but stay when they cover nothing', () => expect(nearby([200, 100], 24, 14, [[200, 130, 34, 11]], page)).toEqual([200, 100]))
    it('and go no further than they must', () => {
      const tag: Box = [200, 120, 34, 11]
      const at = nearby([200, 100], 24, 14, [tag], page)
      expect(clear(at, 24, 14, [tag])).toBe(true)
      expect(Math.hypot(at[0] - 200, at[1] - 100)).toBeLessThan(10)
    })
    it('on a phone with two people, four lights and four boards', () => {
      // Light B's distance, among the labels, people, lights and camera of the set that the checks open
      const busy: Box[] = [
        [209.6, 101.8, 34, 11], [136.1, 148.7, 34, 11], [139.6, 203.6, 34, 11], [288.9, 27.5, 34, 11], [331.1, 199.4, 34, 11], [58.3, 101, 34, 11],
        [293.3, 140.5, 20.6, 10], [310.1, 95.9, 35.1, 10], [210, 215, 20.6, 10], [208.2, 61.1, 20.6, 10],
        [209.6, 129.3, 15, 9], [173.8, 129.3, 14, 9], [160, 175, 16, 16], [262.4, 61.5, 16, 16], [299, 180, 16, 16], [101, 110, 16, 16], [191.7, 343, 14, 16],
      ]
      expect(clear([243.4, 85.9], 24, 14, busy)).toBe(false)
      const at = nearby([243.4, 85.9], 24, 14, busy, page)
      expect(clear(at, 24, 14, busy)).toBe(true)
    })
    it('and stay on the page', () => {
      const [x, y] = nearby([370, 20], 24, 14, [[350, 30, 34, 11]], page)
      expect(x).toBeLessThanOrEqual(390 - 24)
      expect(y).toBeGreaterThanOrEqual(14)
    })
    it('and stand over each other when several belong in one place', () => {
      const tag: Box = [200, 100, 34, 11]
      const [first, second, third] = settle([tag, tag, tag], [], [], page)
      expect(first).toEqual([200, 100])
      for (const [x] of [second, third]) expect(x).toBeCloseTo(200)
      expect(second[1]).toBeGreaterThanOrEqual(122)
      expect(third[1]).toBeLessThanOrEqual(78)
    })
    it('and leave what is drawn alone unless they have to move', () => {
      const light: Box = [200, 118, 16, 16]
      expect(settle([[200, 100, 34, 11]], [], [light], page)).toEqual([[200, 100]])
      const [at] = settle([[200, 100, 34, 11]], [[200, 100, 34, 11]], [light], page)
      expect(clear(at, 34, 11, [[200, 100, 34, 11], light])).toBe(true)
    })
  })
})
