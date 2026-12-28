/** How long the photo takes and how much downloads, before against after. Neither is ever a fault: the owner decides. */

import type { Engine, Finding, Verdict } from './report.ts'

export interface Turns { ms: number[]; ready: number[] } // milliseconds a pass, and until the first could start
export interface Sizes { first: number; all: number } // bytes as sent: before the app opens, and in all
export type Manifest = Record<string, { file: string; isEntry?: boolean; imports?: string[]; css?: string[]; assets?: string[] }>

const MORE = 1.1 // a tenth slower or bigger is the owner's to decide
const SLOWER_TO_START = 2000 // ms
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
  const quickest = (l: number[]) => l.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)[0]
  if (old.length < 2 || now.length < 2) return say('not checked', 'the photo drew too few times to say how long it takes.')
  const two = (l: number[]) => `${l[0].toFixed(1)} and ${l[1].toFixed(1)} ms`
  if (!steady(old) || !steady(now)) {
    return say('not checked', `this Mac was too busy to tell how long the photo takes. The two quickest drawings of a version should be within a tenth of each other, and were ${two(old)} a pass before, ${two(now)} after. Check again with nothing else drawing.`)
  }

  const [was, is] = [old[0], now[0]], [wasReady, isReady] = [quickest(before.ready), quickest(after.ready)]
  const slower = tenthMore(was, is), late = isReady - wasReady > SLOWER_TO_START
  const each = `${is.toFixed(1)} ms for each pass, was ${was.toFixed(1)}`
  const seconds = (ms: number) => (ms / 1000).toFixed(1)
  const how = 'This times how hard the drawing is for the graphics chip, not how the app spreads it out.'
  if (slower || late) {
    const why = [
      slower ? `the photo takes ${percent(was, is)}% longer to draw than before: ${each}.` : '',
      late ? `${slower ? 'It is also' : 'the photo is'} ${seconds(isReady - wasReady)} seconds slower to start than before: ${seconds(isReady)} s, was ${seconds(wasReady)}.` : '',
    ]
    return say('ask', [...why.filter(Boolean), how].join(' '))
  }
  if (wasReady === undefined || isReady === undefined) return say('not checked', `how long the photo takes to start wasn’t timed. Once started, it takes ${each}.`)
  const like = tenthMore(is, was) ? 'is quicker to draw than before' : 'takes about as long to draw as before'
  return say('passed', `the photo ${like}: ${each}. ${how}`)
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
