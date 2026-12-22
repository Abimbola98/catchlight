import { useMemo } from 'react'
import { type Emitter, buildEmitter } from '../engine/emitter.ts'
import { type SetReading, readSet } from '../engine/meter.ts'
import { type Outdoors, outdoorLight } from '../engine/outdoors.ts'
import type { SetScene } from '../engine/scene.ts'
import { useApp } from '../state.ts'

export interface Now {
  scene: SetScene
  emitters: Emitter[]
  outdoors: Outdoors | null
  reading: SetReading
}

let last: { scene: SetScene; plan: unknown; now: Now } | null = null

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
    const now = { scene, emitters, outdoors, reading: readSet(scene, outdoors?.ambient ?? null, emitters) }
    last = { scene, plan: key, now }
    return now
  }, [scene, key, plan])
}

export const TAG_COLORS: Record<string, string> = {
  A: '#f2b84b', B: '#6fbbe8', C: '#a3cf78', D: '#e594c6', E: '#f0905f', F: '#b0a2f2', G: '#64cdb9', H: '#d8d06c', J: '#c9c9c9', K: '#c39a7d',
}
export const tagColor = (tag: string) => TAG_COLORS[tag] ?? '#c9c9c9'
