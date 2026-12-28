/** Turns the saved set-up into exactly what the light tracer needs. */

import { type Daylight, type SkyModel } from '../engine/atmosphere.ts'
import { type RGB, hexToLinear, xyToRgb } from '../engine/color.ts'
import { type Emitter, buildEmitter } from '../engine/emitter.ts'
import { type Shape, lightSpec, modifierFor, solidAngle } from '../engine/gear.ts'
import { type ApertureProfile, apertureProfile, entrancePupilRadius, focusDistanceOf } from '../engine/optics.ts'
import { exposureScale } from '../engine/photometry.ts'
import { type CameraRig, type LightItem, type PanelSurface, type SetScene, cameraFrame, frameTangents, isUp, middle, people } from '../engine/scene.ts'
import { onStand, viewOf, wayOut } from '../engine/space.ts'
import { type Vec3, basis, direction } from '../engine/vec.ts'
import { MeshBuilder, addCamera, addLight, addPanelStand } from './gearMesh.ts'
import type { Soup } from './bvh.ts'
import { COLORS, M, MAX_LIGHTS, MAX_PANELS, SECOND } from './shaders.ts'

/** Daylight at the chosen place and time, already turned into set coordinates. */
export interface OutdoorLight {
  sunDir: Vec3
  altitude: number
  hazy: boolean
  light: Daylight
  sky: SkyModel
  /** shares of the sun and of the sky that reach the spot */
  shade: { sun: number; sky: number }
  ground: string
}

export type { ApertureProfile }

export interface View {
  pos: Vec3
  fwd: Vec3
  right: Vec3
  up: Vec3
  tan: [number, number]
  /** metres; 0 keeps everything sharp */
  lens: number
  focus: number
  aperture?: ApertureProfile
}

export interface RenderScene {
  emitters: Emitter[]
  chance: number[]
  /** `stand` is null for a board that needs none. Otherwise it says which way the board faces, and the stand's first foot points. */
  panels: { pos: Vec3; right: Vec3; up: Vec3; hw: number; hh: number; mat: number; round: boolean; stand: { faces: Vec3; foot: Vec3 } | null }[]
  back: [number, number, number, number]
  backRun: number
  room: [number, number, number, number]
  colors: Float32Array
  /** where each person stands, first person first; hair is 0 none, 1 short, 2 long */
  people: { pos: Vec3; yaw: number; scale: number; hair: number }[]
  outdoor: null | { dir: Vec3; blur: number; sun: RGB; sky: SkyModel; skyScale: number }
}

/** Skin reflectance, light to deep, as linear RGB (measured skin is far darker than a colour picker suggests). */
export const SKIN: { name: string; rgb: RGB }[] = [
  { name: 'Very light', rgb: [0.62, 0.43, 0.345] },
  { name: 'Light', rgb: [0.55, 0.365, 0.275] },
  { name: 'Light medium', rgb: [0.47, 0.295, 0.2] },
  { name: 'Medium', rgb: [0.385, 0.23, 0.145] },
  { name: 'Tan', rgb: [0.295, 0.167, 0.098] },
  { name: 'Brown', rgb: [0.205, 0.11, 0.063] },
  { name: 'Deep brown', rgb: [0.13, 0.067, 0.041] },
  { name: 'Deep', rgb: [0.078, 0.042, 0.028] },
]

const BOARD: Record<PanelSurface, number> = { white: M.white, silver: M.silverBoard, gold: M.goldBoard, black: M.black }
export const SHAPE_ID: Record<Shape, number> = { rect: 0, round: 1, octa: 2, ring: 3, globe: 4 }

