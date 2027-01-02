/**
 * Turns a matched lighting reading (`Match`) and detected face (`Found`) into a ready-to-shoot
 * Catchlight `SetScene`, using only the lights in the photographer's kit (`kit`), with modifiers,
 * camera framing, room bounce, reflectors, and powers calibrated through `meter.ts`.
 */

import { type LightSpec, type Modifier, MODIFIERS, allLights, lightSpec, modifierFor } from '../engine/gear.ts'
import { powerFor, readSet } from '../engine/meter.ts'
import { APERTURES, ISOS, luxSecondsFor, nearestMark } from '../engine/photometry.ts'
import { BASE_CAMERA, TAGS, lightAround, panelAround } from '../engine/presets.ts'
import { type CameraRig, type LightItem, type PanelItem, type SetScene, type Subject, frameTangents, headPoint } from '../engine/scene.ts'
import { cm, shows, viewOf } from '../engine/space.ts'
import { DEG, RAD, clamp, wrap180 } from '../engine/vec.ts'
import { inShot } from '../render/inShot.ts'
import type { EdgeReading } from './edges.ts'
import type { Found } from './face.ts'
import type { Match } from './fit.ts'
import type { Place } from './headLight.ts'
import type { SubjectReading } from './subjectLight.ts'

/**
 * Vertical span of MediaPipe's 478-landmark face box on Catchlight's 1.75 m figure:
 * landmark 10/338 sits at `eyes.y (1.638) + 0.0524 = 1.6904 m` (`spots.json`),
 * and the chin bottom sits at `1.638 - 0.1155 = 1.5225 m` (`figure.bin`).
 */
const FACE_TOP_Y = 1.6904
const FACE_BOT_Y = 1.5225
const FACE_HEIGHT = FACE_TOP_Y - FACE_BOT_Y
const FACE_MID_Y = (FACE_TOP_Y + FACE_BOT_Y) / 2
const DEFAULT_FACE_FRAC = 0.29

const MIN_CAM_DIST = 0.65
const MAX_CAM_DIST = 5.5
const MIN_LIGHT_HEIGHT = 0.45
const DEFAULT_ROOM_W = 6
const DEFAULT_ROOM_D = 7
const DEFAULT_ROOM_H = 3.2
const DEPTH_TOL = 0.12

const BASE_SUBJECT: Subject = {
  x: 0,
  z: 0,
  yaw: 0,
  headYaw: 0,
  headPitch: 0,
  tall: 1.75,
  skin: 3,
  hair: 'short',
  hairColor: '#2a1d16',
  top: '#4a5560',
}

const PORTRAIT_MOD_IDS = [
  'octa-48',
  'dish-55',
  'octa-65',
  'box-60x60',
  'octa-85',
  'octa-95',
  'octa-120',
  'octa-150',
  'para-165-diff',
] as const

const round4 = (v: number) => Math.round(v * 10000) / 10000
const round1 = (v: number) => Math.round(v * 10) / 10

