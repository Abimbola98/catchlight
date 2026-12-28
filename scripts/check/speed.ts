/** How long the photo takes to draw, and how much a build downloads. */

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as rest } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { missing, visit, type Answer, type Engine } from './browsers.ts'
import type { Finding } from './sums/report.ts'
import { BROWSER, type Sizes, type Turns, beforeOpen, busiest, judgeTime } from './sums/speed.ts'
import { alone } from './turn.ts'
import { buildDrawing, type Version } from './versions.ts'

const SETS: { name: string }[] = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))
const TIMED = SETS[1] // two lights, a rim, a reflector and a flag: the most to work out
const BOTH: Engine[] = ['chrome', 'safari']
const WINDOW = { w: 800, h: 800 }
const SECONDS = 35 // for each drawing to answer in: the page itself gives up after 20
const TURNS = 4, MORE_TURNS = 8 // of each version
// The graphics chip is waited for: under so busy, in percent, for so many seconds. After the longest wait it is timed anyway.
const QUIET = 30, CALM = 5, LONGEST = 120, AFTERWARDS = 20

function inUse(): number | null {
  try {
    return busiest(execFileSync('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator'], { encoding: 'utf8' }))
  } catch {
    return null // there is no saying, so there is no waiting
  }
}

/** Whether the chip went quiet within so many seconds. With our own pages closed, anything still using it is somebody else's. */
async function quiet(longest: number): Promise<boolean> {
  for (let second = 0, calm = 0; second < longest; second++) {
    const busy = inUse()
    if (busy === null) return true
    calm = busy < QUIET ? calm + 1 : 0
    if (calm > CALM) return true
    await rest(1000)
  }
  return false
}

// A short drawing to warm the page up, which also says how long the first could take to start, then the one that is timed
const step = (passes: number) => ({ ...WINDOW, code: `return await window.photo.draw(${JSON.stringify(TIMED)}, { passes: ${passes} })` })
const STEPS = [step(3), step(60)]

interface Turn { failed: string; ms: number; ready: number }
const turnOf = (answer: Answer): Turn => {
  if ('failed' in answer) return { failed: answer.failed, ms: NaN, ready: NaN }
  const [first, timed] = answer.ok as Turn[]
  return { failed: first.failed || timed.failed, ms: timed.ms, ready: first.ready }
}

const good = (turns: Turn[]) => turns.filter((turn) => !turn.failed)
const times = (turns: Turn[]): Turns => ({ ms: good(turns).map((turn) => turn.ms), ready: good(turns).map((turn) => turn.ready) })
const inWords = (failed: string) => (/^only \d+ of /.test(failed) ? 'it wasn’t finished in time' : failed)
const WHICH = ['the version this job started from', 'the new version']

/** Each turn is a fresh page for each version, and they take it in turns to go first. */
async function turns(engine: Engine, pages: string[], count: number, got: Turn[][]) {
  while (got[0].length < count) {
    const order = got[0].length % 2 ? [1, 0] : [0, 1]
    const answers = await visit(engine, order.map((v) => ({ folder: pages[v], steps: STEPS })), { drawing: true, limit: SECONDS })
    order.forEach((v, i) => got[v].push(turnOf(answers[i])))
    if (got[0].length === 2 && got.some((version) => !good(version).length)) return // it doesn't draw, and more turns won't help
  }
}

async function inBrowser(engine: Engine, pages: string[]): Promise<{ findings: Finding[]; ms?: number }> {
  const say = (words: string): Finding => ({ check: 'time', verdict: 'not checked', says: `In ${BROWSER[engine]}, ${words}` })
  const lacks = await missing(engine)
  if (lacks) return { findings: [say(`the photo wasn’t timed: ${lacks}`)] }
  console.log(`Timing the photo in ${BROWSER[engine]}…`)
  const got: Turn[][] = [[], []]
  const free = await quiet(LONGEST)
  if (!free) console.log(`The graphics chip is still busy after ${LONGEST / 60} minutes: timing anyway`)
  await turns(engine, pages, TURNS, got)

  const never = got.findIndex((version) => !good(version).length)
  if (never >= 0) return { findings: [say(`the photo couldn’t be timed, as ${WHICH[never]} didn’t draw it: ${inWords(got[never].find((turn) => turn.failed)!.failed)}`)] }
  // One more round before saying that something is slower, or that there is no telling
  const judged = (shared = false) => judgeTime(engine, times(got[0]), times(got[1]), shared)
  if (free && judged().verdict !== 'passed') await turns(engine, pages, MORE_TURNS, got)
  // Something that started to draw part way through is still at it now, more often than not
  const shared = !free || !(await quiet(AFTERWARDS))

  const uncounted = got.flatMap((version, v) => {
    const failed = version.filter((turn) => turn.failed)
    if (!failed.length) return []
    return [say(`${failed.length} of ${version.length} drawings of ${WHICH[v]} didn’t come out, and weren’t counted: ${inWords(failed[0].failed)}`)]
  })
  const [, now] = got.map(times)
  return { findings: [judged(shared), ...uncounted], ms: !shared && now.ms.length > 1 ? Math.min(...now.ms) : undefined }
}

async function timed(before: Version, after: Version) {
  const pages: string[] = []
  for (const [v, version] of [before, after].entries()) {
    try {
      pages.push(await buildDrawing(version))
    } catch (e) {
      const why = `The photo wasn’t timed, as this job’s drawing page didn’t build with ${WHICH[v]}: ${(e as Error).message}`
      return { findings: [{ check: 'time', verdict: 'not checked', says: why } satisfies Finding], ms: {} }
    }
  }
  const findings: Finding[] = [], ms: Partial<Record<Engine, number>> = {}
  for (const engine of BOTH) {
    try {
      const one = await inBrowser(engine, pages)
      findings.push(...one.findings)
      if (one.ms !== undefined) ms[engine] = one.ms
    } catch (e) {
      findings.push({ check: 'time', verdict: 'not checked', says: `In ${BROWSER[engine]}, the photo couldn’t be timed: ${(e as Error).message}` })
    }
  }
  return { findings, ms }
}

/** Holds the turn at the graphics chip throughout, so that nothing of ours draws beside what is timed. */
export const time = (before: Version, after: Version) => alone(() => timed(before, after), (words) => console.log(words))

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
