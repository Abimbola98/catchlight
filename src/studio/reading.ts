import { useDeferredValue, useMemo } from 'react'
import { type Change, changes } from '../engine/boards.ts'
import { type Emitter, buildEmitter } from '../engine/emitter.ts'
import { type SetReading, readSet } from '../engine/meter.ts'
import { type Outdoors, outdoorLight } from '../engine/outdoors.ts'
import type { PanelItem, SetScene } from '../engine/scene.ts'
import { useApp } from '../state.ts'

export interface Now {
  /** the set as it stands, with boards that follow the light turned to it */
  scene: SetScene
  emitters: Emitter[]
  outdoors: Outdoors | null
  reading: SetReading
}

/** The pattern the main light makes on the face. Under leaves so little of the sun comes through that it makes none. */
export const patternOf = ({ reading, outdoors }: Pick<Now, 'reading' | 'outdoors'>) => (reading.key?.id === 'sun' && outdoors?.shaded ? null : reading.pattern)

let last: { scene: SetScene; plan: unknown; now: Now } | null = null

const same = (a: PanelItem, b: PanelItem) => a === b || ([...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof PanelItem)[]).every((k) => a[k] === b[k])
const alike = (a: PanelItem[], b: PanelItem[]) => a.length === b.length && a.every((p, i) => same(p, b[i]))

/** The set with everything worked out. Several panels ask for this, so the last answer is kept. */
export function useNow(): Now {
  const scene = useApp((s) => s.scene)
  const plan = useApp((s) => s.plan)
  // The plan only matters outdoors
  const key = scene.where === 'outdoor' ? plan : null
  return useMemo(() => {
    if (last && last.scene === scene && last.plan === key) return last.now
    const outdoors = key ? outdoorLight(plan, scene.camera) : null
    const emitters = scene.lights.map((l) => buildEmitter(l, scene.subject, scene.camera))
    const reading = readSet(scene, outdoors?.ambient ?? null, emitters)
    // Boards that turned to the same place as before are the same boards, so the 3D views need not rebuild them
    const panels = last && alike(reading.boards, last.now.scene.panels) ? last.now.scene.panels : reading.boards
    const now = { scene: panels === scene.panels ? scene : { ...scene, panels }, emitters, outdoors, reading }
    last = { scene, plan: key, now }
    return now
  }, [scene, key, plan])
}

const kept = new WeakMap<Now, Map<string, Change[]>>()

/** What each reflector and flag does to the light. It may be a moment behind, so that dragging stays smooth. */
export function useChanges(): Map<string, Change[]> {
  const now = useDeferredValue(useNow())
  let c = kept.get(now)
  if (!c) kept.set(now, (c = changes(now.scene, now.outdoors?.ambient ?? null, now.emitters)))
  return c
}

export const TAG_COLORS: Record<string, string> = {
  A: '#f2b84b', B: '#6fbbe8', C: '#a3cf78', D: '#e594c6', E: '#f0905f', F: '#b0a2f2', G: '#64cdb9', H: '#d8d06c', J: '#c9c9c9', K: '#c39a7d',
}
export const tagColor = (tag: string) => TAG_COLORS[tag] ?? '#c9c9c9'
