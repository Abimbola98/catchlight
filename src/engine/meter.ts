/** The light meter: what each light gives at each face, how they compare, and what the pattern is called. */

import { type Blocks, bodyOf, faceOf } from './body.ts'
import { type RGB, hexToLinear, luminance } from './color.ts'
import { type Emitter, buildEmitter, domeResponse, faceWeight, lightAt, samplePoint, spreadAt } from './emitter.ts'
import { lightSpec, modifierFor } from './gear.ts'
import { apertureFor, luxSecondsFor } from './photometry.ts'
import { type CameraRig, type LightItem, type PanelItem, type SetScene, type Subject, WHO, type Who, aimPoint, boardAim, bouncePose, cameraFrame, cameraPos, frameTangents, headPoint, isUp, middle, people, standsAlone } from './scene.ts'
import { stepOut } from './space.ts'
import { DEG, type Vec3, add, basis, clamp, direction, dot, len, norm, scale, sub, wrap180, yawOf } from './vec.ts'

/** Sun and sky, as light recorded in one exposure. */
export interface Ambient {
  sunDir: Vec3
  /** lux-seconds square on to the sun, 0 when it is hidden */
  sun: number
  /** lux-seconds from the whole sky on level ground */
  sky: number
  /** how bright the sky is that way, against its average. Left out, it is the same all over. */
  glow?: (way: Vec3) => number
  /** share of the light that the ground sends back up. Left out, a fifth. */
  ground?: number
}

export type Role = 'key' | 'fill' | 'rim' | 'background' | 'off'

export interface Reading {
  id: string
  /** lux-seconds with the meter pointed at this light */
  lux: number
  /** how much of it gets past the other person, 0 to 1 */
  clear: number
  /** lux-seconds it would give with the other person out of the way */
  open: number
  /** metres, front of the light to the head */
  distance: number
  /** degrees round from the nose and from the lens; positive is camera right */
  fromNose: number
  fromLens: number
  /** degrees above the head */
  rise: number
  role: Role
}

/** What a meter finds at one face. */
export interface FaceReading {
  lights: Reading[]
  panels: { id: string; lux: number }[]
  /** meter at the face, dome towards the lens, everything on */
  total: number
  /** the same without flash or lamps */
  ambient: number
  /** share of the sun that gets past the gear and the other person to the face; 1 in the studio */
  sun: number
  /** share of the sun that gets past the other person alone */
  sunClear: number
  /** the strongest light on the face, however little of it there is. Words go by `mainOn` and `patternOf` in `studio/reading.ts` */
  key: Reading | null
  /** stops between the lit side and the shadow side of the face */
  ratio: number | null
  pattern: { name: string; detail: string } | null
}

/** The first person's face, and the second's when there is one. */
export interface SetReading extends FaceReading {
  second: FaceReading | null
  /** stops more light on the first face than on the second; null unless there is light on both */
  gap: number | null
  /** light on the backdrop, over the parts of it that the picture shows */
  background: number | null
  /** every board, with those that follow the light turned to it */
  boards: PanelItem[]
  everyone: Face[]
}

/** Metres towards the sun that stand for all the way there. */
const FAR = 40

/** The meter is held at the side of the head that the light strikes. */
function meterPoint(s: Subject, towards: Vec3): Vec3 {
  const h = headPoint(s)
  return add(h, scale(norm(sub(towards, h)), 0.095 * (s.tall / 1.75)))
}

export interface Card {
  pos: Vec3
  n: Vec3
  right: Vec3
  up: Vec3
  hw: number
  hh: number
  round: boolean
}

export function panelCard(p: PanelItem): Card {
  const n = direction(p.yaw, p.pitch)
  return { pos: [p.x, p.height, p.z], n, ...basis(n), hw: p.w / 2, hh: p.h / 2, round: p.round }
}

/** Does a straight line between two points cross this flat board? */
export function crosses(c: Card, a: Vec3, b: Vec3): boolean {
  const da = dot(sub(a, c.pos), c.n)
  const db = dot(sub(b, c.pos), c.n)
  if (da * db >= 0) return false
  const t = da / (da - db)
  const p = sub(add(a, scale(sub(b, a), t)), c.pos)
  const x = dot(p, c.right) / c.hw
  const y = dot(p, c.up) / c.hh
  return c.round ? x * x + y * y <= 1 : Math.abs(x) <= 1 && Math.abs(y) <= 1
}

/** The front of a softbox or dish, which stops light like a board does. */
export const cardOf = (e: Emitter): Card => ({ pos: e.pos, n: e.fwd, right: e.right, up: e.up, hw: e.hw, hh: e.hh, round: e.shape !== 'rect' })

interface Spot {
  at: Vec3
  n: Vec3
  /** how much it counts */
  w: number
}

/** Five places on the side of something as big as a head that faces the light: its middle, and one each way. */
function lightSide(at: Vec3, towards: Vec3, k: number): Vec3[] {
  const { right, up } = basis(towards)
  const front = add(at, scale(towards, 0.1 * k))
  return [[0, 0], [0, 0.07], [0, -0.07], [0.05, 0], [-0.05, 0]].map(([x, y]) => add(add(front, scale(right, x * k)), scale(up, y * k)))
}

