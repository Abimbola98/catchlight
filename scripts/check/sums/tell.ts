/** Puts into words what came of the screens, each thing said once. `layout.ts` finds it. */

import { type Miss, type Result, type View, type Width, MISSED, SCREENS, WIDTHS, called, changed, kinds } from './layout.ts'
import type { Engine, Verdict } from './report.ts'

/** A finding, and the view and browser whose picture shows it, or every view that passed. */
export interface Said { verdict: Verdict; says: string; view?: View; engine?: Engine; fine?: View[] }

export const BROWSER: Record<Engine, string> = { chrome: 'Chrome', safari: 'Safari’s engine' }
const MOST = 10, LONG = 40
const list = (words: string[]) => [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' and ')
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const capital = (words: string) => words[0].toUpperCase() + words.slice(1)
const quoted = (words: string) => (words.startsWith('“') ? words : `“${words}”`).replace(/“([^”]*)”/g, (whole, said: string) => (said.length > LONG ? `“${said.slice(0, LONG).trimEnd()}…”` : whole))

function grouped<T>(all: T[], by: (one: T) => string): T[][] {
  const groups = new Map<string, T[]>()
  for (const one of all) groups.set(by(one), [...(groups.get(by(one)) ?? []), one])
  return [...groups.values()]
}

/** The browser, where the other one could look at the same views and has nothing of the kind to say. */
function only(found: Result[], results: Result[]): string {
  const views = new Set(found.map(({ view }) => called(view))), engines = new Set(found.map(({ engine }) => engine))
  const looked = results.filter((result) => views.has(called(result.view)) && (!result.miss || result.miss.kind === 'new'))
  return looked.some(({ engine }) => !engines.has(engine)) ? `In ${BROWSER[[...engines][0]]} only: ` : ''
}

/** One finding for all of these: what it says of the first, and how many more views there are. */
function finding(verdict: Verdict, says: string, found: Result[], results: Result[]): Said {
  const [{ view, engine }] = found, more = new Set(found.map((r) => called(r.view))).size - 1
  return { verdict, says: `${only(found, results)}${says.replace(/\.$/, '')}${more ? `. The same in ${many(more, 'more view')}` : ''}`, view, engine }
}

// What a photographer would call it, by the class that a developer finds it with
const PLACES: Record<string, string> = {
  top: 'something in the top bar', 'top-end': 'something in the top bar', 'setup-name': 'the name of the set',
  gear: 'something in the gear list', 'gear-add': 'a button over the gear list', 'gear-name': 'the name in the gear list', 'gear-read': 'the reading in the gear list', letter: 'the letter of a light',
  add: 'something in the list of lights', 'add-list': 'something in the list of lights', 'add-row': 'a light in the list of lights', count: 'how many of a light they own', custom: 'something in the form for a light', menu: 'something in the list of reflectors and flags',
  inspector: 'something in the settings', 'insp-head': 'the heading of the settings', 'insp-foot': 'a button under the settings', verdict: 'what it does, in the settings', does: 'what it changes, in the settings', facts: 'a fact in the settings',
  field: 'a setting', fields: 'something in the settings', aim: 'something in the settings', jobs: 'something in the settings', toggle: 'a switch', seg: 'one of a row of buttons', 'ring-top': 'the reading of a dial',
  meter: 'a reading under the picture', caption: 'the words under the picture', 'photo-bar': 'something in the bar under the picture', 'photo-wait': 'the words in place of the picture', 'stage-bar': 'something in the bar under the plan',
  item: 'a label on the plan', tag: 'a label on the plan', note: 'a label on the plan', 'iso-label': 'a label on the plan', scalebar: 'the scale of the plan',
  'day-hours': 'an hour in the strip of the day', 'day-sun': 'the sun beside the strip of the day', 'day-counts': 'what the shade counts', counted: 'what the shade counts', place: 'the name of the place',
  'city-marks': 'a mark in the 3D place', 'city-tools': 'a button in the 3D place', 'city-credit': 'the credits in the 3D place', card: 'something in the shot card',
}
const VAGUE = 'something'
const named = (path: string) => path.split('>').map((tag) => PLACES[tag.split('.')[1]]).findLast(Boolean) ?? VAGUE
/** What counts as one place. */
const sorts = (path: string) => (named(path).startsWith(VAGUE) ? path.split('>').slice(-2).join('>') : named(path))

const WRONG: Record<string, string> = { 'off the window': 'runs off the window', cut: 'is cut off', 'hidden altogether': 'can’t be seen at all', 'over each other': 'lies over other words' }
const WIDER = 'wider than the window'
interface Fault { result: Result; kind: string; path: string; words: string }

