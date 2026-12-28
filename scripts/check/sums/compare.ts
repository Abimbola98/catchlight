/** Sets the drawn photo against the app's own readings, and one drawing of it against another. */

import type { Finding, Verdict } from './report.ts'

export interface Spot { where: string; gap: number; used: number } // gap: photo over reading, in stops
/** What the drawing page hands back. `blocks` and `shown` go row by row from the top left, `across` to a row. */
export interface Drawing { failed: string; passes: number; ready: number; ms: number; layers: string; spots: Spot[]; blocks: number[]; shown: number[]; across: number; picture: string }

// In stops: how much further from a reading a photo may get, what is only grain, and how far apart the two browsers may draw
export const LIMIT = 0.05, GRAIN = 0.1, ENGINES = 0.5
const IPAD = 20 // out of 255: how far apart Chrome and the simulated iPad may show a square
const BLACK = 0.18 / 64 // added to every block, so that the grain in a black one doesn't count for stops

const found = (verdict: Verdict, says: string): Finding => ({ check: 'photo', verdict, says })
// A number that isn't one comes back from the page as nothing at all
const real = (n: number) => Number.isFinite(n)

export const stops = (n: number) => `${Math.abs(n).toFixed(2)} ${Math.abs(n) < 1 ? 'of a stop' : 'stops'}`
const way = (n: number) => (n < 0 ? 'darker' : 'brighter')
const at = (where: string) => (where === 'backdrop' ? 'the backdrop' : where)
// Running out of time with some of it drawn says that this Mac was busy or the photo is slower, and neither is a fault
export const onlySlow = (failed: string) => /^only [1-9]\d* of /.test(failed)

/** A finding, and what it is about, so that the same from both browsers is said once. */
export interface About { key: string; finding: Finding }

export function readings(set: string, before: Drawing, after: Drawing, limit = LIMIT): About[] {
  const one = (key: string, verdict: Verdict, says: string): About => ({ key: `${set}: ${key}`, finding: found(verdict, `${set}: ${says}`) })
  if (before.failed) return [one('before', 'not checked', `couldn’t compare, as the version this job started from didn’t draw it: ${before.failed}`)]
  if (after.failed) {
    return onlySlow(after.failed)
      ? [one('slow', 'not checked', `the new version’s photo wasn’t finished in time: ${after.failed}`)]
      : [one('failed', 'fault', `the new version’s photo didn’t draw: ${after.failed}`)]
  }
  const wheres = [...new Set([...before.spots, ...after.spots].map((spot) => spot.where))]
  if (!wheres.length) return [one('nothing', 'not checked', 'couldn’t compare, as nothing in the photo could be measured')]
  const all = wheres.flatMap((where): About[] => {
    const [was, is] = [before, after].map((drawing) => drawing.spots.find((spot) => spot.where === where))
    if (!was || !is) return [one(where, 'not checked', `couldn’t compare at ${at(where)}, as only the ${was ? 'old' : 'new'} version’s photo has it`)]
    if (![was, is].every((spot) => spot.used > 0 && real(spot.gap))) return [one(where, 'not checked', `couldn’t compare at ${at(where)}, as there is nothing there in the photo to measure`)]
    if (!(Math.abs(is.gap) - Math.abs(was.gap) > limit)) return []
    const earlier = Math.abs(was.gap) < 0.005 ? 'they agreed' : `it was ${Math.abs(was.gap).toFixed(2)} ${way(was.gap)}`
    return [one(where, 'fault', `at ${at(where)}, the photo is ${stops(is.gap)} ${way(is.gap)} than the reading. Before, ${earlier}.`)]
  })
  return all.length ? all : [one('passed', 'passed', 'the photo is as close to the readings as before')]
}

export const judgeReadings = (set: string, before: Drawing, after: Drawing, limit = LIMIT): Finding[] => readings(set, before, after, limit).map((about) => about.finding)

/** How far two photos are apart, square by square: the most, where that is, and how much of the photo is more than grain away. */
export function apart(a: number[], b: number[], across: number): { worst: number; at: [x: number, y: number]; share: number } {
  const off = a.map((was, i) => Math.abs(Math.log2(((b[i] || 0) + BLACK) / ((was || 0) + BLACK))))
  const worst = Math.max(0, ...off), i = Math.max(0, off.indexOf(worst))
  return { worst, at: [i % across, Math.floor(i / across)], share: off.filter((n) => n > GRAIN).length / (off.length || 1) }
}

