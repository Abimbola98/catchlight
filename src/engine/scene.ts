/** What is on set. Plain data: this is what gets saved, undone and shared. */

import { type Vec3, add, basis, direction, norm, pitchOf, scale, sub, yawOf } from './vec.ts'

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
  /** whose face it points at, 'both' for halfway between the two, or 'free' to hold yaw and pitch */
  aim: Who | 'both' | 'free'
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
  /** whose face that is, with two people on set, or 'both' for halfway between them. Left out, it is the first person's. */
  onto?: Who | 'both'
  /** false while it is taken off the set. Boards had no switch at first, so nothing here means it is up. */
  on?: boolean
}

export const isUp = (p: PanelItem) => p.on !== false
/** V-flats stand on the floor, so they turn but do not tilt. Everything else is held by a stand. */
export const standsAlone = (p: PanelItem) => p.kind.startsWith('vflat')

/** What a board follows: whose face it throws light on, or 'free' when it stays as it is. */
export const boardAim = (p: PanelItem, { second }: People): LightItem['aim'] => (p.aim !== 'light' || p.surface === 'black' ? 'free' : (second && p.onto) || 'subject')

/** What holds a board just as it stands now. One that follows the light may have turned and moved since it was put there. */
export const asItStands = ({ x, z, height, yaw, pitch }: Pick<PanelItem, 'x' | 'z' | 'height' | 'yaw' | 'pitch'>) => ({ aim: 'free' as const, x, z, height, yaw, pitch })

/** The two places for a person on set. The first is always filled. */
export type Who = 'subject' | 'second'

export const WHO: Who[] = ['subject', 'second']

/** What to call them once there are two. */
export const NAMES: Record<Who, string> = { subject: 'Person 1', second: 'Person 2' }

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

/** Whose face the lens focuses on, 'both' to split focus between two, or 'manual' for a set distance. */
export type FocusMode = Who | 'both' | 'manual'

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
  /** whose face the lens focuses on, 'both' to split focus between two, or 'manual' for a set distance. Left out, it focuses on the nearer face. */
  focus?: FocusMode
  /** metres along the lens axis when `focus` is 'manual' */
  focusDistance?: number
  /** aperture iris blade count; 0 or left out is round */
  blades?: number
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
  /** left out when there is only one person, as in every set saved before there could be two */
  second?: Subject
  camera: CameraRig
  backdrop: Backdrop
  room: Room
}

/** The people on set. A whole set will do wherever this is asked for. */
export type People = Pick<SetScene, 'subject' | 'second'>

/** Everyone on set, the first person first. */
export const people = (p: People): Subject[] => (p.second ? [p.subject, p.second] : [p.subject])

/** The same set with something about one person changed. Nothing happens if they are not there. */
export const withPerson = (s: SetScene, who: Who, change: Partial<Subject>): SetScene => (s[who] ? { ...s, [who]: { ...s[who], ...change } } : s)

/** What the lens points at on the floor: the person, or halfway between two. */
export const middle = ({ subject: a, second: b }: People): { x: number; z: number } => (b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : a)

/** Eye level as a share of standing height. */
export const EYE = 0.936

/** The middle of the head, level with the eyes. */
export const headPoint = (s: Subject): Vec3 => [s.x, s.tall * EYE - 0.03, s.z]

/** Where the meter sits: just in front of the face. */
export function facePoint(s: Subject): Vec3 {
  const f = direction(s.yaw + s.headYaw)
  const reach = 0.1 * (s.tall / 1.75)
  return [s.x + f[0] * reach, s.tall * EYE - 0.03, s.z + f[2] * reach]
}

export const faceNormal = (s: Subject): Vec3 => direction(s.yaw + s.headYaw, s.headPitch)

export const lightPos = (l: LightItem): Vec3 => [l.x, l.height, l.z]

/** The point a light follows. Null for a fixed aim. */
export function aimPoint(aim: LightItem['aim'], p: People): Vec3 | null {
  if (aim === 'free') return null
  const { subject: a, second: b } = p
  if (!b || aim === 'subject') return headPoint(a)
  return aim === 'second' ? headPoint(b) : scale(add(headPoint(a), headPoint(b)), 0.5)
}

/** The spot on the floor that a light's distance is measured from: under the point it follows, or the middle of the people. */
export function standpoint(aim: LightItem['aim'], p: People): { x: number; z: number } {
  if (aim === 'subject') return p.subject
  return (aim === 'second' && p.second) || middle(p)
}

export function lightDirection(l: LightItem, p: People): Vec3 {
  const at = aimPoint(l.aim, p)
  return at ? norm(sub(at, lightPos(l))) : direction(l.yaw, l.pitch)
}

export const cameraPos = (c: CameraRig): Vec3 => [c.x, c.height, c.z]

