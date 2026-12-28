/** Draws the standard sets with both versions, in Chrome and in Safari's engine, and sets each photo against its readings and against the other. */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { missing, visit, type Answer, type Engine, type Step } from './browsers.ts'
import type { Figures } from './figures.ts'
import { read, sideBySide } from './pictures.ts'
import { ENGINES, GRAIN, LIMIT, apart, judgeEngines, judgePicture, once, readings, type About, type Drawing } from './sums/compare.ts'
import type { Finding, Verdict } from './sums/report.ts'
import { BROWSER } from './sums/tell.ts'
import { alone } from './turn.ts'
import { buildDrawing, temporary, type Version } from './versions.ts'

const SETS: { name: string }[] = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))
const BOTH: Engine[] = ['chrome', 'safari']
const RIMLESS = 1 // the set with a rim light, which the readings are compared without
const WINDOW = { w: 800, h: 800 }
const SECONDS = 35 // for each drawing to answer in: the page itself gives up after 20

/*
 * The steps of one visit, all in one page, so that both versions are drawn the same way: a short drawing to warm
 * the page up, the sets, the set with the rim light once more without it, and for the old version the first set
 * once more, to see whether it agrees with itself.
 */
const STEPS: { set: number; how: object }[] = [
  { set: 0, how: { passes: 3 } },
  ...SETS.map((_, set) => ({ set, how: {} })),
  { set: RIMLESS, how: { rims: false } },
]
const AGAIN = { set: 0, how: {} }
const full = (set: number) => set + 1
const forReadings = (set: number) => (set === RIMLESS ? SETS.length + 1 : full(set))

// The first drawing that fails ends it: the later steps answer at once
const code = (set: object, how: object) => `
  if (!window.photoFailed) {
    let drawn
    try {
      drawn = await window.photo.draw(${JSON.stringify(set)}, ${JSON.stringify(how)})
    } catch (e) {
      drawn = { failed: String(e?.message ?? e) }
    }
    if (!drawn.failed) return drawn
    window.photoFailed = drawn.failed
  }
  return { failed: window.photoFailed }`

const EMPTY: Drawing = { failed: '', passes: 0, ready: 0, ms: 0, layers: '', spots: [], blocks: [], shown: [], across: 0, picture: '' }

interface Drawn { drawings: Drawing[]; second?: string } // second: what the first try came to, where it took two

async function drawn(engine: Engine, folder: string, old: boolean): Promise<Drawn> {
  const steps: Step[] = [...STEPS, ...(old ? [AGAIN] : [])].map(({ set, how }) => ({ ...WINDOW, code: code(SETS[set], how) }))
  const [answer]: Answer[] = await visit(engine, [{ folder, steps }], { drawing: true, limit: SECONDS })
  if ('failed' in answer) return { drawings: steps.map(() => ({ ...EMPTY, failed: answer.failed })) }
  return { drawings: (answer.ok as Partial<Drawing>[]).map((got) => ({ ...EMPTY, ...got })), second: answer.first }
}

const oneLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim()
const found = (verdict: Verdict, says: string): Finding => ({ check: 'photo', verdict, says })

/** The page to draw the old version with: this job's, or the old one's own where this job's doesn't work with it. */
interface Older extends Drawn { own: boolean }
async function older(engine: Engine, v: Version): Promise<Older | { failed: string }> {
  const tries = [undefined, join(v.folder, 'scripts/check')].filter((tools) => !tools || existsSync(join(tools, 'drawing')))
  let why = ''
  for (const tools of tries) {
    let page: string
    try {
      page = await buildDrawing(v, tools)
    } catch (e) {
      why ||= oneLine(e)
      continue
    }
    const got = await drawn(engine, page, true)
    if (!got.drawings[0].failed) return { ...got, own: !!tools }
    why ||= got.drawings[0].failed
  }
  return { failed: why }
}

/** A finding about one set, and the two drawings to show for it. */
interface Told extends About { show?: { file: string; words: [string, string]; a: Drawing; b: Drawing; over: number } }

