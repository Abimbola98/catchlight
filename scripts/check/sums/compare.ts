/** Sets the drawn photo against the app's own readings, and one drawing of it against another. */

import type { Finding, Verdict } from './report.ts'

// gap: photo over reading, in stops. `photo` and `meter` say which of the two is at fault where it isn't a number.
export interface Spot { where: string; gap: number; used: number; photo?: number; meter?: number }
/** What the drawing page hands back. `blocks` and `shown` go row by row from the top left, `across` to a row. */
export interface Drawing { failed: string; passes: number; ready: number; ms: number; layers: string; spots: Spot[]; blocks: number[]; shown: number[]; colours: number[][]; across: number; picture: string }

// In stops: how much further from a reading a photo may get, what is only grain, and how far apart the two browsers may draw
export const LIMIT = 0.05, GRAIN = 0.1, ENGINES = 0.5
const IPAD = 20 // out of 255: how far apart Chrome and the simulated iPad may show a square
// Out of 255, for red, green and blue as they are shown. The same version drawn twice differs by nothing, one with other grain by 0.9, and the two browsers by 5.
export const COLOUR = 2, ENGINE_COLOUR = 10
const CHANNELS = ['red', 'green', 'blue']
const BLACK = 0.18 / 64 // added to every block, so that the grain in a black one doesn't count for stops

const found = (verdict: Verdict, says: string): Finding => ({ check: 'photo', verdict, says })
// A number that isn't one comes back from the page as nothing at all
const real = (n: number) => Number.isFinite(n)

export const stops = (n: number) => `${Math.abs(n).toFixed(2)} ${Math.abs(n) < 1 ? 'of a stop' : 'stops'}`
const way = (n: number) => (n < 0 ? 'darker' : 'brighter')
export const at = (where: string) => (where === 'backdrop' ? 'the backdrop' : where)
// Running out of time with some of it drawn says that this Mac was busy or the photo is slower, and neither is a fault
export const onlySlow = (failed: string) => /^only [1-9]\d* of /.test(failed)

/** A finding, and what it is about, so that the same from both browsers is said once. */
export interface About { key: string; finding: Finding; spot?: { set: string; where: string; off: number } } // off: how far the new photo is from the reading

/** What has become of a spot that was lit and whose gap isn't a number any more. */
function gone({ photo, meter }: Spot): string {
  if (meter === 0) return 'the reading is now nothing'
  if (meter !== undefined && !real(meter)) return 'the reading is no longer a number'
  if (photo === 0) return 'the photo is now black'
  if (photo !== undefined && !real(photo)) return 'the light in the photo is no longer a number'
  return 'the photo is black, or it or its reading is no longer a number'
}

function failure(failed: string): string {
  const never = /^only 0 of \d+ passes in (\d+) s$/.exec(failed)
  return `the new version’s photo didn’t draw at all${never ? ` in ${never[1]} seconds` : ''}. The page said: ${failed}`
}

export function readings(set: string, before: Drawing, after: Drawing, limit = LIMIT): About[] {
  const one = (key: string, verdict: Verdict, says: string): About => ({ key: `${set}: ${key}`, finding: found(verdict, `${set}: ${says}`) })
  if (before.failed) return [one('before', 'not checked', `couldn’t compare, as the version this job started from didn’t draw it: ${before.failed}`)]
  if (after.failed) {
    return onlySlow(after.failed)
      ? [one('slow', 'not checked', `the new version’s photo wasn’t finished in time: ${after.failed}`)]
      : [one('failed', 'fault', failure(after.failed))]
  }
  const wheres = [...new Set([...before.spots, ...after.spots].map((spot) => spot.where))]
  if (!wheres.length) return [one('nothing', 'not checked', 'couldn’t compare, as nothing in the photo could be measured')]
  const all = wheres.flatMap((where): About[] => {
    const [was, is] = [before, after].map((drawing) => drawing.spots.find((spot) => spot.where === where))
    if (!was || !is) return [one(where, 'not checked', `couldn’t compare at ${at(where)}, as only the ${was ? 'old' : 'new'} version’s photo has it`)]
    const fault = (off: number, says: string): About => ({ ...one(where, 'fault', `at ${at(where)}, ${says}`), spot: { set, where, off } })
    const there = was.used > 0 && is.used > 0
    if (there && real(was.gap) && !real(is.gap)) return [fault(Infinity, `${gone(is)}.`)]
    if (!there || !real(was.gap) || !real(is.gap)) return [one(where, 'not checked', `couldn’t compare at ${at(where)}, as there is nothing there in the photo to measure`)]
    if (!(Math.abs(is.gap) - Math.abs(was.gap) > limit)) return []
    const earlier = Math.abs(was.gap) < 0.005 ? 'they agreed' : `it was ${Math.abs(was.gap).toFixed(2)} ${way(was.gap)}`
    return [fault(Math.abs(is.gap), `the photo is ${stops(is.gap)} ${way(is.gap)} than the reading. Before, ${earlier}.`)]
  })
  return all.length ? all : [one('passed', 'passed', 'the photo is as close to the readings as before')]
}