/**
 * Where to look for the other person's shadow: on the face as the lens sees it, so that the number drops when
 * the face in the photo does. The side of the head facing the light counts for next to nothing, except with a
 * light from behind, which hardly touches the face.
 */
function shadeSpots(s: Subject, lens: Vec3, towards: Vec3): Spot[] {
  const face = faceOf(s).map(({ at, n, area }): Spot => ({ at, n, w: area * Math.max(0, dot(n, norm(sub(lens, at)))) }))
  const all = face.reduce((sum, f) => sum + f.w, 0)
  return [...face, ...lightSide(headPoint(s), towards, s.tall / 1.75).map((at): Spot => ({ at, n: towards, w: (all || 1) * 0.002 }))]
}

/** How much of the sun gets past the other person to the face, 0 to 1. */
function sunPast(s: Subject, lens: Vec3, sunDir: Vec3, other: Blocks): number {
  let all = 0
  let got = 0
  for (const { at, n, w } of shadeSpots(s, lens, sunDir)) {
    const lit = w * Math.max(0, dot(n, sunDir))
    all += lit
    if (lit && !other(at, add(at, scale(sunDir, FAR)))) got += lit
  }
  return all > 0 ? got / all : 1
}

/** How much of a light gets past the other person to the face, 0 to 1. */
function lightPast(e: Emitter, s: Subject, lens: Vec3, other: Blocks): number {
  const N = 8
  let all = 0
  let got = 0
  shadeSpots(s, lens, norm(sub(e.pos, headPoint(s)))).forEach(({ at, n, w }, i) => {
    if (!w) return
    for (let j = 0; j < N; j++) {
      // Each spot looks at its own places on the light, so few are needed
      const [sx, sy] = samplePoint(e.shape, (0.5 + (i * N + j) * 0.7548776662) % 1, (0.5 + (i * N + j) * 0.569840291) % 1)
      const from = add(add(e.pos, scale(e.right, sx * e.hw)), scale(e.up, sy * e.hh))
      const to = sub(from, at)
      const d = Math.max(len(to), 0.01)
      const dir = scale(to, 1 / d)
      const lit = (w * Math.max(0, dot(n, dir)) * spreadAt(e, scale(dir, -1)) * faceWeight(e, sx, sy)) / (d * d)
      all += lit
      if (lit && !other(at, from)) got += lit
    }
  })
  return all > 0 ? got / all : 1
}

/** Where the light comes from that a reflector has to catch, and how much it gives them. */
export interface MainLight { id: string; at: Vec3; lux: number }

/** Somebody on set, and how the light gets to their face. Boards are left out of it, so turning one cannot change the answer. */
export interface Face {
  who: Who
  s: Subject
  /** the other person, who can stand in the light; null when there is nobody else */
  other: Blocks | null
  /** how much of each light gets past the other person to this face, 0 to 1, and how much of the sun */
  clear: number[]
  sunClear: number
  main: MainLight | null
}

/** The strongest light on the front of the face, failing that one from behind, failing that the open sky. */
function mainLight(s: SetScene, ambient: Ambient | null, emitters: Emitter[], { s: p, clear, sunClear }: Omit<Face, 'main'>): MainLight | null {
  const head = headPoint(p)
  const nose = p.yaw + p.headYaw
  const offers = emitters.map((e, i) => ({ id: s.lights[i].id, at: e.pos, lux: lightAt(e, meterPoint(p, e.pos), 8).direct * clear[i] }))
  if (ambient) offers.push({ id: 'sun', at: add(head, scale(ambient.sunDir, 1000)), lux: ambient.sun * sunClear })
  let best: MainLight | null = null
  for (const { id, at, lux } of offers) {
    const worth = Math.abs(wrap180(yawOf(sub(at, head)) - nose)) <= 100 ? lux : lux * 0.1
    if (worth > (best?.lux ?? 0)) best = { id, at, lux: worth }
  }
  return best ?? (ambient && ambient.sky > 0 ? { id: 'sky', at: add(head, [0, 1000, 0]), lux: 0 } : null)
}

/** Everyone on set, the first person first. */
export function everyone(s: SetScene, ambient: Ambient | null, emitters: Emitter[]): Face[] {
  const all = people(s)
  const lens = cameraPos(s.camera)
  return all.map((p, i) => {
    const other = all.length > 1 ? bodyOf(all[1 - i]) : null
    const face = {
      who: WHO[i], s: p, other,
      clear: emitters.map((e) => (other && e.i0 > 0 ? lightPast(e, p, lens, other) : 1)),
      sunClear: other && ambient && ambient.sun > 0 ? sunPast(p, lens, ambient.sunDir, other) : 1,
    }
    return { ...face, main: mainLight(s, ambient, emitters, face) }
  })
}

/** What a reflector that follows the light catches, and where it throws it. For two people, that is the stronger of their main lights, and halfway between them. */
export function glance(p: PanelItem, s: SetScene, all: Face[]): { from: MainLight; to: Vec3 } | null {
  const onto = boardAim(p, s)
  const to = aimPoint(onto, s)
  const from = all.filter((f) => onto === 'both' || f.who === onto).reduce<MainLight | null>((a, { main }) => (main && (!a || main.lux > a.lux) ? main : a), null)
  return from && to && { from, to }
}