/** Why two drawings can't be set against each other square by square, or nothing. */
function unlike(a: Drawing, b: Drawing): string | null {
  if (a.failed || b.failed) return `one of them didn’t draw: ${a.failed || b.failed}`
  if (!a.blocks.length || a.blocks.length !== b.blocks.length || a.across !== b.across) return 'they aren’t the same size'
  return a.blocks.some((n, i) => !real(n) && !real(b.blocks[i])) ? 'parts of both can’t be measured' : null
}

/** “near the top left”, for the square that differs most. */
function near({ at: [x, y] }: { at: [number, number] }, { blocks, across }: Drawing): string {
  const third = (n: number, of: number, names: string[]) => names[Math.min(2, Math.floor(((n + 0.5) / of) * 3))]
  const up = third(y, blocks.length / across, ['top', 'middle', 'bottom']), side = third(x, across, ['left', 'middle', 'right'])
  return up === 'middle' && side === 'middle' ? 'near the middle' : up === 'middle' ? `near the ${side} edge` : side === 'middle' ? `near the ${up}` : `near the ${up} ${side}`
}

/** `b` against `a` where it differs most, in words. */
function most(a: Drawing, b: Drawing) {
  const gap = apart(a.blocks, b.blocks, a.across), i = gap.at[1] * a.across + gap.at[0]
  return { ...gap, words: `${stops(gap.worst)} ${way((b.blocks[i] || 0) - (a.blocks[i] || 0))}, ${near(gap, a)}` }
}

export function judgePicture(set: string, before: Drawing, after: Drawing, limit = GRAIN): Finding {
  const why = unlike(before, after)
  if (why) return found('not checked', `${set}: the photo couldn’t be compared with the old one, as ${why}`)
  const { worst, share, words } = most(before, after)
  if (worst <= limit) return found('passed', `${set}: the photo looks as it did`)
  return found('look', `${set}: the photo has changed. Where it differs most it is ${words}. ${Math.max(1, Math.round(share * 100))}% of it differs by more than grain.`)
}

export function judgeEngines(set: string, chrome: Drawing, safari: Drawing): Finding {
  const why = unlike(chrome, safari)
  if (why) return found('not checked', `${set}: Safari’s engine and Chrome couldn’t be compared, as ${why}`)
  const { worst, words } = most(chrome, safari)
  if (worst <= ENGINES) return found('passed', `${set}: Safari’s engine and Chrome draw the same photo`)
  return found('fault', `${set}: Safari’s engine and Chrome draw different photos. Where they differ most, Safari’s is ${words}.`)
}

/** One list for both browsers. What only one of them says is said with its name. */
export function once<T extends About>(found: { browser: string; all: T[] }[]): { browser?: string; about: T }[] {
  const seen = new Map<string, { browser: string; about: T }[]>()
  for (const { browser, all } of found) {
    for (const about of all) {
      const key = `${about.finding.verdict} ${about.key}`
      seen.set(key, [...(seen.get(key) ?? []), { browser, about }])
    }
  }
  return [...seen.values()].map(([first, second]) => {
    if (second) return { about: first.about }
    const { finding } = first.about
    return { browser: first.browser, about: { ...first.about, finding: { ...finding, says: `In ${first.browser}, ${finding.says}` } } }
  })
}

/** The photo as the simulated iPad shows it against Chrome's: how bright each square is, out of 255. */
export function judgeIpad(chrome: number[], ipad: number[]): Finding {
  const says = (verdict: Verdict, words: string): Finding => ({ check: 'ipad', verdict, says: words })
  if (!ipad.length || ipad.length !== chrome.length || ![...chrome, ...ipad].every(real)) return says('not checked', 'Couldn’t compare the simulated iPad’s photo with Chrome’s, as they can’t be measured alike')
  // Named for what it is: this is how an image too many has shown itself
  if (ipad.every((n) => n < 1)) return says('fault', 'The photo comes out black in the simulated iPad')
  const worst = Math.ceil(Math.max(...ipad.map((n, i) => Math.abs(n - chrome[i]))))
  if (worst > IPAD) return says('fault', `The simulated iPad draws a different photo from Chrome: where they differ most, by ${worst} out of 255`)
  return says('passed', `The simulated iPad shows the photo as Chrome does, within ${worst} out of 255`)
}

/**
 * Whether these images are more than an older iPad's chip holds for one pixel, which is 256 bits. Each name says
 * how many bits each of its four numbers has.
 */
export const roomy = (layers: string) => layers.split(' ').reduce((bits, name) => bits + 4 * Number(/\d+/.exec(name)), 0) > 256
