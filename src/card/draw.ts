/** Draws the shot card: one tall picture on white, so that it prints well and can be read in the sun. */

import { modifierFor, lightSpec } from '../engine/gear.ts'
import { faces, metered, panelCard } from '../engine/meter.ts'
import { depthOfField, focusDistanceOf } from '../engine/optics.ts'
import { type OutdoorPlan, planMoment } from '../engine/outdoors.ts'
import { formatAperture, formatPower } from '../engine/photometry.ts'
import { type CameraRig, aimPoint, cameraFrame, frameTangents, headPoint, isUp, middle, people, standpoint } from '../engine/scene.ts'
import { sunPosition } from '../engine/sun.ts'
import { DEG, RAD, type Vec3, clamp } from '../engine/vec.ts'
import { PAPER, type Shape, metreAt, paintPlan, toMercator } from '../location/buildings.ts'
import { type Throwers, paintShade, paintTrees } from '../location/shade.ts'
import { clock } from '../location/spot.ts'
import { isBare } from '../location/trees.ts'
import type { Units } from '../state.ts'
import { type Now, readLight, tagColor } from '../studio/reading.ts'
import { NOSE, type P2, SHOULDERS, type Box as Spot, around, boardOutline, gearPoints, hull, labelSpot, noteSpot, settle } from '../studio/silhouette.ts'
import { formatLength } from '../ui/format.ts'
import type { CardItem, CardText, Cell } from './facts.ts'

const W = 1500
const M = 72
const IN = W - 2 * M
const GAP = 36
const INK = '#151515'
const SOFT = '#5c5c58'
const RULE = '#d6d6d1'
const FLOOR = '#f0f0ec'
const SUN = '#f2a900'

export const FACES = ['400 26px Barlow', '500 26px Barlow', '600 26px Barlow', '500 26px "Barlow Semi Condensed"', '600 26px "Barlow Semi Condensed"']
const text = (px: number, weight = 400) => `${weight} ${px}px Barlow, system-ui, sans-serif`
const figures = (px: number, weight = 600) => `${weight} ${px}px "Barlow Semi Condensed", Barlow, system-ui, sans-serif`

type G = CanvasRenderingContext2D
interface Box { x: number; y: number; w: number; h: number }
/** The neighbourhood, for the site plan. */
export interface Site extends Throwers {
  shapes: Shape[]
  /** a sentence on what the shade was worked out from */
  counts: string
}

/** Writes one line, cut short with … when it does not fit. */
function say(g: G, words: string, x: number, y: number, font: string, fill = INK, room = Infinity, align: CanvasTextAlign = 'left') {
  g.font = font
  g.fillStyle = fill
  g.textAlign = align
  let t = words
  while (t.length > 2 && g.measureText(t).width > room) t = `${t.slice(0, -2).trimEnd()}…`
  g.fillText(t, x, y)
}

function lines(g: G, words: string, font: string, room: number): string[] {
  g.font = font
  const out: string[] = []
  for (const w of words.split(' ')) {
    const longer = out.length ? `${out[out.length - 1]} ${w}` : w
    if (out.length && g.measureText(longer).width <= room) out[out.length - 1] = longer
    else out.push(w)
  }
  return out
}

/** Writes as many lines as it takes and returns where the next thing can go. */
function wrap(g: G, words: string, x: number, y: number, px: number, room: number, fill = SOFT, weight = 400): number {
  for (const l of words ? lines(g, words, text(px, weight), room) : []) {
    say(g, l, x, y + px, text(px, weight), fill, room)
    y += px * 1.32
  }
  return y
}

function framed(g: G, b: Box, draw: () => void) {
  g.save()
  g.beginPath()
  g.roundRect(b.x, b.y, b.w, b.h, 10)
  g.clip()
  draw()
  g.restore()
}

function shape(g: G, pts: P2[], fill?: string, stroke?: string, width = 2) {
  g.beginPath()
  pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)))
  g.closePath()
  if (fill) { g.fillStyle = fill; g.fill() }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.lineJoin = 'round'; g.stroke() }
}

