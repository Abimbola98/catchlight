/**
 * What travels between devices: saved sets, kit, custom lights and the outdoor plan, as a flat list of small things
 * that each carry the time they last changed.
 *
 * Two copies are put together one thing at a time and the later change wins, so devices that were changed separately
 * keep each other's work. A deletion is a change as well, to nothing, and is remembered. Otherwise a deleted set would
 * come back from the next device that had not heard. Something that is only missing is never taken as deleted.
 */

import type { CustomLight } from '../engine/gear.ts'
import type { OutdoorPlan } from '../engine/outdoors.ts'
import type { SavedSetup } from '../state.ts'

export interface Entry {
  /** when it last changed, in milliseconds; 0 if nobody has touched it, and then it is never sent */
  at: number
  /** null once it is deleted */
  value: unknown
}

/** By name: `plan`, `set/<id>`, `kit/<light>` or `light/<id>` for one they typed in. */
export type Entries = Record<string, Entry>

/** When things last changed on this device, by the same names. A saved set carries its own time until it is deleted. */
export type Stamps = Record<string, number>

/** The date of anything kept before the app wrote dates down. */
export const LONG_AGO = 1e9

/** The part of what the app remembers that travels. */
export interface Travelling {
  plan: OutdoorPlan
  saved: SavedSetup[]
  kit: Record<string, number>
  custom: CustomLight[]
  stamps: Stamps
}

/** What `mine` holds that changed after `theirs` did, or that they have not got. */
export const newer = (mine: Entries, theirs: Entries): Entries =>
  Object.fromEntries(Object.entries(mine).filter(([name, e]) => e.at > (theirs[name]?.at ?? 0)))

/** Both copies put together. Where they changed at the same moment, the first one stands. */
export const merge = (first: Entries, second: Entries): Entries => ({ ...first, ...newer(second, first) })

/** Whether something from outside is a list of dated things. What is in them is for the app to check. */
export function isEntries(v: unknown): v is Entries {
  return !!v && typeof v === 'object' && !Array.isArray(v) &&
    Object.values(v).every((e) => !!e && typeof e === 'object' && Number.isFinite(e.at) && e.value !== undefined)
}

export function toEntries(t: Travelling): Entries {
  const at = (name: string) => t.stamps[name] ?? 0
  // Whatever has a date and is no longer here was deleted
  const out: Entries = Object.fromEntries(Object.entries(t.stamps).map(([name, when]) => [name, { at: when, value: null }]))
  for (const { id, at: when, name, scene } of t.saved) out[`set/${id}`] = { at: when || LONG_AGO, value: { name, scene } }
  for (const [id, count] of Object.entries(t.kit)) out[`kit/${id}`] = { at: at(`kit/${id}`), value: count }
  for (const c of t.custom) out[`light/${c.id}`] = { at: at(`light/${c.id}`), value: c }
  // Shade is worked out again on each device
  out.plan = { at: at('plan'), value: { ...t.plan, mapShade: null } }
  return out
}

/** Dates whatever differs between two moments on this device. A change always counts as later than what it changed, even if this clock runs behind. */
export function stamped(was: Travelling, is: Travelling, now: (name: string) => number): Stamps {
  const names: string[] = []
  if (is.plan !== was.plan) names.push('plan')
  if (is.saved !== was.saved) for (const s of was.saved) if (!is.saved.some((x) => x.id === s.id)) names.push(`set/${s.id}`)
  if (is.kit !== was.kit) for (const id of Object.keys({ ...was.kit, ...is.kit })) if (is.kit[id] !== was.kit[id]) names.push(`kit/${id}`)
  if (is.custom !== was.custom) for (const c of [...was.custom, ...is.custom]) if (was.custom.includes(c) !== is.custom.includes(c)) names.push(`light/${c.id}`)
  if (!names.length) return was.stamps
  const before = toEntries(was)
  return { ...was.stamps, ...Object.fromEntries(names.map((name) => [name, Math.max(now(name), (before[name]?.at ?? 0) + 1)])) }
}
