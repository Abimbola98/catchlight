/** What reflectors and flags do: how far each one changes the light, and where to stand one so that it works. */

import { type Emitter, faceWeight, samplePoint, spreadAt } from './emitter.ts'
import { lightSpec, modifierFor } from './gear.ts'
import type { Blocks } from './body.ts'
import { type Ambient, type Card, type Face, type Standing, bounceAt, cardOf, crosses, everyone, facePatch, glance, halfFace, lightOn, outlook, panelCard, paper, standing, throughBody } from './meter.ts'
import { luxSecondsFor } from './photometry.ts'
import { NAMES, type PanelItem, type SetScene, type Subject, WHO, type Who, bouncePose, cameraFrame, frameTangents, headPoint, isUp, middle, people, standsAlone } from './scene.ts'
import { type Vec3, add, basis, direction, dot, len, norm, pitchOf, scale, sub, wrap180, yawOf } from './vec.ts'

export type Part = 'shadow' | 'lit' | 'face' | 'chin' | 'clothes' | 'backdrop'
const PARTS: Record<Part, string> = { shadow: 'shadow side', lit: 'lit side', face: 'face', chin: 'under the chin', clothes: 'clothes', backdrop: 'backdrop' }

/** Stops lighter or darker with the board than without it. `who` says whose part it is, and is left out while they are alone. */
export interface Change { part: Part; who?: Who; stops: number }

/** What to call a part of the picture. With two people it says whose. */
export const partName = ({ part, who }: Pick<Change, 'part' | 'who'>) =>
  !who ? PARTS[part] : part === 'chin' ? `under ${NAMES[who]}’s chin` : `${NAMES[who]}’s ${PARTS[part]}`
/** The same, after a number: "on the shadow side". */
export const partPlace = (c: Pick<Change, 'part' | 'who'>) => `${c.part === 'chin' ? '' : c.who ? 'on ' : 'on the '}${partName(c)}`

/** A change smaller than this cannot be seen. */
export const VISIBLE = 0.1

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length

/** Degrees round from the nose to the main light, positive for camera right. Null when there is none, or only the sky. */
const fromNose = ({ s, main }: Face) => (main && main.id !== 'sky' ? wrap180(yawOf(sub(main.at, headPoint(s))) - s.yaw - s.headYaw) : null)

/** Which side of the nose the main light is on: 1 for camera right, -1 for left, 0 for in front of them, behind, or nowhere. */
function litSide(f: Face): number {
  const a = fromNose(f) ?? 0
  return Math.abs(a) > 14 && Math.abs(a) <= 100 ? Math.sign(a) : 0
}

/** The front of someone's clothes, as high up as the picture needs. Empty when they are out of it. */
function clothes(s: SetScene, who: Subject): [p: Vec3, n: Vec3][] {
  const k = who.tall / 1.75
  const { pos, fwd, up } = cameraFrame(s.camera, middle(s))
  const foot = add(fwd, scale(up, -0.96 * frameTangents(s.camera)[1]))
  const cut = pos[1] + (foot[1] / Math.hypot(foot[0], foot[2])) * Math.hypot(pos[0] - who.x, pos[2] - who.z)
  const y = Math.max(1.25 * k, cut)
  if (y > 1.43 * k) return []
  return [-35, 0, 35].map((a) => {
    const n = direction(who.yaw + a, 12)
    return [[who.x + n[0] * 0.14 * k, y, who.z + n[2] * 0.12 * k], n]
  })
}

/** Patches under the chin, tipped down as far as the jaw is that a portrait shows. */
const CHIN = [-25, 0, 25]

