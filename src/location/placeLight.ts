/**
 * The light on a place as the photo would record it, for the view through the lens. Everything is a picture value: how
 * bright it comes out at the camera's settings, where 0.18 is middle grey. It is the same sun and sky that light the person.
 */

import { type SkyModel, skyPattern } from '../engine/atmosphere.ts'
import { type RGB, hexToLinear, xyToRgb } from '../engine/color.ts'
import { type OutdoorPlan, outdoorLight } from '../engine/outdoors.ts'
import { exposureScale } from '../engine/photometry.ts'
import { type CameraRig, frameTangents } from '../engine/scene.ts'
import { DEG, type Vec3, clamp, dot } from '../engine/vec.ts'
import { towards } from './stance.ts'

export interface PlaceLight {
  /** the way to the sun, in the 3D world's axes */
  dir: Vec3
  /** what the sun alone makes of white paper turned to face it, out in the open */
  sun: RGB
  /** how much of the sun reaches the people, 0 to 1, as the numbers have it */
  share: number
  sky: SkyModel
  /** what the sky comes to, for each unit of its pattern */
  glow: number
  /** light from every other side, as nine numbers a colour in three.js's own order: `skylight` in photoLook.ts puts them to use */
  around: RGB[]
  /** what skylight alone makes of white level ground */
  flat: RGB
  /** what far-off haze fades to */
  haze: RGB
  /** the sun's face, which is always burnt out. Kept low enough not to leave specks when it is blurred. */
  disc: RGB
}

const times = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k]

/** The photo's own sky, for each unit of its scale: `sky` in shaders.ts. */
export function skyColour(m: SkyModel, d: Vec3, sun: Vec3): RGB {
  const c = clamp(dot(d, sun), -1, 1)
  const low = Math.exp(-Math.max(d[1], 0) * 4.5) * (0.55 + 0.45 * Math.max(0, c))
  const g = Math.max(0, skyPattern(m, d[1], Math.acos(c)))
  return m.zenith.map((z, i) => (z + (m.horizon[i] - z) * low) * g) as RGB
}

/* Light from all round in nine numbers, by three.js's own sums, and how much of each part a matt surface picks up. */
const PARTS = ([x, y, z]: Vec3) => [
  0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x,
  1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y),
]
const MATT = [1, 2 / 3, 2 / 3, 2 / 3, 1 / 4, 1 / 4, 1 / 4, 1 / 4, 1 / 4]

/** The sky overhead in those nine numbers, and what it makes of white level ground. */
function dome(sky: (d: Vec3) => RGB) {
  const around: RGB[] = MATT.map(() => [0, 0, 0])
  const flat: RGB = [0, 0, 0]
  const [tall, round] = [24, 48]
  for (let i = 0; i < tall * round; i++) {
    const up = (Math.floor(i / round) + 0.5) / tall
    const a = ((i % round) + 0.5) * ((2 * Math.PI) / round)
    const r = Math.sqrt(1 - up * up)
    const d: Vec3 = [r * Math.sin(a), up, r * Math.cos(a)]
    const parts = PARTS(d)
    times(sky(d), (2 * Math.PI) / (tall * round)).forEach((v, c) => {
      parts.forEach((p, k) => { around[k][c] += v * p })
      flat[c] += (v * up) / Math.PI
    })
  }
  // Nine numbers cannot hold a sky exactly. Level ground is what gets compared with the photo, so there they have to be right
  const up = PARTS([0, 1, 0])
  const fit = flat.map((v, c) => v / around.reduce((sum, n, k) => sum + n[c] * up[k] * MATT[k], 0))
  return { around: around.map((n) => n.map((v, c) => v * fit[c]) as RGB), flat }
}

/** `hill` is true while land too far off to throw a shadow here hides the sun from the whole place. */
export function placeLight(plan: OutdoorPlan, c: CameraRig, hill: boolean): PlaceLight {
  const { light, sky, shade, ground, azimuth, altitude } = outdoorLight(plan, c)
  const dir = towards(azimuth, altitude)
  // What white paper comes to for each lux on it. Held back only once even the darkest things are white: a night's exposure
  // at noon would otherwise be more than the pictures it goes into can store
  const lit = Math.min(exposureScale(c) * c.shutter, 1000 / (light.sunLux + light.skyLux))
  // Said to be in the open by hand: then the sun is out, whatever the land looks like
  const sun = times(xyToRgb(light.sunXy, c.wb), hill && plan.shade !== 'open' ? 0 : light.sunLux * lit)
  const glow = sky.scale * lit * Math.PI
  const from = (d: Vec3) => times(skyColour(sky, d, dir), glow)
  // Whatever hides the sun hides part of the sky too
  const { around, flat } = dome((d) => times(from(d), shade.sky))
  // The numbers bounce daylight off the ground chosen in the plan, and so does this. Nothing is taken from what is drawn.
  // Even light from the whole lower half comes to just these two parts
  hexToLinear(ground).forEach((v, i) => {
    const back = v * (flat[i] + sun[i] * shade.sun * Math.max(0, dir[1]))
    around[0][i] += 1.772454 * back
    around[1][i] -= 1.53499 * back
  })
  // Haze takes the colour of the sky low down behind it, across the width of the picture
  const ahead = plan.heading - Math.atan2(c.x, c.z) * DEG
  const wide = Math.atan(frameTangents(c)[0]) * DEG
  const haze = [-1, -0.5, 0, 0.5, 1].map((k) => times(from(towards(ahead + k * wide, 2)), 0.2))
  return {
    dir, sun, share: shade.sun, sky, glow, around, flat,
    haze: haze.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]),
    // 0.000068 steradians is all the sky it takes up
    disc: times(sun, Math.min(1 / 6.8e-5, 40 / Math.max(...sun, 1e-9))),
  }
}

/* ---- The photo's tone curve, `tone` in shaders.ts, for the few colours that have to be worked out beforehand ---- */

const KNEE = 0.5
export function tone(x: number): number {
  const v = 0.2 * (Math.max(x, 0) / 0.18) ** 1.18
  return v < KNEE ? v : KNEE + (1 - KNEE) * (1 - Math.exp((-(v - KNEE) / (1 - KNEE)) * 0.9))
}
/** The picture value that comes out at this brightness. */
export function untone(y: number): number {
  const v = y < KNEE ? Math.max(y, 0) : KNEE - (Math.log(1 - (Math.min(y, 0.999) - KNEE) / (1 - KNEE)) * (1 - KNEE)) / 0.9
  return 0.18 * (v / 0.2) ** (1 / 1.18)
}