/** Where each version stopped drawing the sets, and what that left undrawn. */
function stopped(before: Drawing[], after: Drawing[]): Told[] {
  const [j, k] = [before, after].map((drawings) => drawings.slice(0, STEPS.length).findIndex((d) => d.failed))
  const told = (at: number, was: Drawing, is: Drawing) => {
    const { name } = SETS[STEPS[at].set]
    return readings(name, was, is).map(({ finding }) => ({ key: `${name}: stopped`, finding }))
  }
  // Each by itself, so that the new one's fault is said even where the old one stopped too
  const why = [...(k < 0 ? [] : told(k, EMPTY, after[k])), ...(j < 0 ? [] : told(j, before[j], EMPTY))]
  const first = Math.min(...[j, k].filter((at) => at >= 0))
  if (first >= SETS.length) return why // nothing was left to draw, or nothing stopped
  const { name } = SETS[STEPS[first].set]
  return [...why, { key: `${name}: rest`, finding: found('not checked', `${name}: nothing drawn after this could be checked, as the page stopped there`) }]
}

/** What one browser makes of both versions: the readings, and the pictures. */
function compared(engine: Engine, before: Drawn, after: Drawn) {
  const was = before.drawings, is = after.drawings, name = BROWSER[engine]
  const notes: Finding[] = []

  // The old version drawn twice: what it can't agree with itself about can't be told apart from a change
  let limit = LIMIT, grain = GRAIN
  const [one, two] = [was[full(0)], was[STEPS.length]]
  if (!one.failed && two.failed) notes.push(found('not checked', `In ${name}, the version this job started from didn’t draw the first set a second time, so it isn’t known whether it agrees with itself: ${two.failed}`))
  if (!one.failed && !two.failed) {
    const off = one.spots.flatMap((spot) => {
      const gap = spot.gap - (two.spots.find((other) => other.where === spot.where)?.gap ?? NaN)
      return Number.isFinite(gap) ? [Math.abs(gap)] : []
    })
    const worst = apart(one.blocks, two.blocks, one.across).worst
    limit = Math.max(LIMIT, ...off)
    grain = Math.max(GRAIN, worst)
    if (limit > LIMIT) notes.push(found('not checked', `In ${name}, the version this job started from doesn’t agree with itself: drawn twice, its readings differ by ${limit.toFixed(2)} of a stop, so only a bigger difference could be told`))
    if (grain > GRAIN) notes.push(found('not checked', `In ${name}, the version this job started from doesn’t agree with itself: drawn twice, its photo differs by ${grain.toFixed(2)} of a stop, so only a bigger change could be told`))
  }

  const gaps: Told[] = stopped(was, is), looks: Told[] = []
  const fine = { gaps: [] as number[], looks: [] as number[] }
  SETS.forEach(({ name: set }, i) => {
    const [a, b] = [was[forReadings(i)], is[forReadings(i)]], [x, y] = [was[full(i)], is[full(i)]]
    const file = `photo-${i + 1}-${engine}.png`
    const show = { file, words: [`Before (${name})`, `After (${name})`] as [string, string], a: x, b: y, over: grain }
    if (!a.failed && !b.failed) {
      const all = readings(set, a, b, limit)
      if (all.every(({ finding }) => finding.verdict === 'passed')) fine.gaps.push(i)
      else gaps.push(...all.map((about) => ({ ...about, ...(!x.failed && !y.failed && about.finding.verdict === 'fault' && { show }) })))
    }
    if (!x.failed && !y.failed) {
      const finding = judgePicture(set, x, y, grain)
      if (finding.verdict === 'passed') fine.looks.push(i)
      else looks.push({ key: set, finding, ...(finding.verdict === 'look' && { show }) })
    }
  })
  if (after.second && !before.second) looks.push({ key: 'second', finding: found('look', `The new version’s photo only drew at the second try. The first time: ${after.second}`) })
  return { notes, gaps, looks, fine, limit }
}

