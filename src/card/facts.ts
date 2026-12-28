/** Everything the shot card says, in words and figures. */

import { GELS, lightSpec, modifierFor } from '../engine/gear.ts'
import { type FaceReading, faces, leads, metered } from '../engine/meter.ts'
import { depthOfField, focusDistanceOf } from '../engine/optics.ts'
import { NAMES, WHO, aimPoint, boardAim, isUp, middle, people, standpoint } from '../engine/scene.ts'
import { type OutdoorPlan, type Outdoors, SHADE_AT, planMoment, sunKind } from '../engine/outdoors.ts'
import { formatAperture, formatIso, formatPower, formatShutter } from '../engine/photometry.ts'
import { compass, formatClock, sunPosition } from '../engine/sun.ts'
import { DEG, len, sub, wrap180, yawOf } from '../engine/vec.ts'
import { type DayLine, SKY_NAMES, spells, sunSide } from '../location/spot.ts'
import type { Units } from '../state.ts'
import { type Now, evenness, patternOf, readLight, tagColor } from '../studio/reading.ts'
import { aside, formatLength, formatSharpCompact, overUnder } from '../ui/format.ts'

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
  /** each of two people. One person needs no row of their own. */
  people: CardItem[]
  items: CardItem[]
  place: { name: string; when: string; facts: Cell[] } | null
}

const BOARDS = { white: '#f4f4f0', silver: '#b3b8bd', gold: '#cfa049', black: '#111' }

const signed = (stops: number) => (Math.abs(stops) < 0.15 ? 'level with the exposure' : `${Math.abs(stops).toFixed(1)} stops ${stops > 0 ? 'over' : 'under'}`)

function pattern(f: FaceReading, outdoors: Outdoors | null): string {
  const p = patternOf(f, outdoors)
  if (!p) return ''
  const from = f.key?.id === 'sun' ? ', from the sun' : ''
  const across = f.ratio === null ? '' : f.ratio < 0.15 ? ', even across the face' : `, ${f.ratio.toFixed(1)} stops across the face`
  return `${p.name}${from}${across}`
}

function summary({ scene, reading, outdoors }: Now): string {
  const parts: string[] = []
  const name = pattern(reading, outdoors)
  if (reading.second) parts.push(`${evenness(reading)}.`)
  else if (name) parts.push(`${name}.`)
  if (reading.background) {
    const off = 2 * Math.log2(metered(reading.background, scene.camera) / scene.camera.aperture)
    parts.push(`Backdrop ${signed(off)}.`)
  }
  return parts.join(' ')
}

