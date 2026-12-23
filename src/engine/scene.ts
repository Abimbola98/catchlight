/** What is on set. Plain data: this is what gets saved, undone and shared. */

import { type Vec3, add, basis, direction, norm, pitchOf, sub, yawOf } from './vec.ts'

export interface LightItem {
  id: string
  /** group letter, as on the flash trigger */
  tag: string
  specId: string
  modifierId: string
  /** front face of the modifier, metres */
  x: number
  z: number
  height: number
  /** point at the subject's face, or hold yaw and pitch */
  aim: 'subject' | 'free'
  yaw: number
  pitch: number
  /** stops below full power */
  power: number
  on: boolean
  grid: boolean
  gel: string
  /** rectangular boxes turned on their side */
  turned: boolean
  /** for bi-colour lights */
  cct?: number
  /** correction from a real meter reading, in stops */
  trim: number
}

export type PanelSurface = 'white' | 'silver' | 'gold' | 'black'

export interface PanelItem {
  id: string
  kind: string
  name: string
  surface: PanelSurface
  round: boolean
  w: number
  h: number
  x: number
  z: number
  /** centre height */
  height: number
  yaw: number
  pitch: number
  /** 'light' keeps turning a reflector so that it throws the main light on to the face; otherwise it holds yaw and pitch */
  aim?: 'light' | 'free'
  /** false while it is taken off the set. Boards had no switch at first, so nothing here means it is up. */
  on?: boolean
}

export const isUp = (p: PanelItem) => p.on !== false
/** V-flats stand on the floor, so they turn but do not tilt. Everything else is held by a stand. */
export const standsAlone = (p: PanelItem) => p.kind.startsWith('vflat')

export interface Subject {
  x: number
  z: number
  /** body, degrees; 0 faces the camera */
  yaw: number
  /** head, relative to the body */
  headYaw: number
  headPitch: number
  /** metres */
  tall: number
  skin: number
  hair: 'none' | 'short' | 'long'
  hairColor: string
  top: string
}

export interface CameraRig {
  x: number
  z: number
  height: number
  /** height the lens points at */
  aimHeight: number
  /** mm */
  focal: number
  /** sensor long side, mm */
  sensor: number
  portrait: boolean
  iso: number
  aperture: number
  shutter: number
  nd: number
  wb: number
  /** flash sync speed, seconds */
  sync: number
  /** light lost on entering high-speed sync, stops */
  hssLoss: number
}

export interface Backdrop {
  on: boolean
  color: string
  width: number
  /** metres behind the subject's starting mark */
  distance: number
}

export interface Room {
  on: boolean
  w: number
  d: number
  h: number
  color: string
}

export interface SetScene {
  name: string
  where: 'studio' | 'outdoor'
  lights: LightItem[]
  panels: PanelItem[]
  subject: Subject
  camera: CameraRig
  backdrop: Backdrop
  room: Room
}

/** Eye level as a share of standing height. */
export const EYE = 0.936

/** Where the meter sits: just in front of the face. */
export function facePoint(s: Subject): Vec3 {
  const f = direction(s.yaw + s.headYaw)
  const reach = 0.1 * (s.tall / 1.75)
  return [s.x + f[0] * reach, s.tall * EYE - 0.03, s.z + f[2] * reach]
}

export const faceNormal = (s: Subject): Vec3 => direction(s.yaw + s.headYaw, s.headPitch)

export const lightPos = (l: LightItem): Vec3 => [l.x, l.height, l.z]

export function lightDirection(l: LightItem, s: Subject): Vec3 {
  if (l.aim === 'free') return direction(l.yaw, l.pitch)
  const head: Vec3 = [s.x, s.tall * EYE - 0.03, s.z]
  return norm(sub(head, lightPos(l)))
}

export const cameraPos = (c: CameraRig): Vec3 => [c.x, c.height, c.z]

export function cameraFrame(c: CameraRig, s: Subject) {
  const pos = cameraPos(c)
  const target: Vec3 = [s.x, c.aimHeight, s.z]
  const fwd = norm(sub(target, pos))
  // right-handed: x to camera right when looking along fwd
  const b = basis([-fwd[0], -fwd[1], -fwd[2]])
  return { pos, fwd, right: b.right, up: b.up }
}

/** Half-angle tangents of the frame, horizontal and vertical. */
export function frameTangents(c: CameraRig): [number, number] {
  const long = c.sensor / 2 / c.focal
  const short = long / 1.5
  return c.portrait ? [short, long] : [long, short]
}

export const FRAMINGS = [
  { id: 'head', name: 'Headshot', height: 0.42, centre: 0.915 },
  { id: 'chest', name: 'Head and shoulders', height: 0.62, centre: 0.875 },
  { id: 'half', name: 'Half length', height: 0.98, centre: 0.8 },
  { id: 'three', name: 'Three-quarter', height: 1.38, centre: 0.675 },
  { id: 'full', name: 'Full length', height: 2.0, centre: 0.51 },
] as const

/** Move the camera along its line to the subject so the frame covers `heightM` of them. */
export function frameSubject(c: CameraRig, s: Subject, id: (typeof FRAMINGS)[number]['id']): CameraRig {
  const f = FRAMINGS.find((k) => k.id === id) ?? FRAMINGS[1]
  const k = s.tall / 1.75
  const [, tv] = frameTangents(c)
  const dist = (f.height * k) / (2 * tv)
  const ang = Math.atan2(c.x - s.x, c.z - s.z)
  const aim = f.centre * s.tall
  return {
    ...c,
    x: s.x + Math.sin(ang) * dist,
    z: s.z + Math.cos(ang) * dist,
    aimHeight: aim,
    height: Math.min(c.height, 1.75) < aim - 0.25 ? aim : Math.max(aim * 0.98, Math.min(c.height, aim + 0.15)),
  }
}

/** How a board has to face so that it throws light from one point to another. */
export function bouncePose(at: Vec3, from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const n = norm(add(norm(sub(from, at)), norm(sub(to, at))))
  return { yaw: Math.round(yawOf(n)), pitch: Math.round(pitchOf(n)) }
}