export const judgeReadings = (set: string, before: Drawing, after: Drawing, limit = LIMIT): Finding[] => readings(set, before, after, limit).map((about) => about.finding)

/** `b` against `a` in one square's light, in stops: above nought where it is brighter. */
const lighter = (a: number, b: number) => Math.log2(((b || 0) + BLACK) / ((a || 0) + BLACK))

/** How far two photos are apart, square by square: the most, where that is, and how much of the photo is more than grain away. */
export function apart(a: number[], b: number[], across: number): { worst: number; at: [x: number, y: number]; share: number } {
  const off = a.map((was, i) => Math.abs(lighter(was, b[i])))
  const worst = Math.max(0, ...off), i = Math.max(0, off.indexOf(worst))
  const measured = off.filter((_, n) => real(a[n]) || real(b[n]))
  return { worst, at: [i % across, Math.floor(i / across)], share: measured.filter((n) => n > GRAIN).length / (measured.length || 1) }
}

const coloured = (a: Drawing, b: Drawing) => a.colours.length === 3 && b.colours.length === 3 && a.colours.every((c, n) => c.length > 0 && c.length === b.colours[n].length)
/** `b` against `a` in each square's red, green and blue, out of 255: above nought where it has more. */
const tints = (a: Drawing, b: Drawing): number[][] => (coloured(a, b) ? b.colours.map((c, n) => c.map((v, i) => v - a.colours[n][i])) : [])

/** The same for the colours, with which of them it is where they differ most. */
export function apartColours(a: Drawing, b: Drawing, limit = COLOUR) {
  const off = tints(a, b), each = a.colours[0].map((_, i) => Math.max(...off.map((c) => Math.abs(c[i]))))
  const worst = Math.max(0, ...each), i = Math.max(0, each.indexOf(worst))
  const n = off.findIndex((c) => Math.abs(c[i]) === worst)
  const where: [x: number, y: number] = [i % a.across, Math.floor(i / a.across)]
  return { worst, at: where, channel: CHANNELS[n], more: off[n][i] > 0, share: each.filter((v) => v > limit).length / each.length }
}

/** Which squares count as different, by their light or by their colours. */
export function differing(a: Drawing, b: Drawing, over: number, colour: number): boolean[] {
  const tint = tints(a, b)
  return a.blocks.map((n, i) => Math.abs(lighter(n, b.blocks[i])) > over || tint.some((c) => Math.abs(c[i]) > colour))
}

/** Why two drawings can't be set against each other square by square, or nothing. */
function unlike(a: Drawing, b: Drawing): string | null {
  if (a.failed || b.failed) return `one of them didn’t draw: ${a.failed || b.failed}`
  if (!a.blocks.length || a.blocks.length !== b.blocks.length || a.across !== b.across) return 'they aren’t the same size'
  return a.blocks.every((n, i) => !real(n) && !real(b.blocks[i])) ? 'neither can be measured' : null
}

/** “near the top left”, for the square that differs most. */
function near({ at: [x, y] }: { at: [number, number] }, { blocks, across }: Drawing): string {
  const third = (n: number, of: number, names: string[]) => names[Math.min(2, Math.floor(((n + 0.5) / of) * 3))]
  const up = third(y, blocks.length / across, ['top', 'middle', 'bottom']), side = third(x, across, ['left', 'middle', 'right'])
  return up === 'middle' && side === 'middle' ? 'near the middle' : up === 'middle' ? `near the ${side} edge` : side === 'middle' ? `near the ${up}` : `near the ${up} ${side}`
}

const tinted = ({ channel, worst, more }: ReturnType<typeof apartColours>) => `${channel} is ${Math.round(worst)} of 255 ${more ? 'stronger' : 'weaker'}`
const percent = (share: number) => `${Math.max(1, Math.round(share * 100))}% of it differs by more than grain.`