function line(g: G, a: P2, b: P2, stroke: string, width = 2, dash: number[] = []) {
  g.beginPath()
  g.moveTo(...a)
  g.lineTo(...b)
  g.strokeStyle = stroke
  g.lineWidth = width
  g.setLineDash(dash)
  g.stroke()
  g.setLineDash([])
}

/** A small white label and where its middle belongs, optionally led by a light's letter. */
interface Label { words: string; at: P2; letter?: { tag: string; color: string } }

const TALL = 38
/** Where a label can stand in the box, with half its width and height. */
function stand(g: G, b: Box, { words, at, letter }: Label): Spot {
  g.font = figures(25)
  const [w, h] = [(g.measureText(words).width + 22 + (letter ? 32 : 0)) / 2, TALL / 2]
  return [clamp(at[0], b.x + w + 8, b.x + b.w - w - 8), clamp(at[1], b.y + h + 8, b.y + b.h - h - 8), w, h]
}

function pill(g: G, b: Box, label: Label) {
  const { words, letter } = label
  const [cx, cy, half] = stand(g, b, label)
  const [w, h] = [half * 2, TALL]
  g.beginPath()
  g.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2)
  g.fillStyle = '#fffffff2'
  g.fill()
  if (letter) {
    g.strokeStyle = '#0003'
    g.lineWidth = 1.5
    g.stroke()
    disc(g, letter.tag, letter.color, cx - w / 2 + h / 2, cy, 15, 20)
  }
  say(g, words, cx + (letter ? 15 : 0), cy + 9, figures(25), INK, Infinity, 'center')
}

function disc(g: G, tag: string, color: string, x: number, y: number, r: number, px: number) {
  g.beginPath()
  g.arc(x, y, r, 0, 7)
  g.fillStyle = color
  g.fill()
  say(g, tag, x, y + px * 0.35, figures(px), INK, Infinity, 'center')
}

function cameraMark(g: G, x: number, y: number, turn: number, k: number) {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.scale(k, k)
  g.fillStyle = INK
  g.strokeStyle = '#fff'
  g.lineWidth = 1.2
  for (const [left, top, w, h, r] of [[-9, -15, 18, 10, 1.8], [-5, -6, 10, 12, 1]]) {
    g.beginPath()
    g.roundRect(left, top, w, h, r)
    g.fill()
    g.stroke()
  }
  g.restore()
}

function sunMark(g: G, x: number, y: number, r: number) {
  g.beginPath()
  g.arc(x, y, r, 0, 7)
  g.fillStyle = '#ffd23f'
  g.fill()
  g.strokeStyle = '#7a4d00'
  g.lineWidth = 2
  g.stroke()
}

