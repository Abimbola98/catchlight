/** The light meter: what each light gives at the face, how they compare, and what the pattern is called. */

import { type RGB, hexToLinear, luminance } from './color.ts'
import { type Emitter, buildEmitter, domeResponse, faceWeight, lightAt, samplePoint, spreadAt } from './emitter.ts'
import { lightSpec, modifierFor } from './gear.ts'
import { apertureFor, luxSecondsFor } from './photometry.ts'
import { type CameraRig, EYE, type LightItem, type PanelItem, type SetScene, type Subject, bouncePose, cameraFrame, cameraPos, frameTangents, isUp, standsAlone } from './scene.ts'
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
  /** metres, front of the light to the head */
  distance: number
  /** degrees round from the nose and from the lens; positive is camera right */
  fromNose: number
  fromLens: number
  /** degrees above the head */
  rise: number
  role: Role
}

export interface SetReading {
  lights: Reading[]
  panels: { id: string; lux: number }[]
  /** meter at the face, dome towards the lens, everything on */
  total: number
  /** the same without flash or lamps */
  ambient: number
  /** share of the sun that gets past the gear to the face; 1 in the studio */
  sun: number
  key: Reading | null
  /** stops between the lit side and the shadow side of the face */
  ratio: number | null
  pattern: { name: string; detail: string } | null
  /** light on the backdrop, over the parts of it that the picture shows */
  background: number | null
  /** every board, with those that follow the light turned to it */
  boards: PanelItem[]
  /** where the light comes from that a reflector has to catch */
  main: MainLight | null
}

export const headPoint = (s: Subject): Vec3 => [s.x, s.tall * EYE - 0.03, s.z]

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

export interface MainLight { id: string; at: Vec3 }

/**
 * What a reflector has to catch: the strongest light on the front of the face, failing that one from
 * behind, failing that the open sky. Boards are left out, so turning one cannot change the answer.
 */
export function mainLight(s: SetScene, ambient: Ambient | null, emitters: Emitter[]): MainLight | null {
  const head = headPoint(s.subject)
  const nose = s.subject.yaw + s.subject.headYaw
  const offers = emitters.map((e, i) => ({ id: s.lights[i].id, at: e.pos, lux: lightAt(e, meterPoint(s.subject, e.pos), 8).direct }))
  if (ambient) offers.push({ id: 'sun', at: add(head, scale(ambient.sunDir, 1000)), lux: ambient.sun })
  let most = 0
  let best: MainLight | null = null
  for (const { id, at, lux } of offers) {
    const worth = Math.abs(wrap180(yawOf(sub(at, head)) - nose)) <= 100 ? lux : lux * 0.1
    if (worth <= most) continue
    most = worth
    best = { id, at }
  }
  return best ?? (ambient && ambient.sky > 0 ? { id: 'sky', at: add(head, [0, 1000, 0]) } : null)
}

/** Boards that follow the light, turned so that it glances off them on to the face. */
function turned(s: SetScene, main: MainLight | null): PanelItem[] {
  const boards = s.panels.map((p) => {
    if (p.aim !== 'light' || p.surface === 'black' || !main) return p
    const to = bouncePose([p.x, p.height, p.z], main.at, headPoint(s.subject))
    const pitch = standsAlone(p) ? 0 : to.pitch
    return to.yaw === p.yaw && pitch === p.pitch ? p : { ...p, yaw: to.yaw, pitch }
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
  main: MainLight | null
  boards: PanelItem[]
  walls: Wall[]
  /** what can come between the sun and somebody */
  shades: Card[]
  /** share of the sun that gets past the gear to the face */
  sun: number
  /** the light on each side of each board, kept because every reading asks for it */
  lit: Map<string, Lit[]>
}

export function standing(s: SetScene, ambient: Ambient | null, emitters: Emitter[], main = mainLight(s, ambient, emitters)): Standing {
  const boards = turned(s, main).filter(isUp)
  const walls: Wall[] = boards.map((b) => ({ card: panelCard(b), of: b }))
  for (const e of emitters) if (e.shape !== 'globe') walls.push({ card: cardOf(e), of: e })
  const sunny = ambient !== null && ambient.sun > 0
  const shades = sunny ? shadesOf(s, emitters, boards) : []
  return { s, emitters, ambient, main, boards, walls, shades, sun: sunny ? sunAt(shades, s, headPoint(s.subject), ambient.sunDir) : 1, lit: new Map() }
}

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
  const { emitters, ambient, walls, s: { subject } } = k
  const { albedo } = SURFACE[panel.surface]
  const day = ambient ? (surroundings({ ...k, emitters: [] }, c.pos, n) * albedo) / Math.PI : 0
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
        if (lux > 0 && !inWay(walls, at, x, panel, e) && !throughBody(subject, at, x)) from.push([way, lux, e.rgb])
      }
    }
    let matt = day
    if (ambient && ambient.sun > 0) {
      const far = add(at, scale(ambient.sunDir, 40))
      const nl = dot(n, ambient.sunDir)
      if (nl > 0 && !inWay(walls, at, far, panel) && !throughBody(subject, at, far)) from.push([ambient.sunDir, ambient.sun * nl, [1, 1, 1]])
    }
    if (!SURFACE[panel.surface].rough) matt += (from.reduce((sum, [, lux]) => sum + lux, 0) * albedo) / Math.PI
    return { at, matt, from }
  })
}