/** The parts of the picture that a board can change, and how to meter each. */
function places(s: SetScene, all: Face[]): (Pick<Change, 'part' | 'who'> & { light: (k: Standing) => number })[] {
  const theirs = all.flatMap((f) => {
    const on = litSide(f)
    const body = clothes(s, f.s)
    const list: [Part, (k: Standing) => number][] = on
      ? [['shadow', (k) => halfFace(k, f, -on)], ['lit', (k) => halfFace(k, f, on)]]
      : [['face', (k) => (halfFace(k, f, 1) + halfFace(k, f, -1)) / 2]]
    list.push(['chin', (k) => mean(CHIN.map((a) => lightOn(k, ...facePatch(f.s, a, -35), f)))])
    if (body.length) list.push(['clothes', (k) => mean(body.map(([p, n]) => lightOn(k, p, n, f)))])
    return list.map(([part, light]) => ({ part, light, ...(s.second && { who: f.who }) }))
  })
  const back = paper(s)
  return back.length ? [...theirs, { part: 'backdrop', light: (k) => mean(back.map((p) => lightOn(k, p, [0, 0, 1], null))) }] : theirs
}

/** The light that gives the camera settings a normal exposure. */
const wanted = ({ camera: c }: SetScene) => luxSecondsFor(c.aperture, c.iso) * 2 ** c.nd

/** What every board on set does, by its id. */
export function changes(s: SetScene, ambient: Ambient | null, emitters: Emitter[], all = everyone(s, ambient, emitters)): Map<string, Change[]> {
  const out = new Map<string, Change[]>()
  if (!s.panels.some(isUp)) return out
  const parts = places(s, all)
  const whole = standing(s, ambient, emitters, all)
  const now = parts.map(({ light }) => light(whole))
  // Below this the picture is black either way, so a change there does not count
  const black = wanted(s) * 2 ** -6.5
  for (const b of s.panels) {
    if (!isUp(b)) continue
    const less = standing({ ...s, panels: s.panels.filter((p) => p !== b) }, ambient, emitters, all)
    out.set(b.id, parts.map(({ light, ...part }, i) => ({ ...part, stops: Math.log2((now[i] + black) / (light(less) + black)) })))
  }
  return out
}

/** The parts of the picture in the order that says most about what a board is doing. */
const TELLING: Part[] = ['shadow', 'face', 'lit', 'backdrop', 'chin', 'clothes']

/** The change to put first. Null when nothing shows. */
export function mainChange(p: PanelItem, list: Change[] = []): Change | null {
  const peak = (l: Change[]) => Math.max(0, ...l.map((c) => Math.abs(c.stops)))
  const onFace = list.filter((c) => p.surface !== 'black' && c.part !== 'backdrop' && c.part !== 'clothes')
  // A reflector is there for the face, so the good it does there comes before what it does elsewhere
  const good = onFace.filter((c) => c.stops >= VISIBLE)
  // But one that helps one person can stand in the other's light, and if that is the bigger change it matters more
  const harm = onFace.filter((c) => c.who && c.stops <= -VISIBLE)
  const from = peak(harm) > peak(good) ? harm : good.length ? good : list
  const most = peak(from)
  if (most < VISIBLE) return null
  // A black board is there for one thing, so what it changes most says it best. Of two people, the one it does more for.
  return from.filter((c) => Math.abs(c.stops) > most * (p.surface === 'black' ? 0.8 : 0.55))
    .sort((x, y) => TELLING.indexOf(x.part) - TELLING.indexOf(y.part) || Math.abs(y.stops) - Math.abs(x.stops))[0]
}

/* ---- Finding a place ---- */

const rim = (c: Card): Vec3[] =>
  [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([x, y]) => {
    const r = c.round && x && y ? Math.SQRT1_2 : 1
    return add(add(c.pos, scale(c.right, x * r * c.hw)), scale(c.up, y * r * c.hh))
  })

const cuts = (edge: Vec3[], c: Card) => [0, 1, 2, 3].some((i) => crosses(c, edge[i], edge[i + 4]))

