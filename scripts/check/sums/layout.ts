/** What changed between two looks at the same screen, one of each version. `tell.ts` puts it into words. */

import type { Engine } from './report.ts'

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
export const changed = ({ shifted, ...lines }: Changes) => shifted > 0 || Object.values(lines).some((all) => all.length > 0)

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

export const WIDTHS = ['phone', 'tablet', 'desktop'] as const
export type Width = typeof WIDTHS[number]
// The kinds of screen, in the order people meet them, and as what passed names them
export const SCREENS = {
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
export const kinds = Object.keys(SCREENS) as View['of'][]
export const inTurn = (a: View, b: View) => kinds.indexOf(a.of) - kinds.indexOf(b.of) || WIDTHS.indexOf(a.width) - WIDTHS.indexOf(b.width)

/** What a view showed: in the usual window, and in one as tall as its picture. Or why it showed nothing that can be judged. */
export type Got = { seen: Seen; tall: Seen; outgrown?: boolean } | { trouble: string; kind: 'shut' | 'restless' | 'unsteady' | 'map' | 'untried' | 'lost' }

export const MISSED = {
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
export interface Miss { verdict: 'fault' | 'not checked'; kind: keyof typeof MISSED; words: string }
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