/** Where the two browsers draw the new version differently. What they did before the job too isn't the job’s fault. */
function between(before: Partial<Record<Engine, Drawn>>, after: Partial<Record<Engine, Drawn>>) {
  const all: Told[] = [], fine: number[] = [], undrawn: string[] = []
  const { chrome, safari } = after
  if (!chrome || !safari) return { all: [{ key: 'engines', finding: found('not checked', 'Safari’s engine and Chrome weren’t compared, as only one of them drew') }] as Told[], fine }
  SETS.forEach(({ name }, i) => {
    const [a, b] = [chrome.drawings[full(i)], safari.drawings[full(i)]]
    if (a.failed || b.failed) return undrawn.push(`“${name}”`) // the drawing that failed has a finding of its own
    let finding = judgeEngines(name, a, b)
    if (finding.verdict === 'passed') return fine.push(i)
    const [x, y] = [before.chrome?.drawings[full(i)], before.safari?.drawings[full(i)]]
    if (finding.verdict === 'fault' && x && y && !x.failed && !y.failed) {
      const was = apart(x.blocks, y.blocks, x.across).worst
      if (was > ENGINES && apart(a.blocks, b.blocks, a.across).worst <= was + GRAIN) finding = found('look', `${finding.says} They did before this job too.`)
    }
    all.push({ key: name, finding, ...(finding.verdict !== 'not checked' && { show: { file: `photo-${i + 1}-browsers.png`, words: ['Chrome', 'Safari’s engine'], a, b, over: ENGINES } }) })
  })
  if (undrawn.length) all.push({ key: 'engines', finding: found('not checked', `Safari’s engine and Chrome weren’t compared on ${undrawn.join(', ')}, as not both drew`) })
  return { all, fine }
}

function chunk(kind: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(kind, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8)
  return out
}

function writePng(file: string, w: number, h: number, rgb: Buffer) {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8) // eight bits, colour without see-through
  const rows = Buffer.alloc((w * 3 + 1) * h) // each begins with nought: nothing taken off its bytes
  for (let y = 0; y < h; y++) rgb.copy(rows, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3)
  writeFileSync(file, Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]))
}

const SQUARE = 16, CHANGED = 24 // out of 255, more than the grain of one pixel
const MARK = [255, 0, 255]

/** The second photo greyed, with every pixel that differs in pink, and a pink frame round each square that does, so that a small spot is found. */
function differences(one: string, two: string, a: Drawing, b: Drawing, over: number, to: string) {
  const x = read(one), y = read(two), { w, h } = y
  const out = Buffer.alloc(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    const [p, q] = [x.pixels.subarray(i * x.each, i * x.each + 3), y.pixels.subarray(i * y.each, i * y.each + 3)]
    const grey = 40 + (q[0] + q[1] + q[2]) / 6
    out.set([0, 1, 2].some((c) => Math.abs(p[c] - q[c]) > CHANGED) ? MARK : [grey, grey, grey], i * 3)
  }
  a.blocks.forEach((_, i) => {
    if (apart([a.blocks[i]], [b.blocks[i]], 1).worst <= over) return
    const left = (i % a.across) * SQUARE, top = Math.floor(i / a.across) * SQUARE
    for (let j = 0; j < SQUARE; j++) for (let k = 0; k < SQUARE; k++) if (j < 2 || k < 2 || j >= SQUARE - 2 || k >= SQUARE - 2) out.set(MARK, ((top + j) * w + left + k) * 3)
  })
  writePng(to, w, h, out)
}

/** One picture for each set and pair that a finding shows: before, after, and where they differ. */
async function pictured(told: Told[], folder: string): Promise<Finding[]> {
  const shows = new Map(told.flatMap(({ show }) => (show ? [[show.file, show] as const] : [])))
  const made = new Set<string>()
  await temporary('photo', async (at) => {
    for (const { file, words, a, b, over } of shows.values()) {
      try {
        const [one, two, differ] = ['a', 'b', 'differ'].map((name) => join(at, `${name}-${file}`))
        for (const [path, { picture }] of [[one, a], [two, b]] as const) writeFileSync(path, picture.slice(picture.indexOf(',') + 1), 'base64')
        differences(one, two, a, b, over, differ)
        await sideBySide([{ to: join(folder, file), pictures: [{ words: words[0], file: one }, { words: words[1], file: two }, { words: 'Where they differ (pink)', file: differ }] }])
        made.add(file)
      } catch (e) {
        console.log(`Couldn’t make ${file}: ${oneLine(e)}`) // the finding stands without it
      }
    }
  })
  return told.map(({ finding, show }) => (show && made.has(show.file) ? { ...finding, see: [show.file] } : finding))
}

/**
 * The new version's gaps in Chrome, to set against the figures kept with the project. A spot that the comparison with
 * the old version has spoken about, or couldn't compare, is marked, so that it isn't said twice.
 */