/** Tells whether a board could really stand there: in the room, clear of people and gear, and out of the picture. */
function room(s: SetScene, emitters: Emitter[]) {
  const { camera, backdrop, room: r } = s
  const all = people(s).map((q) => ({ q, k: q.tall / 1.75 }))
  const studio = s.where === 'studio'
  const wall = -Math.max(r.d * 0.45, backdrop.on ? backdrop.distance + 0.12 : 0)
  const { pos, fwd, right, up } = cameraFrame(camera, middle(s))
  const tan = frameTangents(camera).map((t) => t * 1.06)
  const inFrame = (p: Vec3) => {
    const d = sub(p, pos)
    const z = dot(d, fwd)
    return z > 0.05 && Math.abs(dot(d, right)) < z * tan[0] && Math.abs(dot(d, up)) < z * tan[1]
  }
  const sight = [-1, -0.6, -0.2, 0.2, 0.6, 1].flatMap((y) => [-1, -0.5, 0, 0.5, 1].map((x) => add(pos, scale(add(add(fwd, scale(right, x * tan[0])), scale(up, y * tan[1])), 12))))
  const gear = emitters.map((e, i) => {
    const tail = add(e.pos, scale(e.fwd, -modifierFor(lightSpec(s.lights[i].specId), s.lights[i].modifierId).depth - 0.25))
    const edge = rim(cardOf({ ...e, hw: Math.max(e.hw, 0.06) * 1.06, hh: Math.max(e.hh, 0.06) * 1.06 }))
    const lines: [Vec3, Vec3][] = [[add(e.pos, scale(e.fwd, 0.04)), tail], [tail, [tail[0], 0, tail[2]]], ...edge.flatMap((q): [Vec3, Vec3][] => [[e.pos, q], [q, tail]])]
    return { face: cardOf(e), lines }
  })
  const others = s.panels.filter(isUp).map((p) => ({ card: panelCard(p), edge: rim(panelCard(p)) }))
  return (b: PanelItem): boolean => {
    const c = panelCard(b)
    const edge = rim(c)
    for (const [x, y, z] of [c.pos, ...edge]) {
      if (y < -1e-3) return false
      if (studio && r.on && (Math.abs(x) > r.w / 2 - 0.05 || z < wall + 0.05 || z > wall + r.d - 0.05 || y > r.h - 0.02)) return false
      if (studio && backdrop.on && Math.abs(x) < backdrop.width / 2 + 0.05 && z < 0.08 - backdrop.distance) return false
      if (all.some(({ q, k }) => Math.hypot(x - q.x, z - q.z) < (y < 1.5 * k ? 0.36 : y < 1.85 * k ? 0.26 : 0) * k)) return false
      if (len(sub([x, y, z], pos)) < 0.25 || inFrame([x, y, z])) return false
    }
    if (all.some(({ q }) => [0, 1, 2, 3].some((i) => throughBody(q, edge[i], edge[i + 4])))) return false
    if (crosses(c, [pos[0], pos[1] + 0.1, pos[2]], [pos[0], 0, pos[2]]) || sight.some((far) => crosses(c, pos, far))) return false
    if (gear.some((g) => g.lines.some(([p, q]) => crosses(c, p, q)) || cuts(edge, g.face))) return false
    if (others.some((o) => cuts(o.edge, c) || cuts(edge, o.card))) return false
    if (!standsAlone(b) && c.pos[1] - c.hh > 0.12) {
      // Its stand goes straight down to three feet
      for (let y = 0; y < c.pos[1]; y += 0.12) if (inFrame([b.x, y, b.z])) return false
      if ([0, 90, 180, 270].some((a) => inFrame(add([b.x, 0, b.z], scale(direction(a), 0.35))))) return false
      if (all.some(({ q, k }) => Math.hypot(b.x - q.x, b.z - q.z) < 0.36 * k)) return false
    }
    return true
  }
}

/** Light on its way from a source to somewhere, as straight lines with the share each one carries. */
type Rays = [from: Vec3, to: Vec3, lux: number][]

/** `past` is whoever can stand in the way. */
function rays(k: Standing, e: Emitter, to: [p: Vec3, n: Vec3 | null][], past: Blocks | null): Rays {
  return to.flatMap(([p, n]) => Array.from({ length: 12 }, (_, i): Rays[number] => {
    const [x, y] = samplePoint(e.shape, ((i + 1) * 0.7548776662 + 0.5) % 1, ((i + 1) * 0.5698402909 + 0.5) % 1)
    const q = add(add(e.pos, scale(e.right, x * e.hw)), scale(e.up, y * e.hh))
    const d = sub(q, p)
    const way = norm(d)
    const open = !k.walls.some((w) => w.of !== e && crosses(w.card, p, q)) && !past?.(p, q)
    return [q, p, open ? (e.i0 * spreadAt(e, scale(way, -1)) * faceWeight(e, x, y) * (n ? Math.max(0, dot(n, way)) : 1)) / dot(d, d) : 0]
  })).filter((r) => r[2] > 0)
}

