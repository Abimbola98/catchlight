/** Everything the app remembers: the set, undo history, saved set-ups, the user's kit and the outdoor plan. */

import { type StateCreator, create } from 'zustand'
import { standNew } from './engine/boards.ts'
import { buildEmitter } from './engine/emitter.ts'
import { type CustomLight, lightSpec, setCustomLights } from './engine/gear.ts'
import { type OutdoorPlan, type Shade, outdoorLight } from './engine/outdoors.ts'
import { MY_LIGHT, TAGS, buildRecipe, lightAround, newId, panelAround, personBeside } from './engine/presets.ts'
import { type LightItem, type PanelItem, type SetScene, type Subject, type Who, middle, people, withSecond, without } from './engine/scene.ts'
import { localDate, sunDay, zoneOffset, zonedTime } from './engine/sun.ts'
import { wrap180 } from './engine/vec.ts'
import { type Entries, LONG_AGO, type Stamps, stamped, toEntries } from './sync/entries.ts'

export type Selection = { kind: 'light' | 'panel'; id: string } | { kind: Who | 'camera' | 'set' } | null
export type Units = 'm' | 'ft'
export type Stage = 'plan' | 'side' | 'set'

export interface SavedSetup {
  id: string
  name: string
  at: number
  scene: SetScene
}

interface Kept {
  scene: SetScene
  plan: OutdoorPlan
  saved: SavedSetup[]
  /** how many of each light the user owns */
  kit: Record<string, number>
  custom: CustomLight[]
  units: Units
  /** when the things that travel between devices last changed here */
  stamps: Stamps
}

export interface AppState extends Kept {
  mode: 'studio' | 'location'
  stage: Stage
  selected: Selection
  past: SetScene[]
  future: SetScene[]
  setMode: (m: AppState['mode']) => void
  setStage: (s: Stage) => void
  select: (s: Selection) => void
  /** Change the set. Edits sharing a `key` in quick succession count as one step for undo. */
  edit: (fn: (s: SetScene) => SetScene, key?: string) => void
  undo: () => void
  redo: () => void
  load: (s: SetScene) => void
  addLight: (specId: string) => void
  addPanel: (kind: string) => void
  /** Put a second person on set, or do nothing if there are two. */
  addPerson: () => void
  /** Take one of two people off the set. The other becomes the only one. */
  removePerson: (who: Who) => void
  duplicate: () => void
  removeSelected: () => void
  save: (name: string) => void
  forget: (id: string) => void
  own: (specId: string, count: number) => void
  addCustom: (c: CustomLight) => void
  removeCustom: (id: string) => void
  setUnits: (u: Units) => void
  setPlan: (p: Partial<OutdoorPlan>) => void
}

/** Tells what hides the sun from the pin; the map supplies this once it has the buildings. */
let findShade: ((p: OutdoorPlan) => Shade | null) | null = null
export function setShadeFinder(f: typeof findShade) {
  findShade = f
  const s = useApp.getState()
  const mapShade = f?.(s.plan) ?? null
  if (JSON.stringify(mapShade) !== JSON.stringify(s.plan.mapShade)) useApp.setState({ plan: { ...s.plan, mapShade } })
}

/** A city per time zone, so the map opens somewhere sensible without asking where the user is. */
export const CITIES: Record<string, [name: string, lat: number, lon: number]> = {
  'Europe/London': ['London', 51.5072, -0.0765],
  'Europe/Dublin': ['Dublin', 53.3382, -6.2591],
  'Europe/Paris': ['Paris', 48.8634, 2.3275],
  'Europe/Berlin': ['Berlin', 52.5186, 13.3730],
  'Europe/Madrid': ['Madrid', 40.4154, -3.7074],
  'Europe/Rome': ['Rome', 41.9107, 12.4767],
  'Europe/Amsterdam': ['Amsterdam', 52.3573, 4.8828],
  'Europe/Lisbon': ['Lisbon', 38.7072, -9.1372],
  'Europe/Stockholm': ['Stockholm', 59.3313, 18.0716],
  'Europe/Athens': ['Athens', 37.9755, 23.7348],
  'Africa/Lagos': ['Lagos', 6.4474, 3.4023],
  'Africa/Accra': ['Accra', 5.5471, -0.1925],
  'Africa/Nairobi': ['Nairobi', -1.2897, 36.8166],
  'Africa/Johannesburg': ['Johannesburg', -26.2023, 28.0315],
  'America/New_York': ['New York', 40.7024, -73.9962],
  'America/Toronto': ['Toronto', 43.6374, -79.3880],
  'America/Chicago': ['Chicago', 41.8826, -87.6226],
  'America/Denver': ['Denver', 39.7390, -104.9877],
  'America/Los_Angeles': ['Los Angeles', 34.0560, -118.2465],
  'America/Sao_Paulo': ['São Paulo', -23.5874, -46.6576],
  'Asia/Dubai': ['Dubai', 25.1930, 55.2768],
  'Asia/Kolkata': ['Mumbai', 18.9225, 72.8341],
  'Asia/Singapore': ['Singapore', 1.2868, 103.8545],
  'Asia/Tokyo': ['Tokyo', 35.6700, 139.6950],
  'Australia/Sydney': ['Sydney', -33.8587, 151.2140],
  'Pacific/Auckland': ['Auckland', -36.8590, 174.7750],
}