/** The set from above, camera at the bottom, on a floor of one-metre squares. */
function setPlan(g: G, b: Box, now: Now, units: Units) {
  const { scene: s, emitters, reading, outdoors } = now
  const v = around(s, b.w, b.h)
  const X = (x: number) => b.x + b.w / 2 + (x - v.cx) * v.k
  const Y = (z: number) => b.y + b.h / 2 + (z - v.cz) * v.k
  const P = (p: Vec3): P2 => [X(p[0]), Y(p[2])]
  const { camera, backdrop } = s
  const mid = middle(s)
  const them: P2 = [X(mid.x), Y(mid.z)]
  g.fillStyle = FLOOR
  g.fillRect(b.x, b.y, b.w, b.h)
  const half = [b.w / v.k / 2, b.h / v.k / 2]
  for (let x = Math.ceil(v.cx - half[0]); x < v.cx + half[0]; x++) line(g, [X(x), b.y], [X(x), b.y + b.h], '#dededa', 1.5)
  for (let z = Math.ceil(v.cz - half[1]); z < v.cz + half[1]; z++) line(g, [b.x, Y(z)], [b.x + b.w, Y(z)], '#dededa', 1.5)

  if (s.where === 'studio' && backdrop.on) {
    const w = backdrop.width * v.k
    g.fillStyle = '#0000000b'
    g.fillRect(X(-backdrop.width / 2), Y(-backdrop.distance), w, (backdrop.distance + 1.3) * v.k)
    g.fillStyle = backdrop.color
    g.fillRect(X(-backdrop.width / 2), Y(-backdrop.distance) - 9, w, 11)
    g.strokeStyle = '#0008'
    g.lineWidth = 1.5
    g.strokeRect(X(-backdrop.width / 2), Y(-backdrop.distance) - 9, w, 11)
  }

  // What the lens sees
  const frame = cameraFrame(camera, mid)
  const turn = Math.atan2(frame.fwd[0], frame.fwd[2])
  const tanX = frameTangents(camera)[0]
  const wide = Math.atan(tanX)
  const eye = P(frame.pos)
  const ray = (a: number): P2 => [eye[0] + Math.sin(turn + a) * 4000, eye[1] + Math.cos(turn + a) * 4000]
  shape(g, [eye, ray(-wide), ray(wide)], '#0000000a')
  for (const a of [-wide, wide]) line(g, eye, ray(a), '#0004', 1.5, [8, 7])
  const cast = people(s)
  const faceY = cast.reduce((sum, p) => sum + headPoint(p)[1], 0) / cast.length
  const dof = depthOfField(camera, focusDistanceOf(s))
  const horiz = Math.hypot(frame.fwd[0], frame.fwd[2]) || 1
  const floorRun = (d: number) => (d - (faceY - camera.height) * frame.fwd[1]) / horiz
  const maxRun = Math.max(b.w, b.h) / v.k + 2
  const rFocus = Math.max(0.05, floorRun(dof.focus))
  const rNear = clamp(floorRun(dof.near), 0.05, maxRun)
  const rFarRaw = Number.isFinite(dof.far) ? floorRun(dof.far) : Infinity
  const rFar = clamp(rFarRaw, rNear, maxRun)
  const uFwd: P2 = [Math.sin(turn), Math.cos(turn)]
  const uRight: P2 = [Math.cos(turn), -Math.sin(turn)]
  const slicePt = (r: number, side: number): P2 => [
    X(camera.x + uFwd[0] * r + uRight[0] * side * r * tanX),
    Y(camera.z + uFwd[1] * r + uRight[1] * side * r * tanX),
  ]
  if (rFar > rNear + 1e-4) shape(g, [slicePt(rNear, -1), slicePt(rFar, -1), slicePt(rFar, 1), slicePt(rNear, 1)], '#ff4a321a')
  if (rNear > 0.05 && rNear < maxRun) line(g, slicePt(rNear, -1), slicePt(rNear, 1), '#d9382266', 1.5, [5, 5])
  if (Number.isFinite(rFarRaw) && rFarRaw > 0.05 && rFarRaw < maxRun) line(g, slicePt(rFarRaw, -1), slicePt(rFarRaw, 1), '#d9382266', 1.5, [5, 5])
  line(g, slicePt(rFocus, -1), slicePt(rFocus, 1), '#d93822', 2.2)

  let sun: P2 | null = null
  if (outdoors && outdoors.altitude > 0 && !outdoors.shaded && outdoors.light.sunLux > 500) {
    const flat = Math.hypot(outdoors.sunDir[0], outdoors.sunDir[2]) || 1
    const [ux, uy] = [outdoors.sunDir[0] / flat, outdoors.sunDir[2] / flat]
    const room = Math.min(...[((ux > 0 ? b.x + b.w - 46 : b.x + 46) - them[0]) / ux, ((uy > 0 ? b.y + b.h - 70 : b.y + 46) - them[1]) / uy].filter((q) => q > 0 && Number.isFinite(q)))
    const at: P2 = [them[0] + ux * room, them[1] + uy * room]
    sun = at
    line(g, at, them, SUN, 4, [14, 9])
    sunMark(g, ...at, 19)
  }

  const lit = s.lights.flatMap((l, i) => (l.on ? [{ l, e: emitters[i], r: readLight(now, i), mod: modifierFor(lightSpec(l.specId), l.modifierId) }] : []))
  for (const { l, e } of lit) {
    const goal = aimPoint(l.aim, s)
    if (goal) line(g, P(e.pos), P(goal), '#0006', 2, [3, 7])
  }
  line(g, eye, them, '#0004', 1.5)

  for (const p of s.panels.filter(isUp)) {
    const outline = boardOutline(panelCard(p), P)
    shape(g, outline, '#222', '#222', 9)
    shape(g, outline, { white: '#fff', silver: '#b9bec4', gold: '#d6a548', black: '#222' }[p.surface], { white: '#fff', silver: '#b9bec4', gold: '#d6a548', black: '#222' }[p.surface], 5)
  }

  const solid = (d: Path2D, fill: string) => { g.fillStyle = fill; g.fill(d); g.stroke(d) }
  for (const p of people(s)) {
    const k = (p.tall / 1.75) * v.k
    const body = (yaw: number, draw: () => void) => {
      g.save()
      g.translate(X(p.x), Y(p.z))
      g.rotate(-yaw * RAD)
      g.scale(k, k)
      g.strokeStyle = '#000a'
      g.lineWidth = 0.012
      draw()
      g.restore()
    }
    body(p.yaw, () => solid(new Path2D(SHOULDERS), p.top))
    body(p.yaw + p.headYaw, () => {
      const head = new Path2D()
      head.ellipse(0, 0.012, 0.077, 0.1, 0, 0, 7)
      solid(new Path2D(NOSE), '#c9a288')
      solid(head, '#c9a288')
    })
  }

  for (const { l, e, mod } of lit) {
    const gear = gearPoints(e, mod)
    shape(g, hull([...gear.shell, ...gear.head].map(P)), '#2a2a2a', '#111', 2)
    shape(g, hull(gear.face.map(P)), tagColor(l.tag), '#111', 7)
    shape(g, hull(gear.face.map(P)), tagColor(l.tag), tagColor(l.tag), 4)
  }
  cameraMark(g, ...eye, -turn, Math.max(2, v.k / 75))

  const along = (a: P2, c: P2, t: number): P2 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t]
  const tags = lit.map(({ l, e, mod }): P2 => {
    const from = standpoint(l.aim, s)
    const out = Math.atan2(l.x - from.x, l.z - from.z)
    const back = (0.27 + mod.depth) * v.k + 14
    const at = P(e.pos)
    return [at[0] + Math.sin(out) * back, at[1] + Math.cos(out) * back]
  })
  const busy = [...tags, ...lit.map(({ e }) => P(e.pos)), ...s.panels.filter(isUp).map((p): P2 => [X(p.x), Y(p.z)]), eye, ...(sun ? [sun, [sun[0], sun[1] + 44] as P2] : [])]
  const pair = s.second ? people(s).map((p): P2 => [X(p.x), Y(p.z)]) : []
  const named = pair.map((q, i) => labelSpot(q, pair[1 - i], busy, 0.27 * v.k + 58, 0.18 * v.k + 28))
  const labels: Label[] = [
    ...(sun ? [{ words: `${Math.round(outdoors!.altitude)}° up`, at: [sun[0], sun[1] + 44] as P2 }] : []),
    { words: formatLength(Math.hypot(camera.x - mid.x, camera.z - mid.z), units), at: along(them, eye, 0.62) },
    ...lit.map(({ l }, i) => ({ words: formatPower(l.power), at: tags[i], letter: { tag: l.tag, color: tagColor(l.tag) } })),
    ...named.map((at, i) => {
      const { total } = faces(reading)[i]
      return { words: total > 0 ? formatAperture(metered(total, camera)) : 'no light', at, letter: { tag: `${i + 1}`, color: '#dcdcd7' } }
    }),
    ...lit.flatMap(({ e, r }) => {
      const [at, goal] = [P(e.pos), P(r.from)]
      if (Math.hypot(at[0] - goal[0], at[1] - goal[1]) <= 100) return []
      return [{ words: formatLength(r.distance, units), at: noteSpot(goal, at, 0.56, [...pair, ...named], 0.27 * v.k + 45) }]
    }),
  ]
  const squares = 'Each square is 1 m'
  say(g, squares, b.x + 16, b.y + b.h - 16, text(20), SOFT)
  const long = g.measureText(squares).width / 2
  // Labels last, so that nothing covers them. If two would lie on top of each other, the later one makes way.
  const mark = Math.max(2, v.k / 75)
  // `settle` counts from the corner of its page and keeps 4 pixels off its edge, and a label here keeps 8 off the plan's
  const paged = ([x, y, ...size]: Spot): Spot => [x - b.x - 4, y - b.y - 4, ...size]
  const spots = settle(
    labels.map((l) => paged(stand(g, b, l))),
    [paged([b.x + 16 + long, b.y + b.h - 22, long, 10])],
    [...people(s).map((p): Spot => [X(p.x), Y(p.z), (0.26 * v.k * p.tall) / 1.75, (0.16 * v.k * p.tall) / 1.75]), [...eye, 10 * mark, 15 * mark] as Spot, ...lit.map(({ e }): Spot => [...P(e.pos), 24, 24])].map(paged),
    [b.w - 8, b.h - 8],
  )
  labels.map((l, i): Label => ({ ...l, at: [spots[i][0] + b.x + 4, spots[i][1] + b.y + 4] })).reverse().forEach((l) => pill(g, b, l))
}

