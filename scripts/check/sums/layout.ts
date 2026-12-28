/** What changed between two looks at the same screen, one of each version. `tell.ts` puts it into words. */

import type { Engine } from './report.ts'

type Box = [x: number, y: number, w: number, h: number]
export interface Part { path: string; box: Box; words: string }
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

/** A line of `wrong`, taken to pieces. Words that lie over others are two sets of words: 'over each other | li>b / li>i | “2 m” over “f/8”'. */
export function apart(line: string) {
  const [kind, path] = line.split(' | '), words = line.slice(kind.length + path.length + 6) // words may hold that mark themselves
  const paths = path.split(' / ')
  return { line, kind, path, words, paths, each: paths.length > 1 ? words.slice(1, -1).split('” over “') : [words] }
}
type Fault = ReturnType<typeof apart>

// The hours and compass letters that the map and the 3D place put where the sun and north are
const MARK = /\.(city-marks|event-time|dial-point)\b/
// The two views that people turn and move, by the names of what is in them
const VIEWS = [/\.city\b/, /\.(map|pinpoint|event-time|dial-point)\b|\.maplibregl-/]

/** Whether a fault may only be where the scene has put a mark: cut off by its view's edge, or lying over something in that view. */
export function placed({ kind, paths }: Fault): boolean {
  if (!paths.some((path) => MARK.test(path))) return false
  if (kind === 'cut' || kind === 'hidden altogether') return true
  return kind === 'over each other' && VIEWS.some((view) => paths.every((path) => view.test(path)))
}

/** Faults that weren't there before. One of before excuses one of now: the same kind, with the same whole words in either order. */
function fresh(before: string[], after: string[], reworded: [Part, Part][]): string[] {
  const old = before.map(apart)
  /** All that each of its words may say by now. Two labels that already met are no news when one has another reading. */
  const since = ({ each, paths }: Fault) => each.map((words, i) => [words, ...reworded.filter(([was]) => was.words === words && was.path === paths[i]).map(([, is]) => is.words)])
  const says = (may: string[][], { each }: Fault) => may.length === each.length && [each, [...each].reverse()].some((words) => words.every((one, i) => may[i].includes(one)))
  // The likeliest first, or one of several with the same words could be taken for another
  const ways: ((was: Fault, is: Fault) => boolean)[] = [
    (was, is) => was.line === is.line,
    (was, is) => was.kind === is.kind && says(was.each.map((words) => [words]), is),
    (was, is) => was.kind === is.kind && says(since(was), is),
  ]
  const left = ways.reduce((all, same) => all.filter((is) => {
    const i = old.findIndex((was) => same(was, is))
    if (i >= 0) old.splice(i, 1)
    return i < 0
  }), after.map(apart))
  return left.map(({ line }) => line)
}

export function compare(before: Seen, after: Seen): Changes {
  const [a, b] = [before.parts, after.parts]
  const { pairs, gone, added } = sorted(a.map(key), b.map(key))
  const parts = (all: Pair[]) => all.map(([i, j]): [Part, Part] => [a[i], b[j]])
  // In the same place, but with other words. After that, the same words in another place.
  const reworded = parts(match(gone, added, (old, now) => old.gap === now.gap && a[old.at].path === b[now.at].path && !!a[old.at].words))
  const same = parts([...pairs, ...match(gone, added, (old, now) => key(a[old.at]) === key(b[now.at]))])
  return {
    wrong: fresh(before.wrong, after.wrong, reworded),
    gone: gone.map(({ at }) => line(a[at])),
    added: added.map(({ at }) => line(b[at])),
    reworded: reworded.map(([was, is]) => `${was.words} → ${is.words}`),
    resized: same.filter(([was, is]) => off(was, is, [2, 3])).map(([, is]) => line(is)),
    shifted: same.filter(([was, is]) => !off(was, is, [2, 3]) && off(was, is, [0, 1])).length,
  }
}

const NONE: Changes = { wrong: [], gone: [], added: [], reworded: [], resized: [], shifted: 0 }
export const changed = ({ shifted, ...lines }: Changes) => shifted > 0 || Object.values(lines).some((all) => all.length > 0)

const CLEARLY = 16 // of 255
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
    if (by > CLEARLY) clearly++
  }
  return clearly > 10 || some > a.length / each / 1000
}

export interface Picture { w: number; h: number; each: number; pixels: Uint8Array } // each: how many bytes a pixel has. Red, green and blue come first.
export interface Drawing { path: string; was: Box; is: Box }

