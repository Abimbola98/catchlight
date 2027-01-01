/**
 * Deterministic generator of diverse studio portrait sets with known meter ground truth
 * across all eight skin tones, head turns (-35°..35°), main light positions (-100°..100°,
 * rise -10°..65°), modifier sizes (hard, medium, soft), shadow depths (black to ~0.5 stops),
 * and editing contrast (0.8..1.4).
 */

import { buildEmitter } from '../../src/engine/emitter.ts'
import { lightSpec, modifierFor } from '../../src/engine/gear.ts'
import { powerFor, readSet } from '../../src/engine/meter.ts'
import { luxSecondsFor } from '../../src/engine/photometry.ts'
import { BASE_CAMERA, MY_LIGHT, lightAround, panelAround } from '../../src/engine/presets.ts'
import { type LightItem, type PanelItem, type SetScene, type Subject, frameSubject, headPoint } from '../../src/engine/scene.ts'
import { inRoom } from '../../src/engine/space.ts'
import { DEG, RAD, clamp, wrap180 } from '../../src/engine/vec.ts'
import { inShot } from '../../src/render/inShot.ts'
import { type Truth, sizeBand } from './score.ts'

export interface KnownCase {
  scene: SetScene
  contrast: number
  truth: Truth
}

const SIZES = [5, 20, 45, 80] as const

interface ModOption {
  id: string
  minDist: number
  maxDist: number
}

/** Modifiers grouped by perceptual softness band at realistic studio working distances. */
const HARD_MODS: readonly ModOption[] = [
  { id: 'bare', minDist: 1.2, maxDist: 2.5 },
  { id: 'fresnel', minDist: 1.3, maxDist: 2.7 },
  { id: 'snoot', minDist: 1.3, maxDist: 2.4 },
  { id: 'reflector', minDist: 1.4, maxDist: 2.7 },
]

const MEDIUM_MODS: readonly ModOption[] = [
  { id: 'octa-48', minDist: 1.0, maxDist: 1.85 },
  { id: 'dish-55', minDist: 1.1, maxDist: 2.0 },
  { id: 'box-60x60', minDist: 1.3, maxDist: 2.25 },
  { id: 'octa-65', minDist: 1.4, maxDist: 2.35 },
  { id: 'box-60x90', minDist: 1.6, maxDist: 2.6 },
  { id: 'octa-85', minDist: 1.75, maxDist: 2.85 },
]

const SOFT_45_MODS: readonly ModOption[] = [
  { id: 'octa-95', minDist: 0.95, maxDist: 1.5 },
  { id: 'box-80x120', minDist: 1.05, maxDist: 1.7 },
  { id: 'white-105', minDist: 1.0, maxDist: 1.6 },
  { id: 'octa-120', minDist: 1.15, maxDist: 1.85 },
]

const SOFT_80_MODS: readonly ModOption[] = [
  { id: 'octa-120', minDist: 0.9, maxDist: 1.12 },
  { id: 'octa-150', minDist: 0.92, maxDist: 1.4 },
  { id: 'para-165-diff', minDist: 0.95, maxDist: 1.5 },
]

const HAIRS: readonly Subject['hair'][] = ['none', 'short', 'long']
const HAIR_COLORS = ['#181412', '#2a1d16', '#4a3121', '#6e4e32', '#8c867e'] as const
const TOP_COLORS = ['#1d2024', '#2f3842', '#4a5560', '#5c463d', '#3b4d44', '#6b655e', '#4d4152'] as const
const FOCALS = [70, 85, 100] as const