/** The street from above with north up, as the sun leaves it at the chosen time. */
function sitePlan(g: G, b: Box, site: Site | null, plan: OutdoorPlan, camera: CameraRig) {
  const per = b.w / Math.max(150, Math.min(260, b.w / 2.6))
  const m = metreAt(plan.lat)
  const [px, py] = toMercator(plan.lon, plan.lat)
  const scale = per / m
  const view = { x: px - b.w / 2 / scale, y: py - b.h / 2 / scale, scale }
  const sun = sunPosition(planMoment(plan), plan)
  const pin: P2 = [b.x + b.w / 2, b.y + b.h / 2]
  g.fillStyle = PAPER
  g.fillRect(b.x, b.y, b.w, b.h)
  if (site) {
    g.save()
    g.translate(b.x, b.y)
    paintPlan(g, site.shapes, view, per)
    g.fillStyle = '#ffffff73'
    g.fillRect(0, 0, b.w, b.h)
    const look = { view, w: b.w, h: b.h }
    if (plan.sky !== 'overcast') {
      const shade = Object.assign(document.createElement('canvas'), { width: Math.ceil(b.w), height: Math.ceil(b.h) })
      paintShade(shade.getContext('2d')!, site, sun, plan.lat, look, isBare(plan.lat, plan.date), plan.sky === 'hazy' ? 0.3 : 0.5)
      g.drawImage(shade, 0, 0)
    }
    paintTrees(g, site.trees, plan.lat, look, '#7c8f6199')
    g.fillStyle = '#f7f6f2'
    g.strokeStyle = '#8d8a83'
    g.lineWidth = 1.5
    for (const h of site.buildings) {
      g.beginPath()
      for (const r of h.rings) {
        for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo']((r[i] - view.x) * scale, (r[i + 1] - view.y) * scale)
        g.closePath()
      }
      g.fill('evenodd')
      g.stroke()
    }
    g.restore()
  }

  const way = (bearing: number, r: number, from = pin): P2 => [from[0] + Math.sin(bearing * RAD) * r, from[1] - Math.cos(bearing * RAD) * r]
  const eye = way(plan.heading + 180, 74)
  const wide = Math.atan(frameTangents(camera)[0]) * DEG
  shape(g, [eye, way(plan.heading - wide, 330, eye), way(plan.heading + wide, 330, eye)], '#ffffff8c', '#0007', 1.5)
  if (sun.altitude > -0.27) {
    const reach = Math.min(b.w, b.h) / 2 - 52
    const at = way(sun.azimuth, reach)
    line(g, pin, at, '#7a4d00', 7)
    line(g, pin, at, '#ffc21a', 4)
    sunMark(g, ...at, 20)
    pill(g, b, { words: clock(plan.minutes), at: [at[0], at[1] + (at[1] > pin[1] ? -42 : 42)] })
  }
  cameraMark(g, ...eye, plan.heading * RAD + Math.PI, 2.1)
  g.beginPath()
  g.arc(...pin, 11, 0, 7)
  g.fillStyle = '#fff'
  g.fill()
  g.strokeStyle = INK
  g.lineWidth = 5
  g.stroke()

  // North, and how far things are
  shape(g, [[b.x + 36, b.y + 20], [b.x + 48, b.y + 54], [b.x + 36, b.y + 46], [b.x + 24, b.y + 54]], INK)
  say(g, 'N', b.x + 36, b.y + 80, figures(26), INK, Infinity, 'center')
  const base = b.y + b.h - 18
  g.fillStyle = '#ffffffd9'
  g.fillRect(b.x, base - 24, b.w, 60)
  line(g, [b.x + 18, base - 6], [b.x + 18 + 50 * per, base - 6], INK, 4)
  say(g, '50 m', b.x + 30 + 50 * per, base + 2, text(20, 500))
  say(g, site ? `© OpenStreetMap contributors${site.land ? ', Mapterhorn' : ''}` : 'The map could not load', b.x + b.w - 14, base + 2, text(18), SOFT, b.w - 60 * per, 'right')
}