/** Turns a board so that the light glances off it that way, from wherever it stands. */
export const facing = ({ from, to }: { from: MainLight; to: Vec3 }) => (p: PanelItem): PanelItem => {
  const { yaw, pitch } = bouncePose([p.x, p.height, p.z], from.at, to)
  return { ...p, yaw, pitch: standsAlone(p) ? 0 : pitch }
}

/** Eight places round the edge of something flat, each across from the one four further on. */
export const rim = (c: Card): Vec3[] =>
  [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([x, y]) => {
    const r = c.round && x && y ? Math.SQRT1_2 : 1
    return add(add(c.pos, scale(c.right, x * r * c.hw)), scale(c.up, y * r * c.hh))
  })

const ACROSS = [0, 1, 2, 3]
export const cuts = (edge: Vec3[], c: Card) => ACROSS.some((i) => crosses(c, edge[i], edge[i + 4]))

/** Finds everything that a board would go through: people, lights and their stands, and the camera's. */
export function bumps(s: SetScene, emitters: Emitter[]): (b: PanelItem) => object[] {
  const lens = cameraPos(s.camera)
  const gear = emitters.map((e, i) => {
    const tail = add(e.pos, scale(e.fwd, -modifierFor(lightSpec(s.lights[i].specId), s.lights[i].modifierId).depth - 0.25))
    const edge = rim(cardOf({ ...e, hw: Math.max(e.hw, 0.06) * 1.06, hh: Math.max(e.hh, 0.06) * 1.06 }))
    const lines: [Vec3, Vec3][] = [[add(e.pos, scale(e.fwd, 0.04)), tail], [tail, [tail[0], 0, tail[2]]], ...edge.flatMap((q): [Vec3, Vec3][] => [[e.pos, q], [q, tail]])]
    return { face: cardOf(e), lines }
  })
  return (b) => {
    const c = panelCard(b)
    const edge = rim(c)
    return [
      ...people(s).filter((q) => ACROSS.some((i) => throughBody(q, edge[i], edge[i + 4]))),
      ...gear.filter((g) => g.lines.some(([p, q]) => crosses(c, p, q)) || cuts(edge, g.face)),
      ...(crosses(c, [lens[0], lens[1] + 0.1, lens[2]], [lens[0], 0, lens[2]]) ? [s.camera] : []),
    ]
  }
}

const PLACE = ['x', 'z', 'height', 'yaw', 'pitch'] as const

/** Boards as they stand. Ones that follow the light are turned so that it glances off them on to the face, and step out of the picture if they would be in it. */
function turned(s: SetScene, all: Face[], emitters: Emitter[]): PanelItem[] {
  const hits = bumps(s, emitters)
  const boards = s.panels.map((p) => {
    if (boardAim(p, s) === 'free') return p
    const way = glance(p, s, all)
    const b = stepOut(s, p, way ? facing(way) : (q) => q, hits)
    return PLACE.every((k) => b[k] === p[k]) ? p : b
  })
  return boards.every((b, i) => b === s.panels[i]) ? s.panels : boards
}

/** Something flat that stops light: a board, or the front of a softbox. */
interface Wall { card: Card; of: object }

/** One place on a board: the light a matt one sends back from there, and where it all came from, for a shiny one. */
interface Lit { at: Vec3; matt: number; from: [way: Vec3, lux: number, colour: RGB][] }

/** A set ready to be metered: boards turned, the ones taken off left out, and everything that stops light listed. */
export interface Standing {
  s: SetScene
  emitters: Emitter[]
  ambient: Ambient | null
  everyone: Face[]
  boards: PanelItem[]
  walls: Wall[]
  /** does anyone stand between two points? */
  anyone: Blocks
  /** what can come between the sun and somebody, apart from people */
  shades: Card[]
  /** the light on each side of each board, kept because every reading asks for it */
  lit: Map<string, Lit[]>
}

export function standing(s: SetScene, ambient: Ambient | null, emitters: Emitter[], all = everyone(s, ambient, emitters)): Standing {
  const boards = turned(s, all, emitters).filter(isUp)
  const walls: Wall[] = boards.map((b) => ({ card: panelCard(b), of: b }))
  for (const e of emitters) if (e.shape !== 'globe') walls.push({ card: cardOf(e), of: e })
  return {
    s, emitters, ambient, everyone: all, boards, walls, anyone: (a, b) => all.some((f) => throughBody(f.s, a, b)),
    shades: ambient && ambient.sun > 0 ? shadesOf(s, emitters, boards) : [], lit: new Map(),
  }
}

/** Who can shade a surface: with `on`, the face or clothes it is part of, only the other person. Anywhere else, anyone. */
export const shadedBy = (k: Standing, on: Face | null): Blocks | null => (on ? on.other : k.anyone)

/** Does any board or softbox stand between two points? `not` and `nor` are what the light starts from or lands on. */
const inWay = (walls: Wall[], a: Vec3, b: Vec3, not?: object, nor?: object) => walls.some((w) => w.of !== not && w.of !== nor && crosses(w.card, a, b))