function measure(figures: Figures, old: Drawn | undefined, fresh: Drawn | undefined, results: { gaps: Told[]; limit: number; browser: string }[]) {
  if (!fresh) return
  const compared = new Set<string>()
  figures.measured.gaps = Object.fromEntries(SETS.flatMap(({ name }, i) => {
    const is = fresh.drawings[forReadings(i)]
    if (is.failed) return [[name, {}]] // there with nothing in it, so that `--keep` sees the hole
    if (old && !old.drawings[forReadings(i)].failed) compared.add(name)
    return [[name, Object.fromEntries(is.spots.map((spot) => [spot.where, spot.used > 0 ? spot.gap ?? NaN : NaN]))]]
  }))
  const said = new Set(results.flatMap((r) => r.gaps.map((about) => about.key)))
  figures.told = (set, spot) => (SETS.some(({ name }) => name === set) && !compared.has(set)) || said.has(`${set}: ${spot}`)
  figures.limit = results.find((r) => r.browser === BROWSER.chrome)?.limit
}

/** One finding for what passed: it names the sets that did in every browser that compared them. */
function passed(fine: number[][], words: (where: string) => string, browsers: string[] = []): Finding[] {
  const sets = SETS.flatMap(({ name }, i) => (fine.length && fine.every((in_) => in_.includes(i)) ? [name] : []))
  if (!sets.length) return []
  const where = sets.length === SETS.length ? 'in every set' : `in ${sets.map((name) => `“${name}”`).join(', ')}`
  return [found('passed', words(browsers.length ? `${where}, in ${browsers.join(' and in ')}` : where))]
}

async function check(before: Version, after: Version, folder: string, figures?: Figures): Promise<Finding[]> {
  let page: string
  try {
    page = await buildDrawing(after)
  } catch (e) {
    return [found('not checked', oneLine(e))]
  }
  const notes: Finding[] = [], olds: Partial<Record<Engine, Drawn>> = {}, news: Partial<Record<Engine, Drawn>> = {}
  const results: (ReturnType<typeof compared> & { browser: string })[] = []
  for (const engine of BOTH) {
    const browser = BROWSER[engine]
    try {
      const lacks = await missing(engine)
      if (lacks) {
        notes.push(found('not checked', `The photo wasn’t drawn in ${browser}: ${lacks}`))
        continue
      }
      console.log(`Drawing the photo in ${browser}…`)
      const old = await older(engine, before)
      const fresh = await drawn(engine, page, false)
      news[engine] = fresh
      if ('failed' in old) {
        notes.push(found('not checked', `The version this job started from (${before.commit.slice(0, 7)}) couldn’t be drawn in ${browser}, so there is nothing to compare with: ${old.failed}`))
        // Whether the new one draws is still worth telling
        const k = fresh.drawings.findIndex((d) => d.failed)
        if (k >= 0) notes.push(...readings(SETS[STEPS[k].set].name, EMPTY, fresh.drawings[k]).map(({ finding }) => ({ ...finding, says: `In ${browser}, ${finding.says}` })))
        continue
      }
      olds[engine] = old
      if (old.own) notes.push(found('passed', `The version this job started from was drawn in ${browser} with its own drawing page, as this job’s doesn’t work with it`))
      results.push({ browser, ...compared(engine, old, fresh) })
    } catch (e) {
      notes.push(found('not checked', `The photo couldn’t be drawn in ${browser}: ${oneLine(e)}`))
    }
  }

  if (figures) measure(figures, olds.chrome, news.chrome, results)
  const said = (kind: 'gaps' | 'looks') => once(results.map((r) => ({ browser: r.browser, all: r[kind] }))).map(({ about }) => about)
  const engines = between(olds, news)
  const told = [...said('gaps'), ...said('looks'), ...engines.all]
  const names = results.map((r) => r.browser)
  return [
    ...notes,
    ...results.flatMap((r) => r.notes),
    ...(await pictured(told, folder)),
    ...passed(results.map((r) => r.fine.gaps), (where) => `The photo is as close to the readings as before ${where}`, names),
    ...passed(results.map((r) => r.fine.looks), (where) => `The photo looks as it did ${where}`, names),
    ...passed([engines.fine], (where) => `Safari’s engine and Chrome draw the same photo ${where}`),
  ]
}

/** Holds the turn at the graphics chip throughout, building included, so that no other check draws beside it. */
export const photo = (before: Version, after: Version, folder: string, figures?: Figures): Promise<Finding[]> =>
  alone(() => check(before, after, folder, figures), (words) => console.log(words))