function greyHex(v: number): string {
  const h = clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${h}${h}${h}`
}

/** Equivalent circular radius (metres) of a modifier's emitting face. */
function modRadius(mod: Modifier): number {
  const hw = mod.w / 2
  const hh = mod.h / 2
  const area =
    mod.shape === 'rect'
      ? 4 * hw * hh
      : mod.shape === 'octa'
        ? 3.3137085 * hw * hh
        : Math.PI * hw * hh
  return Math.sqrt(area / Math.PI)
}

/** Angular diameter (degrees) of `mod` as seen from the head at 3D distance `dist` (metres). */
function angularSize(mod: Modifier, dist: number): number {
  return 2 * Math.atan(modRadius(mod) / Math.max(dist, 0.05)) * DEG
}

/** Subject turned to match the head yaw and pitch detected in the photo. */
function buildSubject(face: Found): Subject {
  const rawYaw = Number.isFinite(face.yaw) ? face.yaw : 0
  const rawPitch = Number.isFinite(face.pitch) ? face.pitch : 0
  const totalYaw = clamp(Math.round(rawYaw), -75, 75)
  const headYaw = Math.abs(totalYaw) <= 35 ? totalYaw : Math.round(clamp(totalYaw * 0.4, -35, 35))
  const yaw = totalYaw - headYaw
  const headPitch = clamp(Math.round(rawPitch), -20, 20)
  return { ...BASE_SUBJECT, yaw, headYaw, headPitch }
}

/** Camera orientation, distance, and aim so Catchlight's face matches its size and place in the photo. */
function buildCamera(face: Found, picture: { w: number; h: number }, subject: Subject): CameraRig {
  const validPic = Number.isFinite(picture.w) && Number.isFinite(picture.h) && picture.w > 0 && picture.h > 0
  const portrait = validPic ? picture.h >= picture.w : true
  const base: CameraRig = { ...BASE_CAMERA, x: 0, focal: 85, portrait }
  const [, tv] = frameTangents(base)

  const validBox = validPic && Number.isFinite(face.box[3]) && face.box[3] > 0
  const faceFrac = clamp(validBox ? face.box[3] / picture.h : DEFAULT_FACE_FRAC, 0.04, 0.92)
  const totalYaw = (subject.yaw + subject.headYaw) * RAD
  const faceZ = 0.015 + 0.085 * Math.cos(totalYaw)
  const dist = clamp(FACE_HEIGHT / (2 * tv * faceFrac) + faceZ, MIN_CAM_DIST, MAX_CAM_DIST)
  const frameH = 2 * Math.max(0.2, dist - faceZ) * tv

  const naturalAim = clamp(1.77 + Math.min(0.12, 0.1 * frameH) - frameH / 2, 0.85, 1.64)
  let aimHeight = naturalAim
  if (validBox && Number.isFinite(face.box[1])) {
    const centerFrac = clamp((face.box[1] + face.box[3] / 2) / picture.h, 0.08, 0.92)
    const photoAim = FACE_MID_Y - (0.5 - centerFrac) * frameH
    aimHeight = clamp(photoAim, Math.max(0.85, FACE_MID_Y - frameH * 0.42), Math.min(1.66, FACE_MID_Y + frameH * 0.25))
  }
  const height =
    Math.min(BASE_CAMERA.height, 1.75) < aimHeight - 0.25
      ? aimHeight
      : Math.max(aimHeight * 0.98, Math.min(BASE_CAMERA.height, aimHeight + 0.15))

  return { ...base, z: cm(dist), aimHeight: cm(aimHeight), height: cm(height) }
}

/** Expands `kit` into individual usable heads, strongest flashes first, never exceeding any count. */
function expandKit(kit: Record<string, number>): LightSpec[] {
  const known = new Map(allLights().map((s) => [s.id, s]))
  const heads: LightSpec[] = []
  for (const [specId, raw] of Object.entries(kit)) {
    const count = Math.floor(raw)
    if (!Number.isFinite(count) || count <= 0) continue
    const spec = known.get(specId)
    if (!spec) continue
    const limit = Math.min(count, TAGS.length)
    for (let i = 0; i < limit; i++) heads.push(spec)
  }
  heads.sort(
    (a, b) =>
      (a.kind === 'flash' ? 0 : 1) - (b.kind === 'flash' ? 0 : 1) ||
      b.lumens - a.lumens ||
      b.power - a.power,
  )
  return heads.slice(0, TAGS.length)
}

/** Compatible modifiers for `spec`, preferring clean hard heads and portrait softboxes/dishes. */
function candidateModifiers(spec: LightSpec, place: Place): { mod: Modifier; turned: boolean }[] {
  const out: { mod: Modifier; turned: boolean }[] = []
  const seen = new Set<string>()
  const add = (mod: Modifier | undefined, turned = false) => {
    if (!mod || seen.has(`${mod.id}:${turned}`)) return
    seen.add(`${mod.id}:${turned}`)
    out.push({ mod, turned })
  }

  // Hard lights from the head's own reflectors/fresnel first
  const refl = spec.own.find((m) => m.id === 'reflector')
  const fresnel = spec.own.find((m) => m.id === 'fresnel')
  add(refl)
  add(fresnel)
  if (!refl && !fresnel) {
    add(spec.own.find((m) => m.id === 'bare'))
    add(MODIFIERS.find((m) => m.id === 'snoot'))
  }

  // Low frontal fill (clamshell) works best with a horizontal rectangular softbox under the lens
  if (Math.abs(place.side) <= 18 && place.rise < -12) {
    add(MODIFIERS.find((m) => m.id === 'box-60x90'), true)
  }

  for (const id of PORTRAIT_MOD_IDS) {
    add(MODIFIERS.find((m) => m.id === id))
  }

  return out
}

/** Builds a `LightItem` at exact `(worldAngle, rise)` and 3D distance `dist` from the subject's head. */
function lightAtRay(
  specId: string,
  modifierId: string,
  worldAngle: number,
  rise: number,
  dist: number,
  head: [number, number, number],
  more: Partial<LightItem> = {},
): LightItem {
  const a = worldAngle * RAD
  const r = rise * RAD
  const away = Math.max(0.08, dist * Math.cos(r))
  const height = round4(head[1] + dist * Math.sin(r))
  const item = lightAround(specId, modifierId, worldAngle, away, height, more)
  return {
    ...item,
    x: round4(Math.sin(a) * away),
    z: round4(Math.cos(a) * away),
    height,
  }
}

/** Maximum 3D distance along `(worldAngle, rise)` from `head` that stays inside the studio room. */
function maxRayDistance(scene: SetScene, head: [number, number, number], worldAngle: number, rise: number): number {
  const a = worldAngle * RAD
  const r = rise * RAD
  const sinR = Math.sin(r)
  const cosR = Math.cos(r)
  const dx = Math.sin(a) * cosR
  const dz = Math.cos(a) * cosR

  const ceilMax = sinR > 0.01 ? (scene.room.h - 0.14 - head[1]) / sinR : 4
  const floorMax = sinR < -0.01 ? (head[1] - MIN_LIGHT_HEIGHT) / -sinR : 4
  const sideMax = Math.abs(dx) > 0.01 ? (scene.room.w / 2 - 0.25) / Math.abs(dx) : 4
  const wallZ = -Math.max(scene.room.d * 0.45, scene.backdrop.distance + 0.12)
  const frontMax = dz > 0.01 ? (wallZ + scene.room.d - 0.25) / dz : 4
  const backMax = dz < -0.01 ? (3.5 - 0.35) / -dz : 4

  return clamp(Math.min(ceilMax, floorMax, sideMax, frontMax, backMax, 2.8), 0.55, 2.8)
}

/** Folds tilted-head overhead lights that crossed past 90° zenith cleanly back onto the front overhead side. */
function safePlace<T extends Place>(place: T): T {
  if (place.rise > 75 && Math.abs(place.side) > 90) {
    return { ...place, side: wrap180(180 - place.side), rise: 72 }
  }
  return place
}

/** Picks the modifier and distance along `(place.side, place.rise)` closest to `place.size` and out of frame. */
function placeLight(
  spec: LightSpec,
  place: Place,
  tag: string,
  draft: SetScene,
  gel = 'none',
): LightItem {
  const safe = safePlace(place)
  const head = headPoint(draft.subject)
  const nose = draft.subject.yaw + draft.subject.headYaw
  const worldAngle = wrap180(nose + safe.side)
  const rise = clamp(safe.rise, -60, 75)
  const targetSize = clamp(Number.isFinite(safe.size) ? safe.size : 45, 2, 110)
  const maxDist = maxRayDistance(draft, head, worldAngle, rise)

  let best: LightItem | null = null
  let bestCost = Infinity

  for (const { mod, turned } of candidateModifiers(spec, safe)) {
    const r = modRadius(mod)
    const minDist = Math.min(maxDist, Math.max(0.65, r * 1.15))
    const idealDist = r / Math.tan(targetSize * 0.5 * RAD)
    const baseDist = clamp(idealDist, minDist, maxDist)

    const dists = [baseDist]
    const pushDist = (d: number) => {
      const c = clamp(d, minDist, maxDist)
      if (!dists.some((x) => Math.abs(x - c) < 0.06)) dists.push(c)
    }
    pushDist(baseDist * 1.25)
    pushDist(baseDist * 0.8)
    pushDist(maxDist)

    for (const dist of dists) {
      const cand = lightAtRay(spec.id, mod.id, worldAngle, rise, dist, head, { tag, turned, gel })
      const testScene: SetScene = { ...draft, lights: [...draft.lights, cand] }
      const seen = inShot(testScene).some((l) => l.id === cand.id)
      const sizeErr = Math.abs(angularSize(mod, dist) - targetSize)
      const distPenalty = (dist < 1.2 ? (1.2 - dist) * 2.5 : 0) + (dist > 2.0 ? (dist - 2.0) * 1.5 : 0)
      const frontalDish = Math.abs(safe.side) <= 14 && mod.id === 'dish-55' ? -0.6 : 0
      const octaBias = mod.id.startsWith('octa-') ? -0.3 : 0
      const hardBias = targetSize <= 12 && (mod.id === 'reflector' || mod.id === 'fresnel') ? -0.4 : 0
      const cost = sizeErr + (seen ? 16 : 0) + distPenalty + frontalDish + octaBias + hardBias
      if (cost < bestCost) {
        bestCost = cost
        best = cand
      }
    }
  }

  return best ?? lightAtRay(spec.id, spec.own[0].id, worldAngle, rise, Math.min(1.4, maxDist), head, { tag, gel })
}

/** Keeps backdrop behind every light and room deep enough for both camera and lights. */
function fitRoom(scene: SetScene): SetScene {
  const minZ = Math.min(0, ...scene.lights.map((l) => l.z))
  const backDist = clamp(cm(Math.max(1.9, -minZ + 0.55)), 1.9, 3.8)
  const maxZ = Math.max(scene.camera.z, ...scene.lights.map((l) => l.z))
  const minD = Math.ceil(Math.max(DEFAULT_ROOM_D, (maxZ + 0.6) / 0.55, (backDist + 0.4) / 0.45) * 2) / 2
  const maxH = Math.max(DEFAULT_ROOM_H, ...scene.lights.map((l) => l.height + 0.25))
  const roomH = Math.ceil(maxH * 10) / 10
  return {
    ...scene,
    backdrop: { ...scene.backdrop, distance: backDist },
    room: { ...scene.room, d: minD, h: roomH },
  }
}

/** Sets camera exposure if full power falls short, then meters key and any matched secondary lights. */
function meterLights(scene: SetScene, shares: number[], sides: number[]): SetScene {
  if (scene.lights.length === 0) return scene
  let cur = scene
  const keyId = cur.lights[0].id

  let keyPow = powerFor(cur, keyId, cur.camera.aperture)
  if (keyPow && keyPow.short > 0.25) {
    // Lower aperture (down to f/2.8) then raise ISO (up to 3200) so weak heads (e.g. LEDs) hit normal exposure
    let ap = cur.camera.aperture
    let iso = cur.camera.iso
    let need = keyPow.short
    if (need > 0 && ap > 2.8) {
      const targetAp = Math.max(2.8, ap * 2 ** (-need / 2))
      ap = APERTURES[nearestMark(APERTURES, targetAp)].value
      need -= 2 * Math.log2(cur.camera.aperture / ap)
    }
    if (need > 0.15) {
      const targetIso = Math.min(3200, iso * 2 ** need)
      iso = ISOS[nearestMark(ISOS, targetIso)].value
    }
    cur = { ...cur, camera: { ...cur.camera, aperture: ap, iso } }
    keyPow = powerFor(cur, keyId, cur.camera.aperture)
  }

  const lights = cur.lights.map((l) => ({ ...l }))
  if (keyPow) lights[0].power = keyPow.power

  for (let i = 1; i < lights.length; i++) {
    const isRim = Math.abs(sides[i] ?? 0) > 100
    const share = clamp(shares[i] ?? 0.35, 0.02, isRim ? 1.5 : 0.92)
    const wantAp = cur.camera.aperture * Math.sqrt(share)
    const p = powerFor({ ...cur, lights }, lights[i].id, wantAp)
    if (p) lights[i].power = p.power
  }

  cur = { ...cur, lights }

  // Ensure the primary light keeps the `key` role over any secondary front light
  const check = readSet(cur)
  if (check.key && check.key.id !== keyId) {
    const keyLux = check.lights.find((l) => l.id === keyId)?.lux ?? 0
    if (keyLux > 0) {
      const adjusted = cur.lights.map((l, i) => {
        if (i === 0) return l
        const rl = check.lights[i]
        if (!rl || rl.role === 'rim' || rl.lux <= keyLux * 0.9) return l
        const drop = Math.log2(rl.lux / (keyLux * 0.88))
        const spec = lightSpec(l.specId)
        return { ...l, power: round1(clamp(l.power - drop, spec.minStops, 0)) }
      })
      cur = { ...cur, lights: adjusted }
    }
  }

  return cur
}

/** Applies a studio room bounce level (`0` = room walls off / black backdrop; `0.02..1` = dark to white studio). */
function withRoomLevel(scene: SetScene, level: number): SetScene {
  if (level <= 0) {
    return {
      ...scene,
      room: { ...scene.room, on: false, color: '#101012' },
      backdrop: { ...scene.backdrop, color: '#141415' },
    }
  }
  const t = clamp(level, 0.02, 1)
  return {
    ...scene,
    room: { ...scene.room, on: true, color: greyHex(18 + t * 218) },
    backdrop: { ...scene.backdrop, color: greyHex(24 + t * 196) },
  }
}

/** Re-meters the key light to `camera.aperture` while shifting all other lights equally to preserve `ratio`. */
function rebalanceKeyExposure(scene: SetScene): SetScene {
  if (scene.lights.length === 0) return scene
  const key = scene.lights[0]
  const p = powerFor(scene, key.id, scene.camera.aperture)
  if (!p) return scene
  const delta = p.power - key.power
  if (Math.abs(delta) < 0.05) return scene
  const lights = scene.lights.map((l, i) => {
    if (i === 0) return { ...l, power: p.power }
    const spec = lightSpec(l.specId)
    return { ...l, power: round1(clamp(l.power + delta, spec.minStops, 0)) }
  })
  return { ...scene, lights }
}

/**
 * Tunes room bounce, reflectors/flags, key grid, and (if a spare head remains in `kit`) a broad fill
 * light so `readSet(scene).ratio` lands within 0.3 stops of `targetDepth` while keeping the key role.
 */
function tuneShadowDepth(
  scene: SetScene,
  targetDepth: number,
  mainPlace: Place,
  extraHeads: LightSpec[],
): SetScene {
  if (scene.lights.length === 0) return scene
  const keyId = scene.lights[0].id
  const target = clamp(Number.isFinite(targetDepth) ? targetDepth : 0, 0, 8)

  const measureRatio = (s: SetScene): number | null => {
    const r = readSet(s)
    if (!r.key || r.key.id !== keyId || r.key.role !== 'key' || r.ratio === null) return null
    return r.ratio
  }

  let bestScene = scene
  const initRatio = measureRatio(scene)
  if (initRatio === null) return scene
  let bestRatio = initRatio
  let bestErr = Math.abs(initRatio - target)

  const consider = (cand: SetScene): number | null => {
    const r = measureRatio(cand)
    if (r === null) return null
    const err = Math.abs(r - target)
    if (err < bestErr - 1e-4) {
      bestErr = err
      bestRatio = r
      bestScene = cand
    }
    return r
  }

  // Frontal symmetric light naturally has ~0 left-right ratio; do not introduce asymmetric side fill
  if (Math.abs(mainPlace.side) <= 10) return scene

  if (bestErr <= DEPTH_TOL) return bestScene

  const nose = scene.subject.yaw + scene.subject.headYaw
  const shadowSign = mainPlace.side >= 0 ? -1 : 1

  // Helper: binary-search studio room wall brightness for a given base scene
  const searchRoom = (base: SetScene): number | null => {
    const rMid = consider(withRoomLevel(base, 0.5))
    if (rMid !== null && Math.abs(rMid - target) <= DEPTH_TOL) return null

    const rBright = consider(withRoomLevel(base, 1))
    const rDark = consider(withRoomLevel(base, 0.02))
    consider(withRoomLevel(base, 0))

    if (rBright !== null && rDark !== null && target >= rBright - DEPTH_TOL && target <= rDark + DEPTH_TOL) {
      let lo = 0.02
      let hi = 1
      for (let iter = 0; iter < 8; iter++) {
        const mid = (lo + hi) / 2
        const r = consider(withRoomLevel(base, mid))
        if (r === null) break
        if (Math.abs(r - target) <= 0.04) break
        // Higher room brightness produces shallower (smaller) ratio
        if (r > target) lo = mid
        else hi = mid
      }
    }
    return rDark
  }

  // 1. Studio room bounce sweep
  const rDark = searchRoom(scene)
  if (bestErr <= DEPTH_TOL) return bestScene

  // 1B. If target sits deeper than dark room walls, try a black V-flat in a dark/mid room
  if (rDark !== null && target > rDark + DEPTH_TOL) {
    const blackAngle = wrap180(nose + shadowSign * 78)
    const blackFlat = panelAround('vflat-black', blackAngle, 0.75)
    if (!shows(viewOf(scene), blackFlat)) {
      const withFlag: SetScene = { ...scene, panels: [...scene.panels, blackFlat] }
      for (const lvl of [0.05, 0.2, 0.45]) consider(withRoomLevel(withFlag, lvl))
    }
  }

  // 1C. If still shallower than target (e.g. deep split light), try adding a grid (and narrow strip for split)
  if (bestErr > DEPTH_TOL && bestRatio < target - DEPTH_TOL) {
    const key = scene.lights[0]
    const keySpec = lightSpec(key.specId)
    const keyMod = modifierFor(keySpec, key.modifierId)
    if (keyMod.grid && !key.grid) {
      const gridded = rebalanceKeyExposure({
        ...scene,
        lights: scene.lights.map((l, i) => (i === 0 ? { ...l, grid: true } : l)),
      })
      searchRoom(gridded)
    }

    if (bestErr > 0.25 && bestRatio < target - 0.25 && Math.abs(mainPlace.side) >= 60) {
      const strip = MODIFIERS.find((m) => m.id === 'box-30x120')
      if (strip) {
        const head = headPoint(scene.subject)
        const worldAngle = wrap180(nose + mainPlace.side)
        const dist = Math.hypot(key.x - head[0], key.height - head[1], key.z - head[2])
        const stripKey = lightAtRay(key.specId, strip.id, worldAngle, mainPlace.rise, dist, head, {
          id: key.id,
          tag: key.tag,
          grid: true,
          gel: key.gel,
        })
        const stripped = rebalanceKeyExposure({
          ...scene,
          lights: scene.lights.map((l, i) => (i === 0 ? stripKey : l)),
        })
        searchRoom(stripped)
      }
    }
  }

  if (bestErr <= DEPTH_TOL) return bestScene

  // 2. Shadows still too deep -> open them with a shadow-side reflector (`aim: 'light'`)
  if (bestRatio > target + DEPTH_TOL) {
    const refAngle = wrap180(nose + shadowSign * 65)
    const tryReflector = (kind: 'vflat-white' | 'round-silver' | 'round-white', roomLevel: number) => {
      const base = withRoomLevel(scene, roomLevel)
      const make = (d: number): SetScene => {
        const height = kind === 'vflat-white' ? undefined : 1.48
        const panel: PanelItem = panelAround(kind, refAngle, cm(d), height, { aim: 'light' })
        return { ...base, panels: [...base.panels, panel] }
      }
      const rNear = consider(make(0.55))
      const rFar = consider(make(1.85))
      if (rNear === null || rFar === null) return
      if (target >= rNear - DEPTH_TOL && target <= rFar + DEPTH_TOL) {
        let lo = 0.55
        let hi = 1.85
        for (let iter = 0; iter < 8; iter++) {
          const mid = (lo + hi) / 2
          const r = consider(make(mid))
          if (r === null) break
          if (Math.abs(r - target) <= 0.04) break
          // Closer reflector adds more bounce -> smaller ratio
          if (r > target) hi = mid
          else lo = mid
        }
      }
    }

    tryReflector('vflat-white', 0.78)
    if (bestErr > DEPTH_TOL && bestRatio > target + DEPTH_TOL) tryReflector('vflat-white', 1)
    if (bestErr > DEPTH_TOL && bestRatio < target - DEPTH_TOL) tryReflector('vflat-white', 0.35)
    if (bestErr > DEPTH_TOL && bestRatio > target + DEPTH_TOL) tryReflector('round-silver', 1)
    if (bestErr > DEPTH_TOL && bestRatio > target + DEPTH_TOL) tryReflector('round-white', 1)
  }

  if (bestErr <= 0.2) return bestScene

  // 3. Still too deep after max reflector bounce AND another head is available in `kit` -> broad soft fill light
  if (bestRatio > target + 0.2 && extraHeads.length > 0 && scene.lights.length < TAGS.length) {
    const fillSpec = extraHeads[0]
    const base = withRoomLevel(scene, 0.62)
    const fillPlace: Place = { side: shadowSign * 42, rise: 6, size: 45 }
    const fillItem = placeLight(fillSpec, fillPlace, TAGS[base.lights.length], base)
    const withFillBase = fitRoom({ ...base, lights: [...base.lights, fillItem] })
    const fillIdx = withFillBase.lights.length - 1

    // Cap fill power so the primary light always keeps the `key` role
    const maxWantAp = withFillBase.camera.aperture * Math.sqrt(0.9)
    const maxPow = powerFor(withFillBase, fillItem.id, maxWantAp)?.power ?? 0
    const minPow = fillSpec.minStops

    const atPower = (pow: number): SetScene => ({
      ...withFillBase,
      lights: withFillBase.lights.map((l, i) => (i === fillIdx ? { ...l, power: round1(pow) } : l)),
    })

    const rHigh = consider(atPower(maxPow))
    const rLow = consider(atPower(minPow))
    if (rHigh !== null && rLow !== null && target >= rHigh - 0.15 && target <= rLow + 0.15) {
      let lo = minPow
      let hi = maxPow
      for (let iter = 0; iter < 10; iter++) {
        const mid = (lo + hi) / 2
        const r = consider(atPower(mid))
        if (r === null) break
        if (Math.abs(r - target) <= 0.05) break
        // Higher fill power -> smaller ratio
        if (r > target) lo = mid
        else hi = mid
      }
    }
  }

  return bestScene
}

/** Applies the photo's backdrop colour when read cleanly, leaving room bounce unchanged. */
function applyBackdrop(scene: SetScene, edges?: EdgeReading): SetScene {
  if (!edges || !edges.backdrop.color || edges.backdrop.sure === 'can’t tell') return scene
  return { ...scene, backdrop: { ...scene.backdrop, color: edges.backdrop.color } }
}

/**
 * Places a gridded rear rim light when `edges.rim` sees one, no back light was already matched,
 * and a spare head remains in `kit` after `m.lights` and `tuneShadowDepth`. Metered slightly below
 * `camera.aperture` so it never steals the `key` role from light A.
 */
function addEdgeRim(scene: SetScene, m: Match, edges: EdgeReading, spareHeads: LightSpec[]): SetScene {
  if (!edges.rim.found || edges.rim.side === null || edges.rim.sure === 'can’t tell') return scene
  if (m.lights.some((l) => Math.abs(l.side) > 105)) return scene
  if (spareHeads.length === 0 || scene.lights.length === 0 || scene.lights.length >= TAGS.length) return scene

  const spec = spareHeads[0]
  const keyId = scene.lights[0].id
  const head = headPoint(scene.subject)
  const nose = scene.subject.yaw + scene.subject.headYaw
  const worldAngle = wrap180(nose + edges.rim.side)
  const rise = clamp(edges.rim.rise ?? 22, 5, 55)
  const maxDist = maxRayDistance(scene, head, worldAngle, rise)

  const hasGriddedReflector = spec.own.some((mod) => mod.id === 'reflector' && mod.grid)
  const modIds = hasGriddedReflector ? (['box-30x120', 'reflector'] as const) : (['box-30x120'] as const)
  const dists = [1.45, 1.75, 1.2].map((d) => clamp(d, 0.75, maxDist))

  let rimItem: LightItem | null = null
  outer: for (const modId of modIds) {
    for (const dist of dists) {
      const cand = lightAtRay(spec.id, modId, worldAngle, rise, dist, head, {
        tag: TAGS[scene.lights.length],
        grid: true,
      })
      const testScene: SetScene = { ...scene, lights: [...scene.lights, cand] }
      if (!inShot(testScene).some((l) => l.id === cand.id)) {
        rimItem = cand
        break outer
      }
      rimItem ??= cand
    }
  }
  if (!rimItem) return scene

  let next = fitRoom({ ...scene, lights: [...scene.lights, rimItem] })
  const rimIdx = next.lights.length - 1
  const stopsFromKey = clamp(-0.6 + edges.rim.strength * 0.5, -0.6, -0.1)
  const wantAp = next.camera.aperture * 2 ** (stopsFromKey / 2)
  const p = powerFor(next, rimItem.id, wantAp)
  if (p) {
    next = {
      ...next,
      lights: next.lights.map((l, i) => (i === rimIdx ? { ...l, power: p.power } : l)),
    }
  }

  // Ensure light A always keeps the `key` role even on turned heads
  const check = readSet(next)
  if (check.key && check.key.id !== keyId) {
    const keyLux = check.lights.find((l) => l.id === keyId)?.lux ?? 0
    const rimLux = check.lights[rimIdx]?.lux ?? 0
    if (keyLux > 0 && rimLux > keyLux * 0.85) {
      const drop = Math.log2(rimLux / (keyLux * 0.82))
      const curRim = next.lights[rimIdx]
      next = {
        ...next,
        lights: next.lights.map((l, i) =>
          i === rimIdx ? { ...l, power: round1(clamp(curRim.power - drop, spec.minStops, 0)) } : l,
        ),
      }
    }
  }

  return next
}

/**
 * Builds a complete Catchlight `SetScene` from a matched lighting reading (`m`), face detection (`face`),
 * source picture dimensions (`picture`), the photographer's available lighting kit (`kit`),
 * and optional backdrop / rim-light reading (`edges`).
 */
export function setFrom(
  m: Match,
  face: Found,
  picture: { w: number; h: number },
  kit: Record<string, number>,
  edges?: EdgeReading,
): SetScene {
  const subject = buildSubject(face)
  const camera = buildCamera(face, picture, subject)
  const heads = expandKit(kit)

  let scene: SetScene = {
    name: 'From a photo',
    where: 'studio',
    lights: [],
    panels: [],
    subject,
    camera,
    backdrop: { on: true, color: '#77777a', width: 2.72, distance: 1.9 },
    room: { on: true, w: DEFAULT_ROOM_W, d: DEFAULT_ROOM_D, h: DEFAULT_ROOM_H, color: '#8f8f90' },
  }
  scene = fitRoom(scene)

  if (m.lights.length === 0 || heads.length === 0) return applyBackdrop(scene, edges)

  // Keep the main light first, and order any remaining matched lights strongest-first so weak lights drop when kit is short
  const mainPlace = safePlace(m.lights[0])
  const restPlaces = m.lights
    .slice(1)
    .sort((a, b) => b.share - a.share)
    .map(safePlace)
  const orderedPlaces = [mainPlace, ...restPlaces]
  const gelId = edges?.gel && edges.gel.id !== 'none' ? edges.gel.id : 'none'

  const count = Math.min(orderedPlaces.length, heads.length)
  const placedShares: number[] = []
  const placedSides: number[] = []

  for (let i = 0; i < count; i++) {
    const spec = heads[i]
    const place = orderedPlaces[i]
    const item = placeLight(spec, place, TAGS[i], scene, i === 0 ? gelId : 'none')
    scene = fitRoom({ ...scene, lights: [...scene.lights, item] })
    placedShares.push(place.share)
    placedSides.push(place.side)
  }

  scene = meterLights(scene, placedShares, placedSides)
  scene = tuneShadowDepth(scene, m.depth, mainPlace, heads.slice(count))

  if (edges) {
    scene = addEdgeRim(scene, m, edges, heads.slice(scene.lights.length))
    scene = applyBackdrop(scene, edges)
  }

  return scene
}

/**
 * Builds a complete Catchlight `SetScene` from a face-less / occluded `SubjectReading`
 * (`mode === 'silhouette'` or `mode === 'shading'`), using only heads present in `kit`.
 */
export function setFromSubject(
  reading: SubjectReading,
  picture: { w: number; h: number },
  kit: Record<string, number>,
): SetScene {
  const syntheticFace: Found = {
    points: new Float32Array(0),
    yaw: reading.framing.yaw,
    pitch: reading.framing.pitch,
    box: reading.framing.box,
  }

  if (reading.mode === 'shading') {
    return setFrom(reading.match, syntheticFace, picture, kit, reading.edges)
  }

  // Silhouette mode: dark room walls off, vivid glowing backdrop, backdrop light behind subject + optional rear edge rim
  const subject = buildSubject(syntheticFace)
  const camera = buildCamera(syntheticFace, picture, subject)
  const heads = expandKit(kit)
  const gelId = reading.edges.gel && reading.edges.gel.id !== 'none' ? reading.edges.gel.id : 'none'
  const bgColor =
    reading.edges.backdrop.color ??
    (reading.edges.backdrop.tone === 'light'
      ? '#e4e4e2'
      : reading.edges.backdrop.tone === 'dark'
        ? '#141415'
        : '#77777a')

  let scene: SetScene = {
    name: 'From a photo',
    where: 'studio',
    lights: [],
    panels: [],
    subject,
    camera,
    backdrop: { on: true, color: bgColor, width: 2.72, distance: 1.9 },
    room: { on: false, w: DEFAULT_ROOM_W, d: DEFAULT_ROOM_D, h: DEFAULT_ROOM_H, color: '#101012' },
  }
  scene = fitRoom(scene)

  if (heads.length === 0) return scene

  // Head 1: backdrop light behind the subject aimed straight back at the seamless paper
  const bgSpec = heads[0]
  const bgModId = bgSpec.own.some((mod) => mod.id === 'reflector') ? 'reflector' : bgSpec.own[0].id
  const bgLight: LightItem = {
    ...lightAround(bgSpec.id, bgModId, 180, 0.75, 1.25, {
      tag: TAGS[0],
      aim: 'free',
      yaw: 180,
      pitch: 4,
      gel: gelId,
      power: -1,
    }),
    x: 0,
    z: -0.75,
    height: 1.25,
  }
  scene = fitRoom({ ...scene, lights: [bgLight] })

  // Head 2: gridded rear edge rim tracing the profile when a second head exists and a rim side is known
  const rawRimSide = reading.edges.rim.side ?? reading.match.lights[0]?.side ?? null
  if (heads.length >= 2 && rawRimSide !== null && Number.isFinite(rawRimSide)) {
    const rimSpec = heads[1]
    const head = headPoint(scene.subject)
    const worldAngle = Math.abs(rawRimSide) >= 110 ? wrap180(rawRimSide) : rawRimSide >= 0 ? 140 : -140
    const rimRise = clamp(reading.edges.rim.rise ?? 20, 5, 55)
    const maxDist = maxRayDistance(scene, head, worldAngle, rimRise)
    const dists = [1.45, 1.75, 1.2].map((d) => clamp(d, 0.75, maxDist))

    let rimItem: LightItem | null = null
    for (const dist of dists) {
      const cand = lightAtRay(rimSpec.id, 'box-30x120', worldAngle, rimRise, dist, head, {
        tag: TAGS[1],
        grid: true,
        gel: gelId,
      })
      const testScene: SetScene = { ...scene, lights: [...scene.lights, cand] }
      if (!inShot(testScene).some((l) => l.id === cand.id)) {
        rimItem = cand
        break
      }
      rimItem ??= cand
    }
    if (rimItem) {
      scene = fitRoom({ ...scene, lights: [...scene.lights, rimItem] })
    }
  }

  // Calibrate Head 1 so `readSet(scene).background` reads right around camera aperture
  const bgFullProbe: SetScene = {
    ...scene,
    lights: scene.lights.map((l, i) => (i === 0 ? { ...l, power: 0, on: true } : { ...l, on: false })),
  }
  const bgFullLux = readSet(bgFullProbe).background ?? 0
  if (bgFullLux > 0) {
    let ap = scene.camera.aperture
    let iso = scene.camera.iso
    let need = Math.log2(luxSecondsFor(ap, iso) / bgFullLux)
    if (need > 0.25) {
      if (ap > 2.8) {
        const targetAp = Math.max(2.8, ap * 2 ** (-need / 2))
        ap = APERTURES[nearestMark(APERTURES, targetAp)].value
        need -= 2 * Math.log2(scene.camera.aperture / ap)
      }
      if (need > 0.15) {
        const targetIso = Math.min(3200, iso * 2 ** need)
        iso = ISOS[nearestMark(ISOS, targetIso)].value
      }
      scene = { ...scene, camera: { ...scene.camera, aperture: ap, iso } }
      need = Math.log2(luxSecondsFor(ap, iso) / bgFullLux)
    }
    const bgPow = round1(clamp(need, bgSpec.minStops, 0))
    scene = {
      ...scene,
      lights: scene.lights.map((l, i) => (i === 0 ? { ...l, power: bgPow } : l)),
    }
  }

  // Gently meter Head 2 (rear edge rim) below camera aperture so it traces the silhouette profile
  if (scene.lights.length >= 2) {
    const rimId = scene.lights[1].id
    const wantRimAp = scene.camera.aperture * 2 ** (-0.5 / 2)
    const rimPow = powerFor(scene, rimId, wantRimAp)
    if (rimPow) {
      scene = {
        ...scene,
        lights: scene.lights.map((l, i) => (i === 1 ? { ...l, power: rimPow.power } : l)),
      }
    }
  }

  return scene
}

