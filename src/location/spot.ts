/** What the sun does through one day at the pin, with the buildings, hills and trees round it. */

import tzLookup from '@photostructure/tz-lookup'
import { create } from 'zustand'
import type { SkyKind } from '../engine/atmosphere.ts'
import { lightSpec } from '../engine/gear.ts'
import { brighter, faces, readSet } from '../engine/meter.ts'
import { OPEN, type OutdoorPlan, type Shade, WALL, bearingToYaw, outdoorLight, planMoment, sunKind } from '../engine/outdoors.ts'
import { APERTURES, ISOS, SHUTTERS, apertureFor, flashShutterFactor, luxSecondsFor, nearestMark } from '../engine/photometry.ts'
import type { CameraRig, SetScene } from '../engine/scene.ts'
import { RISE, type SunDay, type SunPosition, sunDay, sunPosition, zonedTime } from '../engine/sun.ts'
import { RAD, clamp } from '../engine/vec.ts'
import { setShadeFinder, useApp } from '../state.ts'
import type { Now } from '../studio/reading.ts'
import { type Building, buildingsIn, floorAt, inside, metreAt, skyline, skylineAt, toMercator, woodsIn } from './buildings.ts'
import { type Land, horizon, landRound } from './land.ts'
import { type Glade, type Stand, type Tree, along, isBare, standRound, through, treesRound } from './trees.ts'

/** Buildings farther off than this, in metres, only matter in the last minutes of the day. */
export const REACH = 600
/** Metres from the ground to the eyes. */
const EYE = 1.6

type Part = 'loading' | 'ready' | 'failed'
/** The buildings and woods, which the first answer waits for, then the land and the single trees. */
type Name = 'state' | 'hills' | 'trees'

/** What the sun can go behind, as seen from the spot. */
export interface Round {
  /** degrees above level by compass bearing: the rooftops, and the land */
  line: Float32Array | null
  ridge: Float32Array | null
  stand: Stand | null
}

export interface Spot extends Round, Record<Name, Part> {
  at: string
  /** metres above the street, when standing on a roof */
  floor: number
  /** what all that was worked out from */
  houses: Building[]
  woods: Building[]
  singles: Tree[]
  land: Land | null
}
const BLANK: Omit<Spot, 'at'> = { state: 'loading', hills: 'loading', trees: 'loading', line: null, ridge: null, stand: null, floor: 0, houses: [], woods: [], singles: [], land: null }
export const useSpot = create<Spot>()(() => ({ ...BLANK, at: '' }))