/** How wide each column is, and how large the figures are. */
interface Columns { wide: number[]; px: number }
/** How far a figure keeps from the next column. */
const APART = 14

/** Small labels with large figures under them. */
function row(g: G, cells: Cell[], x: number, y: number, { wide, px }: Columns) {
  cells.forEach(([label, value], i) => {
    if (value) {
      say(g, label, x, y + 20, text(21), SOFT, wide[i] - 10)
      say(g, value, x, y + 26 + px, figures(px), INK, wide[i] - APART)
    }
    x += wide[i]
  })
}

/**
 * Columns that these rows can share. Each is as wide as its words, so that none is cut, and the figures are smaller if they
 * must be. `even` ones are all as wide as each other, as long as everything fits.
 */
function columns(g: G, rows: Cell[][], w: number, px: number, even = false): Columns {
  const count = Math.max(0, ...rows.map((cells) => cells.length))
  const width = (words: string, font: string) => { g.font = font; return g.measureText(words).width }
  const widest = (px: number) => Array.from({ length: count }, (_, i) =>
    Math.max(...rows.map((cells) => (cells[i][1] ? Math.max(width(cells[i][0], text(21)), width(cells[i][1], figures(px))) : 0))))
  if (even && widest(px).every((n) => n + APART <= w / count)) return { wide: Array(count).fill(w / count), px }
  const spare = (px: number) => (w - widest(px).reduce((sum, n) => sum + n, 0)) / count
  while (spare(px) < 20 && px > 24) px -= 2
  return { wide: widest(px).map((n) => n + spare(px)), px }
}

