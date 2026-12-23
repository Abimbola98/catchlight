/** Daylight at a place and time, turned into light on set. */

import { type SkyKind, daylight, describeLight, skyModel, skyPattern } from './atmosphere.ts'
import { hexToLinear, luminance } from './color.ts'
import type { Ambient } from './meter.ts'
import type { CameraRig } from './scene.ts'
import { type Place, sunPosition, zonedTime } from './sun.ts'
import { clamp, direction, dot, wrap180 } from './vec.ts'

/** What stands between the sun and the spot, as far as the map can tell. */
export interface Shade {
  /** null when nothing does */
  by: 'building' | 'hill' | 'tree' | null
  /** shares of the sunlight and of the skylight that still get through, 0 to 1 */
  sun: number
  sky: number
}
export const OPEN: Shade = { by: null, sun: 1, sky: 1 }
/** Walls that hide the sun hide some of the sky as well. */
export const WALL: Shade = { by: 'building', sun: 0, sky: 0.6 }

/** With less than this share of a light left, three stops down, they are in shade. */
export const SHADE_AT = 0.12
/** How sunlight reads once part of it is lost: as sun until it is three quarters of a stop down, as shade from three stops. */
export const sunKind = (share: number) => (share >= 0.6 ? 'full' : share >= SHADE_AT ? 'thin' : 'none')

export interface OutdoorPlan extends Place {
  name: string
  zone: string
  /** local calendar date, YYYY-MM-DD */
  date: string
  /** local minutes after midnight */
  minutes: number
  /** compass bearing the lens points along */
  heading: number
  sky: SkyKind
  ground: string
  /** 'auto' follows the buildings, hills and trees on the map */
  shade: 'auto' | 'open' | 'shade'
  /** what the map last said about this spot at this time; null when it cannot tell */
  mapShade: Shade | null
}

export const GROUNDS = [
  { id: 'grass', name: 'Grass', hex: '#71804f' },
  { id: 'paving', name: 'Pale paving', hex: '#a9a59c' },
  { id: 'asphalt', name: 'Tarmac', hex: '#57575a' },
  { id: 'sand', name: 'Sand', hex: '#c9b48e' },
  { id: 'earth', name: 'Bare earth', hex: '#80684f' },
  { id: 'snow', name: 'Snow', hex: '#eef2f6' },
] as const

export const planMoment = (p: OutdoorPlan) => zonedTime(p.date, p.minutes, p.zone)

/** Set yaw of a compass bearing: 0 is towards the camera, 180 straight ahead of the lens. */
export const bearingToYaw = (bearing: number, heading: number) => wrap180(180 - (bearing - heading))
export const yawToBearing = (yaw: number, heading: number) => (((heading + 180 - yaw) % 360) + 360) % 360

const BEHIND = { building: 'a building', hill: 'a hill', tree: 'trees' }

export function outdoorLight(p: OutdoorPlan, c: CameraRig) {
  const sun = sunPosition(planMoment(p), p)
  const light = daylight(sun.altitude, p.sky)
  const shade = p.shade === 'shade' ? WALL : (p.shade === 'auto' && p.mapShade) || OPEN
  const kind = sunKind(shade.sun)
  const sunDir = direction(bearingToYaw(sun.azimuth, p.heading), sun.altitude)
  const sky = skyModel(sun.altitude, p.sky, light, c.wb)
  const ground = (GROUNDS.find((g) => g.id === p.ground) ?? GROUNDS[0]).hex
  const ambient: Ambient = {
    sunDir,
    sun: light.sunLux * c.shutter * shade.sun,
    sky: light.skyLux * c.shutter * shade.sky,
    // The same sky as in the shader
    glow: (way) => (skyPattern(sky, way[1], Math.acos(clamp(dot(way, sunDir), -1, 1))) * sky.scale * Math.PI) / light.skyLux,
    ground: luminance(hexToLinear(ground)),
  }
  return {
    sunDir, altitude: sun.altitude, azimuth: sun.azimuth, hazy: p.sky === 'hazy', light, shade, shaded: kind === 'none',
    sky, ground, ambient,
    words: kind === 'full' || sun.altitude <= 0 || p.sky === 'overcast'
      ? describeLight(sun.altitude, p.sky, light)
      : kind === 'none'
        ? { name: 'Open shade', detail: `Soft, cool skylight with the sun behind ${BEHIND[shade.by ?? 'building']}.` }
        : { name: 'Sun through trees', detail: 'Patchy light. The reading is an average, so expect bright spots and shadows of branches on them.' },
  }
}
export type Outdoors = ReturnType<typeof outdoorLight>