/**
 * Light thrown on to a point by a reflector or V-flat, with the meter turned to it. Given `patch`, it is the light
 * on a surface that faces that way. `past` says the person can stand between the board and the point.
 * A shiny board is brighter in some places than others, so it takes more of them to get it right.
 */
export function bounceAt(k: Standing, panel: PanelItem, p: Vec3, patch?: Vec3, past = false, N = SURFACE[panel.surface].rough ? 7 : 5): number {
  const c = panelCard(panel)
  const { albedo, rough } = SURFACE[panel.surface]
  const front = dot(sub(p, c.pos), c.n) >= 0
  const n = front ? c.n : scale(c.n, -1)
  const area = (4 * c.hw * c.hh * (c.round ? Math.PI / 4 : 1)) / (N * N)
  const key = `${panel.id} ${front} ${N}`
  let lit = k.lit.get(key)
  if (!lit) k.lit.set(key, (lit = litBoard(k, panel, c, n, N)))
  let sum = 0
  for (const { at, matt, from } of lit) {
    const out = sub(p, at)
    const d2 = Math.max(dot(out, out), 1e-3)
    const v = scale(out, 1 / Math.sqrt(d2))
    const nv = dot(n, v)
    const facing = nv * (patch ? Math.max(0, -dot(patch, v)) : 1)
    if (facing <= 0 || inWay(k.walls, at, p, panel) || (past && throughBody(k.s.subject, at, p))) continue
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

/** What the room, or the sky and ground, send back on to a surface. A board in the way hides its share, which is how black ones deepen a shadow. */
export function outlook({ s, emitters, ambient, walls }: Standing, p: Vec3, n: Vec3): Seen[] {
  const { backdrop, subject } = s
  const inside = s.where === 'studio'
  const room = { ...s.room, on: inside && s.room.on }
  const { right, up } = basis(n)
  const dirs = AROUND.map(([x, y, z]) => add(add(scale(right, x), scale(up, y)), scale(n, z)))
  // The same box as in assemble.ts
  const wall = -Math.max(room.d * 0.45, backdrop.on ? backdrop.distance + 0.12 : 0)
  const k = subject.tall / 1.75
  const shoulders = 1.46 * k
  const [across, ahead] = [direction(subject.yaw + 90), direction(subject.yaw)]
  const [paint, paper, cloth] = [room.color, backdrop.color, subject.top].map((c) => luminance(hexToLinear(c)))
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
      const at = (shoulders - p[1]) / d[1]
      const q = sub(add(p, scale(d, at)), [subject.x, shoulders, subject.z])
      // Wide from side to side, and shallow from front to back
      if (Math.hypot(dot(q, across) / 0.2, dot(q, ahead) / 0.12) < k) meet(at, [0, 1, 0], cloth)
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
    if (inWay(walls, p, q)) return { to: q, lux: 0 }
    if (open) return { to: q, lux: ambient && d[1] > 0 ? ambient.sky * (ambient.glow?.(d) ?? 1) * share : 0 }
    let sum = 0
    if (ambient) {
      // Ground in the sun sends back far more than the sky puts there
      const far = add(q, scale(ambient.sunDir, 40))
      const sunny = ambient.sun > 0 && !inWay(walls, q, far) && !throughBody(subject, q, far)
      sum += tint * (ambient.sky + (sunny ? ambient.sun * Math.max(0, dot(face, ambient.sunDir)) : 0))
    }
    for (const e of emitters) {
      const l = sub(e.pos, q)
      const r2 = dot(l, l)
      const dir = scale(l, 1 / Math.sqrt(r2))
      const facing = dot(face, dir)
      if (e.i0 <= 0 || facing <= 0 || inWay(walls, q, e.pos, e) || throughBody(subject, q, e.pos)) continue
      sum += (tint * facing * e.i0 * spreadAt(e, scale(dir, -1))) / r2
    }
    return { to: q, lux: sum * share }
  })
}