/** Which of two that lie over each other a fault is put down to: the one with more such faults, as it is likely the one that moved. */
function blamed(faults: Fault[]): (fault: Fault) => string {
  const pairs = new Set(faults.filter(({ kind }) => kind === 'over each other').map(({ path }) => path.split(' / ').map(sorts).join(' / ')))
  const count = (path: string) => [...pairs].filter((pair) => pair.split(' / ').includes(sorts(path))).length
  return ({ path }) => path.split(' / ').reduce((a, b) => (count(b) > count(a) ? b : a))
}

function faults(results: Result[]): Said[] {
  const all = results.flatMap((result) => result.changes.wrong.map((fault): Fault => {
    const [kind, path] = fault.split(' | ')
    return { result, kind, path, words: fault.slice(kind.length + path.length + 6) } // words may hold that mark themselves
  }))
  const blame = blamed(all)
  return grouped(all, (fault) => `${fault.kind} | ${sorts(blame(fault))}`).map((group) => {
    const [{ result, kind, path, words }] = group, where = `in ${called(result.view)}`, others = new Set(group.map((fault) => fault.words)).size - 1
    const what = kind === WIDER ? `The page is ${WIDER} ${where}` : `${capital(named(blame(group[0])))} ${WRONG[kind]} ${where}: ${quoted(words)}${others ? `, and ${others} more like it` : ''} (${path})`
    return finding('fault', what, group.map((fault) => fault.result), results)
  })
}

const reason = ({ kind, words }: Miss) => `${MISSED[kind]}${words ? `: ${words}` : ''}`

function misses(results: Result[]): Said[] {
  const all = results.flatMap((result): { result: Result; miss: Miss }[] => [
    ...(result.miss ? [{ result, miss: result.miss }] : []),
    ...(result.outgrown ? [{ result, miss: { verdict: 'not checked' as const, kind: 'outgrown' as const, words: '' } }] : []),
  ])
  // These two have one cause, whichever screens it keeps from being looked at
  const shared = ['map', 'untried']
  return grouped(all, ({ result, miss }) => (shared.includes(miss.kind) ? miss.kind : `${miss.kind} | ${result.view.of}`)).map((group) => {
    const [{ result, miss }] = group
    return finding(miss.verdict, `${called(result.view)}, ${reason(miss)}`, group.map((one) => one.result), results)
  })
}

const CHANGES = { gone: 'Gone', added: 'New', reworded: 'Other words', resized: 'Another size' }
const KINDS = Object.keys(CHANGES) as (keyof typeof CHANGES)[]
interface Change { kind: typeof KINDS[number]; line: string; engine: Engine }
interface News { id: string; same: Change[] } // same: from each browser that saw it. None, where nothing but places or pictures changed.

/** What changed, but for what is told as a fault. */
function changesIn({ changes, engine }: Result): Change[] {
  const told = new Set(changes.wrong.map((fault) => fault.slice(fault.indexOf(' | ') + 3)))
  return KINDS.flatMap((kind) => changes[kind].filter((change) => !told.has(change)).map((change) => ({ kind, line: change, engine })))
}
const remains = (result: Result) => changesIn(result).length > 0 || result.changes.shifted > 0 || (!result.alike && !result.changes.wrong.length)

/**
 * A part that only moved, or a picture that differs, says little about which it was. So that is news once for each kind of screen.
 * Another size is news once for each place, whichever words stand there.
 */
function news(odd: Result[]): News[] {
  const id = ({ kind, line: change }: Change) => `${kind} | ${kind === 'resized' ? change.slice(0, change.indexOf(' | ')) : change}`
  const lines = grouped(odd.flatMap(changesIn), (change) => `${change.kind} | ${change.line}`).map((same) => ({ id: id(same[0]), same }))
  return lines.length ? lines : [{ id: `${odd.some(({ changes }) => changes.shifted) ? 'moved' : 'drawn'} | ${odd[0].view.of}`, same: [] }]
}

const THINGS: Record<string, string> = { svg: 'an icon or a drawing', canvas: 'a drawing', img: 'a picture', input: 'a box or a slider', select: 'a list to choose from', button: 'a button' }
function thing({ kind, line: change }: Change): string {
  if (kind === 'reworded') return change.split(' → ').map(quoted).join(' is now ')
  const at = change.indexOf(' | '), path = change.slice(0, at), words = change.slice(at + 3)
  return words ? quoted(words) : `${THINGS[path.split('>').at(-1)!.split('.')[0]] ?? 'something without words'} (${path})`
}