const total = (list: Rays) => list.reduce((sum, r) => sum + r[2], 0)
const share = (list: Rays, c: Card, all = total(list)) => (all > 0 ? list.reduce((sum, [p, q, lux]) => sum + (crosses(c, p, q) ? lux : 0), 0) / all : 0)

/** What a board there would hide of the light that comes from all round to these spots on somebody. */
function hides(k: Standing, f: Face, spots: [p: Vec3, n: Vec3][]): (c: Card) => number {
  const ways = spots.flatMap(([p, n]) => outlook(k, p, n, f).filter((w) => w.lux > 0).map((w) => [p, w.to, w.lux / spots.length] as const))
  return (c) => ways.reduce((sum, [p, to, lux]) => sum + (crosses(c, p, to) ? lux : 0), 0)
}

const facePatches = (s: Subject) => [-60, 0, 60].flatMap((a) => [-25, 25].map((p) => facePatch(s, a, p)))
const faceSpots = (s: Subject): [Vec3, null][] => facePatches(s).map(([p]) => [p, null])

/** Everything a search needs to know: the set without this board on it. */
function without(s: SetScene, ambient: Ambient | null, emitters: Emitter[], id: string) {
  const rest = { ...s, panels: s.panels.filter((p) => p.id !== id) }
  const k = standing(rest, ambient, emitters)
  const fits = room({ ...rest, panels: k.boards }, emitters)
  // Nothing new may take a light off anybody's face, or the bounce of a board that is already there
  const onFaces = k.everyone.map((f) => {
    const spots = faceSpots(f.s)
    const sunny: Rays = ambient && ambient.sun > 0 ? spots.map(([p]): Rays[number] => [add(p, scale(ambient.sunDir, 40)), p, ambient.sun]).filter(([far, p]) => !f.other?.(p, far)) : []
    const bounced = k.boards.filter((o) => o.surface !== 'black').map((o): Rays => {
      const c = panelCard(o)
      return [c.pos, ...rim(c)].flatMap((q) => spots.map(([p]): Rays[number] => [scale(add(q, scale(c.pos, 2)), 1 / 3), p, 1]))
    })
    return { who: f.who, light: [...emitters.map((e) => (e.i0 > 0 ? rays(k, e, spots, f.other) : [])), sunny, ...bounced].filter((r) => r.length) }
  })
  // A little clear of the light's path, because nobody places a stand to the centimetre
  const spares = (c: Card, except?: Who) => onFaces.every((f) => f.who === except || f.light.every((r) => share(r, { ...c, hw: c.hw + 0.04, hh: c.hh + 0.04 }) < 0.02))
  return { rest, k, fits, spares }
}

/** Tries places all round somebody, roughly at first and then closely, and keeps the best. A score of null rules one out. */
function around(at: { x: number; z: number }, b: PanelItem, heights: number[], pose: (b: PanelItem) => PanelItem, score: (b: PanelItem) => number | null): PanelItem | null {
  let best: { b: PanelItem; a: number; r: number; h: number; v: number } | null = null
  const look = (a: number, r: number, h: number) => {
    const d = direction(a)
    const p = pose({ ...b, x: Math.round((at.x + d[0] * r) * 100) / 100, z: Math.round((at.z + d[2] * r) * 100) / 100, height: Math.round(h * 100) / 100 })
    const v = score(p)
    if (v !== null && (!best || v > best.v)) best = { b: p, a, r, h, v }
  }
  for (let a = 0; a < 360; a += 15) for (const r of [0.5, 0.65, 0.8, 1, 1.25, 1.6]) for (const h of heights) look(a, r, h)
  for (const step of [1, 0.5]) {
    if (!best) break
    const { a, r, h } = best as { a: number; r: number; h: number }
    for (const da of [-7, 0, 7]) for (const dr of [-0.08, 0, 0.08]) for (const dh of heights.length > 1 ? [-0.1, 0, 0.1] : [0]) look(a + da * step, Math.max(0.5, r + dr * step), h + dh * step)
  }
  return (best as { b: PanelItem } | null)?.b ?? null
}