const surroundings = (k: Standing, p: Vec3, n: Vec3) => outlook(k, p, n).reduce((sum, way) => sum + way.lux, 0)

/** Light on a small surface facing `n`: the whole of every light, every board, and what comes back from around. */
export function lightOn(k: Standing, p: Vec3, n: Vec3, past = false): number {
  const { s, emitters, ambient, boards, walls } = k
  let sum = surroundings(k, p, n)
  for (const e of emitters) {
    if (e.i0 > 0) sum += lightAt(e, p, 24, (a, b) => inWay(walls, a, b, e) || (past && throughBody(s.subject, a, b)), n).direct
  }
  for (const b of boards) sum += bounceAt(k, b, p, n, past)
  if (ambient && ambient.sun > 0) {
    const facing = dot(n, ambient.sunDir)
    if (facing > 0) sum += ambient.sun * facing * sunAt(k.shades, s, sub(p, scale(ambient.sunDir, 0.08)), ambient.sunDir)
  }
  return sum
}

/** A patch of face this many degrees round from the nose, and the way it faces. */
export function facePatch(s: Subject, round: number, pitch = 0): [p: Vec3, n: Vec3] {
  const n = direction(s.yaw + s.headYaw + round, pitch)
  return [add(headPoint(s), scale(n, 0.085 * (s.tall / 1.75))), n]
}

/** Light on one half of the face, taken over the whole of it as the eye does: 1 for the half on camera right of the nose, -1 for the other. */
export const halfFace = (k: Standing, side: number) => [20, 35, 50, 65].reduce((sum, a) => sum + lightOn(k, ...facePatch(k.s.subject, side * a)), 0) / 4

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

