/** The light meter: what each light gives at each face, how they compare, and what the pattern is called. */

import { type Blocks, bodyOf, faceOf } from './body.ts'
import { type Emitter, buildEmitter, domeResponse, faceWeight, lightAt, samplePoint, spreadAt } from './emitter.ts'
import { lightSpec, modifierFor } from './gear.ts'
import { apertureFor, luxSecondsFor } from './photometry.ts'
import { type CameraRig, type LightItem, type PanelItem, type SetScene, type Subject, type Who, cameraPos, headPoint, people } from './scene.ts'
import { DEG, type Vec3, add, basis, clamp, direction, dot, len, norm, scale, sub, wrap180, yawOf } from './vec.ts'

/** Sun and sky, as light recorded in one exposure. */
export interface Ambient {
  sunDir: Vec3
  /** lux-seconds square on to the sun, 0 when it is hidden */
  sun: number
  /** lux-seconds from the whole sky on level ground */
  sky: number
  /** lux-seconds of sunlight that the ground throws back up at a face */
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
  /** light on the backdrop straight behind the head, or behind the middle of two */
  background: number | null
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

const cardOf = (e: Emitter): Card => ({ pos: e.pos, n: e.fwd, right: e.right, up: e.up, hw: e.hw, hh: e.hh, round: e.shape !== 'rect' })

const SURFACE = {
  white: { albedo: 0.88, rough: 0 },
  silver: { albedo: 0.86, rough: 0.42 },
  gold: { albedo: 0.65, rough: 0.42 },
  black: { albedo: 0.02, rough: 0 },
} as const

/** Light thrown on to a point by a reflector or V-flat. `inWay` is the other person, who can shade the board or stand in its bounce. */
export function bounceAt(panel: PanelItem, emitters: Emitter[], p: Vec3, ambient: Ambient | null = null, inWay: Blocks | null = null): number {
  const c = panelCard(panel)
  const { albedo, rough } = SURFACE[panel.surface]
  const n = dot(sub(p, c.pos), c.n) >= 0 ? c.n : scale(c.n, -1)
  const N = 5
  const area = (4 * c.hw * c.hh * (c.round ? Math.PI / 4 : 1)) / (N * N)
  let sum = 0
  for (let i = 0; i < N * N; i++) {
    const u = ((i % N) + 0.5) / N
    const v = (Math.floor(i / N) + 0.5) / N
    const [sx, sy] = c.round ? samplePoint('round', u, v) : [2 * u - 1, 2 * v - 1]
    const at = add(add(c.pos, scale(c.right, sx * c.hw)), scale(c.up, sy * c.hh))
    const out = sub(p, at)
    const d2 = Math.max(dot(out, out), 1e-3)
    const d = Math.sqrt(d2)
    const v0 = scale(out, 1 / d)
    const nv = dot(n, v0)
    if (nv <= 0 || inWay?.(p, at)) continue
    let lum = 0
    const receive = (l: Vec3, e: number) => {
      const nl = dot(n, l)
      if (nl <= 0 || e <= 0) return
      if (!rough) {
        lum += (e * nl * albedo) / Math.PI
        return
      }
      // Same metal as in the shader, so the meter and the picture agree
      const h = norm(add(l, v0))
      const a2 = rough ** 4
      const nh = dot(n, h)
      const dd = nh * nh * (a2 - 1) + 1
      const k = (rough * rough) / 2
      lum += ((albedo * a2) / (Math.PI * dd * dd) / ((nl * (1 - k) + k) * (nv * (1 - k) + k) * 4)) * e * nl
    }
    for (const e of emitters) {
      if (!e.i0) continue
      for (let s = 0; s < 6; s++) {
        const [qx, qy] = samplePoint(e.shape, (s * 0.7548776662 + 0.5 + i * 0.137) % 1, (s * 0.5698402909 + 0.5 + i * 0.311) % 1)
        const x = add(add(e.pos, scale(e.right, qx * e.hw)), scale(e.up, qy * e.hh))
        const l = sub(x, at)
        const r2 = Math.max(dot(l, l), 1e-3)
        const dir = scale(l, 1 / Math.sqrt(r2))
        if (inWay?.(at, x)) continue
        receive(dir, (e.i0 * spreadAt(e, scale(dir, -1)) * faceWeight(e, qx, qy)) / r2 / 6)
      }
    }
    if (ambient) {
      if (!inWay?.(at, add(at, scale(ambient.sunDir, FAR)))) receive(ambient.sunDir, ambient.sun)
      lum += (ambient.sky * 0.5 * albedo) / Math.PI
    }
    sum += (lum * nv * area) / d2
  }
  return sum
}

const PATTERNS: [test: (side: number, rise: number) => boolean, name: string, detail: string][] = [
  [(a) => a > 110, 'Rim light', 'The main light comes from behind and only edges the face.'],
  [(a, r) => a <= 14 && r >= 18, 'Butterfly', 'High and central: a small shadow straight under the nose, strong cheekbones.'],
  [(a) => a <= 14, 'Flat front light', 'Level with the lens, so few shadows and little shape.'],
  [(a, r) => a <= 40 && r >= 8, 'Loop', 'A short nose shadow slanting towards the corner of the mouth.'],
  [(a) => a <= 40, 'Soft side front', 'Low and slightly to one side: gentle shape, sideways nose shadow.'],
  [(a, r) => a <= 66 && r >= 20, 'Rembrandt', 'The nose and cheek shadows meet, leaving a triangle of light on the far cheek.'],
  [(a) => a <= 66, 'Wide side light', 'Raise it for a Rembrandt triangle; at this height the shadow runs level across the face.'],
]

function patternFor(key: Reading, s: Subject, c: CameraRig) {
  const side = Math.abs(key.fromNose)
  const hit = PATTERNS.find(([t]) => t(side, key.rise))
  const name = hit?.[1] ?? 'Split'
  let detail = hit?.[2] ?? 'Side on: half the face lit, half in shadow.'
  // Broad or short, once the head is turned away from the lens
  const head = wrap180(s.yaw + s.headYaw - yawOf(sub(cameraPos(c), headPoint(s))))
  if (Math.abs(head) > 12 && side > 14 && side <= 110) {
    const broad = Math.sign(key.fromNose) !== Math.sign(head)
    detail += broad ? ' Broad lit: the side nearer the lens is the bright one, which widens the face.' : ' Short lit: the side turned from the lens is the bright one, which slims the face.'
  }
  return { name, detail }
}

/** Five places on the side of the head that faces the light: its middle, and one each way. */
function lightSide(who: Subject, towards: Vec3): Vec3[] {
  const k = who.tall / 1.75
  const { right, up } = basis(towards)
  const middle = add(headPoint(who), scale(towards, 0.1 * k))
  return [[0, 0], [0, 0.07], [0, -0.07], [0.05, 0], [-0.05, 0]].map(([x, y]) => add(add(middle, scale(right, x * k)), scale(up, y * k)))
}

/** How much of the sun gets past the gear to the face, 0 to 1. */
export function sunOnFace(s: SetScene, emitters: Emitter[], sunDir: Vec3, who = s.subject): number {
  const blocks = s.panels.map(panelCard)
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
  const open = lightSide(who, sunDir).filter((p) => {
    const far = add(p, scale(sunDir, FAR))
    return !blocks.some((c) => crosses(c, p, far))
  })
  return open.length / 5
}

interface Spot {
  at: Vec3
  n: Vec3
  /** how much it counts */
  w: number
}

/**
 * Where to look for the other person's shadow: on the face as the lens sees it, so that the number drops when
 * the face in the photo does. The side of the head facing the light counts for next to nothing, except with a
 * light from behind, which hardly touches the face.
 */
function shadeSpots(who: Subject, lens: Vec3, towards: Vec3): Spot[] {
  const face = faceOf(who).map(({ at, n, area }): Spot => ({ at, n, w: area * Math.max(0, dot(n, norm(sub(lens, at)))) }))
  const all = face.reduce((sum, f) => sum + f.w, 0)
  return [...face, ...lightSide(who, towards).map((at): Spot => ({ at, n: towards, w: (all || 1) * 0.002 }))]
}

/** How much of the sun gets past the other person to the face, 0 to 1. */
function sunPast(who: Subject, lens: Vec3, sunDir: Vec3, inWay: Blocks): number {
  let all = 0
  let got = 0
  for (const { at, n, w } of shadeSpots(who, lens, sunDir)) {
    const lit = w * Math.max(0, dot(n, sunDir))
    all += lit
    if (lit && !inWay(at, add(at, scale(sunDir, FAR)))) got += lit
  }
  return all > 0 ? got / all : 1
}

/** How much of a light gets past the other person to the face, 0 to 1. */
function lightPast(e: Emitter, who: Subject, lens: Vec3, inWay: Blocks): number {
  const N = 8
  let all = 0
  let got = 0
  shadeSpots(who, lens, norm(sub(e.pos, headPoint(who)))).forEach(({ at, n, w }, i) => {
    if (!w) return
    for (let s = 0; s < N; s++) {
      // Each spot looks at its own places on the light, so few are needed
      const [sx, sy] = samplePoint(e.shape, (0.5 + (i * N + s) * 0.7548776662) % 1, (0.5 + (i * N + s) * 0.569840291) % 1)
      const from = add(add(e.pos, scale(e.right, sx * e.hw)), scale(e.up, sy * e.hh))
      const to = sub(from, at)
      const d = Math.max(len(to), 0.01)
      const dir = scale(to, 1 / d)
      const lit = (w * Math.max(0, dot(n, dir)) * spreadAt(e, scale(dir, -1)) * faceWeight(e, sx, sy)) / (d * d)
      all += lit
      if (lit && !inWay(at, from)) got += lit
    }
  })
  return all > 0 ? got / all : 1
}

/** `inWay` is the other person, when there is one. */
function readFace(s: SetScene, who: Subject, inWay: Blocks | null, ambient: Ambient | null, emitters: Emitter[]): FaceReading {
  const head = headPoint(who)
  const cards = s.panels.map(panelCard)
  const nose = who.yaw + who.headYaw
  const toLens = norm(sub(cameraPos(s.camera), head))
  const lens = yawOf(toLens)

  const lights = emitters.map((e, i): Reading => {
    const p = meterPoint(who, e.pos)
    const others = [...cards, ...emitters.filter((o) => o !== e && o.shape !== 'globe').map(cardOf)]
    const { direct } = lightAt(e, p, 24, (a, b) => others.some((c) => crosses(c, a, b)))
    const clear = inWay && direct > 0 ? lightPast(e, who, cameraPos(s.camera), inWay) : 1
    const lux = direct * clear
    const to = sub(e.pos, head)
    const yaw = yawOf(to)
    return {
      id: s.lights[i].id, lux, clear, open: direct, distance: len(to), fromNose: wrap180(yaw - nose), fromLens: wrap180(yaw - lens),
      rise: Math.asin(clamp(to[1] / (len(to) || 1), -1, 1)) * DEG, role: lux > 0 ? 'fill' : 'off',
    }
  })
  const sunny = ambient && ambient.sun > 0
  const sunClear = sunny && inWay ? sunPast(who, cameraPos(s.camera), ambient.sunDir, inWay) : 1
  const sun = sunny ? sunOnFace(s, emitters, ambient.sunDir, who) * sunClear : 1
  const sunLux = ambient ? ambient.sun * sun : 0
  // Too little to count beside the sun itself, but much of what a face in someone's shadow has left
  const ground = (ambient?.ground ?? 0) * (1 - sunClear)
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
  const panels = s.panels.map((p) => ({ id: p.id, lux: bounceAt(p, emitters, face, ambient, inWay) }))
  const dome = (dir: Vec3) => domeResponse(toLens, dir)
  let total = 0
  lights.forEach((l, i) => (total += l.lux * dome(norm(sub(emitters[i].pos, head)))))
  s.panels.forEach((p, i) => (total += panels[i].lux * dome(norm(sub([p.x, p.height, p.z], head)))))
  const amb = ambient ? sunLux * dome(ambient.sunDir) + ambient.sky * 0.62 + ground : 0
  total += amb

  let ratio: number | null = null
  if (key && key.role === 'key') {
    // Shadow side: a cheek turned the other way from the key
    const cheek = (sign: number) => direction(nose + sign * 45)
    const on = Math.sign(key.fromNose) || 1
    const at = (n: Vec3) => {
      let v = 0
      lights.forEach((l, i) => (v += l.lux * Math.max(0, dot(n, norm(sub(emitters[i].pos, head))))))
      s.panels.forEach((p, i) => (v += panels[i].lux * Math.max(0, dot(n, norm(sub([p.x, p.height, p.z], head))))))
      if (ambient) v += sunLux * Math.max(0, dot(n, ambient.sunDir)) + ambient.sky * 0.55 + ground
      if (s.where === 'studio' && s.room.on) v += total * 0.04
      return v
    }
    const dark = at(cheek(-on))
    ratio = dark > 0 ? Math.min(8, Math.log2(at(cheek(on)) / dark)) : 8
  }
  return { lights, panels, total, ambient: amb, sun, sunClear, key, ratio, pattern: key ? patternFor(key, who, s.camera) : null }
}

/** Light on the backdrop where the lens looks past them, with everyone's shadow on it. */
function readBackdrop(s: SetScene, emitters: Emitter[]): number | null {
  if (s.where !== 'studio' || !s.backdrop.on) return null
  const all = people(s)
  const cam = cameraPos(s.camera)
  const heads = all.map(headPoint)
  const d = sub(heads.length > 1 ? scale(add(heads[0], heads[1]), 0.5) : heads[0], cam)
  const t = d[2] < -1e-3 ? (-s.backdrop.distance - cam[2]) / d[2] : 0
  if (t <= 0) return null
  const p = add(cam, scale(d, t))
  p[1] = clamp(p[1], 0.3, 2.7)
  const cards = [...s.panels.map(panelCard), ...emitters.filter((o) => o.shape !== 'globe').map(cardOf)]
  return emitters.reduce((sum, e) => {
    const r = lightAt(e, [p[0], p[1], p[2] + 0.02], 16, (a, b) => all.some((q) => throughBody(q, a, b)) || cards.some((c) => c.pos !== e.pos && crosses(c, a, b)))
    return sum + r.direct * Math.max(0, r.dir[2])
  }, 0)
}

export function readSet(s: SetScene, ambient: Ambient | null = null, emitters = s.lights.map((l) => buildEmitter(l, s, s.camera))): SetReading {
  const { subject, second } = s
  const first = readFace(s, subject, second ? bodyOf(second) : null, ambient, emitters)
  const other = second ? readFace(s, second, bodyOf(subject), ambient, emitters) : null
  return {
    ...first, second: other,
    gap: other && first.total > 0 && other.total > 0 ? Math.log2(first.total / other.total) : null,
    background: readBackdrop(s, emitters),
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

/** A rougher stand-in for a person, a ball for the head on an upright post: near enough for the light on a backdrop. */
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