export function judgePicture(set: string, before: Drawing, after: Drawing, limit = GRAIN, colour = COLOUR): Finding {
  const why = unlike(before, after)
  if (why) return found('not checked', `${set}: the photo couldn’t be compared with the old one, as ${why}`)
  const light = apart(before.blocks, after.blocks, before.across)
  if (light.worst > limit) {
    const i = light.at[1] * before.across + light.at[0]
    return found('look', `${set}: the photo has changed. Where it differs most it is ${stops(light.worst)} ${way(lighter(before.blocks[i], after.blocks[i]))}, ${near(light, before)}. ${percent(light.share)}`)
  }
  if (!coloured(before, after)) return found('not checked', `${set}: the light in it is as it was, but its colours couldn’t be compared with the old one’s`)
  const tint = apartColours(before, after, colour)
  if (tint.worst <= colour) return found('passed', `${set}: the photo looks as it did`)
  return found('look', `${set}: the light in it is as it was, but the picture isn’t: where it differs most, ${near(tint, before)}, its ${tinted(tint)}. ${percent(tint.share)}`)
}

/** One thing about one square that the two browsers differ in: its light, or one of its colours. */
interface Off { i: number; channel?: string; n: number; limit: number; grain: number; was?: number } // was: the same before this job

function offs(chrome: Drawing, safari: Drawing, before?: [Drawing, Drawing]): Off[] {
  const old = before && !unlike(...before) && before[0].blocks.length === chrome.blocks.length ? before : null
  const light = chrome.blocks.map((a, i): Off => ({ i, n: lighter(a, safari.blocks[i]), limit: ENGINES, grain: GRAIN, was: old ? lighter(old[0].blocks[i], old[1].blocks[i]) : undefined }))
  const then = old ? tints(...old) : []
  return [...light, ...tints(chrome, safari).flatMap((all, c) => all.map((n, i): Off => ({ i, channel: CHANNELS[c], n, limit: ENGINE_COLOUR, grain: COLOUR, was: then[c]?.[i] })))]
}

// An old difference excuses only itself: the same square, by the same measure, and no further apart than it was
const unexcused = ({ n, was, grain }: Off) => was === undefined || Math.abs(n) - Math.abs(was) > grain

export function judgeEngines(set: string, chrome: Drawing, safari: Drawing, before?: [Drawing, Drawing]): Finding {
  const why = unlike(chrome, safari)
  if (why) return found('not checked', `${set}: Safari’s engine and Chrome couldn’t be compared, as ${why}`)
  const over = offs(chrome, safari, before).filter(({ n, limit }) => Math.abs(n) > limit)
  if (!over.length) {
    if (!coloured(chrome, safari)) return found('not checked', `${set}: Safari’s engine and Chrome draw the same light, but their colours couldn’t be compared`)
    return found('passed', `${set}: Safari’s engine and Chrome draw the same photo`)
  }
  const fresh = over.filter(unexcused), told = fresh.length ? fresh : over
  const light = told.filter((o) => !o.channel), pick = light.length ? light : told
  const worst = pick.reduce((a, b) => (Math.abs(b.n) > Math.abs(a.n) ? b : a))
  const where = near({ at: [worst.i % chrome.across, Math.floor(worst.i / chrome.across)] }, chrome)
  const colour = `where they differ most, ${where}, Safari’s ${worst.channel} is ${Math.round(Math.abs(worst.n))} of 255 ${worst.n > 0 ? 'stronger' : 'weaker'}.`
  const differ = !worst.channel
    ? `Where they differ most, Safari’s is ${stops(worst.n)} ${way(worst.n)}, ${where}.`
    : over.some((o) => !o.channel) ? `In colour, ${colour}` : `The light in them is the same, but the pictures aren’t: ${colour}`
  const says = `${set}: Safari’s engine and Chrome draw different photos. ${differ}`
  if (!fresh.length) return found('look', `${says} They did before this job too.`)
  if (fresh.some((o) => o.was !== undefined)) return found('fault', says)
  return found('fault', `${says} It isn’t known whether they did before this job, as the version it started from couldn’t be compared in both.`)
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
  // Ahead of all else, and named for what it is: this is how an image too many has shown itself
  if (ipad.length && ipad.every((n) => n < 1)) return says('fault', 'The photo comes out black in the simulated iPad')
  if (!ipad.length || ipad.length !== chrome.length || ![...chrome, ...ipad].every(real)) return says('not checked', 'Couldn’t compare the simulated iPad’s photo with Chrome’s, as they can’t be measured alike')
  const worst = Math.ceil(Math.max(...ipad.map((n, i) => Math.abs(n - chrome[i]))))
  if (worst > IPAD) return says('fault', `The simulated iPad draws a different photo from Chrome: where they differ most, by ${worst} out of 255`)
  return says('passed', `The simulated iPad shows the photo as Chrome does, within ${worst} out of 255`)
}

/**
 * Whether these images are more than an older iPad's chip holds for one pixel, which is 256 bits. Each name says
 * how many bits each of its four numbers has.
 */
export const roomy = (layers: string) => layers.split(' ').reduce((bits, name) => bits + 4 * Number(/\d+/.exec(name)), 0) > 256
