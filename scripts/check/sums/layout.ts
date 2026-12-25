/** What changed between two looks at the same screen, one of each version, and how to say it. */

import type { Engine, Verdict } from './report.ts'

export interface Part { path: string; box: [x: number, y: number, w: number, h: number]; words: string }
export interface Seen { parts: Part[]; wrong: string[] } // wrong: a line each, 'off the window | li>button.gear-row>span.gear-read | 1/4 +0.3'
export interface Changes { wrong: string[]; gone: string[]; added: string[]; reworded: string[]; resized: string[]; shifted: number }

const PIXEL = 1 // a part may be this much off before it counts

// Words say best which part is which: the tags around them can change without anybody seeing it
const key = ({ path, words }: Part) => words || path
const line = ({ path, words }: Part) => `${path} | ${words}`
const off = (a: Part, b: Part, sides: number[]) => sides.some((i) => Math.abs(a.box[i] - b.box[i]) > PIXEL)

type Pair = [number, number]
/** The longest run of names that both have in the same order, as pairs of places in the two lists. */
function inOrder(a: string[], b: string[]): Pair[] {
  let from = 0, to = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  while (to < a.length - from && to < b.length - from && a[a.length - 1 - to] === b[b.length - 1 - to]) to++
  const n = a.length - from - to, m = b.length - from - to
  // How many can still be paired from here on
  const left = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) left[i][j] = a[from + i] === b[from + j] ? left[i + 1][j + 1] + 1 : Math.max(left[i + 1][j], left[i][j + 1])
  }
  const pairs: Pair[] = Array.from({ length: from }, (_, i) => [i, i])
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[from + i] === b[from + j]) pairs.push([from + i++, from + j++])
    else if (left[i + 1][j] >= left[i][j + 1]) i++
    else j++
  }
  return [...pairs, ...Array.from({ length: to }, (_, i): Pair => [a.length - to + i, b.length - to + i])]
}

interface Left { at: number; gap: number } // gap: how many pairs stand before it
function leftOver(length: number, paired: number[]): Left[] {
  const taken = new Set(paired)
  let gap = 0
  return Array.from({ length }, (_, at) => at).flatMap((at) => (taken.has(at) ? (gap++, []) : [{ at, gap }]))
}

/** Takes out of both lists those that belong together. */
function match(gone: Left[], added: Left[], fits: (old: Left, now: Left) => boolean): Pair[] {
  return gone.slice().flatMap((old) => {
    const i = added.findIndex((now) => fits(old, now))
    if (i < 0) return []
    gone.splice(gone.indexOf(old), 1)
    return [[old.at, added.splice(i, 1)[0].at] satisfies Pair]
  })
}

function sorted(a: string[], b: string[]) {
  const pairs = inOrder(a, b)
  return { pairs, gone: leftOver(a.length, pairs.map(([i]) => i)), added: leftOver(b.length, pairs.map(([, j]) => j)) }
}

/** Which is the same thing in two lists of names: the one of the same name, or else in the same place between two others. */
export function pairUp(before: string[], after: string[]): [number | null, number | null][] {
  const { pairs, gone, added } = sorted(before, after)
  const same = [...pairs, ...match(gone, added, (old, now) => before[old.at] === after[now.at]), ...match(gone, added, (old, now) => old.gap === now.gap)]
  return [...same, ...gone.map(({ at }): [number, null] => [at, null]), ...added.map(({ at }): [null, number] => [null, at])].sort((x, y) => (x[0] ?? x[1])! - (y[0] ?? y[1])!)
}

/** Faults that were there before, also with their words as they are now. Two labels that already met are no news when one has another reading. */
function known(wrong: string[], reworded: [Part, Part][]) {
  const now = (fault: string) => [fault, ...reworded.filter(([was]) => fault.includes(was.path) && fault.includes(was.words)).map(([was, is]) => fault.replace(was.words, () => is.words))]
  return new Set(wrong.flatMap(now).flatMap(now)) // twice, as there can be two labels in one
}

export function compare(before: Seen, after: Seen): Changes {
  const [a, b] = [before.parts, after.parts]
  const { pairs, gone, added } = sorted(a.map(key), b.map(key))
  const parts = (all: Pair[]) => all.map(([i, j]): [Part, Part] => [a[i], b[j]])
  // In the same place, but with other words. After that, the same words in another place.
  const reworded = parts(match(gone, added, (old, now) => old.gap === now.gap && a[old.at].path === b[now.at].path && !!a[old.at].words))
  const same = parts([...pairs, ...match(gone, added, (old, now) => key(a[old.at]) === key(b[now.at]))])
  const old = known(before.wrong, reworded)
  return {
    wrong: after.wrong.filter((fault) => !old.has(fault)),
    gone: gone.map(({ at }) => line(a[at])),
    added: added.map(({ at }) => line(b[at])),
    reworded: reworded.map(([was, is]) => `${was.words} → ${is.words}`),
    resized: same.filter(([was, is]) => off(was, is, [2, 3])).map(([, is]) => line(is)),
    shifted: same.filter(([was, is]) => !off(was, is, [2, 3]) && off(was, is, [0, 1])).length,
  }
}

