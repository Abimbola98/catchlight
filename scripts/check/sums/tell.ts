/** Puts into words what came of the screens, each thing said once. `layout.ts` finds it. */

import { type Miss, type Result, type Side, type View, type Width, SCREENS, WIDTHS, apart, called, changed, kinds, placed, whole } from './layout.ts'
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

/** Whether the new version was looked at, even if there was nothing to compare it with. */
const shown = ({ miss }: Result) => !miss || ['new', 'old'].includes(miss.kind) || (miss.by === 'before' && ['busy', 'restless', 'unsteady'].includes(miss.kind))

/** The browser, where the other one could look at the same views and has nothing of the kind to say. */
function only(found: Result[], results: Result[]): string {
  const views = new Set(found.map(({ view }) => called(view))), engines = new Set(found.map(({ engine }) => engine))
  const looked = results.filter((result) => views.has(called(result.view)) && shown(result))
  return looked.some(({ engine }) => !engines.has(engine)) ? `In ${BROWSER[[...engines][0]]} only: ` : ''
}

/** One finding for all of these: what it says of the first, and how many more views there are. */
function finding(verdict: Verdict, says: string, found: Result[], results: Result[]): Said {
  const [{ view, engine }] = found, more = new Set(found.map((r) => called(r.view))).size - 1
  return { verdict, says: `${only(found, results)}${says.replace(/\.$/, '')}${more ? `. The same in ${many(more, 'more view')}` : ''}`, view, engine }
}

// What a photographer would call it, by the class that a developer finds it with. "Something" stands for whatever is there.
const PLACES: Record<string, string> = {
  top: 'something in the top bar', 'top-end': 'something in the top bar', 'setup-name': 'the name of the set', setups: 'something in the Set-ups menu', setup: 'a set in the Set-ups menu',
  gear: 'something in the gear list', 'gear-list': 'something in the gear list', 'gear-row': 'something in the gear list', 'gear-add': 'a button over the gear list', 'gear-name': 'the name in the gear list', 'gear-read': 'the reading in the gear list', letter: 'the letter of a light',
  add: 'something in the list of lights', 'add-list': 'something in the list of lights', 'add-row': 'a light in the list of lights', count: 'how many of a light they own', custom: 'something in the form for a light', menu: 'something in the list of reflectors and flags',
  inspector: 'something in the settings', 'insp-head': 'the heading of the settings', 'insp-foot': 'a button under the settings', verdict: 'what it does, in the settings', does: 'what it changes, in the settings', facts: 'a fact in the settings',
  field: 'a setting', fields: 'something in the settings', aim: 'something in the settings', jobs: 'something in the settings', toggle: 'a switch', seg: 'one of a row of buttons', 'ring-top': 'the reading of a dial', 'ring-band': 'something on a dial',
  meter: 'a reading under the picture', caption: 'the words under the picture', 'photo-bar': 'something in the bar under the picture', 'photo-wait': 'the words in place of the picture', 'stage-bar': 'something in the bar under the plan',
  plan: 'something on the plan', item: 'a label on the plan', tag: 'a label on the plan', note: 'a label on the plan', 'iso-label': 'a label on the plan', scalebar: 'the scale of the plan',
  date: 'something beside the date', 'day-now': 'something beside the time of day', 'day-band': 'something in the strip of the day', 'day-hours': 'an hour in the strip of the day', 'day-sun': 'the sun beside the strip of the day', 'day-counts': 'what the shade counts', counted: 'what the shade counts', place: 'the name of the place',
  map: 'something on the map', 'maplibregl-ctrl': 'something on the map', city: 'something in the 3D place', 'city-marks': 'a mark in the 3D place', 'city-tools': 'a button in the 3D place', 'city-credit': 'the credits in the 3D place', card: 'something in the shot card', 'card-sheet': 'something in the shot card',
  'event-time': 'a time on the map', 'dial-point': 'a compass letter on the map',
}
const VAGUE = 'something'
const classes = (path: string) => path.split('>').map((tag) => tag.split('.')[1])
const named = (path: string) => classes(path).map((name) => PLACES[name]).findLast(Boolean) ?? VAGUE
/** What counts as one place. */
const sorts = (path: string) => (named(path).startsWith(VAGUE) ? path.split('>').slice(-2).join('>') : named(path))

const WRONG: Record<string, string> = { 'off the window': 'runs off the window', cut: 'is cut off', 'hidden altogether': 'can’t be seen at all', 'over each other': 'lies over other words' }
// These have one cause, whatever it is that suffers from it
const WHOLE: Record<string, (where: string) => string> = {
  'wider than the window': (where) => `The page is wider than the window in ${where}`,
  'out of reach': (where) => `Some words are out of reach in ${where}, as nothing scrolls to them`,
}
type Fault = ReturnType<typeof apart> & { result: Result }