const rule = (g: G, y: number) => { g.fillStyle = RULE; g.fillRect(M, y, IN, 2) }

export function drawCard(t: CardText, now: Now, plan: OutdoorPlan, site: Site | null, picture: CanvasImageSource | null, units: Units): HTMLCanvasElement {
  const c = Object.assign(document.createElement('canvas'), { width: W, height: 1700 + (t.people.length + t.items.length) * 190 + 900 })
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)

  let y = M
  say(g, t.title, M, y + 44, text(58, 600), INK, IN)
  y += 66
  y = wrap(g, t.summary, M, y, 28, IN) + 26

  const upright = now.scene.camera.portrait
  const photo: Box = upright ? { x: M, y, w: 600, h: 900 } : { x: M, y, w: 800, h: 533 }
  const beside: Box = { x: M + photo.w + GAP, y, w: IN - photo.w - GAP, h: photo.h }
  framed(g, photo, () => {
    g.fillStyle = '#1a1a1a'
    g.fillRect(photo.x, photo.y, photo.w, photo.h)
    if (picture) g.drawImage(picture, photo.x, photo.y, photo.w, photo.h)
    else say(g, 'No picture preview', photo.x + photo.w / 2, photo.y + photo.h / 2, text(28), '#b2b2b2', photo.w - GAP, 'center')
  })
  const gear = t.items.length > 0
  framed(g, beside, () => (gear || !t.place ? setPlan(g, beside, now, units) : sitePlan(g, beside, site, plan, now.scene.camera)))
  y += photo.h + 30

  row(g, t.camera, M, y, columns(g, [t.camera], IN, t.camera.length > 9 ? 34 : t.camera.length > 8 ? 36 : 42))
  y += 96

  const names = 500
  const entries = [...t.people, ...t.items]
  // The same columns all the way down, so that each entry's figures stand under the last one's. With two people there is a reading for each, which takes one more.
  const shared = columns(g, entries.map((i) => i.cells), IN - names, t.people.length ? 30 : 34, true)
  const entry = (i: CardItem) => {
    rule(g, y)
    y += 24
    if (i.tag) disc(g, i.tag, i.color, M + 25, y + 32, 25, 32)
    else {
      g.beginPath()
      g.roundRect(M, y + 17, 50, 30, 5)
      g.fillStyle = i.color
      g.fill()
      g.strokeStyle = '#0006'
      g.lineWidth = 1.5
      g.stroke()
    }
    say(g, i.name, M + 72, y + 26, text(31, 600), INK, names - 90)
    const under = wrap(g, i.detail, M + 72, y + 36, 25, names - 90)
    row(g, i.cells, M + names, y - 4, shared)
    y = Math.max(y + 84, under + 14)
  }
  entries.forEach(entry)

  if (t.place) {
    rule(g, y)
    y += 26
    if (gear) {
      say(g, t.place.name, M, y + 34, text(38, 600), INK, IN)
      y += 44
    }
    y = wrap(g, t.place.when, M, y, 29, IN, INK, 500) + 14
    const map: Box = { x: M, y, w: 700, h: 460 }
    if (gear) framed(g, map, () => sitePlan(g, map, site, plan, now.scene.camera))
    const x = gear ? M + map.w + GAP : M
    const cols = gear ? 1 : 2
    const wide = (W - M - x) / cols
    const each = Math.ceil(t.place.facts.length / cols)
    const down = Array.from({ length: cols }, () => y)
    t.place.facts.forEach(([label, value], i) => {
      const col = Math.floor(i / each)
      const fx = x + col * wide
      say(g, label, fx, down[col] + 27, text(25), SOFT, 190)
      down[col] = wrap(g, value, fx + 200, down[col], 27, wide - 215, INK, 500) + 17
    })
    y = Math.max(gear ? y + map.h : 0, ...down) + 16
  }

  rule(g, y)
  y += 14
  const shaded = t.place && site && plan.sky !== 'overcast' && sunPosition(planMoment(plan), plan).altitude > 0
  y = wrap(g, `${gear ? 'Angles are seen from the camera. ' : ''}The picture and readings are calculated, so take a meter reading before you shoot.${shaded ? ` Dark ground on the map is in shade at that time. ${site.counts}` : ''}`, M, y, 21, IN - 190)
  say(g, 'Catchlight', W - M, y - 7, text(23, 600), SOFT, Infinity, 'right')
  y += 40

  const out = Object.assign(document.createElement('canvas'), { width: W, height: Math.round(y) })
  out.getContext('2d')!.drawImage(c, 0, 0)
  return out
}