function firstPlan(): OutdoorPlan {
  let zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/London'
  if (!CITIES[zone]) {
    // Same clock, nearest listed city; otherwise London
    const now = Date.now()
    zone = Object.keys(CITIES).find((z) => zoneOffset(now, z) === zoneOffset(now, zone)) ?? 'Europe/London'
  }
  const [name, lat, lon] = CITIES[zone]
  const date = localDate(Date.now(), zone)
  const start = zonedTime(date, 0, zone)
  const day = sunDay({ lat, lon }, start, start + 86400000)
  const minutes = day.sunset ? Math.round((day.sunset - start) / 60000 / 5) * 5 - 60 : 15 * 60
  return { name, lat, lon, zone, date, minutes, heading: 300, sky: 'clear', ground: 'paving', shade: 'auto', mapShade: null }
}

/** Whether the pin is still where the app put it, so this is not yet a place they chose. */
const unplaced = ({ zone, lat, lon }: OutdoorPlan) => CITIES[zone]?.[1] === lat && CITIES[zone][2] === lon

const FIRST_KIT: Record<string, number> = { [MY_LIGHT]: 2 }

/** Spots the app used to open on that turned out to be in the river or beside a wall. */
const RETIRED: Record<string, string> = { '51.5055,-0.0754': 'Europe/London', '51.5049,-0.0778': 'Europe/London', '51.5071,-0.077': 'Europe/London', '25.1955,55.275': 'Asia/Dubai' }

/** A kept plan made ready to open again: days that have passed become today. Null if it is damaged. */
export function reopen(v: unknown, now = Date.now()): OutdoorPlan | null {
  const p = v as OutdoorPlan
  const within = (x: unknown, most: number) => typeof x === 'number' && Math.abs(x) <= most
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !within(p.lat, 90) || !within(p.lon, 180) || !within(p.minutes, 1440) || !within(p.heading, 360) || !/^\d{4}-\d\d-\d\d$/.test(p.date)) return null
  try {
    const today = localDate(now, p.zone)
    const [, lat, lon] = CITIES[RETIRED[`${p.lat},${p.lon}`]] ?? [p.name, p.lat, p.lon]
    return { ...firstPlan(), ...p, lat, lon, date: p.date < today ? today : p.date, mapShade: null }
  } catch {
    return null // a time zone this browser does not know
  }
}

const KEY = 'catchlight:1'

function restore(): Partial<Kept> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const k = JSON.parse(raw) as Partial<Kept>
    if (k.scene && !isScene(k.scene)) delete k.scene
    k.saved = (k.saved ?? []).filter((s) => isScene(s.scene))
    k.plan = reopen(k.plan) ?? firstPlan()
    k.stamps ??= firstStamps(k.plan, k.kit, k.custom)
    return k
  } catch {
    return {}
  }
}

/** Dates for what was kept before anything had one. They are long ago, so any change made since is later. What the app itself started with gets none. */
function firstStamps(plan: OutdoorPlan, kit = FIRST_KIT, custom: CustomLight[] = []): Stamps {
  const names = Object.keys({ ...FIRST_KIT, ...kit }).filter((id) => kit[id] !== FIRST_KIT[id]).map((id) => `kit/${id}`).concat(custom.map((c) => `light/${c.id}`))
  return { plan: unplaced(plan) ? 1 : LONG_AGO, ...Object.fromEntries(names.map((name) => [name, LONG_AGO])) }
}