const BIG = 100
/** The big drawings that both have in the same size: the plan, the map, the 3D place, the picture on the card. */
export function drawings(before: Seen, after: Seen): Drawing[] {
  const [a, b] = [before, after].map(({ parts }) => parts.filter(({ path, box }) => /^(canvas|img|svg)\b/.test(path.split('>').at(-1)!) && box[2] >= BIG && box[3] >= BIG))
  return pairUp(a.map(({ path }) => path), b.map(({ path }) => path)).flatMap(([i, j]) => (i === null || j === null || off(a[i], b[j], [2, 3]) ? [] : [{ path: b[j].path, was: a[i].box, is: b[j].box }]))
}

/** Cuts the same drawing out of two pictures, as far as both of them show it: whole pixels, of red, green and blue alone. */
function cutOut(pictures: Picture[], boxes: Box[]): Picture[] {
  const at = boxes.map(([x, y, w, h], n) => {
    const [left, top] = [Math.round(x), Math.round(y)]
    return { left, top, right: Math.min(Math.round(x + w), pictures[n].w) - left, bottom: Math.min(Math.round(y + h), pictures[n].h) - top }
  })
  const x = Math.max(0, ...at.map(({ left }) => -left)), y = Math.max(0, ...at.map(({ top }) => -top))
  const w = Math.max(0, Math.min(...at.map(({ right }) => right)) - x), h = Math.max(0, Math.min(...at.map(({ bottom }) => bottom)) - y)
  return pictures.map(({ w: wide, each, pixels: from }, n) => {
    const pixels = new Uint8Array(w * h * 3)
    for (let row = 0, to = 0; row < h; row++) {
      let i = ((at[n].top + y + row) * wide + at[n].left + x) * each
      for (let k = 0; k < w; k++, i += each) for (let c = 0; c < 3; c++) pixels[to++] = from[i + c]
    }
    return { w, h, each: 3, pixels }
  })
}

const FEW = 1 / 200, MANY = 1 / 100
/** Whether more than this share of the pixels of `a` are clearly unlike everything in `b` that is within a pixel of their place. */
function strays({ w, h, pixels: a }: Picture, { pixels: b }: Picture, share: number): boolean {
  const alone = (x: number, y: number, c: number) => {
    const own = a[(y * w + x) * 3 + c]
    if (Math.abs(own - b[(y * w + x) * 3 + c]) <= CLEARLY) return false
    let low = 255, high = 0
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
      for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
        const near = b[(j * w + i) * 3 + c]
        low = Math.min(low, near)
        high = Math.max(high, near)
      }
    }
    return own < low - CLEARLY || own > high + CLEARLY
  }
  let some = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((alone(x, y, 0) || alone(x, y, 1) || alone(x, y, 2)) && ++some > w * h * share) return true
  return false
}

/**
 * Whether the second picture has another drawing there. One that stands part of a pixel off, or is part of a pixel smaller, is drawn afresh: its
 * lines come out up to a pixel away, and thin ones paler. For that alone, the same map has had 1,977 pixels clearly off, where 10 are allowed. So there
 * it has to be more than a few that are off both ways. Lines that have gone, or are new, are off one way only, so many that are off one way count too.
 * In drawings that nobody had changed, at most 1 in 801 were off both ways and 1 in 326 one way. Lines that had gone left 1 in 54 to 1 in 18.
 */
export function redrawn(before: Picture, after: Picture, { was, is }: Drawing): boolean {
  const [a, b] = cutOut([before, after], [was, is])
  const same = (n: number, m: number) => Math.abs(n - m) < 0.005
  const exactly = [0, 1].every((i) => same(was[i] - is[i], Math.round(was[i] - is[i]))) && [2, 3].every((i) => same(was[i], is[i]))
  if (exactly) return differs(a.pixels, b.pixels, 3)
  return (strays(a, b, FEW) && strays(b, a, FEW)) || strays(a, b, MANY) || strays(b, a, MANY)
}

export const WIDTHS = ['phone', 'tablet', 'desktop'] as const
export type Width = typeof WIDTHS[number]
// The kinds of screen, in the order people meet them, and as what passed names them
export const SCREENS = {
  set: 'Set as it opens',
  settings: 'the settings of everything in the gear list',
  lists: 'the lists behind the gear buttons',
  menu: 'the Set-ups menu',
  location: 'Location',
  card: 'the shot card',
  place: 'the 3D place',
}
/** One screen at one width, with one of the standard sets on it. */
export interface View { of: keyof typeof SCREENS; name: string; width: Width; with: string }
export const called = (view: View) => `${view.name} at ${view.width} width, ${view.with}`
export const kinds = Object.keys(SCREENS) as View['of'][]
export const inTurn = (a: View, b: View) => kinds.indexOf(a.of) - kinds.indexOf(b.of) || WIDTHS.indexOf(a.width) - WIDTHS.indexOf(b.width)