/** `tint` is the colour a board gives the light, at the same brightness. The same boards as in assemble.ts. */
const SURFACE: Record<PanelItem['surface'], { albedo: number; rough: number; tint: RGB }> = {
  white: { albedo: 0.88, rough: 0, tint: [1, 1, 1] },
  silver: { albedo: 0.86, rough: 0.42, tint: [1, 1, 1] },
  gold: { albedo: 0.65, rough: 0.42, tint: [1.32, 0.95, 0.46] },
  black: { albedo: 0.02, rough: 0, tint: [1, 1, 1] },
}

/** How strongly brushed metal sends light on, from the angles between the light, the way out and the surface. The same metal as in the shader. */
export function glint(nh: number, nl: number, nv: number, albedo: number, rough: number): number {
  const a2 = rough ** 4
  const g = (rough * rough) / 2
  const d = nh * nh * (a2 - 1) + 1
  return (albedo * a2) / (Math.PI * d * d) / ((nl * (1 - g) + g) * (nv * (1 - g) + g) * 4)
}

/** The light arriving on the side of a board that faces along `n`, over N by N places. */
function litBoard(k: Standing, panel: PanelItem, c: Card, n: Vec3, N: number): Lit[] {
  const { emitters, ambient, walls, anyone } = k
  const { albedo } = SURFACE[panel.surface]
  const day = ambient ? (surroundings({ ...k, emitters: [] }, c.pos, n, null) * albedo) / Math.PI : 0
  return Array.from({ length: N * N }, (_, i) => {
    // Seeds in a sunflower cover a disc evenly
    const r = Math.sqrt((i + 0.5) / (N * N))
    const [sx, sy] = c.round ? [r * Math.cos(i * 2.39996323), r * Math.sin(i * 2.39996323)] : [(2 * (i % N) + 1) / N - 1, (2 * Math.floor(i / N) + 1) / N - 1]
    const at = add(add(c.pos, scale(c.right, sx * c.hw)), scale(c.up, sy * c.hh))
    const from: Lit['from'] = []
    for (const e of emitters) {
      if (!e.i0) continue
      for (let j = 0; j < 6; j++) {
        const [qx, qy] = samplePoint(e.shape, ((i * 6 + j) * 0.7548776662 + 0.5) % 1, ((i * 6 + j) * 0.5698402909 + 0.5) % 1)
        const x = add(add(e.pos, scale(e.right, qx * e.hw)), scale(e.up, qy * e.hh))
        const l = sub(x, at)
        const r2 = Math.max(dot(l, l), 1e-3)
        const way = scale(l, 1 / Math.sqrt(r2))
        const nl = dot(n, way)
        if (nl <= 0) continue
        const lux = (e.i0 * spreadAt(e, scale(way, -1)) * faceWeight(e, qx, qy) * nl) / r2 / 6
        if (lux > 0 && !inWay(walls, at, x, panel, e) && !anyone(at, x)) from.push([way, lux, e.rgb])
      }
    }
    let matt = day
    if (ambient && ambient.sun > 0) {
      const far = add(at, scale(ambient.sunDir, FAR))
      const nl = dot(n, ambient.sunDir)
      if (nl > 0 && !inWay(walls, at, far, panel) && !anyone(at, far)) from.push([ambient.sunDir, ambient.sun * nl, [1, 1, 1]])
    }
    if (!SURFACE[panel.surface].rough) matt += (from.reduce((sum, [, lux]) => sum + lux, 0) * albedo) / Math.PI
    return { at, matt, from }
  })
}

/**
 * Light thrown on to a point by a reflector or V-flat, with the meter turned to it. Given `patch`, it is the light
 * on a surface that faces that way. `on` is whose face or clothes the point is on, null when it is not on anyone.
 * A shiny board is brighter in some places than others, so it takes more of them to get it right.
 */
export function bounceAt(k: Standing, panel: PanelItem, p: Vec3, on: Face | null, patch?: Vec3, N = SURFACE[panel.surface].rough ? 7 : 5): number {
  const c = panelCard(panel)
  const { albedo, rough } = SURFACE[panel.surface]
  const front = dot(sub(p, c.pos), c.n) >= 0
  const n = front ? c.n : scale(c.n, -1)
  const area = (4 * c.hw * c.hh * (c.round ? Math.PI / 4 : 1)) / (N * N)
  const key = `${panel.id} ${front} ${N}`
  let lit = k.lit.get(key)
  if (!lit) k.lit.set(key, (lit = litBoard(k, panel, c, n, N)))
  const past = shadedBy(k, on)
  let sum = 0
  for (const { at, matt, from } of lit) {
    const out = sub(p, at)
    const d2 = Math.max(dot(out, out), 1e-3)
    const v = scale(out, 1 / Math.sqrt(d2))
    const nv = dot(n, v)
    const facing = nv * (patch ? Math.max(0, -dot(patch, v)) : 1)
    if (facing <= 0 || inWay(k.walls, at, p, panel) || past?.(at, p)) continue
    let lum = matt
    if (rough) for (const [way, lux] of from) lum += glint(dot(n, norm(add(way, v))), dot(n, way), nv, albedo, rough) * lux
    sum += (lum * facing * area) / d2
  }
  return sum
}