export const keyOf = (p: { lat: number; lon: number }) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`

/** The land itself hides the sun, whatever else does. */
export const landHides = (r: Round, sun: SunPosition) => !!r.ridge && sun.altitude < skylineAt(r.ridge, sun.azimuth)

/** What the sun is behind, and the share of its light that still reaches the spot. */
function between(r: Round, sun: SunPosition, bare: boolean, glade = r.stand && along(r.stand, sun.azimuth)): [Shade['by'], share: number] {
  if (r.line && sun.altitude < skylineAt(r.line, sun.azimuth)) return ['building', 0]
  if (landHides(r, sun)) return ['hill', 0]
  const share = glade ? through(glade, sun.altitude, bare) : 1
  return share > 0.99 ? [null, 1] : ['tree', share]
}

export function shadeFrom(r: Round, sun: SunPosition, bare: boolean): Shade {
  if (sun.altitude <= RISE) return OPEN
  const [by, share] = between(r, sun, bare)
  if (by === 'building') return WALL
  // Of the light from an even sky, the part that comes in over the hills all round
  if (by === 'hill') return { by, sun: 0, sky: r.ridge!.reduce((t, h) => t + Math.cos(h * RAD) ** 2, 0) / r.ridge!.length }
  // Trees in leaf are taken to hide as much of the sky as walls do, and bare ones less: an estimate
  return by ? { by, sun: share, sky: WALL.sky + (1 - WALL.sky) * share } : OPEN
}

const shadeAt = (p: OutdoorPlan): Shade | null => {
  const s = useSpot.getState()
  return s.state === 'ready' && s.at === keyOf(p) ? shadeFrom(s, sunPosition(planMoment(p), p), isBare(p.lat, p.date)) : null
}

let job: Promise<void> | null = null

/**
 * Loads what stands round the pin and works out what it hides. The buildings answer first. The land and the single
 * trees are added when they come, and either can fail without spoiling the rest. Asking again tries only what failed.
 */
export function survey(place: { lat: number; lon: number }): Promise<void> {
  const at = keyOf(place)
  const now = useSpot.getState()
  if (job && now.at === at && ![now.state, now.hills, now.trees].includes('failed')) return job
  if (now.at !== at) {
    useSpot.setState({ ...BLANK, at })
    setShadeFinder(shadeAt)
  }
  const spot = toMercator(place.lon, place.lat)
  const r = REACH * metreAt(place.lat)
  const box: [number, number, number, number] = [spot[0] - r, spot[1] - r, spot[0] + r, spot[1] + r]
  const add = async (name: Name, find: () => Promise<Partial<Spot>>) => {
    // The pin may have moved on while the last thing was coming
    if (useSpot.getState().at !== at || useSpot.getState()[name] === 'ready') return
    useSpot.setState({ [name]: 'loading' })
    const found: Partial<Spot> = await find().then((f) => ({ ...f, [name]: 'ready' }), () => ({ [name]: 'failed' }))
    if (useSpot.getState().at !== at) return
    const s = { ...useSpot.getState(), ...found }
    // A tree in a wood is counted with the wood, whichever of the two comes first. The list stays the same one unless
    // a tree goes from it, because the map and the 3D place are drawn again when it changes
    const inWood = (t: Tree) => s.woods.some((w) => inside([t.x, t.y], w))
    const singles = s.singles.some(inWood) ? s.singles.filter((t) => !inWood(t)) : s.singles
    const floor = floorAt(spot, s.houses)
    const rise = s.land?.rise
    useSpot.setState({
      ...found, singles, floor,
      line: s.state === 'ready' ? skyline(spot, place.lat, s.houses, 720, EYE, rise) : null,
      ridge: rise ? horizon(rise, floor + EYE) : null,
      stand: standRound(spot, place.lat, singles, s.woods, rise, floor + EYE),
    })
    setShadeFinder(shadeAt)
  }
  job = (async () => {
    await add('state', async () => ({ houses: await buildingsIn(box), woods: await woodsIn(box) }))
    await Promise.all([
      add('hills', async () => ({ land: await landRound(place) })),
      add('trees', async () => ({ singles: await treesRound(place) })),
    ])
  })()
  return job
}

/** Ready-made name for a spot picked on the map rather than searched for. */
const coordinates = (lat: number, lon: number) => `${Math.abs(lat).toFixed(4)}°${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(4)}°${lon < 0 ? 'W' : 'E'}`

export function standAt(lat: number, lon: number, name?: string) {
  const { plan, setPlan } = useApp.getState()
  let zone = plan.zone
  try {
    zone = tzLookup(lat, lon)
  } catch { /* outside the time zone map: keep the clock as it is */ }
  const moved = Math.hypot((lat - plan.lat) * 111, (lon - plan.lon) * 111 * Math.cos(lat * RAD))
  setPlan({ lat, lon, zone, name: name ?? (moved < 1.5 && !plan.name.includes('°') ? plan.name : coordinates(lat, lon)) })
}

/** Wall-clock minutes after midnight. */
export function clockMinutes(ms: number, zone: string): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(ms).split(':').map(Number)
  return h * 60 + m
}
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`

type Span = [from: number, to: number]
export interface DayLine {
  sun: SunDay
  /** trees that drop their leaves are taken to stand bare that day */
  bare: boolean
  steps: { minutes: number; altitude: number; azimuth: number; roof: number; land: number; glade: Glade | null; light: ReturnType<typeof sunKind> }[]
  /** wall-clock spans with the sun on this spot */
  lit: Span[]
  /** and spans when it only comes through trees */
  thin: Span[]
}

/** The longest three spells in words, in the order they come. */
export function spells(list: Span[]): string {
  const long = [...list].sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, 3).sort((a, b) => a[0] - b[0])
  return long.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(', ') + (list.length > 3 ? ', and shorter spells' : '')
}