/** Points on the backdrop that the picture shows: where lines of sight from the lens meet the paper, past the person. */
export function paper(s: SetScene): Vec3[] {
  if (s.where !== 'studio' || !s.backdrop.on) return []
  const { pos, fwd, right, up } = cameraFrame(s.camera, s.subject)
  const [tx, ty] = frameTangents(s.camera)
  return [0.75, 0.15, -0.45].flatMap((y) => [-0.85, -0.45, 0.45, 0.85].flatMap((x): Vec3[] => {
    const d = add(add(fwd, scale(right, x * tx)), scale(up, y * ty))
    const t = (-s.backdrop.distance - pos[2]) / d[2]
    const p = add(pos, scale(d, t))
    const seen = t > 0 && Math.abs(p[0]) < s.backdrop.width / 2 && p[1] > 0.1 && p[1] < 2.7 && !throughBody(s.subject, pos, p)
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

/** How much of the sun gets past all that to an area the size of a face, 0 to 1. */
function sunAt(shades: Card[], s: SetScene, at: Vec3, sunDir: Vec3): number {
  const k = s.subject.tall / 1.75
  const { right, up } = basis(sunDir)
  const middle = add(at, scale(sunDir, 0.1 * k))
  const spots: [number, number][] = [[0, 0], [0, 0.07], [0, -0.07], [0.05, 0], [-0.05, 0]]
  const open = spots.filter(([x, y]) => {
    const p = add(add(middle, scale(right, x * k)), scale(up, y * k))
    const far = add(p, scale(sunDir, 40))
    return !shades.some((c) => crosses(c, p, far))
  })
  return open.length / spots.length
}

export function readSet(s: SetScene, ambient: Ambient | null = null, emitters = s.lights.map((l) => buildEmitter(l, s.subject, s.camera))): SetReading {
  const head = headPoint(s.subject)
  const set = standing(s, ambient, emitters)
  const { boards, walls, main } = set
  const nose = s.subject.yaw + s.subject.headYaw
  const toLens = norm(sub(cameraPos(s.camera), head))
  const lens = yawOf(toLens)

  const lights = emitters.map((e, i): Reading => {
    const p = meterPoint(s.subject, e.pos)
    const { direct } = lightAt(e, p, 24, (a, b) => inWay(walls, a, b, e))
    const to = sub(e.pos, head)
    const yaw = yawOf(to)
    return {
      id: s.lights[i].id, lux: direct, distance: len(to), fromNose: wrap180(yaw - nose), fromLens: wrap180(yaw - lens),
      rise: Math.asin(clamp(to[1] / (len(to) || 1), -1, 1)) * DEG, role: direct > 0 ? 'fill' : 'off',
    }
  })
  const { sun } = set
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
    if (Math.abs(fromNose) <= 100) front.push({ id: 'sun', lux: sunLux, distance: Infinity, fromNose, fromLens, rise: Math.asin(clamp(ambient.sunDir[1], -1, 1)) * DEG, role: 'fill' })
  }
  const key = front.reduce<Reading | null>((a, b) => (!a || b.lux > a.lux ? b : a), null) ?? lights.reduce<Reading | null>((a, b) => (b.role === 'rim' && (!a || b.lux > a.lux) ? b : a), null)
  if (key) key.role = key.role === 'rim' ? 'rim' : 'key'

  const face = add(head, scale(toLens, 0.095))
  const panels = boards.map((p) => ({ id: p.id, lux: bounceAt(set, p, face) }))
  const dome = (dir: Vec3) => domeResponse(toLens, dir)
  let total = 0
  lights.forEach((l, i) => (total += l.lux * dome(norm(sub(emitters[i].pos, head)))))
  boards.forEach((p, i) => (total += panels[i].lux * dome(norm(sub([p.x, p.height, p.z], head)))))
  // The meter is a hand's width in front of the face, so the head hides a sun straight behind them
  const meter = add(head, scale(toLens, 0.12 * (s.subject.tall / 1.75)))
  const behind = ambient !== null && throughBody(s.subject, meter, add(meter, scale(ambient.sunDir, 40)))
  const amb = ambient ? (behind ? 0 : sunLux * dome(ambient.sunDir)) + surroundings({ ...set, emitters: [] }, face, toLens) : 0
  total += amb

  let ratio: number | null = null
  if (key && key.role === 'key') {
    const on = Math.sign(key.fromNose) || 1
    const dark = halfFace(set, -on)
    ratio = dark > 0 ? Math.min(8, Math.log2(halfFace(set, on) / dark)) : 8
  }

  // Flags are placed by the backdrop in the picture, so it is metered there. If none of it shows, behind their head will do
  let background: number | null = null
  const shown = paper(s)
  if (shown.length) background = shown.reduce((t, p) => t + lightOn(set, p, [0, 0, 1], true), 0) / shown.length
  else if (s.where === 'studio' && s.backdrop.on) {
    const cam = cameraPos(s.camera)
    const d = sub(head, cam)
    const t = d[2] < -1e-3 ? (-s.backdrop.distance - cam[2]) / d[2] : 0
    if (t > 0) {
      const p = add(cam, scale(d, t))
      background = lightOn(set, [p[0], clamp(p[1], 0.3, 2.7), p[2] + 0.02], [0, 0, 1], true)
    }
  }
  return { lights, panels, total, ambient: amb, sun, key, ratio, pattern: key ? patternFor(key, ratio, s.subject, s.camera) : null, background, boards: turned(s, main), main }
}

/** A stand-in for the person: a ball for the head, an upright post for the body. */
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

/** Power that puts this light at a given f-number on the face. `short` is how far full power falls below it. */
export function powerFor(s: SetScene, id: string, aperture: number): { power: number; short: number } | null {
  const i = s.lights.findIndex((l) => l.id === id)
  if (i < 0) return null
  const l = s.lights[i]
  const spec = lightSpec(l.specId)
  const full: LightItem = { ...l, on: true, power: 0 }
  const lights = s.lights.map((o, k) => (k === i ? full : o))
  const r = readSet({ ...s, lights }).lights[i]
  if (!r.lux) return null
  const need = Math.log2(luxSecondsFor(aperture, s.camera.iso) / r.lux)
  return { power: Math.round(clamp(need, spec.minStops, 0) * 10) / 10, short: Math.max(0, need) }
}

/** Aperture for a normal exposure of the face, before any ND filter. */
export const metered = (lux: number, c: CameraRig) => apertureFor(lux * 2 ** -c.nd, c.iso)