/** Which of two that lie over each other a fault is put down to: the one with more such faults, as it is likely the one that moved. */
function blamed(faults: Fault[]): (fault: Fault) => string {
  const pairs = new Set(faults.filter(({ paths }) => paths.length > 1).map(({ paths }) => paths.map(sorts).join(' / ')))
  const count = (path: string) => [...pairs].filter((pair) => pair.split(' / ').includes(sorts(path))).length
  return ({ paths }) => paths.reduce((a, b) => (count(b) > count(a) ? b : a))
}

/** What is wrong, and wasn't before. Where there was nothing to compare, it may have been, so that is only pointed to, as a mark that the scene puts in place is. */
function faults(results: Result[]): Said[] {
  const all = results.flatMap((result) => result.changes.wrong.map((line): Fault => ({ result, ...apart(line) })))
  const blame = blamed(all)
  return grouped(all, (fault) => (WHOLE[fault.kind] ? fault.kind : `${fault.kind} | ${sorts(blame(fault))} | ${placed(fault)}`)).map((group) => {
    // Those that could be compared speak for the others
    const sure = group.filter(({ result }) => !result.miss), told = [...sure, ...group.filter(({ result }) => result.miss)]
    const [first] = told, { kind, words } = first, where = called(first.result.view), others = new Set(group.map((fault) => fault.words)).size - 1
    const what = WHOLE[kind]?.(where) ?? `${capital(named(blame(first)))} ${WRONG[kind]} in ${where}`
    const why = !sure.length ? '. There was nothing to compare that with' : placed(first) ? '. It stands where the view puts it, so it may only have moved' : ''
    const says = `${what}${words && `: ${quoted(words)}`}${others ? `, and ${others} more like it` : ''}${why}`
    return finding(sure.length && !placed(first) ? 'fault' : 'look', says, told.map(({ result }) => result), results)
  })
}

const version = (side?: Side) => (side ? ` in the ${side === 'before' ? 'old' : 'new'} version` : '')

const SERVICES: Record<string, string> = { 'tiles.openfreemap.org': 'OpenFreeMap (the map)', 'tiles.mapterhorn.com': 'Mapterhorn (the hills)', 'postpass.geofabrik.de': 'Postpass (single trees)' }
const services = (addresses: string) => [...new Set(whole(addresses).map((address) => address.split('/')[2]))].map((host) => SERVICES[host] ?? host ?? 'a map service')

const REST = 'Its words were, and where everything stands'
/** Why a view couldn't be compared, or only in part. `where` is the version that is the reason, if it is only one. */
const WHY: Record<Miss['kind'], (where: string, words: string, answered?: boolean) => string> = {
  shut: () => 'doesn’t open any more',
  'shut both': () => 'doesn’t open, and didn’t before this job either',
  'shut new': () => 'is new, and doesn’t open',
  'shut now': () => 'doesn’t open, and there was no telling whether it did before',
  endless: () => 'never finishes any more',
  gone: () => 'isn’t there any more',
  new: () => 'is new, so there was nothing to compare it with',
  old: () => 'couldn’t be compared, as only the new version opens it',
  untried: (where) => `wasn’t tried, as one before it couldn’t be looked at${where}`,
  lost: (where) => (where ? `couldn’t be opened. The gear list can’t be gone through${where}, as the name that its parts are found by has gone, though their words are still there` : 'couldn’t be found'),
  busy: (where) => `hadn’t finished${where} when time was up, so it wasn’t looked at`,
  restless: (where) => `never came to rest${where}, so it wasn’t looked at`,
  unsteady: (where) => `couldn’t be looked at in the same way twice${where}`,
  map: (where, words, answered) => `wasn’t checked, because ${list(services(words))} gave no answer${where}. ${answered ? 'The old one had its answers, so this job may have changed what it asks for. If not, trying' : 'Trying'} again may be enough`,
  outgrown: () => `is taller than its picture, so how its end looks wasn’t compared. ${REST}`,
  unread: () => `has a picture that couldn’t be read, so how it looks wasn’t compared. ${REST}`,
}
const reason = ({ kind, words, by, answered }: Miss) => WHY[kind](version(by), words, answered)
/** The same with the words it goes by, for whoever has to mend it. */
const inWhole = (miss: Miss) => `${reason(miss)}${miss.words && `: ${miss.words}`}`
const inShort = (miss: Miss) => (['map', 'unread'].includes(miss.kind) ? reason(miss) : inWhole(miss))
/** What couldn't be compared of a view that was. */
const lacking = ({ outgrown, unread }: Result): Miss[] => [
  ...(outgrown ? [{ verdict: 'not checked' as const, kind: 'outgrown' as const, words: '' }] : []),
  ...(unread === undefined ? [] : [{ verdict: 'not checked' as const, kind: 'unread' as const, words: unread }]),
]

