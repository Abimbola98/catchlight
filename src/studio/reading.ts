import { useDeferredValue, useMemo } from 'react'
import { type Change, changes } from '../engine/boards.ts'
import { type Emitter, buildEmitter } from '../engine/emitter.ts'
import { type FaceReading, type Reading, type SetReading, faceOn, faces, leads, readSet } from '../engine/meter.ts'
import { type OutdoorPlan, type Outdoors, SHADE_AT, outdoorLight } from '../engine/outdoors.ts'
import { type LightItem, NAMES, type PanelItem, type SetScene, WHO, aimPoint, cameraPos } from '../engine/scene.ts'
import { viewOf } from '../engine/space.ts'
import { DEG, type Vec3, dot, len, sub, wrap180, yawOf } from '../engine/vec.ts'
import { inShot } from '../render/inShot.ts'
import { type Units, useApp } from '../state.ts'
import { formatLength, stopsOf } from '../ui/format.ts'

export interface Now {
  /** the set as it stands, with boards that follow the light turned to it and out of the picture */
  scene: SetScene
  emitters: Emitter[]
  outdoors: Outdoors | null
  reading: SetReading
}

/**
 * The main light on a face, for the words. The meter counts the last little of a light too, but someone who has lost
 * three stops of it, to leaves or to the other person in front of it, is in shade.
 */
export function mainOn({ key }: FaceReading, outdoors: Outdoors | null): Reading | null {
  const leaves = key?.id === 'sun' && outdoors ? outdoors.shade.sun : 1
  return key && key.clear * leaves >= SHADE_AT ? key : null
}
/** The pattern it makes there. */
export const patternOf = (f: FaceReading, outdoors: Outdoors | null) => mainOn(f, outdoors) && f.pattern

let last: { scene: SetScene; plan: unknown; now: Now } | null = null

const same = (a: PanelItem, b: PanelItem) => a === b || ([...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof PanelItem)[]).every((k) => a[k] === b[k])
const alike = (a: PanelItem[], b: PanelItem[]) => a.length === b.length && a.every((p, i) => same(p, b[i]))

/** A set with everything worked out. Several panels ask for the same one, so the last answer is kept. */
export function workOut(scene: SetScene, plan: OutdoorPlan): Now {
  // The plan only matters outdoors
  const key = scene.where === 'outdoor' ? plan : null
  if (last && last.scene === scene && last.plan === key) return last.now
  const outdoors = key ? outdoorLight(plan, scene.camera) : null
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  const reading = readSet(scene, outdoors?.ambient ?? null, emitters)
  // Boards that turned to the same place as before are the same boards, so the 3D views need not rebuild them
  const panels = last && alike(reading.boards, last.now.scene.panels) ? last.now.scene.panels : reading.boards
  const now = { scene: panels === scene.panels ? scene : { ...scene, panels }, emitters, outdoors, reading }
  last = { scene, plan: key, now }
  return now
}

/** The set being worked on. */
export function useNow(): Now {
  const scene = useApp((s) => s.scene)
  const plan = useApp((s) => s.plan)
  return useMemo(() => workOut(scene, plan), [scene, plan])
}

const kept = new WeakMap<Now, Map<string, Change[]>>()

/** What each reflector and flag does to the light. It may be a moment behind, so that dragging stays smooth. */
export function useChanges(): Map<string, Change[]> {
  const now = useDeferredValue(useNow())
  let c = kept.get(now)
  if (!c) kept.set(now, (c = changes(now.scene, now.outdoors?.ambient ?? null, now.emitters, now.reading.everyone)))
  return c
}

/**
 * One line's worth about a light: the reading at the face it leads on, and how it stands to `from`.
 * That is the point it aims at, or that same face for a fixed aim.
 */
export function readLight({ scene, reading, emitters }: Pick<Now, 'scene' | 'reading' | 'emitters'>, i: number): Pick<Reading, 'lux' | 'distance' | 'fromLens' | 'rise'> & { from: Vec3 } {
  const l = scene.lights[i]
  const who = leads(reading, l)
  const from = aimPoint(l.aim === 'free' ? who : l.aim, scene)!
  const r = faceOn(reading, who).lights[i]
  if (!scene.second || l.aim !== 'both') return { ...r, from }
  const to = sub(emitters[i].pos, from)
  return { lux: r.lux, from, distance: len(to), fromLens: wrap180(yawOf(to) - yawOf(sub(cameraPos(scene.camera), from))), rise: Math.asin(to[1] / (len(to) || 1)) * DEG }
}

