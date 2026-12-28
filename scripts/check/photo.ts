/** Draws the standard sets with both versions, in Chrome and in Safari's engine, and sets each photo against its readings and against the other. */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { missing, visit, type Engine, type Step } from './browsers.ts'
import type { Figures } from './figures.ts'
import { older, oneLine } from './older.ts'
import { differences, sideBySide } from './pictures.ts'
import { once } from './sums/compare.ts'
import { AGAIN, between, compared, drawnWith, found, measure, pagesToTry, passed, stepsFor, together, twice, unmatched, type Drawn, type Told } from './sums/photo.ts'
import type { Finding } from './sums/report.ts'
import { BROWSER } from './sums/tell.ts'
import { alone } from './turn.ts'
import { buildDrawing, temporary, type Version } from './versions.ts'

const SETS: { name: string }[] = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))
const names = SETS.map(({ name }) => name)
const BOTH: Engine[] = ['chrome', 'safari']
const WINDOW = { w: 800, h: 800 }
const SECONDS = 35 // for each drawing to answer in: the page itself gives up after 20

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

async function drawn(engine: Engine, folder: string, old: boolean, again = true): Promise<Drawn> {
  const steps: Step[] = [...stepsFor(SETS.length), ...(old ? [AGAIN] : [])].map(({ set, how }) => ({ ...WINDOW, code: code(SETS[set], how) }))
  return twice(async () => (await visit(engine, [{ folder, steps }], { drawing: true, limit: SECONDS }))[0], steps.length, again)
}

/** One picture for each set and pair that a finding shows: before, after, and where they differ. */
async function pictured(told: Told[], folder: string): Promise<Finding[]> {
  const shows = new Map(told.flatMap(({ show }) => (show ? [[show.file, show] as const] : [])))
  const made = new Set<string>()
  await temporary('photo', async (at) => {
    for (const { file, words, a, b, over, colour } of shows.values()) {
      try {
        const [one, two, differ] = ['a', 'b', 'differ'].map((name) => join(at, `${name}-${file}`))
        for (const [path, { picture }] of [[one, a], [two, b]] as const) writeFileSync(path, picture.slice(picture.indexOf(',') + 1), 'base64')
        differences(one, two, a, b, over, colour, differ)
        await sideBySide([{ to: join(folder, file), pictures: [{ words: words[0], file: one }, { words: words[1], file: two }, { words: 'Where they differ (pink)', file: differ }] }])
        made.add(file)
      } catch (e) {
        console.log(`Couldn’t make ${file}: ${oneLine(e)}`) // the finding stands without it
      }
    }
  })
  return told.map(({ finding, show }) => (show && made.has(show.file) ? { ...finding, see: [show.file] } : finding))
}

async function check(before: Version, after: Version, folder: string, files: string[], figures?: Figures): Promise<Finding[]> {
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
      const order = pagesToTry(files)
      const old = await older(before, order, async (at, again) => {
        const got = await drawn(engine, at, true, again)
        return { ...got, failed: got.drawings[0].failed }
      })
      const fresh = await drawn(engine, page, false)
      news[engine] = fresh
      if ('failed' in old) {
        notes.push(found('not checked', `The version this job started from (${before.commit.slice(0, 7)}) couldn’t be drawn in ${browser}, so there is nothing to compare with: ${old.failed}`))
        // Whether the new one draws is still worth telling
        notes.push(...unmatched(names, fresh, old, browser))
        continue
      }
      olds[engine] = old.got
      notes.push(...drawnWith(old.used, order, browser, old.noOwn))
      results.push({ browser, ...compared(names, engine, old.got, fresh) })
    } catch (e) {
      notes.push(found('not checked', `The photo couldn’t be drawn in ${browser}: ${oneLine(e)}`))
    }
  }

  if (figures && news.chrome) {
    const got = measure(SETS.map(({ name }) => name), olds.chrome, news.chrome, results)
    Object.assign(figures.measured, got.measured)
    Object.assign(figures.before, got.before)
    Object.assign(figures, { told: got.told, limit: got.limit })
  }
  const looks = once(results.map((r) => ({ browser: r.browser, all: r.looks }))).map(({ about }) => about)
  const engines = between(names, olds, news)
  const gaps = together(once(results.map((r) => ({ browser: r.browser, all: r.gaps }))))
  const told = [...gaps, ...looks, ...engines.all]
  const browsers = results.map((r) => r.browser)
  return [
    ...notes,
    ...results.flatMap((r) => r.notes),
    ...(await pictured(told, folder)),
    ...passed(names, results.map((r) => r.fine.gaps), (where) => `The photo is as close to the readings as before ${where}`, browsers),
    ...passed(names, results.map((r) => r.fine.looks), (where) => `The photo looks as it did ${where}`, browsers),
    ...passed(names, [engines.fine], (where) => `Safari’s engine and Chrome draw the same photo ${where}`),
  ]
}

/** Holds the turn at the graphics chip throughout, building included, so that no other check draws beside it. */
export const photo = (before: Version, after: Version, folder: string, files: string[], figures?: Figures): Promise<Finding[]> =>
  alone(() => check(before, after, folder, files, figures), (words) => console.log(words))