const heightsFor = (tall: number, b: PanelItem) => (standsAlone(b) ? [b.h / 2] : [0.75, 0.95, 1.15, 1.35, 1.5].map((y) => (y * tall) / 1.75))

/** A reflector where it opens the darkest side of the face, just out of the picture. With two people, `onto` says whose, or both. */
function fill(s: SetScene, ambient: Ambient | null, emitters: Emitter[], b: PanelItem, onto: Who | 'both'): PanelItem | null {
  const { k, fits, spares } = without(s, ambient, emitters, b.id)
  const board: PanelItem = { ...b, aim: 'light', ...(s.second && { onto }) }
  const way = glance(board, s, k.everyone)
  if (!way) return null
  const theirs = k.everyone.filter((f) => onto === 'both' || f.who === onto).map((f) => {
    const on = litSide(f)
    const spots = on
      ? [20, 35, 50, 65].map((a) => facePatch(f.s, -on * a))
      : standsAlone(b) ? [35, 65].map((a) => facePatch(f.s, (halfFace(k, f, 1) > halfFace(k, f, -1) ? -1 : 1) * a)) : CHIN.map((a) => facePatch(f.s, a, -35))
    const have = mean(spots.map(([p, n]) => lightOn(k, p, n, f)))
    // Bright enough to show, but still darker than the lit side. Where the shadows are light already, half a stop more.
    // With the light behind them or all round, as much as it can give.
    const ahead = Math.abs(fromNose(f) ?? 180) <= 14
    const goal = on || ahead ? Math.max(0.6 * Math.max(wanted(s), on ? halfFace(k, f, on) : lightOn(k, ...facePatch(f.s, 0), f)), have * Math.SQRT2) : Infinity
    return { f, on, spots, have, goal, lost: hides(k, f, spots), nose: f.s.yaw + f.s.headYaw }
  })
  const pose = (p: PanelItem): PanelItem => {
    const to = bouncePose([p.x, p.height, p.z], way.from.at, way.to)
    return { ...p, yaw: to.yaw, pitch: standsAlone(p) ? 0 : to.pitch }
  }
  const at = onto === 'both' ? middle(s) : theirs[0].f.s
  return around(at, board, heightsFor(mean(theirs.map(({ f }) => f.s.tall)), b), pose, (p) => {
    const c = panelCard(p)
    // On the lit side it would light that side more
    if (theirs.some(({ f, on, nose }) => on * wrap180(yawOf([p.x - f.s.x, 0, p.z - f.s.z]) - nose) > 15) || !fits(p) || !spares(c)) return null
    const bare = { ...k, lit: new Map() }
    let sum = 0
    for (const { f, spots, have, goal, lost } of theirs) {
      const got = mean(spots.map(([q, n]) => bounceAt(bare, p, q, f, n, p.surface === 'white' ? 3 : 4))) - lost(c)
      if (got <= 0) return null
      sum += goal === Infinity ? got / (have || 1) : -Math.abs(Math.log2((have + got) / goal))
    }
    return sum
  })
}

/** A black board close in on the shadow side, to keep the light of the room off it. */
function deepen(s: SetScene, ambient: Ambient | null, emitters: Emitter[], b: PanelItem, who: Who): PanelItem | null {
  const { k, fits, spares } = without(s, ambient, emitters, b.id)
  const f = k.everyone.find((q) => q.who === who) ?? k.everyone[0]
  const side = litSide(f) || (halfFace(k, f, 1) > halfFace(k, f, -1) ? 1 : -1)
  const hidden = hides(k, f, [20, 35, 50, 65].map((a) => facePatch(f.s, -side * a)))
  const head = headPoint(f.s)
  const pose = (p: PanelItem): PanelItem => {
    const d = sub(head, [p.x, p.height, p.z])
    return { ...p, aim: 'free', yaw: Math.round(yawOf(d)), pitch: standsAlone(p) ? 0 : Math.round(pitchOf(d)) }
  }
  return around(f.s, b, heightsFor(f.s.tall, b), pose, (p) => {
    const c = panelCard(p)
    return fits(p) && spares(c) ? hidden(c) || null : null
  })
}

