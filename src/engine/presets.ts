/** Starting set-ups. Positions and ratios are given; power settings are worked out by the meter. */

import { powerFor } from './meter.ts'
import { type CameraRig, type Framing, type LightItem, type PanelItem, type PanelSurface, type SetScene, type Subject, EYE, frameSubject, isUp } from './scene.ts'
import { DEG, clamp, direction, wrap180 } from './vec.ts'

let n = 0
export const newId = () => `${Date.now().toString(36)}${(n++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`

export const MY_LIGHT = 'ad200proii'

/** Group letters, in the order a Godox trigger shows them. */
export const TAGS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K']

export const BASE_CAMERA: CameraRig = {
  x: 0, z: 1.6, height: 1.58, aimHeight: 1.5, focal: 85, sensor: 36, portrait: true,
  iso: 100, aperture: 8, shutter: 1 / 125, nd: 0, wb: 5600, sync: 1 / 200, hssLoss: 1.5,
}
const SUBJECT: Subject = { x: 0, z: 0, yaw: 0, headYaw: 0, headPitch: 0, tall: 1.75, skin: 3, hair: 'short', hairColor: '#2a1d16', top: '#4a5560' }

/** A light at an angle round the subject (0 = from the camera, positive = camera right), metres away on the floor. */
export function lightAround(specId: string, modifierId: string, angle: number, away: number, height: number, more: Partial<LightItem> = {}): LightItem {
  const a = (angle * Math.PI) / 180
  const x = Math.round(Math.sin(a) * away * 100) / 100
  const z = Math.round(Math.cos(a) * away * 100) / 100
  const rise = Math.atan2(1.6 - height, away) * DEG
  return {
    id: newId(), tag: 'A', specId, modifierId, x, z, height, aim: 'subject', yaw: wrap180(angle + 180), pitch: rise,
    power: -3, on: true, grid: false, gel: 'none', turned: false, trim: 0, ...more,
  }
}

export interface PanelKind {
  kind: string
  name: string
  surface: PanelSurface
  round: boolean
  w: number
  h: number
}

export const PANEL_KINDS: PanelKind[] = [
  { kind: 'vflat-white', name: 'V-flat, white side', surface: 'white', round: false, w: 1.2, h: 2.4 },
  { kind: 'vflat-black', name: 'V-flat, black side', surface: 'black', round: false, w: 1.2, h: 2.4 },
  { kind: 'round-white', name: 'Reflector 110 cm, white', surface: 'white', round: true, w: 1.1, h: 1.1 },
  { kind: 'round-silver', name: 'Reflector 110 cm, silver', surface: 'silver', round: true, w: 1.1, h: 1.1 },
  { kind: 'round-gold', name: 'Reflector 110 cm, gold', surface: 'gold', round: true, w: 1.1, h: 1.1 },
  { kind: 'board-white', name: 'Foam board 70 × 100 cm', surface: 'white', round: false, w: 1, h: 0.7 },
  { kind: 'flag', name: 'Flag 60 × 90 cm', surface: 'black', round: false, w: 0.6, h: 0.9 },
]

export function panelAround(kind: string, angle: number, away: number, height?: number, more: Partial<PanelItem> = {}): PanelItem {
  const k = PANEL_KINDS.find((p) => p.kind === kind) ?? PANEL_KINDS[0]
  const a = (angle * Math.PI) / 180
  const y = height ?? k.h / 2
  const stands = k.kind.startsWith('vflat')
  return {
    id: newId(), ...k, x: Math.round(Math.sin(a) * away * 100) / 100, z: Math.round(Math.cos(a) * away * 100) / 100, height: y,
    yaw: wrap180(angle + 180), pitch: stands ? 0 : Math.atan2(1.55 - y, away) * DEG, ...more,
  }
}

/** Someone to stand beside the first person, on the side with more room. Same pose and skin, so any difference between the two faces is the light. */
export function personBeside({ subject: s, camera: c, lights, panels }: SetScene): Subject {
  const lens = Math.atan2(c.x - s.x, c.z - s.z)
  const at = (side: number) => ({ x: Math.round((s.x + side * Math.cos(lens)) * 100) / 100, z: Math.round((s.z - side * Math.sin(lens)) * 100) / 100 })
  // Boards can be wide, so what counts is the nearest part of one
  const things = [...lights.map((l) => ({ ...l, w: 0 })), ...panels.filter(isUp)]
  const room = (p: { x: number; z: number }) => Math.min(1, ...things.map((o) => {
    const [ux, , uz] = direction(o.yaw + 90)
    const along = clamp((p.x - o.x) * ux + (p.z - o.z) * uz, -o.w / 2, o.w / 2)
    return Math.hypot(p.x - o.x - ux * along, p.z - o.z - uz * along)
  }))
  const [right, left] = [at(0.62), at(-0.62)]
  return {
    ...s, ...(room(left) > room(right) + 0.1 ? left : right), tall: s.tall > 1.7 ? 1.65 : 1.78,
    hair: s.hair === 'long' ? 'short' : 'long', hairColor: s.hair === 'long' ? '#2a1d16' : '#5b3a24', top: '#8b5f52',
  }
}

interface Recipe {
  id: string
  name: string
  note: string
  /** number of the user's own heads it needs */
  heads: number
  build: () => {
    lights: [light: LightItem, stopsFromCamera: number][]
    panels?: PanelItem[]
    subject?: Partial<Subject>
    camera?: Partial<CameraRig>
    framing?: Framing['id']
    backdrop?: Partial<SetScene['backdrop']>
  }
}

const A = MY_LIGHT

