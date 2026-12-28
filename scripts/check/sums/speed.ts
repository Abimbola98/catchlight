/** How long the photo takes and how much downloads, before against after. Neither is ever a fault: the owner decides. */

import type { Engine, Finding, Verdict } from './report.ts'

export interface Turns { ms: number[]; ready: number[] } // milliseconds a pass, and until the first could start
export interface Sizes { first: number; all: number } // bytes as sent: before the app opens, and in all
export type Manifest = Record<string, { file: string; isEntry?: boolean; imports?: string[]; css?: string[]; assets?: string[] }>

const MORE = 1.1 // a tenth slower or bigger is the owner's to decide
const SLOWER_TO_START = 2000 // ms
const STARTS = 2 // cold ones of each version, or the start isn't judged: one bad moment would settle it
const ONE_PASS = 'This times one pass of the photo, at one size. If this job has the app draw more passes, or a bigger photo, people wait longer than this says.'
export const BROWSER: Record<Engine, string> = { chrome: 'Chrome', safari: 'Safari’s engine' }

// The allowance is for the computer's own rounding, so that exactly a tenth counts as one
export const tenthMore = (was: number, is: number) => is >= was * MORE * (1 - 1e-9)
const percent = (was: number, is: number) => Math.trunc((is / was - 1) * 100 + (is > was ? 1e-6 : -1e-6))
const measured = (l: number[]) => l.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)

/** How busy the busiest graphics chip is, in percent, from what `ioreg` prints. Nothing where it doesn't say. */
export function busiest(printed: string): number | null {
  const all = [...printed.matchAll(/"Device Utilization %"=(\d+)/g)].map((match) => Number(match[1]))
  return all.length ? Math.max(...all) : null
}

export function steady(turns: number[]): boolean {
  const [quickest, next] = measured(turns)
  return next <= quickest * MORE // false where there is no second turn
}

/** `shared`: something else was using the graphics chip, so that no figure means anything, however well they agree. */
export function judgeTime(engine: Engine, before: Turns, after: Turns, shared = false): Finding {
  const say = (verdict: Verdict, words: string): Finding => ({ check: 'time', verdict, says: `In ${BROWSER[engine]}, ${words}` })
  if (shared) return say('not checked', 'this Mac was too busy to tell how long the photo takes: something else was using the graphics chip. Check again with nothing else drawing.')
  const [old, now] = [measured(before.ms), measured(after.ms)]
  // Nought is an answer here: it could start at once
  const quickest = (l: number[]) => {
    const all = l.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
    return all.length < STARTS ? undefined : all[0]
  }
  if (old.length < 2 || now.length < 2) return say('not checked', 'the photo drew too few times to say how long it takes.')
  const two = (l: number[]) => `${l[0].toFixed(1)} and ${l[1].toFixed(1)} ms`
  if (!steady(old) || !steady(now)) {
    return say('not checked', `this Mac was too busy to tell how long the photo takes. The two quickest drawings of a version should be within a tenth of each other, and were ${two(old)} a pass before, ${two(now)} after. Check again with nothing else drawing.`)
  }

  const [was, is] = [old[0], now[0]], [wasReady, isReady] = [quickest(before.ready), quickest(after.ready)]
  const slower = tenthMore(was, is)
  const started = wasReady !== undefined && isReady !== undefined, late = started && isReady - wasReady > SLOWER_TO_START
  const each = `${is.toFixed(1)} ms for each pass, was ${was.toFixed(1)}`
  const seconds = (ms: number) => (ms / 1000).toFixed(1)
  if (slower || late) {
    const why = [
      slower ? `the photo takes ${percent(was, is)}% longer to draw than before: ${each}.` : '',
      late ? `${slower ? 'It is also' : 'the photo is'} ${seconds(isReady! - wasReady!)} seconds slower to start than before: ${seconds(isReady!)} s, was ${seconds(wasReady!)}.` : '',
    ]
    return say('ask', [...why.filter(Boolean), ONE_PASS].join(' '))
  }
  if (!started) return say('not checked', `how long the photo takes to start wasn’t checked. Once started, it takes ${each}.`)
  const like = tenthMore(is, was) ? 'is quicker to draw than before' : 'takes about as long to draw as before'
  return say('passed', `the photo ${like}: ${each}. The first start took ${seconds(isReady)} s, was ${seconds(wasReady)}. ${ONE_PASS}`)
}

/** One drawing by one version. `ms` is by the passes it got done, where it didn't finish. `ready` is of a cold start, or no number. */
export interface Turn { failed: string; ms: number; ready: number }
export type Chip = 'quiet' | 'shared' | 'unwatched' // shared: something else was using it. unwatched: there was no telling

const WHICH = ['the version this job started from', 'the new version']
const UNFINISHED = /^only ([1-9]\d*) of (\d+) passes in (\d+) s/
const UNSTARTED = /^only 0 of \d+ passes in (\d+) s/
const came = (turns: Turn[]) => turns.filter((turn) => !turn.failed)
// A cold start counts even where the drawing timed after it didn't come out
const times = (turns: Turn[]): Turns => ({ ms: came(turns).map((turn) => turn.ms), ready: turns.map((turn) => turn.ready) })
const inWords = (failed: string) => (/^only \d+ of /.test(failed) ? 'it wasn’t finished in time' : failed)

