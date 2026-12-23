/** What the sun does through one day at the pin, with the buildings round it. */

import tzLookup from '@photostructure/tz-lookup'
import { create } from 'zustand'
import type { SkyKind } from '../engine/atmosphere.ts'
import { lightSpec } from '../engine/gear.ts'
import { brighter, faces, readSet } from '../engine/meter.ts'
import { type OutdoorPlan, bearingToYaw, outdoorLight, planMoment } from '../engine/outdoors.ts'
import { APERTURES, ISOS, SHUTTERS, apertureFor, flashShutterFactor, luxSecondsFor, nearestMark } from '../engine/photometry.ts'
import type { CameraRig, SetScene } from '../engine/scene.ts'
import { RISE, type SunDay, sunDay, sunPosition, zonedTime } from '../engine/sun.ts'
import { RAD, clamp } from '../engine/vec.ts'
import { setShadeFinder, useApp } from '../state.ts'
import type { Now } from '../studio/reading.ts'
import { type Building, buildingsIn, floorAt, metreAt, skyline, skylineAt, toMercator } from './buildings.ts'

/** Buildings farther off than this only matter in the last minutes of the day. */
const REACH = 600

interface Spot {
  at: string
  state: 'loading' | 'ready' | 'failed'
  /** degrees of rooftop above level, by compass bearing */
  line: Float32Array | null
  /** metres above the street, when standing on a roof */
  floor: number
}
export const useSpot = create<Spot>()(() => ({ at: '', state: 'loading', line: null, floor: 0 }))

const keyOf = (p: { lat: number; lon: number }) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`

const shadeAt = (p: OutdoorPlan): boolean | null => {
  const s = useSpot.getState()
  if (s.state !== 'ready' || !s.line || s.at !== keyOf(p)) return null
  const sun = sunPosition(planMoment(p), p)
  return sun.altitude > RISE && sun.altitude < skylineAt(s.line, sun.azimuth)
}

/** Loads the buildings round the pin and works out what they hide. */
export async function survey(place: { lat: number; lon: number }) {
  const at = keyOf(place)
  if (useSpot.getState().at === at && useSpot.getState().state !== 'failed') return
  useSpot.setState({ at, state: 'loading', line: null, floor: 0 })
  setShadeFinder(shadeAt)
  const [x, y] = toMercator(place.lon, place.lat)
  const r = REACH * metreAt(place.lat)
  let list: Building[]
  try {
    list = await buildingsIn([x - r, y - r, x + r, y + r])
  } catch {
    if (useSpot.getState().at === at) useSpot.setState({ state: 'failed' })
    return
  }
  // The pin may have moved on while the tiles were coming
  if (useSpot.getState().at !== at) return
  useSpot.setState({ state: 'ready', line: skyline([x, y], place.lat, list), floor: floorAt([x, y], list) })
  setShadeFinder(shadeAt)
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

export interface DayLine {
  sun: SunDay
  steps: { minutes: number; altitude: number; azimuth: number; roof: number }[]
  /** wall-clock spans with the sun on this spot */
  lit: [from: number, to: number][]
}

export function dayLine(p: { lat: number; lon: number; date: string; zone: string }, line: Float32Array | null): DayLine {
  const start = zonedTime(p.date, 0, p.zone)
  const end = zonedTime(p.date, 1440, p.zone)
  const steps: DayLine['steps'] = []
  const lit: DayLine['lit'] = []
  for (let minutes = 0; minutes <= 1440; minutes += 5) {
    const s = sunPosition(zonedTime(p.date, minutes, p.zone), p)
    const roof = line ? skylineAt(line, s.azimuth) : 0
    steps.push({ minutes, altitude: s.altitude, azimuth: s.azimuth, roof })
    if (s.altitude > Math.max(RISE, roof)) {
      const l = lit[lit.length - 1]
      if (l && minutes - l[1] <= 5) l[1] = minutes
      else lit.push([minutes, minutes])
    }
  }
  return { sun: sunDay(p, start, end), steps, lit: lit.filter(([a, b]) => b > a) }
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