export const RECIPES: Recipe[] = [
  {
    id: 'rembrandt', name: 'Rembrandt with a rim', heads: 2, note: 'Octa high at 45°, gridded strip behind on the other side.',
    build: () => ({ lights: [[lightAround(A, 'octa-85', -48, 1.15, 2.2), 0], [lightAround(A, 'box-30x120', 142, 1.5, 1.75, { grid: true }), 0.3]] }),
  },
  {
    id: 'loop', name: 'Loop and white fill', heads: 1, note: 'One octa, one V-flat to open the shadows.',
    build: () => ({ lights: [[lightAround(A, 'octa-95', -32, 1.3, 2.1), 0]], panels: [panelAround('vflat-white', 62, 0.95, undefined, { aim: 'light' })], backdrop: { color: '#b9b6ae' } }),
  },
  {
    id: 'clamshell', name: 'Clamshell beauty', heads: 2, note: 'Beauty dish above the lens, soft box below at a stop and a half under.',
    build: () => ({
      lights: [[lightAround(A, 'dish-55', 0, 0.95, 2.25), 0], [lightAround(A, 'box-60x90', 0, 0.75, 0.95, { turned: true }), -1.5]],
      framing: 'head', backdrop: { color: '#d6d2ca' }, camera: { focal: 100, aperture: 8 },
    }),
  },
  {
    id: 'butterfly', name: 'Butterfly and silver', heads: 1, note: 'Dish straight above the lens with a silver reflector under the chin.',
    build: () => ({
      lights: [[lightAround(A, 'dish-55', 0, 1, 2.35), 0]],
      panels: [panelAround('round-silver', 0, 0.62, 0.98, { aim: 'light' })],
      framing: 'head', backdrop: { color: '#6d6a68' }, camera: { focal: 100 },
    }),
  },
  {
    id: 'split', name: 'Split with a black flat', heads: 1, note: 'Gridded strip almost side on, black V-flat eating the bounce on the far side.',
    build: () => ({ lights: [[lightAround(A, 'box-30x120', -82, 1, 1.75, { grid: true }), 0.6]], panels: [panelAround('vflat-black', 90, 0.7)], backdrop: { color: '#2c2c2f' } }),
  },
  {
    id: 'short', name: 'Short light, turned head', heads: 2, note: 'Head turned towards the key, so the shadow side faces the lens. Second head lifts the background.',
    build: () => ({
      lights: [[lightAround(A, 'octa-85', -68, 1.2, 2.05, { grid: true }), 0], [lightAround(A, 'reflector', 118, 1.75, 0.7, { aim: 'free', yaw: 200, pitch: 14, grid: false }), 0]],
      subject: { yaw: -26, headYaw: -14 }, backdrop: { color: '#7c7f86' },
    }),
  },
  {
    id: 'double-rim', name: 'Double rim', heads: 2, note: 'Two gridded strips behind, nothing in front: shape and edges only.',
    build: () => ({
      lights: [[lightAround(A, 'box-30x120', -128, 1.35, 1.7, { grid: true }), 0.2], [lightAround(A, 'box-30x120', 128, 1.35, 1.7, { grid: true }), 0.2]],
      backdrop: { color: '#1d1d20' }, framing: 'half',
    }),
  },
  {
    id: 'window', name: 'Big window look', heads: 1, note: 'A 150 cm octa close and side on, with a white V-flat opposite.',
    build: () => ({ lights: [[lightAround(A, 'octa-150', -70, 1.25, 1.85), 0.5]], panels: [panelAround('vflat-white', 80, 1.1, undefined, { aim: 'light' })], framing: 'half', backdrop: { color: '#c9c3b8' }, camera: { aperture: 4 } }),
  },
  {
    id: 'both-heads', name: 'Both heads, one box', heads: 2, note: 'Two AD200s on an AD-B2 bracket in one 120 cm octa: 400 Ws from one soft source.',
    build: () => ({ lights: [[lightAround('ad200proii-pair', 'octa-120', -36, 1.9, 2.25), 0]], framing: 'three', camera: { aperture: 11 }, backdrop: { color: '#8e8c88' } }),
  },
  {
    id: 'hard', name: 'Hard sun look', heads: 1, note: 'The small Fresnel head, a long way back and high, for crisp shadows and pinpoint catchlights.',
    build: () => ({ lights: [[lightAround(A, 'fresnel', -38, 2.9, 3), 0]], framing: 'half', backdrop: { color: '#c98f6b' } }),
  },
]

export function buildRecipe(id: string): SetScene {
  const r = RECIPES.find((x) => x.id === id) ?? RECIPES[0]
  const b = r.build()
  const subject = { ...SUBJECT, ...b.subject }
  const camera = frameSubject({ ...BASE_CAMERA, ...b.camera }, { subject }, b.framing ?? 'chest')
  const scene: SetScene = {
    name: r.name, where: 'studio', lights: b.lights.map(([l]) => l), panels: b.panels ?? [], subject, camera,
    backdrop: { on: true, color: '#77777a', width: 2.72, distance: 1.9, ...b.backdrop },
    room: { on: true, w: 6, d: 7, h: 3, color: '#8f8f90' },
  }
  scene.lights = scene.lights.map((l, i) => {
    const want = camera.aperture * 2 ** (b.lights[i][1] / 2)
    const tag = TAGS[i]
    if (l.aim === 'free') return { ...l, tag, power: -5 }
    return { ...l, tag, power: powerFor(scene, l.id, want)?.power ?? l.power }
  })
  return scene
}

export const eyeLevel = (s: Subject) => s.tall * EYE