function misses(results: Result[]): Said[] {
  const all = results.flatMap((result) => [...(result.miss ? [result.miss] : []), ...lacking(result)].map((miss) => ({ result, miss })))
  /** What makes it another finding: which thing is gone or new, or the kind of screen. These two have one cause, whichever screens it keeps from being looked at. */
  const about = ({ kind, words }: Miss, { of, name }: View) => (['gone', 'new', 'shut new'].includes(kind) ? name : kind === 'map' ? services(words).join() : kind === 'untried' ? '' : of)
  return grouped(all, ({ result, miss }) => [miss.kind, miss.by, miss.answered, about(miss, result.view)].join(' | ')).map((group) => {
    const [{ result, miss }] = group
    return finding(miss.verdict, `${called(result.view)}, ${inShort(miss)}`, group.map((one) => one.result), results)
  })
}

/** Where the new version needed another try, and the old one didn't. The others are in `screens.txt`. */
function again(results: Result[]): Said[] {
  const odd = results.filter((result) => result.again?.after && !result.again.before && (shown(result) || ['endless', 'busy', 'restless', 'unsteady'].includes(result.miss!.kind)))
  return grouped(odd, (result) => `${result.view.of} | ${result.again!.after}`).map((found) => finding('look', `${called(found[0].view)}, opened only at the second try. At first: ${found[0].again!.after}`, found, results))
}

const CHANGES = { gone: 'Gone', added: 'New', reworded: 'Other words', resized: 'Another size', drawn: 'Drawn differently' }
const KINDS = Object.keys(CHANGES) as (keyof typeof CHANGES)[]
interface Change { kind: typeof KINDS[number]; line: string; engine: Engine }
interface News { id: string; same: Change[] } // same: from each browser that saw it. None, where nothing but places or the whole picture changed.
const lines = ({ changes, drawn = [] }: Result, kind: typeof KINDS[number]) => (kind === 'drawn' ? drawn : changes[kind])

/** What changed, but for what is told as a fault. */
function changesIn(result: Result): Change[] {
  const told = new Set(result.changes.wrong.map((fault) => fault.slice(fault.indexOf(' | ') + 3)))
  return KINDS.flatMap((kind) => lines(result, kind).filter((line) => !told.has(line)).map((line) => ({ kind, line, engine: result.engine })))
}
const remains = (result: Result) => changesIn(result).length > 0 || result.changes.shifted > 0 || (!result.alike && !result.changes.wrong.length)

// The big drawings are known by name
const DRAWINGS: Record<string, string> = { plan: 'the plan', 'maplibregl-canvas': 'the map', pinpoint: 'the map', city: 'the 3D place', 'card-sheet': 'the picture on the card' }
const drawing = (path: string) => classes(path).slice(-2).map((name) => DRAWINGS[name]).findLast(Boolean)
const THINGS: Record<string, string> = { swatch: 'a patch of colour', caret: 'the arrow on a button', svg: 'an icon or a drawing', canvas: 'a drawing', img: 'a picture', input: 'a box or a slider', select: 'a list to choose from', button: 'a button', i: 'a mark' }

/**
 * A part that only moved, or a picture that differs, says little about which it was. So that is news once for each kind of screen.
 * Another size is news once for each place, whichever words stand there, and so is another drawing.
 */
function news(odd: Result[]): News[] {
  const id = ({ kind, line }: Change) => `${kind} | ${kind === 'resized' ? line.slice(0, line.indexOf(' | ')) : kind === 'drawn' ? drawing(line) ?? line : line}`
  // The plan is two drawings, one over the other
  const all = grouped(odd.flatMap(changesIn), (change) => (change.kind === 'drawn' ? id(change) : `${change.kind} | ${change.line}`)).map((same) => ({ id: id(same[0]), same }))
  return all.length ? all : [{ id: `${odd.some(({ changes }) => changes.shifted) ? 'moved' : 'looks'} | ${odd[0].view.of}`, same: [] }]
}

function thing({ kind, line }: Change): string {
  if (kind === 'reworded') return line.split(' → ').map(quoted).join(' is now ')
  const [path] = line.split(' | '), words = line.slice(path.length + 3)
  if (words) return quoted(words)
  const [tag, name] = path.split('>').at(-1)!.split('.'), what = THINGS[name] ?? THINGS[tag] ?? 'something without words', place = named(path)
  return drawing(path) ?? `${what}${place.startsWith(VAGUE) ? place.slice(VAGUE.length) : ` by ${place}`}`
}

