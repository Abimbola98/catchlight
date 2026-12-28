/** How long the photo takes to draw, and how much a build downloads. */

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as rest } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { missing, visit, type Answer, type Engine } from './browsers.ts'
import { older } from './older.ts'
import { drawnWith, pagesToTry } from './sums/photo.ts'
import type { Finding } from './sums/report.ts'
import { BROWSER, type Chip, type Sizes, type Turn, beforeOpen, busiest, judgeTurns } from './sums/speed.ts'
import { alone } from './turn.ts'
import { buildDrawing, type Version } from './versions.ts'

const SETS: { name: string }[] = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))
const TIMED = SETS[1] // two lights, a rim, a reflector and a flag: the most to work out
const BOTH: Engine[] = ['chrome', 'safari']
const WINDOW = { w: 800, h: 800 }
const SECONDS = 35 // for each drawing to answer in: the page itself gives up after 20
const TURNS = 4, MORE_TURNS = 8 // of each version
const COLD = 2 // the first turns of each version also time a start that no compiler has seen
// The graphics chip is waited for: under so busy, in percent, for so many seconds
const QUIET = 30, CALM = 5, LONGEST = 120, AFTERWARDS = 20

function inUse(): number | null {
  try {
    return busiest(execFileSync('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator'], { encoding: 'utf8' }))
  } catch {
    return null // there is no saying, so there is no waiting
  }
}

/** Whether the chip went quiet within so many seconds. With our own pages closed, anything still using it is somebody else's. */
async function watch(longest: number): Promise<Chip> {
  for (let second = 0, calm = 0; second < longest; second++) {
    const busy = inUse()
    if (busy === null) return 'unwatched'
    calm = busy < QUIET ? calm + 1 : 0
    if (calm > CALM) return 'quiet'
    await rest(1000)
  }
  return 'shared'
}

// A short drawing to warm the page up, which also times a cold start where it is asked to, then the one that is timed
const step = (how: object) => ({ ...WINDOW, code: `return await window.photo.draw(${JSON.stringify(TIMED)}, ${JSON.stringify(how)})` })
const stepsFor = (cold: boolean) => [step({ passes: 3, cold }), step({ passes: 60 })]

interface Drawn { failed: string; ms: number; ready: number; cold: boolean }
const turnOf = (answer: Answer, cold: boolean): Turn => {
  if ('failed' in answer) return { failed: answer.failed, ms: NaN, ready: NaN }
  const [first, timed] = answer.ok as Drawn[]
  return { failed: first.failed || timed.failed, ms: timed.ms, ready: cold && first.cold && !first.failed ? first.ready : NaN }
}

const drew = (got: Turn[][]) => got.every((version) => version.some((turn) => !turn.failed))

/** Each turn is a fresh page for each version, and they take it in turns to go first. */
async function turns(engine: Engine, pages: string[], count: number, got: Turn[][]) {
  while (got[0].length < count) {
    const order = got[0].length % 2 ? [1, 0] : [0, 1], cold = got[0].length < COLD
    const answers = await visit(engine, order.map((v) => ({ folder: pages[v], steps: stepsFor(cold) })), { drawing: true, limit: SECONDS })
    order.forEach((v, i) => got[v].push(turnOf(answers[i], cold)))
    if (got[0].length >= COLD && !drew(got)) return // it doesn't draw, and more turns won't help
  }
}

/** One short drawing, to find which page draws the old version. */
async function probe(engine: Engine, page: string, again: boolean): Promise<{ failed: string }> {
  const [answer] = await visit(engine, [{ folder: page, steps: [step({ passes: 3 })] }], { drawing: true, limit: SECONDS })
  const failed = 'failed' in answer ? answer.failed : (answer.ok[0] as Drawn).failed
  // One bad moment isn't the page's fault
  return failed && again ? probe(engine, page, false) : { failed }
}