export function assemble(s: SetScene, out: OutdoorLight | null): RenderScene {
  const c = s.camera
  const emitters = s.lights.map((l) => buildEmitter(l, s, c)).slice(0, MAX_LIGHTS)
  const flux = emitters.map((e) => e.i0 * solidAngle(e.spread) * (e.gridTan ? 0.4 : 1))
  const total = flux.reduce((a, b) => a + b, 0) || 1

  const colors = new Float32Array(COLORS * 4)
  const set = (m: number, rgb: RGB, rough: number) => colors.set([...rgb, rough], m * 4)
  people(s).forEach((p, i) => {
    const own = i * SECOND
    set(own + M.skin, SKIN[p.skin]?.rgb ?? SKIN[3].rgb, 0.45)
    set(own + M.eye, p.skin < 2 ? [0.13, 0.11, 0.075] : [0.1, 0.05, 0.026], 0.5)
    const hair = hexToLinear(p.hairColor)
    set(own + M.hair, hair, 0.5)
    set(own + M.brow, hair.map((v) => v * 0.85 + 0.002) as RGB, 0.6)
    set(own + M.top, hexToLinear(p.top), 0.75)
    set(own + M.trousers, [0.018, 0.022, 0.034], 0.75)
    set(own + M.shoes, [0.02, 0.018, 0.017], 0.35)
  })
  set(M.metal, [0.045, 0.045, 0.048], 0.35)
  set(M.nylon, [0.014, 0.014, 0.015], 0.6)
  set(M.silver, [0.85, 0.85, 0.86], 0.35)
  set(M.fabric, [0.75, 0.75, 0.75], 0.6)
  set(M.wood, [0.3, 0.17, 0.09], 0.5)
  set(M.body, [0.022, 0.022, 0.024], 0.45)
  set(M.camera, [0.018, 0.018, 0.019], 0.4)
  set(M.floor, s.room.on ? [0.26, 0.25, 0.24] : [0.09, 0.09, 0.092], 0.6)
  set(M.backdrop, hexToLinear(s.backdrop.color), 0.9)
  set(M.wall, hexToLinear(s.room.color), 0.9)
  set(M.ground, hexToLinear(out?.ground ?? '#6f7466'), 0.9)
  set(M.white, [0.88, 0.88, 0.87], 0.8)
  set(M.silverBoard, [0.86, 0.86, 0.87], 0.42)
  set(M.goldBoard, [0.86, 0.62, 0.3], 0.42)
  set(M.black, [0.02, 0.02, 0.021], 0.8)

  const outdoor = s.where === 'outdoor' && out
  const back = s.where === 'studio' && s.backdrop.on
  const room = s.where === 'studio' && s.room.on
  const wallZ = -Math.max(s.room.d * 0.45, back ? s.backdrop.distance + 0.12 : 0)
  const view = viewOf(s)
  return {
    emitters,
    chance: flux.map((f) => (f > 0 ? 0.15 / emitters.length + 0.85 * (f / total) : 0)).map((v, _, a) => v / (a.reduce((x, y) => x + y, 0) || 1)),
    panels: s.panels.filter(isUp).slice(0, MAX_PANELS).map((p) => {
      const f = direction(p.yaw, p.pitch)
      const b = basis(f)
      return { pos: [p.x, p.height, p.z], right: b.right, up: b.up, hw: p.w / 2, hh: p.h / 2, mat: BOARD[p.surface], round: p.round, stand: onStand(p) ? { faces: direction(p.yaw), foot: wayOut(view, p) } : null }
    }),
    back: back ? [0, -s.backdrop.distance, s.backdrop.width / 2, 2.75] : [0, 0, 0, 0],
    backRun: s.backdrop.distance + 1.3,
    room: room ? [s.room.w / 2, wallZ, wallZ + s.room.d, s.room.h] : [0, 0, 0, 0],
    colors,
    people: people(s).map((p) => ({ pos: [p.x, 0, p.z], yaw: p.yaw, scale: p.tall / 1.75, hair: { none: 0, short: 1, long: 2 }[p.hair] })),
    outdoor: outdoor
      ? {
          dir: outdoor.sunDir,
          blur: outdoor.hazy ? 0.06 : 0.0047,
          sun: xyToRgb(outdoor.light.sunXy, c.wb).map((v) => v * outdoor.light.sunLux * c.shutter * outdoor.shade.sun) as RGB,
          sky: outdoor.sky,
          // Whatever hides the sun hides part of the sky too
          skyScale: outdoor.sky.scale * c.shutter * outdoor.shade.sky,
        }
      : null,
  }
}

/**
 * A light hung over the line between lens and subject needs a boom arm, or its stand would be in the
 * picture. Returns where that stand goes, or null when an ordinary one will do.
 */
export function boomBase(s: SetScene, e: Emitter): [number, number] | null {
  const { camera: c, subject } = s
  const at = middle(s)
  const dx = c.x - at.x
  const dz = c.z - at.z
  const l = Math.hypot(dx, dz) || 1
  const across = (x: number, z: number) => (x * dz - z * dx) / l
  const px = e.pos[0] - at.x
  const pz = e.pos[2] - at.z
  const along = (px * dx + pz * dz) / l
  const side = across(px, pz)
  // Two people side by side fill more of the picture
  const wide = 0.34 + Math.abs(across(subject.x - at.x, subject.z - at.z))
  if (e.pos[1] < 1.7 || Math.abs(side) > wide || along < -0.2 || along > l + 0.6) return null
  const way = side < 0 ? -1 : 1
  const out = 1.05 * way
  return [e.pos[0] + (dz / l) * out + (dx / l) * 0.25, e.pos[2] - (dx / l) * out + (dz / l) * 0.25]
}

/** One light: its housing and head, and its stand, which can go in a builder of its own. */
export function drawLight(b: MeshBuilder, s: SetScene, l: LightItem, e: Emitter, under = b) {
  const spec = lightSpec(l.specId)
  addLight(b, e, modifierFor(spec, l.modifierId), spec.kind, spec.power <= 200 && spec.kind === 'flash', boomBase(s, e), under)
}

/** Stands and housings. The photographer's camera only shows in the view of the whole set. */
export function buildProps(s: SetScene, r: RenderScene, withCamera: boolean): Soup {
  const b = new MeshBuilder()
  s.lights.slice(0, MAX_LIGHTS).forEach((l, i) => drawLight(b, s, l, r.emitters[i]))
  for (const p of r.panels) if (p.stand) addPanelStand(b, p.pos, p.stand.faces, p.stand.foot)
  if (withCamera) {
    const f = cameraFrame(s.camera, middle(s))
    addCamera(b, f.pos, f.fwd, s.camera.focal)
  }
  return b.soup()
}

/** What the lens sees, focused according to the camera rig. */
export function photoView(s: SetScene): View {
  const f = cameraFrame(s.camera, middle(s))
  const focus = focusDistanceOf(s)
  return { ...f, tan: frameTangents(s.camera), lens: entrancePupilRadius(s.camera, focus), focus, aperture: apertureProfile(s.camera) }
}

export const photoScale = (c: CameraRig) => Math.PI * exposureScale(c)