/** How many parts moved in all the views that this is told for. */
function moves(found: Result[]): string {
  const each = grouped(found, ({ view }) => called(view)).map((same) => Math.max(...same.map(({ changes }) => changes.shifted)))
  const [least, most] = [Math.min(...each), Math.max(...each)]
  return !most ? '' : least === most ? many(most, 'part') : `${least ? `${least} to` : 'up to'} ${most} parts`
}

function inWords(odd: Result[], fresh: News[], found: Result[]): string {
  const view = called(odd[0].view), moved = moves(found)
  const mark = (same: Change[]) => (new Set(same.map(({ engine }) => engine)).size < odd.length ? ` (in ${BROWSER[same[0].engine]} only)` : '')
  const all = fresh.filter(({ same }) => same.length).map(({ same }) => ({ kind: same[0].kind, words: thing(same[0]) + mark(same) }))
  if (!all.length && !moved) return `${view}, looks different, though nothing in it moved`
  const once = grouped(all, ({ kind, words }) => `${kind} | ${words}`).map(([one]) => one)
  const said = grouped(once.slice(0, MOST), ({ kind }) => kind).map((these) => `${CHANGES[these[0].kind]}: ${these.map(({ words }) => words).join(', ')}`)
  if (once.length > MOST) said.push(`${said.pop()}, and ${once.length - MOST} more`)
  if (moved) said.push(`Moved: ${moved}`)
  return `${view}, has changed${odd.every(({ taller }) => taller) ? ' in a taller window' : ''}. ${said.join('. ')}`
}

/** One finding for each view with something in it that no view before it had. Every other view that has some of that too is counted. */
function looks(results: Result[]): Said[] {
  interface Look { odd: Result[]; fresh: News[]; found: Result[] }
  const all: Look[] = [], first = new Map<string, Look>()
  for (const both of grouped(results, ({ view }) => called(view))) {
    const odd = both.filter(remains)
    if (!odd.length) continue
    const has = news(odd), fresh = has.filter(({ id }) => !first.has(id))
    if (fresh.length) {
      const look: Look = { odd, fresh, found: [] }
      all.push(look)
      fresh.forEach(({ id }) => first.set(id, look))
    }
    new Set(has.map(({ id }) => first.get(id)!)).forEach((look) => look.found.push(...odd))
  }
  return all.map(({ odd, fresh, found }) => finding('look', inWords(odd, fresh, found), found, results))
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
    return looked.length === engines.length && looked.every((result) => !result.miss && !lacking(result).length && result.alike && !changed(result.changes) && !again([result]).length)
  })
  if (!fine.length) return []
  return [{ verdict: 'passed', says: `${capital(covered(fine, all))}, in ${list(engines.map((engine) => BROWSER[engine]))}. Nothing there is gone, new, reworded, resized, moved or drawn differently, and no words are newly cut off, out of sight, out of reach or over others. Lengths were in metres, and there was no forecast and nothing that a place search had found, as neither ever answers here. The photo is left out here, and has a check of its own`, fine }]
}

/** What came of `all` the views, each thing said once. */
export const tell = (results: Result[], all: View[]): Said[] => [...faults(results), ...misses(results), ...looks(results), ...again(results), ...passed(results, all)]

/** Every change in every view, for whoever has to mend one. */
export function inFull(results: Result[]): string {
  const text = (result: Result) => [
    ...(result.miss ? [`${result.miss.verdict}: ${inWhole(result.miss)}`] : []),
    ...result.changes.wrong.map((fault) => `${result.miss ? 'wrong, with nothing to compare' : placed(apart(fault)) ? 'to look at' : 'fault'}: ${fault}`),
    ...KINDS.flatMap((kind) => lines(result, kind).map((line) => `${CHANGES[kind].toLowerCase()}: ${line}`)),
    ...(result.changes.shifted ? [`moved: ${result.changes.shifted}`] : []),
    ...(result.alike ? [] : ['the pictures differ']),
    ...lacking(result).map(inWhole),
    ...(['before', 'after'] as const).flatMap((side) => (result.again?.[side] ? [`at the first try${version(side)}: ${result.again[side]}`] : [])),
  ].map((words) => `  ${words}\n`).join('')
  return grouped(results.filter(text), (result) => called(result.view) + text(result)).map((same) => `${called(same[0].view)}: ${same.map(({ engine }) => BROWSER[engine]).join(', ')}\n${text(same[0])}`).join('')
}