/** One side of a board as a source of light, for drawing how its bounce spreads across the set. */
export interface Bounce {
  card: Card
  n: Vec3
  albedo: number
  rough: number
  /** square metres that each place stands for */
  area: number
  lit: (Lit & { colour: RGB })[]
}

export function bounces(k: Standing, N = 4): Bounce[] {
  return k.boards.filter((b) => b.surface !== 'black').flatMap((b) => {
    const card = panelCard(b)
    const { albedo, rough, tint } = SURFACE[b.surface]
    return [card.n, scale(card.n, -1)].map((n): Bounce => ({
      card, n, albedo, rough, area: (4 * card.hw * card.hh * (card.round ? Math.PI / 4 : 1)) / (N * N),
      lit: litBoard(k, b, card, n, N).filter((l) => l.matt > 0 || l.from.length).map((l) => {
        const all = l.from.reduce((sum, [, lux]) => sum + lux, 0) || 1
        return { ...l, colour: tint.map((t, i) => (l.from.length ? (t * l.from.reduce((sum, [, lux, c]) => sum + lux * c[i], 0)) / all : t)) as RGB }
      }),
    }))
  }).filter((b) => b.lit.length)
}

/** Directions spread over the half of the world a surface faces, crowded to the middle where light counts most. */
const AROUND: Vec3[] = Array.from({ length: 48 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 48)
  return [r * Math.cos(i * 2.39996323), r * Math.sin(i * 2.39996323), Math.sqrt(1 - r * r)]
})

/** One way a surface looks out: what it sees there, and the light that comes from it. */
export interface Seen { to: Vec3; lux: number }

/**
 * What the room, or the sky and ground, send back on to a surface. A board in the way hides its share, which is how
 * black ones deepen a shadow, and so does the other person. `on` is whose face or clothes it is, null for neither.
 */
export function outlook({ s, emitters, ambient, walls, anyone }: Standing, p: Vec3, n: Vec3, on: Face | null): Seen[] {
  const { backdrop } = s
  const inside = s.where === 'studio'
  const room = { ...s.room, on: inside && s.room.on }
  const { right, up } = basis(n)
  const dirs = AROUND.map(([x, y, z]) => add(add(scale(right, x), scale(up, y)), scale(n, z)))
  // The same box as in assemble.ts
  const wall = -Math.max(room.d * 0.45, backdrop.on ? backdrop.distance + 0.12 : 0)
  const shoulders = (on ? [on.s] : people(s)).map((q) => {
    const k = q.tall / 1.75
    return { at: [q.x, 1.46 * k, q.z] as Vec3, k, across: direction(q.yaw + 90), ahead: direction(q.yaw), cloth: luminance(hexToLinear(q.top)) }
  })
  const [paint, paper] = [room.color, backdrop.color].map((c) => luminance(hexToLinear(c)))
  // Light in a pale room goes round more than once: 1.5 times as much with white walls, checked against the photo
  const share = 1 / dirs.length / (room.on ? 1 - 0.42 * paint : 1)
  return dirs.map((d) => {
    let t = Infinity
    let face: Vec3 = [0, 1, 0]
    let tint = 0
    const meet = (at: number, way: Vec3, colour: number) => {
      if (at < 1e-3 || at >= t) return
      t = at
      face = way
      tint = colour
    }
    if (d[1] < 0) {
      meet(-p[1] / d[1], [0, 1, 0], !inside ? (ambient?.ground ?? 0.2) : room.on ? 0.25 : 0.09)
      for (const b of shoulders) {
        const at = (b.at[1] - p[1]) / d[1]
        const q = sub(add(p, scale(d, at)), b.at)
        // Wide from side to side, and shallow from front to back
        if (Math.hypot(dot(q, b.across) / 0.2, dot(q, b.ahead) / 0.12) < b.k) meet(at, [0, 1, 0], b.cloth)
      }
    }
    if (inside && backdrop.on && d[2] < 0) {
      const at = (-backdrop.distance - p[2]) / d[2]
      if (Math.abs(p[0] + d[0] * at) < backdrop.width / 2 && p[1] + d[1] * at < 2.75) meet(at, [0, 0, 1], paper)
    }
    if (room.on) {
      if (d[1] > 0) meet((room.h - p[1]) / d[1], [0, -1, 0], paint)
      if (d[0]) meet(((Math.sign(d[0]) * room.w) / 2 - p[0]) / d[0], [-Math.sign(d[0]), 0, 0], paint)
      if (d[2]) meet(((d[2] < 0 ? wall : wall + room.d) - p[2]) / d[2], [0, 0, -Math.sign(d[2])], paint)
    }
    const open = t === Infinity
    const q = open ? add(p, scale(d, 30)) : add(add(p, scale(d, t)), scale(face, 5e-3))
    if (inWay(walls, p, q) || on?.other?.(p, q)) return { to: q, lux: 0 }
    if (open) return { to: q, lux: ambient && d[1] > 0 ? ambient.sky * (ambient.glow?.(d) ?? 1) * share : 0 }
    let sum = 0
    if (ambient) {
      // Ground in the sun sends back far more than the sky puts there
      const far = add(q, scale(ambient.sunDir, FAR))
      const sunny = ambient.sun > 0 && !inWay(walls, q, far) && !anyone(q, far)
      sum += tint * (ambient.sky + (sunny ? ambient.sun * Math.max(0, dot(face, ambient.sunDir)) : 0))
    }
    for (const e of emitters) {
      const l = sub(e.pos, q)
      const r2 = dot(l, l)
      const dir = scale(l, 1 / Math.sqrt(r2))
      const facing = dot(face, dir)
      if (e.i0 <= 0 || facing <= 0 || inWay(walls, q, e.pos, e) || anyone(q, e.pos)) continue
      sum += (tint * facing * e.i0 * spreadAt(e, scale(dir, -1))) / r2
    }
    return { to: q, lux: sum * share }
  })
}