/** Deterministic PRNG (Mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const range = (next: () => number, lo: number, hi: number) => lo + (hi - lo) * next()
const pick = <T,>(next: () => number, list: readonly T[]): T => list[Math.floor(next() * list.length)]
const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100

/** Neutral grey hex colour from an 8-bit sRGB level. */
function greyHex(v: number): string {
  const h = clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${h}${h}${h}`
}

/** Angular diameter (degrees) of a modifier's emitting area as seen from the head, matching `scripts/build-head-light.ts`. */
export function modifierAngularSize(scene: SetScene, light: LightItem, distance: number): number {
  const e = buildEmitter(light, scene, scene.camera)
  const area =
    e.shape === 'rect'
      ? 4 * e.hw * e.hh
      : e.shape === 'octa'
        ? 3.3137085 * e.hw * e.hh
        : Math.PI * e.hw * e.hh
  const effRadius = Math.sqrt(area / Math.PI)
  return 2 * Math.atan(effRadius / Math.max(distance, 0.05)) * DEG
}

/** Snaps an angular diameter (degrees) to the nearest of Catchlight's four table sizes `[5, 20, 45, 80]`. */
export function snapSize(deg: number): (typeof SIZES)[number] {
  let best: (typeof SIZES)[number] = SIZES[0]
  let bestD = Math.abs(best - deg)
  for (let i = 1; i < SIZES.length; i++) {
    const d = Math.abs(SIZES[i] - deg)
    if (d < bestD) {
      best = SIZES[i]
      bestD = d
    }
  }
  return best
}

/** Builds one candidate set for slot `i` and returns it with meter `truth` if physically valid, or `null` to resample. */
function tryCase(seed: number, i: number, next: () => number): KnownCase | null {
  const skin = i % 8
  const targetBand = (i % 3) as 0 | 1 | 2
  const shadowKind = i % 5 // 0 black, 1 dark room, 2 studio room, 3 reflector, 4 broad fill

  const headYaw = round1(range(next, -35, 35))
  const headPitch = round1(range(next, -8, 8))
  const hair = HAIRS[(Math.floor(i / 8) + Math.floor(next() * 3)) % 3]
  const subject: Subject = {
    x: 0,
    z: 0,
    yaw: 0,
    headYaw,
    headPitch,
    tall: 1.75,
    skin,
    hair,
    hairColor: pick(next, HAIR_COLORS),
    top: pick(next, TOP_COLORS),
  }

  const head = headPoint(subject)
  const fromNose = round1(range(next, -98, 98))
  const rise = round1(range(next, -10, 65))
  const worldAngle = wrap180(subject.yaw + subject.headYaw + fromNose)

  // Choose modifier from the target softness band
  const modPool =
    targetBand === 0
      ? HARD_MODS
      : targetBand === 1
        ? MEDIUM_MODS
        : next() < 0.45
          ? SOFT_45_MODS
          : SOFT_80_MODS
  const modOpt = pick(next, modPool)
  const spec = lightSpec(MY_LIGHT)
  const mod = modifierFor(spec, modOpt.id)

  // Compute working distance, keeping light height in realistic studio range (0.4..3.5 m)
  let dist = range(next, modOpt.minDist, modOpt.maxDist)
  const sinR = Math.sin(rise * RAD)
  const cosR = Math.cos(rise * RAD)
  if (sinR > 0 && head[1] + dist * sinR > 3.5) {
    dist = Math.min(dist, (3.5 - head[1]) / sinR)
  }
  if (sinR < 0 && head[1] + dist * sinR < 0.45) {
    dist = Math.min(dist, (head[1] - 0.45) / -sinR)
  }
  if (dist < 0.75) return null

  const away = Math.max(0.25, dist * cosR)
  const height = round2(clamp(head[1] + dist * sinR, 0.45, 3.5))
  const grid = Boolean(mod.grid) && next() < 0.2
  const key = lightAround(MY_LIGHT, modOpt.id, worldAngle, away, height, {
    id: `known-${seed}-${i}-key`,
    tag: 'A',
    grid,
  })

  // Framing and camera: prefer closer headshot when soft frontal light would otherwise sit in front of a longer lens
  const focal = pick(next, FOCALS)
  const framing: 'head' | 'chest' = targetBand === 2 && Math.abs(worldAngle) < 35 && Math.abs(rise) < 28 ? 'head' : next() < 0.5 ? 'head' : 'chest'
  const camera = frameSubject({ ...BASE_CAMERA, focal, aperture: 8, iso: 200 }, { subject }, framing)

  // Room, backdrop, panels, and optional fill light spanning black shadows to ~0.5 stops
  const lights: LightItem[] = [key]
  const panels: PanelItem[] = []
  const minZ = Math.min(0, key.z)
  const backDist = round2(clamp(Math.max(2.1, -minZ + 0.65), 2.1, 3.6))

  let room: SetScene['room'] = { on: true, w: 8, d: 9, h: 4, color: '#8f8f90' }
  let backdrop: SetScene['backdrop'] = { on: true, color: '#77777a', width: 3.0, distance: backDist }
  let fillTargetStops: number | null = null

  const shadowSign = fromNose >= 0 ? -1 : 1

  if (shadowKind === 0) {
    // Black shadows: no room bounce, dark or off backdrop
    room = { on: false, w: 8, d: 9, h: 4, color: '#101012' }
    backdrop = { on: next() < 0.4, color: greyHex(range(next, 14, 28)), width: 3.0, distance: backDist }
  } else if (shadowKind === 1) {
    // Dark studio room, optionally black V-flat on shadow side
    room = { on: true, w: 8, d: 9, h: 4, color: greyHex(range(next, 32, 62)) }
    backdrop = { on: true, color: greyHex(range(next, 28, 60)), width: 3.0, distance: backDist }
    if (Math.abs(fromNose) > 25 && next() < 0.5) {
      const flagAngle = wrap180(subject.headYaw + shadowSign * range(next, 60, 95))
      panels.push(panelAround('vflat-black', flagAngle, range(next, 0.85, 1.2), undefined, { id: `known-${seed}-${i}-flag` }))
    }
  } else if (shadowKind === 2) {
    // Standard studio room bounce
    room = { on: true, w: 8, d: 9, h: 4, color: greyHex(range(next, 105, 175)) }
    backdrop = { on: true, color: greyHex(range(next, 80, 165)), width: 3.0, distance: backDist }
  } else if (shadowKind === 3) {
    // Reflector on the shadow side (or under chin for frontal/butterfly)
    room = { on: true, w: 8, d: 9, h: 4, color: greyHex(range(next, 130, 200)) }
    backdrop = { on: true, color: greyHex(range(next, 110, 190)), width: 3.0, distance: backDist }
    const panelKind = pick(next, ['vflat-white', 'round-white', 'round-silver'] as const)
    const refAngle =
      Math.abs(fromNose) < 18
        ? wrap180(subject.headYaw + range(next, -12, 12))
        : wrap180(subject.headYaw + shadowSign * range(next, 48, 82))
    const refHeight = panelKind === 'vflat-white' ? undefined : Math.abs(fromNose) < 18 ? 1.05 : range(next, 1.35, 1.65)
    panels.push(
      panelAround(panelKind, refAngle, range(next, 0.85, 1.2), refHeight, {
        id: `known-${seed}-${i}-ref`,
        aim: 'light',
      }),
    )
  } else {
    // Broad soft fill light (on-axis clamshell fill for frontal keys; shadow-side fill otherwise)
    room = { on: true, w: 8, d: 9, h: 4, color: greyHex(range(next, 155, 215)) }
    backdrop = { on: true, color: greyHex(range(next, 135, 205)), width: 3.0, distance: backDist }
    const frontal = Math.abs(fromNose) < 20
    const fillAngle = frontal
      ? wrap180(subject.headYaw + range(next, -10, 10))
      : wrap180(subject.headYaw + shadowSign * range(next, 25, 65))
    const fillAway = round2(frontal ? range(next, 1.1, 1.6) : range(next, 1.5, 2.3))
    const fillHeight = round2(frontal ? range(next, 0.85, 1.15) : range(next, 1.5, 2.05))
    const fillMod = pick(next, frontal ? (['box-60x90', 'octa-85'] as const) : (['octa-120', 'octa-150'] as const))
    lights.push(
      lightAround(MY_LIGHT, fillMod, fillAngle, fillAway, fillHeight, {
        id: `known-${seed}-${i}-fill`,
        tag: 'B',
        turned: frontal && fillMod === 'box-60x90',
      }),
    )
    fillTargetStops = frontal ? range(next, 1.2, 2.5) : range(next, 0.8, 2.4)
  }

  // Ensure backdrop sits behind all lights
  const allMinZ = Math.min(0, ...lights.map((l) => l.z))
  backdrop = { ...backdrop, distance: round2(clamp(Math.max(backdrop.distance, -allMinZ + 0.65), 2.1, 3.8)) }

  const scene: SetScene = {
    name: `Known #${i + 1}`,
    where: 'studio',
    lights,
    panels,
    subject,
    camera,
    backdrop,
    room,
  }

  // Check room bounds and camera visibility before metering
  const fits = inRoom(scene)
  for (const l of scene.lights) {
    if (!fits([l.x, l.height, l.z])) return null
  }
  if (inShot(scene).length > 0) return null

  // Meter key light to camera.aperture, and optional fill to `-fillTargetStops` below key
  const keyPow = powerFor(scene, key.id, camera.aperture)
  if (!keyPow || keyPow.short > 0.1) return null
  scene.lights[0] = { ...scene.lights[0], power: keyPow.power }

  if (fillTargetStops !== null && scene.lights.length > 1) {
    const fillWant = camera.aperture * 2 ** (-fillTargetStops / 2)
    const fillPow = powerFor(scene, scene.lights[1].id, fillWant)
    if (!fillPow || fillPow.short > 0.1) return null
    scene.lights[1] = { ...scene.lights[1], power: fillPow.power }

    // Keep combined key+fill dome exposure from overexposing fair skin
    const pre = readSet(scene)
    const targetLux = luxSecondsFor(camera.aperture, camera.iso)
    if (pre.total > targetLux * 1.05) {
      const pull = Math.log2(pre.total / targetLux)
      scene.lights = scene.lights.map((l) => {
        const minS = lightSpec(l.specId).minStops
        return { ...l, power: round1(clamp(l.power - pull, minS, 0)) }
      })
    }
  }

  // Ground truth strictly from Catchlight's meter (`readSet`)
  const reading = readSet(scene)
  if (!reading.key || reading.key.id !== key.id || reading.key.role !== 'key' || reading.ratio === null) return null
  if (reading.ratio < 0) return null
  if (Math.abs(reading.key.fromNose) > 100 || reading.key.rise < -10 || reading.key.rise > 65) return null

  const angDeg = modifierAngularSize(scene, scene.lights[0], reading.key.distance)
  const snapped = snapSize(angDeg)
  // Keep modifier band aligned with the intended stratum so all 3 softness bands stay evenly represented
  if (sizeBand(snapped) !== targetBand) return null

  const contrast = round2(range(next, 0.8, 1.4))
  const truth: Truth = {
    side: reading.key.fromNose,
    rise: reading.key.rise,
    size: snapped,
    depth: reading.ratio,
  }

  return { scene, contrast, truth }
}

/**
 * Generates `n` deterministic studio portrait scenes with known meter ground truth.
 * Cycles through all 8 skin tones in turn (`i % 8`) and spans head turns, light directions,
 * modifier sizes, shadow depths, and editing contrast.
 */
export function knownSets(seed: number, n: number): KnownCase[] {
  const next = mulberry32(seed)
  const out: KnownCase[] = []

  for (let i = 0; i < n; i++) {
    let built: KnownCase | null = null
    for (let attempt = 0; attempt < 80; attempt++) {
      built = tryCase(seed, i, next)
      if (built) break
    }
    if (!built) throw new Error(`knownSets(${seed}, ${n}): failed to build valid scene for slot ${i}`)
    out.push(built)
  }

  return out
}