export function dayLine(p: { lat: number; lon: number; date: string; zone: string }, r: Round | null): DayLine {
  const start = zonedTime(p.date, 0, p.zone)
  const end = zonedTime(p.date, 1440, p.zone)
  const bare = isBare(p.lat, p.date)
  const steps: DayLine['steps'] = []
  const spans: Record<DayLine['steps'][0]['light'], Span[]> = { full: [], thin: [], none: [] }
  for (let minutes = 0; minutes <= 1440; minutes += 5) {
    const s = sunPosition(zonedTime(p.date, minutes, p.zone), p)
    const glade = r?.stand && s.altitude > -2 ? along(r.stand, s.azimuth) : null
    const light = s.altitude <= 0 ? 'none' : r ? sunKind(between(r, s, bare, glade)[1]) : 'full'
    steps.push({ minutes, altitude: s.altitude, azimuth: s.azimuth, roof: r?.line ? skylineAt(r.line, s.azimuth) : 0, land: r?.ridge ? skylineAt(r.ridge, s.azimuth) : 0, glade, light })
    const last = spans[light].at(-1)
    if (last && minutes - last[1] <= 5) last[1] = minutes
    else spans[light].push([minutes, minutes])
  }
  const real = (list: Span[]) => list.filter(([a, b]) => b > a)
  return { sun: sunDay(p, start, end), bare, steps, lit: real(spans.full), thin: real(spans.thin) }
}

/** A sensible portrait exposure for this much light on the face, in whole clicks. */
export function expose(lux: number): Pick<CameraRig, 'aperture' | 'shutter' | 'iso'> {
  let aperture = 2.8
  let iso = 100
  let shutter = (aperture / apertureFor(lux, iso)) ** 2
  if (shutter < 1 / 8000) {
    shutter = 1 / 8000
    aperture = Math.min(22, apertureFor(lux * shutter, iso))
  }
  if (shutter > 1 / 160) {
    iso = Math.min(1600, (100 * shutter) / (1 / 160))
    shutter = (aperture / apertureFor(lux, iso)) ** 2
  }
  if (shutter > 1 / 60) {
    iso = Math.min(12800, (iso * shutter) / (1 / 60))
    shutter = Math.min(1 / 4, (aperture / apertureFor(lux, iso)) ** 2)
  }
  return {
    aperture: APERTURES[nearestMark(APERTURES, aperture)].value, shutter: SHUTTERS[nearestMark(SHUTTERS, shutter)].value, iso: ISOS[nearestMark(ISOS, iso)].value,
  }
}

/** The same people and framing, lit by daylight alone and exposed for the face, or the brighter of two. */
export function naturalNow(scene: SetScene, plan: OutdoorPlan): Now {
  const bare: SetScene = { ...scene, where: 'outdoor', lights: [], panels: [], camera: { ...scene.camera, nd: 0, wb: 5600, shutter: 1, iso: 100 } }
  const perSecond = brighter(readSet(bare, outdoorLight(plan, bare.camera).ambient, [])).total
  // White balance as people set it: shade and cloud presets, and daylight otherwise so that a low sun stays warm
  const first = outdoorLight(plan, bare.camera)
  const wb = first.shaded || first.altitude < -0.27 ? 7500 : plan.sky === 'overcast' ? 6500 : 5600
  const camera = { ...bare.camera, ...expose(perSecond), wb }
  const outdoors = outdoorLight(plan, camera)
  const lit = { ...bare, camera }
  return { scene: lit, emitters: [], outdoors, reading: readSet(lit, outdoors.ambient, []) }
}

/** Where the light comes from as the camera sees it. */
export function sunSide(azimuth: number, heading: number): string {
  const yaw = bearingToYaw(azimuth, heading)
  const a = Math.abs(yaw)
  const side = yaw > 0 ? 'right' : 'left'
  if (a < 25) return 'straight onto the face'
  if (a < 65) return `from the front ${side}`
  if (a < 115) return `from the ${side}`
  if (a < 155) return `from behind on the ${side}`
  return 'from straight behind'
}

export const SKY_NAMES: Record<SkyKind, string> = { clear: 'Clear', hazy: 'Hazy', overcast: 'Overcast' }