const surroundings = (k: Standing, p: Vec3, n: Vec3, on: Face | null) => outlook(k, p, n, on).reduce((sum, way) => sum + way.lux, 0)

/** Light on a small surface facing `n`: the whole of every light, every board, and what comes back from around. `on` is whose face or clothes it is, null for neither. */
export function lightOn(k: Standing, p: Vec3, n: Vec3, on: Face | null): number {
  const { s, emitters, ambient, boards, walls } = k
  const past = shadedBy(k, on)
  let sum = surroundings(k, p, n, on)
  for (const e of emitters) {
    if (e.i0 > 0) sum += lightAt(e, p, 24, (a, b) => inWay(walls, a, b, e) || !!past?.(a, b), n).direct
  }
  for (const b of boards) sum += bounceAt(k, b, p, on, n)
  if (ambient && ambient.sun > 0) {
    const facing = dot(n, ambient.sunDir)
    if (facing > 0 && !on?.other?.(p, add(p, scale(ambient.sunDir, FAR)))) sum += ambient.sun * facing * sunAt(k.shades, sub(p, scale(ambient.sunDir, 0.08)), ambient.sunDir, (on?.s ?? s.subject).tall / 1.75)
  }
  return sum
}

/** A patch of face this many degrees round from the nose, and the way it faces. */
export function facePatch(s: Subject, round: number, pitch = 0): [p: Vec3, n: Vec3] {
  const n = direction(s.yaw + s.headYaw + round, pitch)
  return [add(headPoint(s), scale(n, 0.085 * (s.tall / 1.75))), n]
}

/** Light on one half of the face, taken over the whole of it as the eye does: 1 for the half on camera right of the nose, -1 for the other. */
export const halfFace = (k: Standing, f: Face, side: number) => [20, 35, 50, 65].reduce((sum, a) => sum + lightOn(k, ...facePatch(f.s, side * a), f), 0) / 4

const PATTERNS: [test: (side: number, rise: number) => boolean, name: string, detail: string][] = [
  [(a) => a > 110, 'Rim light', 'The main light comes from behind and only edges the face.'],
  [(a, r) => a <= 14 && r >= 18, 'Butterfly', 'High and central: a small shadow straight under the nose, strong cheekbones.'],
  [(a) => a <= 14, 'Flat front light', 'Level with the lens, so few shadows and little shape.'],
  [(a, r) => a <= 40 && r >= 8, 'Loop', 'A short nose shadow slanting towards the corner of the mouth.'],
  [(a) => a <= 40, 'Soft side front', 'Low and slightly to one side: gentle shape, sideways nose shadow.'],
  [(a, r) => a <= 66 && r >= 20, 'Rembrandt', 'The nose and cheek shadows meet, leaving a triangle of light on the far cheek.'],
  [(a) => a <= 66, 'Wide side light', 'Raise it for a Rembrandt triangle; at this height the shadow runs level across the face.'],
]

function patternFor(key: Reading, ratio: number | null, s: Subject, c: CameraRig) {
  const side = Math.abs(key.fromNose)
  const hit = PATTERNS.find(([t]) => t(side, key.rise))
  const name = hit?.[1] ?? 'Split'
  let detail = hit?.[2] ?? 'Side on: half the face lit, half in shadow.'
  if (side <= 14 || side > 110) return { name, detail }
  // The name is for where the main light stands. A reflector or another light does not change that, but it can hide it
  if (ratio !== null && ratio < 0.5) return { name, detail: `${detail} The shadows are filled here, so it only just shows.` }
  // Broad or short, once the head is turned away from the lens
  const head = wrap180(s.yaw + s.headYaw - yawOf(sub(cameraPos(c), headPoint(s))))
  if (Math.abs(head) > 12) {
    const broad = Math.sign(key.fromNose) !== Math.sign(head)
    detail += broad ? ' Broad lit: the side nearer the lens is the bright one, which widens the face.' : ' Short lit: the side turned from the lens is the bright one, which slims the face.'
  }
  return { name, detail }
}