function inWords(odd: Result[], fresh: News[]): string {
  const view = called(odd[0].view), moved = Math.max(...odd.map(({ changes }) => changes.shifted))
  const lines = fresh.filter(({ same }) => same.length)
  if (!lines.length && !moved) return `${view}, looks different, though nothing in it moved`
  const mark = (same: Change[]) => (same.length < odd.length ? ` (in ${BROWSER[same[0].engine]} only)` : '')
  const said = grouped(lines.slice(0, MOST), ({ same }) => same[0].kind).map((these) => `${CHANGES[these[0].same[0].kind]}: ${these.map(({ same }) => thing(same[0]) + mark(same)).join(', ')}`)
  if (lines.length > MOST) said.push(`${said.pop()}, and ${lines.length - MOST} more`)
  if (moved) said.push(`Moved: ${many(moved, 'part')}`)
  return `${view}, has changed${odd.every(({ taller }) => taller) ? ' in a taller window' : ''}. ${said.join('. ')}`
}

/** One finding for each view with something in it that no view before it had. Those with nothing new are counted. */
function looks(results: Result[]): Said[] {
  const all: { says: string; found: Result[] }[] = [], first = new Map<string, typeof all[number]>()
  for (const both of grouped(results, ({ view }) => called(view))) {
    const odd = both.filter(remains)
    if (!odd.length) continue
    const has = news(odd), fresh = has.filter(({ id }) => !first.has(id))
    if (fresh.length) {
      const look = { says: inWords(odd, fresh), found: odd }
      all.push(look)
      fresh.forEach(({ id }) => first.set(id, look))
    } else first.get(has[0].id)!.found.push(...odd)
  }
  return all.map(({ says, found }) => finding('look', says, found, results))
}

/** Which of all the views these are, by the kind of screen and the width. */
function covered(fine: View[], all: View[]): string {
  const said = kinds.flatMap((of) => {
    const count = (views: View[], width: Width) => views.filter((view) => view.of === of && view.width === width).length
    const some = WIDTHS.map((width) => ({ width, n: count(fine, width), most: count(all, width) })).filter(({ n }) => n)
    const whole = some.filter(({ n, most }) => n === most).map(({ width }) => width), part = some.filter(({ n, most }) => n < most)
    const where = [...part.map(({ width, n, most }) => `in ${n} of ${most} views at ${width} width`), ...(whole.length ? [`${part.length ? 'all ' : ''}at ${list(whole)} width`] : [])]
    return where.length ? [{ screen: SCREENS[of], where: list(where) }] : []
  })
  return grouped(said, ({ where }) => where).map((same) => `${list(same.map(({ screen }) => screen))} ${same[0].where}`).join('; ')
}

function passed(results: Result[], all: View[]): Said[] {
  const engines = [...new Set(results.map(({ engine }) => engine))]
  const fine = all.filter((view) => {
    const looked = results.filter((result) => called(result.view) === called(view))
    return looked.length === engines.length && looked.every(({ miss, outgrown, alike, changes }) => !miss && !outgrown && alike && !changed(changes))
  })
  if (!fine.length) return []
  return [{ verdict: 'passed', says: `${capital(covered(fine, all))}, in ${list(engines.map((engine) => BROWSER[engine]))}. Nothing there is gone, new, reworded, resized, moved or drawn differently, and no words are newly cut off, out of sight or over others. The photo is left out here, and has a check of its own`, fine }]
}

/** What came of `all` the views, each thing said once. */
export const tell = (results: Result[], all: View[]): Said[] => [...faults(results), ...misses(results), ...looks(results), ...passed(results, all)]

/** Every change in every view, for whoever has to mend one. */
export function inFull(results: Result[]): string {
  const text = ({ changes, alike, miss, outgrown }: Result) => [
    ...(miss ? [`${miss.verdict}: ${reason(miss)}`] : []),
    ...changes.wrong.map((fault) => `fault: ${fault}`),
    ...KINDS.flatMap((kind) => changes[kind].map((change) => `${CHANGES[kind].toLowerCase()}: ${change}`)),
    ...(changes.shifted ? [`moved: ${changes.shifted}`] : []),
    ...(alike ? [] : ['the pictures differ']),
    ...(outgrown ? [MISSED.outgrown] : []),
  ].map((words) => `  ${words}\n`).join('')
  return grouped(results.filter(text), (result) => called(result.view) + text(result)).map((same) => `${called(same[0].view)}: ${same.map(({ engine }) => BROWSER[engine]).join(', ')}\n${text(same[0])}`).join('')
}