/** `at` is the spot on the floor the lens points at, see `middle`. */
export function cameraFrame(c: CameraRig, at: { x: number; z: number }) {
  const pos = cameraPos(c)
  const target: Vec3 = [at.x, c.aimHeight, at.z]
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

export type Framing = (typeof FRAMINGS)[number]

/** How far back, and how high to aim, for this framing with both people in the picture. `ang` is the way round to the lens. */
function frameBoth(c: CameraRig, a: Subject, b: Subject, f: Framing, ang: number): { dist: number; aim: number } {
  const [th, tv] = frameTangents(c)
  const [ux, uz] = [Math.sin(ang), Math.cos(ang)]
  const at = middle({ subject: a, second: b })
  let near = 0
  let wide = 0
  let top = 0
  let foot = Infinity
  for (const s of [a, b]) {
    const k = s.tall / 1.75
    const dx = s.x - at.x
    const dz = s.z - at.z
    const nearer = dx * ux + dz * uz
    // Room at the sides as in a picture of one, but never more than the arms need
    const side = Math.abs(dx * uz - dz * ux) + Math.min(f.height / 3, 0.33) * k
    near = Math.max(near, nearer)
    wide = Math.max(wide, side / th + nearer)
    top = Math.max(top, (f.centre * 1.75 + f.height / 2) * k)
    foot = Math.min(foot, (f.centre * 1.75 - f.height / 2) * k)
  }
  const dist = Math.max(wide, (top - foot) / (2 * tv) + near)
  // Stepping back for width leaves height to spare: let it show more of them, down to the floor
  const low = Math.max(top - 2 * tv * (dist - near), Math.min(foot, -0.1))
  return { dist, aim: (top + low) / 2 }
}

/** Move the camera along its line to the people so the frame covers that much of them. */
export function frameSubject(c: CameraRig, p: People, id: Framing['id']): CameraRig {
  const f = FRAMINGS.find((k) => k.id === id) ?? FRAMINGS[1]
  const { subject: s, second } = p
  const at = middle(p)
  const k = s.tall / 1.75
  const [, tv] = frameTangents(c)
  const ang = Math.atan2(c.x - at.x, c.z - at.z)
  const { dist, aim } = second ? frameBoth(c, s, second, f, ang) : { dist: (f.height * k) / (2 * tv), aim: f.centre * s.tall }
  return {
    ...c,
    x: at.x + Math.sin(ang) * dist,
    z: at.z + Math.cos(ang) * dist,
    aimHeight: aim,
    height: Math.min(c.height, 1.75) < aim - 0.25 ? aim : Math.max(aim * 0.98, Math.min(c.height, aim + 0.15)),
  }
}

/**
 * The framing a camera is closest to now. Two people who have moved since they were framed can look like a close-up that
 * nobody asked for, so then it is head and shoulders at the tightest.
 */
function framingNow(c: CameraRig, p: People): Framing['id'] {
  const at = middle(p)
  const away = (q: CameraRig) => Math.log(Math.hypot(q.x - at.x, q.z - at.z))
  const miss = (f: Framing) => Math.abs(away(frameSubject(c, p, f.id)) - away(c))
  const f = FRAMINGS.reduce((a, b) => (miss(b) < miss(a) ? b : a))
  return p.second && f === FRAMINGS[0] && miss(f) > 1e-6 ? FRAMINGS[1].id : f.id
}

/** Slide the camera across with the middle of the picture, then frame the new company as the old one was framed. */
function reframe(next: SetScene, was: SetScene): SetScene {
  const from = middle(was)
  const to = middle(next)
  const c = next.camera
  return { ...next, camera: frameSubject({ ...c, x: c.x + to.x - from.x, z: c.z + to.z - from.z }, next, framingNow(was.camera, was)) }
}

/** The same set with a second person on it. The camera steps back to take in both. */
export const withSecond = (s: SetScene, second: Subject): SetScene => reframe({ ...s, second }, s)

/** The same set after one of two people has left. Whoever stays is the first person, and what followed a face follows theirs. */
export function without(s: SetScene, who: Who): SetScene {
  const { second, ...rest } = s
  if (!second) return s
  const lights = s.lights.map((l): LightItem => (l.aim === 'free' ? l : { ...l, aim: 'subject' }))
  const panels = s.panels.map(({ onto: _, ...p }): PanelItem => p)
  const { focus, ...camRest } = s.camera
  const camera = focus === 'manual' ? s.camera : camRest
  return reframe({ ...rest, lights, panels, camera, subject: who === 'subject' ? second : s.subject }, s)
}

/** How a board has to face so that it throws light from one point to another. */
export function bouncePose(at: Vec3, from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const n = norm(add(norm(sub(from, at)), norm(sub(to, at))))
  return { yaw: Math.round(yawOf(n)), pitch: Math.round(pitchOf(n)) }
}