/** The gap between two faces. Past nine stops one of them is simply dark. */
export const gapOf = (gap: number) => (Math.abs(gap) > 9 ? 'over 9 stops' : stopsOf(gap))

/** How evenly two faces are lit, in a few words. */
export function evenness({ total, second, gap }: SetReading): string {
  if (gap === null) return total ? `No light on ${NAMES.second}` : second?.total ? `No light on ${NAMES.subject}` : 'No light on either face'
  return Math.abs(gap) < 0.25 ? 'Even light on both faces' : `${NAMES[gap > 0 ? 'subject' : 'second']} is ${gapOf(gap)} brighter`
}

/** Who stands in whose light, in words. `id` is the light, or 'sun'. */
export function inTheWay({ scene, reading, outdoors }: Pick<Now, 'scene' | 'reading' | 'outdoors'>): { id: string; words: string }[] {
  if (!reading.second) return []
  return faces(reading).flatMap((f, i) => {
    const [them, other] = i ? [NAMES.second, NAMES.subject] : [NAMES.subject, NAMES.second]
    const strongest = Math.max(...f.lights.map((l) => l.open))
    const out = f.lights.flatMap((l, k) => {
      // A light that would hardly touch this face is no loss, and nor is a fifth of a stop
      if (l.open < strongest * 0.1 || l.clear > 0.87) return []
      const { tag } = scene.lights[k]
      return [{ id: l.id, words: l.clear < 0.03 ? `${other} blocks light ${tag} from ${them}.` : `${other} is in the way of light ${tag}, so ${them} gets ${stopsOf(-Math.log2(l.clear))} less of it.` }]
    })
    if (outdoors?.ambient.sun && !outdoors.shaded && f.sunClear < 0.87) out.push({ id: 'sun', words: `${other} hides ${f.sunClear < SHADE_AT ? '' : 'part of '}the sun from ${them}.` })
    return out
  })
}

const pictured = new WeakMap<Now, LightItem[]>()

/** The lights that the photo shows any of. Two panels ask, so the answer is kept. */
export function inPicture(now: Now): LightItem[] {
  let list = pictured.get(now)
  if (!list) pictured.set(now, (list = inShot(now.scene, now.emitters)))
  return list
}

/** Those lights in words. One may be there on purpose, so it is only a note. */
export function lightsShown(now: Now): string | null {
  const tags = inPicture(now).map((l) => l.tag)
  const last = tags.pop()
  return !last ? null : tags.length ? `Lights ${tags.join(', ')} and ${last} are in the picture.` : `Light ${last} is in the picture.`
}

/** What moving a light out of the picture has done, in words: how far it went, and what that changed for the people it lights. */
export function movedOut(before: Now, after: Now, id: string, units: Units): string {
  const [from, to] = [before, after].map(({ scene }) => scene.lights.find((l) => l.id === id)!)
  const d: Vec3 = [to.x - from.x, to.height - from.height, to.z - from.z]
  const way = d[1] ? (d[1] > 0 ? 'up' : 'down') : `to camera ${dot(d, viewOf(before.scene).right) > 0 ? 'right' : 'left'}`
  const then = faces(after.reading)
  const gets = faces(before.reading).flatMap((f, i) => {
    const [was, is] = [f, then[i]].map((r) => r.lights.find((l) => l.id === id)!)
    const stops = Math.log2(is.lux / was.lux)
    // Nobody sees a twentieth of a stop, or any change in the little that a light for the background spills on them
    if (!Number.isFinite(stops) || Math.abs(stops) < 0.05 || was.role === 'background') return []
    return [`${then.length > 1 ? `${NAMES[WHO[i]]} gets` : 'they get'} ${stopsOf(stops)} ${stops > 0 ? 'more' : 'less'}`]
  })
  return `It has moved ${formatLength(len(d), units)} ${way}${gets.length ? `, so ${[`${gets[0]} of it`, ...gets.slice(1)].join(' and ')}` : ''}.`
}

export const TAG_COLORS: Record<string, string> = {
  A: '#f2b84b', B: '#6fbbe8', C: '#a3cf78', D: '#e594c6', E: '#f0905f', F: '#b0a2f2', G: '#64cdb9', H: '#d8d06c', J: '#c9c9c9', K: '#c39a7d',
}
export const tagColor = (tag: string) => TAG_COLORS[tag] ?? '#c9c9c9'