/** Points on the backdrop that the picture shows: where lines of sight from the lens meet the paper, past everyone on set. */
export function paper(s: SetScene): Vec3[] {
  if (s.where !== 'studio' || !s.backdrop.on) return []
  const { pos, fwd, right, up } = cameraFrame(s.camera, middle(s))
  const [tx, ty] = frameTangents(s.camera)
  return [0.75, 0.15, -0.45].flatMap((y) => [-0.85, -0.45, 0.45, 0.85].flatMap((x): Vec3[] => {
    const d = add(add(fwd, scale(right, x * tx)), scale(up, y * ty))
    const t = (-s.backdrop.distance - pos[2]) / d[2]
    const p = add(pos, scale(d, t))
    const seen = t > 0 && Math.abs(p[0]) < s.backdrop.width / 2 && p[1] > 0.1 && p[1] < 2.7 && !people(s).some((q) => throughBody(q, pos, p))
    return seen ? [[p[0], p[1], p[2] + 0.02]] : []
  }))
}

/** Everything that could stand between somebody and the sun: boards, and softboxes with their depth. */
function shadesOf(s: SetScene, emitters: Emitter[], boards: PanelItem[]): Card[] {
  const blocks = boards.map(panelCard)
  emitters.forEach((e, i) => {
    if (e.shape === 'globe') return
    // A softbox is a cone behind its face: stand-in slices across it and along it
    const { depth } = modifierFor(lightSpec(s.lights[i].specId), s.lights[i].modifierId)
    const face = cardOf(e)
    for (const t of [0, 0.3, 0.6]) blocks.push({ ...face, pos: add(e.pos, scale(e.fwd, -depth * t)), hw: e.hw * (1 - t), hh: e.hh * (1 - t) })
    const mid = add(e.pos, scale(e.fwd, -depth * 0.35))
    blocks.push({ pos: mid, n: e.right, right: e.fwd, up: e.up, hw: depth * 0.35, hh: e.hh * 0.7, round: false })
    blocks.push({ pos: mid, n: e.up, right: e.fwd, up: e.right, hw: depth * 0.35, hh: e.hw * 0.7, round: false })
  })
  return blocks
}

/** How much of the sun gets past all that to an area the size of a face, 0 to 1. `k` is how big they are. */
function sunAt(shades: Card[], at: Vec3, sunDir: Vec3, k: number): number {
  const spots = lightSide(at, sunDir, k)
  const open = spots.filter((p) => {
    const far = add(p, scale(sunDir, FAR))
    return !shades.some((c) => crosses(c, p, far))
  })
  return open.length / spots.length
}

function readFace(k: Standing, f: Face): FaceReading {
  const { s, ambient, emitters, boards, walls } = k
  const p = f.s
  const head = headPoint(p)
  const nose = p.yaw + p.headYaw
  const toLens = norm(sub(cameraPos(s.camera), head))
  const lens = yawOf(toLens)

  const lights = emitters.map((e, i): Reading => {
    const { direct } = lightAt(e, meterPoint(p, e.pos), 24, (a, b) => inWay(walls, a, b, e))
    const clear = direct > 0 ? f.clear[i] : 1
    const lux = direct * clear
    const to = sub(e.pos, head)
    const yaw = yawOf(to)
    return {
      id: s.lights[i].id, lux, clear, open: direct, distance: len(to), fromNose: wrap180(yaw - nose), fromLens: wrap180(yaw - lens),
      rise: Math.asin(clamp(to[1] / (len(to) || 1), -1, 1)) * DEG, role: lux > 0 ? 'fill' : 'off',
    }
  })
  const { sunClear } = f
  const sun = ambient && ambient.sun > 0 ? sunAt(k.shades, head, ambient.sunDir, p.tall / 1.75) * sunClear : 1
  const sunLux = ambient ? ambient.sun * sun : 0
  const strongest = Math.max(0, ...lights.map((l) => l.lux))
  for (const l of lights) {
    if (l.role === 'off') continue
    if (l.lux < strongest * 0.02) l.role = 'background'
    else if (Math.abs(l.fromNose) > 100 && Math.abs(l.fromLens) > 95) l.role = 'rim'
  }
  const front = lights.filter((l) => l.role === 'fill')
  if (ambient && sunLux > 0) {
    const yaw = yawOf(ambient.sunDir)
    const fromNose = wrap180(yaw - nose)
    const fromLens = wrap180(yaw - lens)
    // The sun competes for the main light like anything else that reaches the front of the face
    if (Math.abs(fromNose) <= 100) front.push({ id: 'sun', lux: sunLux, clear: sunClear, open: sunLux / sunClear, distance: Infinity, fromNose, fromLens, rise: Math.asin(clamp(ambient.sunDir[1], -1, 1)) * DEG, role: 'fill' })
  }
  const key = front.reduce<Reading | null>((a, b) => (!a || b.lux > a.lux ? b : a), null) ?? lights.reduce<Reading | null>((a, b) => (b.role === 'rim' && (!a || b.lux > a.lux) ? b : a), null)
  if (key) key.role = key.role === 'rim' ? 'rim' : 'key'

  const face = add(head, scale(toLens, 0.095))
  const panels = boards.map((b) => ({ id: b.id, lux: bounceAt(k, b, face, f) }))
  const dome = (dir: Vec3) => domeResponse(toLens, dir)
  let total = 0
  lights.forEach((l, i) => (total += l.lux * dome(norm(sub(emitters[i].pos, head)))))
  boards.forEach((b, i) => (total += panels[i].lux * dome(norm(sub([b.x, b.height, b.z], head)))))
  // The meter is a hand's width in front of the face, so the head hides a sun straight behind them
  const meter = add(head, scale(toLens, 0.12 * (p.tall / 1.75)))
  const behind = ambient !== null && throughBody(p, meter, add(meter, scale(ambient.sunDir, FAR)))
  const amb = ambient ? (behind ? 0 : sunLux * dome(ambient.sunDir)) + surroundings({ ...k, emitters: [] }, face, toLens, f) : 0
  total += amb

  let ratio: number | null = null
  if (key && key.role === 'key') {
    const on = Math.sign(key.fromNose) || 1
    const dark = halfFace(k, f, -on)
    ratio = dark > 0 ? Math.min(8, Math.log2(halfFace(k, f, on) / dark)) : 8
  }
  return { lights, panels, total, ambient: amb, sun, sunClear, key, ratio, pattern: key ? patternFor(key, ratio, p, s.camera) : null }
}