/** Enough of a check to keep a damaged or foreign file from breaking the app. */
export function isScene(v: unknown): v is SetScene {
  const s = v as SetScene
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  const pos = (x: unknown) => num(x) && (x as number) > 0
  const person = (p: Subject) => num(p.x) && num(p.z) && num(p.tall)
  const c = s?.camera
  const camOk =
    !!c && typeof c === 'object' && num(c.x) && num(c.z) && pos(c.aperture) && pos(c.focal) && (c.sensor === undefined || pos(c.sensor)) &&
    (c.focus === undefined || c.focus === 'subject' || c.focus === 'second' || c.focus === 'both' || (c.focus === 'manual' && pos(c.focusDistance))) &&
    (c.focusDistance === undefined || pos(c.focusDistance)) &&
    (c.blades === undefined || (Number.isInteger(c.blades) && (c.blades === 0 || (c.blades >= 5 && c.blades <= 15))))
  return (
    !!s && typeof s === 'object' && Array.isArray(s.lights) && Array.isArray(s.panels) && !!s.subject && camOk && !!s.backdrop && !!s.room &&
    person(s.subject) && (!s.second || person(s.second)) &&
    s.lights.every((l) => typeof l.id === 'string' && typeof l.specId === 'string' && num(l.x) && num(l.z) && num(l.height) && num(l.power)) &&
    s.panels.every((p) => typeof p.id === 'string' && num(p.x) && num(p.z) && num(p.w) && num(p.h))
  )
}

/** The same for a light they typed in. */
export function isCustomLight(v: unknown): v is CustomLight {
  const c = v as CustomLight
  return !!c && typeof c === 'object' && typeof c.id === 'string' && typeof c.name === 'string' && (c.kind === 'flash' || c.kind === 'led') && c.power > 0 && Number.isFinite(c.power) && (c.figure === undefined || c.figure > 0)
}

const kept = restore()
setCustomLights(kept.custom ?? [])

let lastKey = ''
let lastAt = 0

/** Someone who is no longer on set cannot stay selected. */
const still = (sel: Selection, s: SetScene): Selection => (sel?.kind === 'second' && !s.second ? null : sel)

export const nextTag = (lights: LightItem[]) => TAGS.find((t) => !lights.some((l) => l.tag === t)) ?? '+'

/**
 * Dates every change made on this device, so that devices can tell whose is later. What another device changed comes in
 * by `receive`, with its own dates. A plan whose pin they never placed gets a date before LONG_AGO: it travels, but on a
 * new phone it must not replace the shoot they planned on another device.
 */
const dated = (make: StateCreator<AppState>): StateCreator<AppState> => (put, get, api) =>
  make((change) => put((s) => {
    const next = { ...s, ...(typeof change === 'function' ? change(s) : change) }
    return { ...next, stamps: stamped(s, next, (name) => (name === 'plan' && unplaced(next.plan) ? Date.now() / 1e6 : Date.now())) }
  }), get, api)