export type Side = 'before' | 'after'
/** Why a view showed nothing that can be judged: it didn't open, was still at work, or still moved. `by` is the version that kept both from being looked at. */
interface None { trouble: string; kind: 'shut' | 'busy' | 'restless' | 'unsteady' | 'map' | 'untried' | 'lost'; by?: Side }
/** What a view showed: in the usual window, and in one as tall as its picture. */
export type Got = { seen: Seen; tall: Seen; outgrown?: boolean } | None

/** Why a view couldn't be compared, or only in part. `by` is the version that is the reason, where it is only one. */
export interface Miss {
  verdict: 'fault' | 'not checked'
  kind: None['kind'] | 'shut both' | 'shut new' | 'shut now' | 'endless' | 'gone' | 'new' | 'old' | 'outgrown' | 'unread'
  words: string
  by?: Side
  answered?: boolean // the old version was looked at, so it had the map's answers that the new one didn't
}
/** What came of a view in one browser. */
export interface Result {
  view: View
  engine: Engine
  changes: Changes
  alike: boolean
  drawn?: string[] // the big drawings that are others now, by where they stand
  taller?: boolean
  outgrown?: boolean
  unread?: string // why its pictures couldn't be compared
  miss?: Miss
  again?: Partial<Record<Side, string>> // what the first try said, where it took a second
}
type Judged = Pick<Result, 'changes' | 'taller' | 'outgrown' | 'miss'>

/** Addresses that were joined by spaces. One may have spaces of its own, as the map's fonts do. */
export const whole = (joined: string) => joined.split(/ (?=https?:\/\/)/)

/** Sets the new version's view beside the old one's. None is for a version that has no such thing. */
export function judge(before: Got | null, after: Got | null): Judged {
  let [was, is] = [before, after].map((got) => (got && 'kind' in got ? got : null))
  // It may have been wrong before as well, but nobody can tell
  const wrong = after && 'seen' in after ? after.seen.wrong : []
  const miss = (kind: Miss['kind'], words = '', by?: Side, verdict: Miss['verdict'] = 'not checked'): Judged => ({ changes: { ...NONE, wrong }, miss: { verdict, kind, words, ...(by && { by }) } })
  // First of all, as without the map nobody can tell why it didn't open
  const without = [was, is].filter((got) => got?.kind === 'map')
  // But where only the old one went without, and something came of the new one, that still has to be told
  if (without.length && (!is || is.kind === 'map' || is.kind === 'untried')) {
    const by = without.length > 1 ? undefined : was === without[0] ? 'before' : 'after'
    const missed = miss('map', [...new Set(without.flatMap((got) => whole(got!.trouble)))].join(' '), by)
    return by === 'after' && before && !was ? { ...missed, miss: { ...missed.miss!, answered: true } } : missed
  }
  if (was?.kind === 'map') was = { ...was, kind: 'untried' }
  if (!after) return miss('gone', '', undefined, 'fault')
  if (is?.kind === 'shut') {
    if (!before) return miss('shut new', is.trouble, undefined, 'fault')
    if (was?.kind === 'shut') return miss('shut both', is.trouble)
    if (was?.kind === 'untried' || was?.kind === 'lost') return miss('shut now', is.trouble)
    return miss('shut', is.trouble, undefined, 'fault')
  }
  // It had finished before. What only still moves may do so on purpose.
  if (is?.kind === 'busy' && before && !was) return miss('endless', is.trouble, undefined, 'fault')
  if (is) return miss(is.kind, is.trouble, was?.kind === is.kind ? is.by : 'after')
  if (!before) return miss('new')
  if (was) return was.kind === 'shut' ? miss('old', was.trouble) : miss(was.kind, was.trouble, 'before')
  const [a, b] = [before, after] as Exclude<Got, None>[]
  const usual = compare(a.seen, b.seen), taller = !changed(usual)
  // Faults are for windows that people have
  const changes = taller ? { ...compare(a.tall, b.tall), wrong: [] } : usual
  return { changes, taller: taller && changed(changes), outgrown: a.outgrown || b.outgrown }
}