const NONE: Changes = { wrong: [], gone: [], added: [], reworded: [], resized: [], shifted: 0 }
const changed = ({ shifted, ...lines }: Changes) => shifted > 0 || Object.values(lines).some((all) => all.length > 0)

/**
 * Whether two pictures of the same size differ by more than chance, as bytes with so many for each pixel. The same page
 * drawn twice in Chrome has had up to 120 pixels in a million that were off, by 7 at most.
 */
export function differs(a: Uint8Array, b: Uint8Array, each: number): boolean {
  let some = 0, clearly = 0
  for (let i = 0; i < a.length; i += each) {
    let by = 0
    for (let k = i; k < i + each; k++) by = Math.max(by, Math.abs(a[k] - b[k]))
    if (by > 0) some++
    if (by > 16) clearly++
  }
  return clearly > 10 || some > a.length / each / 1000
}

const WIDTHS = ['phone', 'tablet', 'desktop'] as const
export type Width = typeof WIDTHS[number]
// The kinds of screen, in the order people meet them, and as what passed names them
const SCREENS = {
  set: 'Set as it opens',
  settings: 'the settings of everything in the gear list',
  lists: 'the lists behind the gear buttons',
  location: 'Location',
  card: 'the shot card',
  place: 'the 3D place',
}
/** One screen at one width, with one of the standard sets on it. */
export interface View { of: keyof typeof SCREENS; name: string; width: Width; with: string }
export const called = (view: View) => `${view.name} at ${view.width} width, ${view.with}`
const kinds = Object.keys(SCREENS) as View['of'][]
export const inTurn = (a: View, b: View) => kinds.indexOf(a.of) - kinds.indexOf(b.of) || WIDTHS.indexOf(a.width) - WIDTHS.indexOf(b.width)

/** What a view showed: in the usual window, and in one as tall as its picture. Or why it showed nothing that can be judged. */
export type Got = { seen: Seen; tall: Seen; outgrown?: boolean } | { trouble: string; kind: 'shut' | 'restless' | 'unsteady' | 'map' | 'untried' | 'lost' }

const MISSED = {
  shut: 'doesn’t open any more',
  'shut both': 'doesn’t open, and didn’t before this job either',
  'shut now': 'doesn’t open',
  gone: 'isn’t there any more',
  new: 'is new, so there was nothing to compare it with',
  old: 'couldn’t be compared, as only the new version opens it',
  untried: 'wasn’t tried, as one before it couldn’t be looked at',
  lost: 'couldn’t be found',
  restless: 'never came to rest, so it wasn’t looked at',
  unsteady: 'couldn’t be looked at in the same way twice',
  map: 'wasn’t checked, because a map service gave no answer. Trying again may be enough',
  outgrown: 'is taller than its picture, so only its parts were compared',
}
interface Miss { verdict: 'fault' | 'not checked'; kind: keyof typeof MISSED; words: string }
/** What came of a view in one browser. */
export interface Result { view: View; engine: Engine; changes: Changes; alike: boolean; taller?: boolean; outgrown?: boolean; miss?: Miss }
type Judged = Pick<Result, 'changes' | 'taller' | 'outgrown' | 'miss'>

/** Sets the new version's view beside the old one's. None is for a version that has no such thing. */
export function judge(before: Got | null, after: Got | null): Judged {
  const miss = (kind: Miss['kind'], words = '', verdict: Miss['verdict'] = 'not checked'): Judged => ({ changes: NONE, miss: { verdict, kind, words } })
  // First of all, as without the map nobody can tell why it didn't open
  if ([before, after].some((got) => got && 'kind' in got && got.kind === 'map')) return miss('map')
  if (!after) return miss('gone', '', 'fault')
  const was = before && 'kind' in before ? before.kind : null
  if ('kind' in after) {
    if (after.kind !== 'shut') return miss(after.kind, after.trouble)
    return miss(was === 'shut' ? 'shut both' : !before || was === 'untried' ? 'shut now' : 'shut', after.trouble, 'fault')
  }
  if (!before) return { ...miss('new'), changes: { ...NONE, wrong: after.seen.wrong } }
  if ('kind' in before) return miss(before.kind === 'shut' ? 'old' : before.kind, before.trouble)
  const usual = compare(before.seen, after.seen), taller = !changed(usual)
  // Faults are for windows that people have
  const changes = taller ? { ...compare(before.tall, after.tall), wrong: [] } : usual
  return { changes, taller: taller && changed(changes), outgrown: before.outgrown || after.outgrown }
}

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