export const useApp = create<AppState>()(dated((set, get) => ({
  scene: buildRecipe('rembrandt'),
  plan: firstPlan(),
  saved: [],
  kit: FIRST_KIT,
  custom: [],
  units: 'm',
  stamps: {},
  ...kept,
  mode: 'studio',
  stage: 'plan',
  selected: null,
  past: [],
  future: [],

  setMode: (mode) => set({ mode }),
  setStage: (stage) => set({ stage }),
  select: (selected) => set({ selected }),

  edit: (fn, key) => {
    const { scene, past } = get()
    const next = fn(scene)
    if (next === scene) return
    const now = Date.now()
    const same = !!key && key === lastKey && now - lastAt < 900
    lastKey = key ?? ''
    lastAt = now
    set({ scene: next, future: [], past: same ? past : [...past.slice(-99), scene] })
  },
  undo: () => {
    const { past, scene, future, selected } = get()
    if (!past.length) return
    lastKey = ''
    const back = past[past.length - 1]
    set({ scene: back, past: past.slice(0, -1), future: [scene, ...future], selected: still(selected, back) })
  },
  redo: () => {
    const { past, scene, future, selected } = get()
    if (!future.length) return
    lastKey = ''
    set({ scene: future[0], past: [...past, scene], future: future.slice(1), selected: still(selected, future[0]) })
  },
  load: (s) => {
    get().edit(() => structuredClone(s))
    set({ selected: null })
  },

  addLight: (specId) => {
    const { scene, edit } = get()
    if (scene.lights.length >= TAGS.length) return
    // Somewhere useful that is not already taken
    const at = middle(scene)
    const spots: [number, number, number][] = [[-45, 1.4, 2.1], [140, 1.6, 1.8], [40, 1.4, 1.9], [-140, 1.6, 1.8], [90, 1.6, 1.8], [-90, 1.6, 1.8], [0, 1.5, 2.3], [180, 1.6, 1.2]]
    const free = spots.find(([a, d]) => {
      const x = at.x + Math.sin((a * Math.PI) / 180) * d
      const z = at.z + Math.cos((a * Math.PI) / 180) * d
      return scene.lights.every((l) => Math.hypot(l.x - x, l.z - z) > 0.7)
    }) ?? [20 * scene.lights.length, 1.9, 2]
    const spec = lightSpec(specId)
    const l = lightAround(specId, spec.kind === 'led' || specId === MY_LIGHT || spec.power >= 100 ? 'octa-85' : spec.own[0].id, free[0], free[1], free[2])
    l.tag = nextTag(scene.lights)
    if (scene.second) l.aim = 'both'
    l.x += at.x
    l.z += at.z
    l.power = spec.kind === 'led' ? 0 : -3
    edit((s) => ({ ...s, lights: [...s.lights, l] }))
    set({ selected: { kind: 'light', id: l.id } })
  },
  addPanel: (kind) => {
    const { scene, plan, edit } = get()
    if (scene.panels.length >= 8) return
    const key = scene.lights.find((l) => l.on)
    const side = key ? -Math.sign(key.x - middle(scene).x || -1) : 1
    // Beside whoever is nearer that side, in case there is nowhere better
    const at = people(scene).reduce((a, b) => (side * (b.x - a.x) > 0 ? b : a))
    const beside = panelAround(kind, side * (62 + 24 * scene.panels.length), kind.startsWith('vflat') ? 1 : 0.8, kind.startsWith('vflat') ? undefined : 1.35)
    beside.x += at.x
    beside.z += at.z
    const ambient = scene.where === 'outdoor' ? outdoorLight(plan, scene.camera).ambient : null
    const p = standNew(beside, scene, ambient, scene.lights.map((l) => buildEmitter(l, scene, scene.camera)))
    edit((s) => ({ ...s, panels: [...s.panels, p] }))
    set({ selected: { kind: 'panel', id: p.id } })
  },
  addPerson: () => {
    if (get().scene.second) return
    get().edit((s) => withSecond(s, personBeside(s)))
    set({ selected: { kind: 'second' } })
  },
  removePerson: (who) => {
    const { selected, scene, edit } = get()
    if (!scene.second) return
    edit((s) => without(s, who))
    if (selected?.kind === 'subject' || selected?.kind === 'second') set({ selected: null })
  },
  duplicate: () => {
    const { selected, scene, edit } = get()
    const over = (x: number) => 2 * middle(scene).x - x
    if (selected?.kind === 'light') {
      const l = scene.lights.find((x) => x.id === selected.id)
      if (!l || scene.lights.length >= TAGS.length) return
      const copy = { ...l, id: newId(), tag: nextTag(scene.lights), x: over(l.x), yaw: wrap180(-l.yaw) }
      // A mirrored light looks after the other person
      if (scene.second && copy.aim === 'subject') copy.aim = 'second'
      else if (copy.aim === 'second') copy.aim = 'subject'
      if (Math.abs(copy.x - l.x) < 0.3) copy.x += 0.8
      edit((s) => ({ ...s, lights: [...s.lights, copy] }))
      set({ selected: { kind: 'light', id: copy.id } })
    } else if (selected?.kind === 'panel') {
      const p = scene.panels.find((x) => x.id === selected.id)
      if (!p || scene.panels.length >= 8) return
      const copy: PanelItem = { ...p, id: newId(), x: over(p.x), yaw: wrap180(-p.yaw) }
      // So does a mirrored reflector
      if (scene.second && p.aim === 'light' && p.onto !== 'both') copy.onto = p.onto === 'second' ? 'subject' : 'second'
      if (Math.abs(copy.x - p.x) < 0.2) copy.x += 0.6
      edit((s) => ({ ...s, panels: [...s.panels, copy] }))
      set({ selected: { kind: 'panel', id: copy.id } })
    }
  },
  removeSelected: () => {
    const { selected, edit, removePerson } = get()
    if (selected?.kind === 'subject' || selected?.kind === 'second') return removePerson(selected.kind)
    if (selected?.kind === 'light') edit((s) => ({ ...s, lights: s.lights.filter((l) => l.id !== selected.id) }))
    else if (selected?.kind === 'panel') edit((s) => ({ ...s, panels: s.panels.filter((p) => p.id !== selected.id) }))
    else return
    set({ selected: null })
  },

  save: (name) => {
    const { scene, saved } = get()
    const named = { ...structuredClone(scene), name }
    const old = saved.find((s) => s.name.toLowerCase() === name.toLowerCase())
    const entry = { id: old?.id ?? newId(), name, at: Math.max(Date.now(), (old?.at ?? 0) + 1), scene: named }
    set({ saved: [entry, ...saved.filter((s) => s !== old)], scene: named })
  },
  forget: (id) => set({ saved: get().saved.filter((s) => s.id !== id) }),
  own: (specId, count) => {
    const kit = { ...get().kit }
    if (count > 0) kit[specId] = count
    else delete kit[specId]
    set({ kit })
  },
  addCustom: (c) => {
    const custom = [...get().custom, c]
    setCustomLights(custom)
    set({ custom, kit: { ...get().kit, [c.id]: 1 } })
  },
  removeCustom: (id) => {
    const custom = get().custom.filter((c) => c.id !== id)
    setCustomLights(custom)
    const kit = { ...get().kit }
    delete kit[id]
    set({ custom, kit })
  },
  setUnits: (units) => set({ units }),
  setPlan: (p) => {
    const plan = { ...get().plan, ...p }
    // A new place, day or time makes the last shade answer out of date
    if ('lat' in p || 'lon' in p || 'date' in p || 'minutes' in p) plan.mapShade = findShade?.(plan) ?? null
    set({ plan })
  },
})))