/** `busy`: the chip was never quiet, so the answer is known: nothing is drawn, and the next browser needn't wait to hear the same. */
async function inBrowser(engine: Engine, before: Version, page: string, order: ReturnType<typeof pagesToTry>, busy: boolean): Promise<{ findings: Finding[]; ms?: number; busy?: boolean }> {
  const lacks = await missing(engine)
  if (lacks) return { findings: [{ check: 'time', verdict: 'not checked', says: `In ${BROWSER[engine]}, the photo wasn’t timed: ${lacks}` }] }
  const got: Turn[][] = [[], []]
  const free = busy ? 'shared' : (console.log(`Timing the photo in ${BROWSER[engine]}…`), await watch(LONGEST))
  if (free === 'shared') return { ...judgeTurns(engine, got, free), busy: true }
  const old = await older(before, order, (at, again) => probe(engine, at, again))
  if ('failed' in old) return { findings: [{ check: 'time', verdict: 'not checked', says: `In ${BROWSER[engine]}, the photo couldn’t be timed, as the version this job started from didn’t draw it: ${old.failed}` }] }
  const pages = [old.folder, page]
  await turns(engine, pages, TURNS, got)
  // One more round before saying that something is slower, or that there is no telling
  if (drew(got) && judgeTurns(engine, got, 'quiet').findings[0].verdict !== 'passed') await turns(engine, pages, MORE_TURNS, got)
  // Something that started to draw part way through is still at it now, more often than not
  const judged = judgeTurns(engine, got, free === 'unwatched' ? free : await watch(AFTERWARDS))
  const how = drawnWith(old.used, order, BROWSER[engine], old.noOwn).map((finding): Finding => ({ ...finding, check: 'time' }))
  return { ...judged, findings: [...how, ...judged.findings] }
}

async function timed(before: Version, after: Version, files: string[]) {
  let page: string
  try {
    page = await buildDrawing(after)
  } catch (e) {
    const why = `The photo wasn’t timed, as this job’s drawing page didn’t build with the new version: ${(e as Error).message}`
    return { findings: [{ check: 'time', verdict: 'not checked', says: why } satisfies Finding], ms: {} }
  }
  const findings: Finding[] = [], ms: Partial<Record<Engine, number>> = {}
  let busy = false
  for (const engine of BOTH) {
    try {
      const one = await inBrowser(engine, before, page, pagesToTry(files), busy)
      busy ||= !!one.busy
      findings.push(...one.findings)
      if (one.ms !== undefined) ms[engine] = one.ms
    } catch (e) {
      findings.push({ check: 'time', verdict: 'not checked', says: `In ${BROWSER[engine]}, the photo couldn’t be timed: ${(e as Error).message}` })
    }
  }
  return { findings, ms }
}

/** Holds the turn at the graphics chip throughout, so that nothing of ours draws beside what is timed. */
export const time = (before: Version, after: Version, files: string[]) => alone(() => timed(before, after, files), (words) => console.log(words))

// Counted as gzip sends it. Fonts and `figure.bin` are squeezed already, and `.wasm` is counted whole.
const TEXT = /\.(html|m?js|css|json|svg|webmanifest|txt)$/
// Not part of the website: the build's list of its own files, and the rules the site is served by
const NOT_SENT = /^(\.vite\/|vercel\.json$)/

export function sizes(built: string): Sizes {
  const manifest = JSON.parse(readFileSync(join(built, '.vite/manifest.json'), 'utf8'))
  const sent = (file: string) => {
    const body = readFileSync(join(built, file))
    return TEXT.test(file) ? gzipSync(body).length : body.length
  }
  const sum = (files: string[]) => files.reduce((total, file) => total + sent(file), 0)
  // Every file there is, as the list leaves out what is copied from `public` as it stands
  const all = readdirSync(built, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(built, join(entry.parentPath, entry.name)))
    .filter((file) => !NOT_SENT.test(file))
  return { first: sum(beforeOpen(manifest)), all: sum(all) }
}