/** A board that keeps a light off something, without shading a face. */
function block(s: SetScene, ambient: Ambient | null, emitters: Emitter[], b: PanelItem, off: 'backdrop' | 'clothes' | 'face', who: Who): PanelItem | null {
  const { k, fits, spares } = without(s, ambient, emitters, b.id)
  const f = k.everyone.find((q) => q.who === who) ?? k.everyone[0]
  const lamps = emitters.flatMap((e): { at: Vec3; hits: Rays }[] => {
    if (e.i0 <= 0) return []
    return [{ at: e.pos, hits: off === 'backdrop' ? rays(k, e, paper(s).map((p) => [p, [0, 0, 1]]), k.anyone) : off === 'clothes' ? rays(k, e, clothes(s, f.s), f.other) : [] }]
  })
  if (ambient && ambient.sun > 0 && off !== 'backdrop') {
    const to = (off === 'face' ? facePatches(f.s) : clothes(s, f.s)).filter(([p, n]) => dot(n, ambient.sunDir) > 0.1 && !f.other?.(p, add(p, scale(ambient.sunDir, 40)))).map(([p]) => p)
    // Held up an arm's length or two from them, on the way to the sun
    if (to.length) lamps.push({ at: add(mean3(to), scale(ambient.sunDir, 1.6)), hits: to.map((p) => [add(p, scale(ambient.sunDir, 40)), p, ambient.sun]) })
  }
  // The one that puts most light there. A light that hardly reaches a face is pointed at the backdrop on purpose.
  const meant = (at: Vec3) => off === 'backdrop' && emitters.some((e) => e.pos === at && k.everyone.every((q) => total(rays(k, e, faceSpots(q.s), q.other)) / 6 < total(rays(k, e, paper(s).map((p) => [p, [0, 0, 1]]), null)) / paper(s).length / 2))
  const lamp = lamps.filter((l) => !meant(l.at)).reduce<(typeof lamps)[number] | null>((a, l) => (total(l.hits) > (a ? total(a.hits) : 0) ? l : a), null)
  if (!lamp) return null
  const all = total(lamp.hits)
  const line = sub(mean3(lamp.hits.map((r) => r[1])), lamp.at)
  const way = norm(line)
  const { right, up } = basis(scale(way, -1))
  const stands = standsAlone(b)
  let best: PanelItem | null = null
  let most = 0.15
  let where: [number, number, number] = [0, 0, 0]
  const look = (t: number, u: number, v: number) => {
    const at = add(add(add(lamp.at, scale(way, t)), scale(right, u)), scale(up, v))
    const p: PanelItem = {
      ...b, aim: 'free', x: Math.round(at[0] * 100) / 100, z: Math.round(at[2] * 100) / 100, height: stands ? b.h / 2 : Math.round(at[1] * 100) / 100,
      yaw: Math.round(yawOf(scale(way, -1))), pitch: stands ? 0 : Math.round(pitchOf(scale(way, -1))),
    }
    const c = panelCard(p)
    const cut = share(lamp.hits, c, all)
    if (cut <= most || !fits(p) || !spares(c, off === 'face' ? f.who : undefined)) return
    most = cut
    best = p
    where = [t, u, v]
  }
  const reach = Math.min(1.9, len(line) * 0.8)
  for (let t = 0.12; t < reach; t += 0.14) for (let u = -0.9; u < 0.91; u += 0.15) for (const v of stands ? [0] : [-0.6, -0.45, -0.3, -0.15, 0, 0.15, 0.3, 0.45, 0.6]) look(t, u, v)
  const [t, u, v] = where
  if (best) for (const dt of [-0.07, 0, 0.07]) for (const du of [-0.08, -0.04, 0, 0.04, 0.08]) for (const dv of stands ? [0] : [-0.08, -0.04, 0, 0.04, 0.08]) look(t + dt, u + du, v + dv)
  return best
}