/** How many times as long at least, where the new version finished no drawing in the time the page gives it, though passes came. */
function tooSlow(old: Turn[], now: Turn[]) {
  const was = times(old).ms
  if (!steady(was) || !now.every((turn) => UNFINISHED.test(turn.failed) && turn.ms > 0)) return null
  const by = Math.min(...now.map((turn) => turn.ms)) / Math.min(...measured(was))
  const [, , passes, seconds] = now[0].failed.match(UNFINISHED)!
  return tenthMore(1, by) ? { by: by < 10 ? Math.floor(by * 10) / 10 : Math.floor(by), passes, seconds } : null
}

/** Where the new version drew no pass at all, try after try, and the old one drew. */
function neverStarted(old: Turn[], now: Turn[]) {
  const [before] = measured(times(old).ready)
  if (now.length < STARTS || !now.every((turn) => UNSTARTED.test(turn.failed))) return null
  const [, seconds] = now[0].failed.match(UNSTARTED)!
  return `the photo hadn’t started after ${seconds} seconds.${before === undefined ? '' : ` Before, it took ${(before / 1000).toFixed(1)}.`}`
}

/** What one browser's turns come to, and the new version's time for a pass, where that can be kept. */
export function judgeTurns(engine: Engine, [before, after]: Turn[][], chip: Chip): { findings: Finding[]; ms?: number } {
  if (chip === 'shared') return { findings: [judgeTime(engine, { ms: [], ready: [] }, { ms: [], ready: [] }, true)] }
  const note = chip === 'unwatched' ? ' This Mac’s graphics chip couldn’t be watched, so something else may have been drawing at the same time.' : ''
  const say = (verdict: Verdict, words: string): Finding => ({ check: 'time', verdict, says: `In ${BROWSER[engine]}, ${words}${note}` })
  const never = (v: number, turns: Turn[]) => say('not checked', `the photo couldn’t be timed, as ${WHICH[v]} didn’t draw it: ${inWords(turns[0]?.failed ?? 'no drawing was made')}`)
  if (!came(before).length) return { findings: [never(0, before)] }
  if (!came(after).length) {
    const unstarted = chip === 'quiet' ? neverStarted(before, after) : null
    if (unstarted) return { findings: [say('ask', unstarted)] }
    const slow = tooSlow(before, after)
    if (!slow) return { findings: [never(1, after)] }
    return { findings: [say('ask', `the photo takes at least ${slow.by} times as long to draw as before: the new version didn’t finish ${slow.passes} passes in the ${slow.seconds} s the check waits. ${ONE_PASS}`)] }
  }
  const timed = judgeTime(engine, times(before), times(after))
  const uncounted = [before, after].flatMap((turns, v) => {
    const failed = turns.filter((turn) => turn.failed)
    return failed.length ? [say('not checked', `${failed.length} of ${turns.length} drawings of ${WHICH[v]} didn’t come out, and weren’t counted: ${inWords(failed[0].failed)}`)] : []
  })
  const ms = measured(times(after).ms)
  return { findings: [{ ...timed, says: `${timed.says}${note}` }, ...uncounted], ms: ms.length > 1 ? ms[0] : undefined }
}

export const megabytes = (bytes: number) => (bytes / 1e6).toFixed(2)
export const weighed = (s: Sizes | undefined): s is Sizes => !!s && measured([s.first, s.all]).length === 2

export function sizesInWords(was: Sizes, is: Sizes): string {
  const part = (old: number, now: number) => {
    const by = percent(old, now)
    return `${megabytes(now)} MB, was ${megabytes(old)} (${by ? `${Math.abs(by)}% ${by > 0 ? 'more' : 'less'}` : 'much the same'})`
  }
  return `Before the app opens: ${part(was.first, is.first)}. In all: ${part(was.all, is.all)}.`
}

export const bigger = (was: Sizes, is: Sizes) => tenthMore(was.first, is.first) || tenthMore(was.all, is.all)

export function judgeSize(before: Sizes, after: Sizes): Finding {
  if (!weighed(before) || !weighed(after)) return { check: 'size', verdict: 'not checked', says: 'The download couldn’t be weighed.' }
  const [verdict, says]: [Verdict, string] = bigger(before, after)
    ? ['ask', 'The download is a tenth bigger or more.']
    : ['passed', 'The download hasn’t grown by a tenth.']
  return { check: 'size', verdict, says: `${says} ${sizesInWords(before, after)}` }
}

/** The files of a build that the entry loads without being asked, going by Vite's manifest. What it only fetches later is left out. */
export function beforeOpen(manifest: Manifest): string[] {
  const files = new Set(['index.html']), seen = new Set<string>()
  const take = (name: string) => {
    if (seen.has(name)) return
    seen.add(name)
    const chunk = manifest[name]
    if (!chunk) throw new Error(`The build’s list of files has nothing called ${name}`)
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(file)
    chunk.imports?.forEach(take)
  }
  const entries = Object.keys(manifest).filter((name) => manifest[name].isEntry)
  if (!entries.length) throw new Error('The build’s list of files names no page to start from')
  entries.forEach(take)
  return [...files]
}