/**
 * Settings for flash that suit this much daylight: sync speed and a smaller aperture while it is bright.
 * As it gets dark the shutter slows first, then the ISO goes up, and the lens opens past f/2.8 last.
 */
function exposeWithFlash(lux: number, sync: number): Pick<CameraRig, 'aperture' | 'shutter' | 'iso'> {
  let shutter = sync
  let iso = 100
  const short = () => (2.8 / apertureFor(lux * shutter, iso)) ** 2
  if (short() > 1) shutter = Math.min(Math.max(sync, 1 / 60), shutter * short())
  if (short() > 1) iso = Math.min(1600, iso * short())
  return {
    aperture: APERTURES[nearestMark(APERTURES, clamp(apertureFor(lux * shutter, iso), 1.4, 22))].value,
    shutter: shutter === sync ? sync : SHUTTERS[nearestMark(SHUTTERS, shutter)].value,
    iso: ISOS[nearestMark(ISOS, iso)].value,
  }
}

const tenths = (v: number) => Math.round(v * 10) / 10

/**
 * The set moved outdoors, its lights balanced as they were. If any of them light the face, daylight
 * goes a stop under them and the two together meter at the aperture. Otherwise daylight does the face.
 * With two people, that is the brighter face.
 */
export function outdoorsWith(scene: SetScene, plan: OutdoorPlan): SetScene {
  const { camera: c } = scene
  const lead = faces(readSet(scene)).some((f) => f.lights.some((l) => l.role === 'key' || l.role === 'fill'))
  // Softboxes and boards hide some of the sky, so they are there when the daylight is metered
  const perSecond = Math.max(...faces(readSet({ ...scene, where: 'outdoor' }, outdoorLight(plan, { ...c, shutter: 1 }).ambient)).map((f) => f.ambient))
  const need = (k: CameraRig) => 2 * Math.log2(k.aperture) + k.nd - Math.log2(k.iso)
  const at = (camera: CameraRig, shift: number, tidy = (v: number) => v): SetScene => ({
    ...scene, where: 'outdoor', camera,
    lights: scene.lights.map((l) => {
      const spec = lightSpec(l.specId)
      const kept = (k: CameraRig) => Math.log2(spec.kind === 'flash' ? flashShutterFactor(k.shutter, k.sync, k.hssLoss) : k.shutter)
      const power = l.power + need(camera) - need(c) + kept(c) - kept(camera) + shift
      return { ...l, power: clamp(tidy(power), spec.minStops, 0) }
    }),
  })
  // Two parts flash to one of daylight makes a whole exposure
  const camera = { ...c, nd: 0, ...exposeWithFlash(perSecond * (lead ? 3 : 1), c.sync) }
  if (!lead) return at(camera, 0, tenths)
  // Too dark for the sky to show in any of these settings: the set is lit as it was indoors
  if (perSecond * camera.shutter < luxSecondsFor(camera.aperture, camera.iso) / 16) return at({ ...c }, 0)

  const balance = (k: CameraRig): [SetScene, over: number] => {
    const { ambient } = outdoorLight(plan, k)
    const whole = luxSecondsFor(k.aperture, k.iso)
    let shift = 0
    // A few rounds, because reflectors return some sun as well as some flash
    for (let i = 0; i < 4; i++) {
      const r = brighter(readSet(at(k, shift), ambient))
      if (r.total <= r.ambient || whole <= r.ambient) break
      shift = clamp(shift + Math.log2((whole - r.ambient) / (r.total - r.ambient)), -12, 12)
    }
    const out = at(k, shift, tenths)
    return [out, Math.log2(brighter(readSet(out, ambient)).total / whole)]
  }
  const [out, over] = balance(camera)
  if (over < 0.15) return out
  // Late in the evening even the lowest power can be too much for a camera set to catch the sky
  const iso = ISOS[nearestMark(ISOS, Math.max(100, camera.iso / 2 ** over))].value
  const left = Math.max(0, over - Math.log2(camera.iso / iso))
  return balance({ ...camera, iso, aperture: APERTURES[nearestMark(APERTURES, Math.min(22, camera.aperture * 2 ** (left / 2)))].value })[0]
}

export function bringLights() {
  const { plan, edit, setMode } = useApp.getState()
  edit((s) => outdoorsWith(s, plan))
  setMode('studio')
}
