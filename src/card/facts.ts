/** Everything the shot card says, in words and figures. */

import { GELS, lightSpec, modifierFor } from '../engine/gear.ts'
import { headPoint, metered } from '../engine/meter.ts'
import { type OutdoorPlan, planMoment, sunKind } from '../engine/outdoors.ts'
import { formatAperture, formatIso, formatPower, formatShutter } from '../engine/photometry.ts'
import { isUp } from '../engine/scene.ts'
import { compass, formatClock, sunPosition } from '../engine/sun.ts'
import { DEG, len, sub, wrap180, yawOf } from '../engine/vec.ts'
import { type DayLine, SKY_NAMES, spells, sunSide } from '../location/spot.ts'
import type { Units } from '../state.ts'
import { type Now, patternOf, tagColor } from '../studio/reading.ts'
import { aside, formatLength } from '../ui/format.ts'

export type Cell = [label: string, value: string]

export interface CardItem {
  tag: string
  color: string
  name: string
  detail: string
  cells: Cell[]
}

export interface CardText {
  title: string
  summary: string
  camera: Cell[]
  items: CardItem[]
  place: { name: string; when: string; facts: Cell[] } | null
}

const BOARDS = { white: '#f4f4f0', silver: '#b3b8bd', gold: '#cfa049', black: '#111' }

const signed = (stops: number) => (Math.abs(stops) < 0.15 ? 'level with the exposure' : `${Math.abs(stops).toFixed(1)} stops ${stops > 0 ? 'over' : 'under'}`)

function summary(now: Now): string {
  const { scene, reading } = now
  const pattern = patternOf(now)
  const parts: string[] = []
  if (pattern) {
    const from = reading.key?.id === 'sun' ? ', from the sun' : ''
    const across = reading.ratio === null ? '' : reading.ratio < 0.15 ? ', even across the face' : `, ${reading.ratio.toFixed(1)} stops across the face`
    parts.push(`${pattern.name}${from}${across}.`)
  }
  if (reading.background) {
    const off = 2 * Math.log2(metered(reading.background, scene.camera) / scene.camera.aperture)
    parts.push(`Backdrop ${signed(off)}.`)
  }
  return parts.join(' ')
}