/** What another device kept under this name, ready to use here. Undefined if it is damaged, or of a kind this version does not know. */
function opened(name: string, v: unknown) {
  try {
    if (name === 'plan') return reopen(v) ?? undefined
    if (v === null && /^(set|kit|light)\//.test(name)) return null
    if (name.startsWith('set/')) {
      const s = v as SavedSetup
      return typeof s.name === 'string' && isScene(s.scene) ? { name: s.name, scene: s.scene } : undefined
    }
    if (name.startsWith('kit/')) return Number.isInteger(v) && (v as number) > 0 ? (v as number) : undefined
    if (name.startsWith('light/')) return isCustomLight(v) ? v : undefined
  } catch { /* damaged */ }
  return undefined
}

/** Takes in what other devices changed. Anything changed later here stays, and so does anything whose replacement cannot be used. */
export function receive(entries: Entries) {
  const s = useApp.getState()
  const mine = toEntries(s)
  const news = Object.entries(entries).flatMap(([name, { at, value: v }]) => {
    const had = mine[name]
    if (had && had.at > at) return []
    const value = opened(name, v)
    if (value === undefined || (had?.at === at && JSON.stringify(had.value) === JSON.stringify(value))) return []
    return [{ name, at, value }]
  })
  if (!news.length) return
  const stamps = { ...s.stamps }
  const kit = { ...s.kit }
  let { plan, saved, custom } = s
  for (const { name, at, value } of news) {
    const id = name.slice(name.indexOf('/') + 1)
    stamps[name] = at
    if (name === 'plan') {
      plan = value as OutdoorPlan
      plan.mapShade = findShade?.(plan) ?? null
    } else if (name.startsWith('set/')) {
      saved = saved.filter((x) => x.id !== id)
      if (value) saved.push({ id, at, ...(value as Pick<SavedSetup, 'name' | 'scene'>) })
    } else if (name.startsWith('kit/')) {
      if (value) kit[id] = value as number
      else delete kit[id]
    } else custom = [...custom.filter((c) => c.id !== id), ...(value ? [value as CustomLight] : [])]
  }
  if (saved !== s.saved) saved.sort((a, b) => b.at - a.at)
  setCustomLights(custom)
  useApp.setState({ plan, saved, kit, custom, stamps })
}

let timer = 0
useApp.subscribe((s, old) => {
  if (s.scene === old.scene && s.plan === old.plan && s.saved === old.saved && s.kit === old.kit && s.custom === old.custom && s.units === old.units && s.stamps === old.stamps) return
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    const k: Kept = { scene: s.scene, plan: s.plan, saved: s.saved, kit: s.kit, custom: s.custom, units: s.units, stamps: s.stamps }
    try {
      localStorage.setItem(KEY, JSON.stringify(k))
    } catch {
      // Storage full or blocked: the app still works, it just will not remember
    }
  }, 300)
})