const mean3 = (list: Vec3[]): Vec3 => scale(list.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / list.length)

/** What a board can be wanted for. 'fill' is for reflectors, the rest for black boards. */
export type Job = 'fill' | 'backdrop' | 'clothes' | 'shadow' | 'face'

/** The board moved to where it does the job best, or null when nowhere out of the picture does it. `who` says for whom, with two people on set. */
export function placeFor(job: Job, b: PanelItem, s: SetScene, ambient: Ambient | null, emitters: Emitter[], who: Who | 'both' = 'subject'): PanelItem | null {
  if (job === 'fill') return fill(s, ambient, emitters, b, who)
  const one = who === 'both' ? 'subject' : who
  if (job !== 'shadow') return block(s, ambient, emitters, b, job, one)
  const p = deepen(s, ambient, emitters, { ...b, on: true }, one)
  if (!p) return null
  // A wide grey room sends so little back that there is nothing for it to stop
  const does = changes({ ...s, panels: [...s.panels.filter((q) => q.id !== p.id), p] }, ambient, emitters).get(p.id)!
  return does.some((c) => (c.who ?? 'subject') === one && (c.part === 'shadow' || c.part === 'face') && c.stops <= -VISIBLE) ? p : null
}

/** The jobs a black board could do here. */
export const jobsFor = (s: SetScene, ambient: Ambient | null): Job[] =>
  s.where === 'studio' ? [...(s.backdrop.on ? (['backdrop'] as const) : []), 'clothes', 'shadow'] : [...(ambient && ambient.sun > 0 ? (['face'] as const) : []), 'clothes', 'shadow']

/** A reflector for two people looks after both, as a new light does. Where no place does something for each of them, it looks after the one it helps more. */
function fillTwo(s: SetScene, ambient: Ambient | null, emitters: Emitter[], b: PanelItem): PanelItem | null {
  const helps = (p: PanelItem | null) => {
    const does = p && changes({ ...s, panels: [...s.panels, p] }, ambient, emitters).get(p.id)
    return WHO.map((who) => (does ? Math.max(...does.filter((c) => c.who === who && c.part !== 'lit' && c.part !== 'clothes').map((c) => c.stops)) : -Infinity))
  }
  const both = fill(s, ambient, emitters, b, 'both')
  if (Math.min(...helps(both)) >= 0.3) return both
  const [one, two] = WHO.map((who) => fill(s, ambient, emitters, b, who))
  return (helps(two)[1] > helps(one)[0] ? two : one) ?? both
}

/** A new board, stood where it does something. `b` says where it goes when nowhere helps. */
export function standNew(b: PanelItem, s: SetScene, ambient: Ambient | null, emitters: Emitter[]): PanelItem {
  if (b.surface !== 'black') return (s.second ? fillTwo(s, ambient, emitters, b) : fill(s, ambient, emitters, b, 'subject')) ?? { ...b, aim: 'light', ...(s.second && { onto: 'both' }) }
  const jobs = jobsFor(s, ambient)
  // A V-flat is brought in to deepen shadows first of all, a flag to keep a light off something
  if (standsAlone(b)) jobs.sort((x, y) => Number(y === 'shadow') - Number(x === 'shadow'))
  let best = b
  let most = 0
  for (const job of jobs) {
    for (const who of job === 'backdrop' ? WHO.slice(0, 1) : WHO.slice(0, people(s).length)) {
      const p = placeFor(job, b, s, ambient, emitters, who)
      if (!p) continue
      const does = mainChange(p, changes({ ...s, panels: [...s.panels, p] }, ambient, emitters).get(p.id))
      if (!does || does.stops >= 0) continue
      if (does.stops <= -0.35) return p
      if (does.stops < most) {
        most = does.stops
        best = p
      }
    }
  }
  return best
}