/** `mapped` says whether what stands round the spot is known, so that times in the sun can be given. */
export function cardText(now: Now, plan: OutdoorPlan, day: DayLine, mapped: boolean, units: Units): CardText {
  const { scene, reading, outdoors } = now
  const { camera: c, second } = scene
  const mid = middle(scene)
  /** One reading for one person, or one for each of two. */
  const at = (label: string, each: number[], say: (lux: number) => string): Cell[] => (second ? each.map((lux, i) => [`On ${NAMES[WHO[i]]}`, say(lux)]) : [[label, say(each[0])]])
  const flash = scene.lights.some((l) => l.on && lightSpec(l.specId).kind === 'flash')

  const items: CardItem[] = []
  for (const [i, l] of scene.lights.entries()) {
    if (!l.on) continue
    const spec = lightSpec(l.specId)
    const mod = modifierFor(spec, l.modifierId)
    const r = readLight(now, i)
    const whom = l.aim === 'both' ? 'the middle' : NAMES[leads(reading, l)]
    const gel = l.gel === 'none' ? null : GELS.find((g) => g.id === l.gel)
    const detail = [
      `${mod.name}${mod.grid && l.grid ? ' with grid' : ''}`,
      l.turned && mod.shape === 'rect' && mod.w !== mod.h ? 'on its side' : '',
      gel?.name ?? '',
      spec.cctRange ? `${Math.round(l.cct ?? spec.cct)} K` : '',
      l.aim === 'free' ? `turned ${Math.round(l.yaw)}°, tilted ${Math.round(l.pitch)}°` : second ? `pointed ${l.aim === 'both' ? 'between them' : `at ${whom}`}` : '',
    ].filter(Boolean).join(', ')
    items.push({
      tag: l.tag, color: tagColor(l.tag), name: spec.name, detail,
      cells: [
        ['Power', formatPower(l.power)], ...at('Meters alone', faces(reading).map((f) => f.lights[i].lux), (lux) => (lux > 0 ? formatAperture(metered(lux, c)) : 'no hit')),
        [second ? `To ${whom}` : 'To the face', formatLength(r.distance, units)], ['From the lens', aside(r.fromLens)], ['Height', formatLength(l.height, units)],
      ],
    })
  }
  for (const p of scene.panels.filter(isUp)) {
    const aim = boardAim(p, scene)
    const from = standpoint(aim, scene)
    const whom = aim === 'subject' || aim === 'second' ? NAMES[aim] : 'the middle'
    items.push({
      tag: '', color: BOARDS[p.surface], name: p.name,
      detail: `Turned ${Math.round(p.yaw)}°, tilted ${Math.round(p.pitch)}°${second && aim !== 'free' ? `, throws light ${aim === 'both' ? 'on both' : `on ${whom}`}` : ''}`,
      cells: [
        ['Power', ''],
        ...at('Bounces', faces(reading).map((f) => f.panels.find((x) => x.id === p.id)?.lux ?? 0), (lux) => (p.surface === 'black' || lux < 0.01 ? '–' : formatAperture(metered(lux, c)))),
        [second ? `To ${whom}` : 'To the face', formatLength(len(sub([p.x, p.height, p.z], aimPoint(aim === 'free' ? 'both' : aim, scene)!)), units)],
        ['From the lens', aside(wrap180(Math.atan2(p.x - from.x, p.z - from.z) * DEG - yawOf(sub([c.x, 0, c.z], [from.x, 0, from.z]))))], ['Height', formatLength(p.height, units)],
      ],
    })
  }

  const dof = depthOfField(c, focusDistanceOf(scene))
  const camera: Cell[] = [
    ['Lens', `${Math.round(c.focal)} mm`], ['Aperture', formatAperture(c.aperture)], ['Shutter', formatShutter(c.shutter)], ['ISO', formatIso(c.iso)], ['White balance', `${Math.round(c.wb)} K`],
    ['Distance', formatLength(Math.hypot(c.x - mid.x, c.z - mid.z), units)], ['Height', formatLength(c.height, units)],
  ]
  if (c.focus === 'manual') camera.push(['Focus', formatLength(dof.focus, units)])
  else if (c.focus === 'second' && second) camera.push(['Focus', NAMES.second])
  else if (c.focus === 'both' && second) camera.push(['Focus', 'Between'])
  camera.push(['Sharp', formatSharpCompact(dof.near, dof.far, units)])
  const cast = people(scene)
  const each: CardItem[] = !second ? [] : cast.map((s, i) => {
    const f = faces(reading)[i]
    const other = cast[1 - i]
    return {
      tag: `${i + 1}`, color: '#dcdcd7', name: NAMES[WHO[i]],
      detail: [pattern(f, outdoors), Math.round(s.yaw) ? `turned ${aside(s.yaw)}` : '', Math.round(s.headYaw) ? `head ${aside(s.headYaw)}` : ''].filter(Boolean).join(', '),
      // In the same columns as the lights
      cells: [
        ['Face meters', f.total > 0 ? formatAperture(metered(f.total, c)) : 'no light'], [`Against ${formatAperture(c.aperture)}`, f.total > 0 ? overUnder(2 * Math.log2(metered(f.total, c) / c.aperture)).replace(/ stops?/, '') : ''], ['', ''],
        [`To ${NAMES[WHO[1 - i]]}`, formatLength(Math.hypot(s.x - other.x, s.z - other.z), units)], ['To the lens', formatLength(Math.hypot(c.x - s.x, c.z - s.z), units)], ['Height', formatLength(s.tall, units)],
      ],
    }
  })
  if (items.length && !second) camera.push(['Face meters', formatAperture(metered(reading.total, c))])
  if (c.nd) camera.splice(4, 0, ['ND filter', `${c.nd} stop${c.nd > 1 ? 's' : ''}`])
  if (flash && c.shutter < c.sync * 0.99) camera.splice(3, 0, ['Flash', 'HSS'])

  const where = outdoors && place(now, plan, day, mapped)
  if (outdoors && !items.length) {
    const from = outdoors.altitude > 0 && !outdoors.shaded && plan.sky !== 'overcast' ? `, ${sunSide(outdoors.azimuth, plan.heading)}` : ''
    return { title: plan.name, summary: `${outdoors.words.name}${from}. ${outdoors.words.detail}${second ? ` ${evenness(reading)}.` : ''}`, camera, people: each, items, place: where }
  }
  return { title: scene.name || 'Lighting set-up', summary: summary(now), camera, people: each, items, place: where }
}

function place({ outdoors, reading }: Now, plan: OutdoorPlan, day: DayLine, mapped: boolean): NonNullable<CardText['place']> {
  const t = planMoment(plan)
  const sun = sunPosition(t, plan)
  const at = (ms: number) => formatClock(ms, plan.zone)
  const span = ([a, b]: [number, number]) => `${at(a)}–${at(b)}`
  const facts: Cell[] = [['Sun', sun.altitude > -0.27 ? `${Math.round(sun.altitude)}° up in the ${compass(sun.azimuth)}` : 'below the horizon'], ['Sky', SKY_NAMES[plan.sky]]]
  if (outdoors && outdoors.altitude > 0 && plan.sky !== 'overcast') {
    const { shade } = outdoors
    const lit = `sun ${sunKind(shade.sun) === 'thin' ? 'through trees, ' : ''}${sunSide(sun.azimuth, plan.heading)}`
    const each = faces(reading).map((f) => (shade.sun * f.sunClear < SHADE_AT ? 'in shade' : lit))
    // One of two people can stand in the shadow of the other
    if (each.every((v) => v === each[0])) facts.push(['On them', each[0]])
    else each.forEach((v, i) => facts.push([`On ${NAMES[WHO[i]]}`, v]))
  }
  facts.push(['Camera looks', `${compass(plan.heading)}, ${Math.round(plan.heading)}°`])
  if (mapped) facts.push(['Sun on the spot', spells(day.lit) || 'not that day'])
  if (mapped && day.thin.length) facts.push(['Through trees', spells(day.thin)])
  if (day.sun.golden.length) facts.push(['Golden hour', day.sun.golden.map(span).join(', ')])
  if (day.sun.sunset !== null) facts.push(['Sunset', at(day.sun.sunset)])
  facts.push(['Position', `${plan.lat.toFixed(5)}, ${plan.lon.toFixed(5)}`])
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: plan.zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(t)
  return { name: plan.name, when: `${date}, ${at(t)}`, facts }
}