/** `mapped` says whether what stands round the spot is known, so that times in the sun can be given. */
export function cardText(now: Now, plan: OutdoorPlan, day: DayLine, mapped: boolean, units: Units): CardText {
  const { scene, reading, outdoors } = now
  const { camera: c, subject } = scene
  const head = headPoint(subject)
  const lens = yawOf(sub([c.x, 0, c.z], [subject.x, 0, subject.z]))
  const flash = scene.lights.some((l) => l.on && lightSpec(l.specId).kind === 'flash')

  const items: CardItem[] = []
  for (const l of scene.lights) {
    if (!l.on) continue
    const spec = lightSpec(l.specId)
    const mod = modifierFor(spec, l.modifierId)
    const r = reading.lights.find((x) => x.id === l.id)!
    const gel = l.gel === 'none' ? null : GELS.find((g) => g.id === l.gel)
    const detail = [
      `${mod.name}${mod.grid && l.grid ? ' with grid' : ''}`,
      l.turned && mod.shape === 'rect' && mod.w !== mod.h ? 'on its side' : '',
      gel?.name ?? '',
      spec.cctRange ? `${Math.round(l.cct ?? spec.cct)} K` : '',
      l.aim === 'free' ? `turned ${Math.round(l.yaw)}°, tilted ${Math.round(l.pitch)}°` : '',
    ].filter(Boolean).join(', ')
    items.push({
      tag: l.tag, color: tagColor(l.tag), name: spec.name, detail,
      cells: [
        ['Power', formatPower(l.power)], ['Meters alone', r.lux > 0 ? formatAperture(metered(r.lux, c)) : 'no hit'],
        ['To the face', formatLength(r.distance, units)], ['From the lens', aside(r.fromLens)], ['Height', formatLength(l.height, units)],
      ],
    })
  }
  for (const p of scene.panels.filter(isUp)) {
    const lux = reading.panels.find((x) => x.id === p.id)?.lux ?? 0
    items.push({
      tag: '', color: BOARDS[p.surface], name: p.name, detail: `Turned ${Math.round(p.yaw)}°, tilted ${Math.round(p.pitch)}°`,
      cells: [
        ['Power', ''], ['Bounces', p.surface === 'black' || lux < 0.01 ? '–' : formatAperture(metered(lux, c))],
        ['To the face', formatLength(len(sub([p.x, p.height, p.z], head)), units)],
        ['From the lens', aside(wrap180(Math.atan2(p.x - subject.x, p.z - subject.z) * DEG - lens))], ['Height', formatLength(p.height, units)],
      ],
    })
  }

  const camera: Cell[] = [
    ['Lens', `${Math.round(c.focal)} mm`], ['Aperture', formatAperture(c.aperture)], ['Shutter', formatShutter(c.shutter)], ['ISO', formatIso(c.iso)], ['White balance', `${Math.round(c.wb)} K`],
    ['Distance', formatLength(Math.hypot(c.x - subject.x, c.z - subject.z), units)], ['Height', formatLength(c.height, units)],
  ]
  if (items.length) camera.push(['Face meters', formatAperture(metered(reading.total, c))])
  if (c.nd) camera.splice(4, 0, ['ND filter', `${c.nd} stop${c.nd > 1 ? 's' : ''}`])
  if (flash && c.shutter < c.sync * 0.99) camera.splice(3, 0, ['Flash', 'HSS'])

  const where = outdoors && place(now, plan, day, mapped)
  if (outdoors && !items.length) {
    const from = outdoors.altitude > 0 && !outdoors.shaded && plan.sky !== 'overcast' ? `, ${sunSide(outdoors.azimuth, plan.heading)}` : ''
    return { title: plan.name, summary: `${outdoors.words.name}${from}. ${outdoors.words.detail}`, camera, items, place: where }
  }
  return { title: scene.name || 'Lighting set-up', summary: summary(now), camera, items, place: where }
}

function place({ outdoors }: Now, plan: OutdoorPlan, day: DayLine, mapped: boolean): NonNullable<CardText['place']> {
  const t = planMoment(plan)
  const sun = sunPosition(t, plan)
  const at = (ms: number) => formatClock(ms, plan.zone)
  const span = ([a, b]: [number, number]) => `${at(a)}–${at(b)}`
  const facts: Cell[] = [['Sun', sun.altitude > -0.27 ? `${Math.round(sun.altitude)}° up in the ${compass(sun.azimuth)}` : 'below the horizon'], ['Sky', SKY_NAMES[plan.sky]]]
  if (outdoors && outdoors.altitude > 0 && plan.sky !== 'overcast') facts.push(['On them', outdoors.shaded ? 'in shade' : `sun ${sunKind(outdoors.shade.sun) === 'thin' ? 'through trees, ' : ''}${sunSide(sun.azimuth, plan.heading)}`])
  facts.push(['Camera looks', `${compass(plan.heading)}, ${Math.round(plan.heading)}°`])
  if (mapped) facts.push(['Sun on the spot', spells(day.lit) || 'not that day'])
  if (mapped && day.thin.length) facts.push(['Through trees', spells(day.thin)])
  if (day.sun.golden.length) facts.push(['Golden hour', day.sun.golden.map(span).join(', ')])
  if (day.sun.sunset !== null) facts.push(['Sunset', at(day.sun.sunset)])
  facts.push(['Position', `${plan.lat.toFixed(5)}, ${plan.lon.toFixed(5)}`])
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: plan.zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(t)
  return { name: plan.name, when: `${date}, ${at(t)}`, facts }
}