function readBackdrop(k: Standing): number | null {
  const { s } = k
  // Flags are placed by the backdrop in the picture, so it is metered there. If none of it shows, behind their head will do
  const shown = paper(s)
  if (shown.length) return shown.reduce((t, p) => t + lightOn(k, p, [0, 0, 1], null), 0) / shown.length
  if (s.where !== 'studio' || !s.backdrop.on) return null
  const cam = cameraPos(s.camera)
  const d = sub(aimPoint('both', s)!, cam)
  const t = d[2] < -1e-3 ? (-s.backdrop.distance - cam[2]) / d[2] : 0
  if (t <= 0) return null
  const p = add(cam, scale(d, t))
  return lightOn(k, [p[0], clamp(p[1], 0.3, 2.7), p[2] + 0.02], [0, 0, 1], null)
}

export function readSet(s: SetScene, ambient: Ambient | null = null, emitters = s.lights.map((l) => buildEmitter(l, s, s.camera))): SetReading {
  const all = everyone(s, ambient, emitters)
  const k = standing(s, ambient, emitters, all)
  const [first, second = null] = all.map((f) => readFace(k, f))
  return {
    ...first, second,
    gap: second && first.total > 0 && second.total > 0 ? Math.log2(first.total / second.total) : null,
    background: readBackdrop(k), boards: turned(s, all, emitters), everyone: all,
  }
}

/** The faces of everyone on set, the first person's first. */
export const faces = (r: SetReading): FaceReading[] => (r.second ? [r, r.second] : [r])
export const faceOn = (r: SetReading, who: Who): FaceReading => (who === 'second' && r.second) || r
/** The face to expose for: the brighter of two, so that neither is overexposed. */
export const brighter = (r: SetReading): FaceReading => (r.second && r.second.total > r.total ? r.second : r)

/** Whose reading of a light to go by: the person it points at, or the one it lights more when it points at neither. */
export function leads(r: SetReading, l: LightItem): Who {
  if (!r.second || l.aim === 'subject') return 'subject'
  const at = (f: FaceReading) => f.lights.find((x) => x.id === l.id)?.lux ?? 0
  return l.aim === 'second' || at(r.second) > at(r) ? 'second' : 'subject'
}

/** A rougher stand-in for a person, a ball for the head on an upright post: near enough for the light on a backdrop or a board. */
export function throughBody(s: Subject, a: Vec3, b: Vec3): boolean {
  const k = s.tall / 1.75
  const dx = b[0] - a[0]
  const dz = b[2] - a[2]
  const flat = dx * dx + dz * dz
  const t = flat > 1e-9 ? clamp(((s.x - a[0]) * dx + (s.z - a[2]) * dz) / flat, 0, 1) : 0
  const off = Math.hypot(a[0] + dx * t - s.x, a[2] + dz * t - s.z)
  const y = a[1] + (b[1] - a[1]) * t
  if (y < 1.46 * k) return off < 0.19 * k
  return y < 1.78 * k && off < 0.095 * k
}

/**
 * Power that puts this light at a given f-number on the face it leads on, so with a light on two people nobody is
 * overexposed. `short` is how far full power falls below it.
 */
export function powerFor(s: SetScene, id: string, aperture: number): { power: number; short: number } | null {
  const i = s.lights.findIndex((l) => l.id === id)
  if (i < 0) return null
  const l = s.lights[i]
  const spec = lightSpec(l.specId)
  const full: LightItem = { ...l, on: true, power: 0 }
  const r = readSet({ ...s, lights: s.lights.map((o, k) => (k === i ? full : o)) })
  const { lux } = faceOn(r, leads(r, l)).lights[i]
  if (!lux) return null
  const need = Math.log2(luxSecondsFor(aperture, s.camera.iso) / lux)
  return { power: Math.round(clamp(need, spec.minStops, 0) * 10) / 10, short: Math.max(0, need) }
}

/** Aperture for a normal exposure of the face, before any ND filter. */
export const metered = (lux: number, c: CameraRig) => apertureFor(lux * 2 ** -c.nd, c.iso)
