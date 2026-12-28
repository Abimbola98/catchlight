/** What came of drawing the standard sets with both versions in both browsers: what gets said, and which pictures go with it. */

import { COLOUR, ENGINES, ENGINE_COLOUR, GRAIN, LIMIT, apart, apartColours, at, judgeEngines, judgePicture, readings, type About, type Drawing } from './compare.ts'
import type { Engine, Finding, Verdict } from './report.ts'
import { BROWSER } from './tell.ts'
import type { Figures } from './today.ts'

const RIMLESS = 1 // the set with a rim light, which the readings are compared without

/*
 * The steps of one visit, all in one page, so that both versions are drawn the same way: a short drawing to warm
 * the page up, the sets, the set with the rim light once more without it, and for the old version the first set
 * once more, to see whether it agrees with itself.
 */
export const stepsFor = (sets: number): { set: number; how: object }[] => [
  { set: 0, how: { passes: 3 } },
  ...Array.from({ length: sets }, (_, set) => ({ set, how: {} })),
  { set: RIMLESS, how: { rims: false } },
]
export const AGAIN = { set: 0, how: {} }
const full = (set: number) => set + 1
export const forReadings = (set: number, sets: number) => (set === RIMLESS ? sets + 1 : full(set))

export const EMPTY: Drawing = { failed: '', passes: 0, ready: 0, ms: 0, layers: '', spots: [], blocks: [], shown: [], colours: [], across: 0, picture: '' }

export interface Drawn { drawings: Drawing[]; second?: string } // second: what the first try came to, where it took two

/** What a visit answers with. */
export type Answered = { ok: unknown[]; first?: string } | { failed: string }

const drawings = (answer: Answered, steps: number): Drawn =>
  'failed' in answer
    ? { drawings: Array.from({ length: steps }, () => ({ ...EMPTY, failed: answer.failed })) }
    : { drawings: (answer.ok as Partial<Drawing>[]).map((got) => ({ ...EMPTY, ...got })), second: answer.first }

/** One bad moment isn't a fault: where the page answers but a drawing in it failed, the whole visit is made once more, and the second counts. */
export async function twice(visit: () => Promise<Answered>, steps: number, again = true): Promise<Drawn> {
  const answer = await visit(), one = drawings(answer, steps)
  const failed = one.drawings.find((d) => d.failed)?.failed
  // Where the visit itself gave up, it has had its second try already
  if (!again || !failed || 'failed' in answer) return one
  const two = drawings(await visit(), steps)
  return two.drawings.some((d) => d.failed) ? two : { ...two, second: failed }
}

export const found = (verdict: Verdict, says: string): Finding => ({ check: 'photo', verdict, says })

/** A drawing page: this job's, or the one the old version has of its own. */
export type Page = 'job' | 'own'
const RENDERER = ['src/render/pathtracer.ts', 'src/render/shaders.ts']

/**
 * The pages to draw the old version with, the better first. A job that changes what the renderer keeps for each pixel
 * changes the drawing page with it, and that page then reads the old version wrongly.
 */
export function pagesToTry(files: string[]): Page[] {
  const both = files.some((file) => RENDERER.includes(file)) && files.some((file) => file.startsWith('scripts/check/drawing/'))
  return both ? ['own', 'job'] : ['job', 'own']
}

/** What there is to say of the page the old version was drawn with. `noOwn`: it has no drawing page to try. */
export function drawnWith(used: Page, [first]: Page[], browser: string, noOwn = false): Finding[] {
  const was = `The version this job started from was drawn in ${browser} with`
  if (used === 'own') {
    const because = first === 'own' ? 'this job changes both the renderer and the page that draws it' : 'this job’s doesn’t work with it'
    return [found('passed', `${was} its own drawing page, as ${because}`)]
  }
  if (first !== 'own') return []
  const because = noOwn ? 'it has none of its own' : 'its own didn’t work'
  return [found('look', `${was} this job’s drawing page, as ${because}. This job changes the renderer too, so the old photo may be read wrongly`)]
}

/** Told even where the old version needed one too: it may not be for the same reason. */
const secondTry = ({ second }: Drawn): Finding[] => (second ? [found('look', `The new version’s photo only drew at the second try. The first time: ${second}`)] : [])

// With some passes drawn or none, or nothing heard. Anything else is a refusal.
const late = (failed: string) => /^only \d+ of /.test(failed) || /^no answer in /.test(failed)

/** Where the old version stopped: the step, and what it said. Null where it drew everything, or nothing shows whether it can. */
type Stop = { step: number; failed: string } | null

/** A new version's fault, set against where the old one stopped. What isn't a fault by itself is left as it is. */
function against(finding: Finding, old: Stop, step: number, failed: string): Finding {
  if (finding.verdict !== 'fault' || !old) return finding
  // At the warm-up, which draws the first set, the old one has stopped at the first set in full as well
  const same = old.step === step || (old.step === 0 && step === full(0))
  if (!same && old.step > step) return finding // it drew this one
  const told = (verdict: Verdict, more: string): Finding => ({ ...finding, verdict, says: `${finding.says.replace(/\.$/, '')}. ${more}` })
  if (!same) return told('fault', 'The version before never got as far as this drawing, so it isn’t known whether it was so before.')
  if (!late(old.failed)) return told('look', 'The version before didn’t draw it either, so this job didn’t do it.')
  return late(failed)
    ? told('not checked', 'Neither version drew it in time, so this couldn’t be told.')
    : told('fault', 'The version before ran out of time there, so it isn’t known whether it was so before.')
}

/** What is still worth telling of the new version where the old one couldn't be drawn. `drew`: it was tried, and didn't. */
export function unmatched(names: string[], fresh: Drawn, old: { drew: boolean; failed: string }, browser: string): Finding[] {
  const STEPS = stepsFor(names.length)
  const k = fresh.drawings.findIndex((d) => d.failed)
  // One that couldn't be drawn at all stopped at the warm-up
  const was = old.drew ? { step: 0, failed: old.failed } : null
  const failed = k < 0 ? [] : readings(names[STEPS[k].set], EMPTY, fresh.drawings[k]).map(({ finding }) => against(finding, was, k, fresh.drawings[k].failed))
  return [...failed, ...secondTry(fresh)].map((finding) => ({ ...finding, says: `In ${browser}, ${finding.says}` }))
}

/** A finding about one set, and the two drawings to show for it. */
export interface Told extends About { show?: { file: string; words: [string, string]; a: Drawing; b: Drawing; over: number; colour: number } }

/** Where each version stopped drawing the sets, and what that left undrawn. */
export function stopped(names: string[], before: Drawing[], after: Drawing[]): Told[] {
  const STEPS = stepsFor(names.length)
  const [j, k] = [before, after].map((drawings) => drawings.slice(0, STEPS.length).findIndex((d) => d.failed))
  const told = (step: number, was: Drawing, is: Drawing, version: string, as = (finding: Finding) => finding) => {
    const name = names[STEPS[step].set]
    return readings(name, was, is).map(({ finding }) => ({ key: `${name}: ${version} version stopped`, finding: as(finding) }))
  }
  const was = j < 0 ? null : { step: j, failed: before[j].failed }
  const asBefore = (finding: Finding) => against(finding, was, k, after[k].failed)
  // Each by itself, so that the new one's fault is said even where the old one stopped too
  const why = [...(k < 0 ? [] : told(k, EMPTY, after[k], 'new', asBefore)), ...(j < 0 ? [] : told(j, before[j], EMPTY, 'old'))]
  const first = Math.min(...[j, k].filter((at) => at >= 0))
  if (first >= STEPS.length - 1) return why // nothing was left to draw, or nothing stopped
  const name = names[STEPS[first].set]
  return [...why, { key: `${name}: rest`, finding: found('not checked', `${name}: nothing drawn after this could be checked, as the page stopped there`) }]
}

/** What one browser makes of both versions: the readings, and the pictures. */
export function compared(names: string[], engine: Engine, before: Drawn, after: Drawn) {
  const STEPS = stepsFor(names.length)
  const was = before.drawings, is = after.drawings, name = BROWSER[engine]
  const notes: Finding[] = []

  // The old version drawn twice: what it can't agree with itself about can't be told apart from a change
  let limit = LIMIT, grain = GRAIN, colour = COLOUR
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
    if (one.colours.length && two.colours.length) colour = Math.max(COLOUR, apartColours(one, two).worst)
    if (colour > COLOUR) notes.push(found('not checked', `In ${name}, the version this job started from doesn’t agree with itself: drawn twice, its colours differ by ${Math.round(colour)} of 255, so only a bigger change could be told`))
  }

  const gaps: Told[] = stopped(names, was, is), looks: Told[] = []
  const fine = { gaps: [] as number[], looks: [] as number[] }
  names.forEach((set, i) => {
    const [a, b] = [was[forReadings(i, names.length)], is[forReadings(i, names.length)]], [x, y] = [was[full(i)], is[full(i)]]
    const file = `photo-${i + 1}-${engine}.png`
    const show = { file, words: [`Before (${name})`, `After (${name})`] as [string, string], a: x, b: y, over: grain, colour }
    if (!a.failed && !b.failed) {
      const all = readings(set, a, b, limit)
      if (all.every(({ finding }) => finding.verdict === 'passed')) fine.gaps.push(i)
      else gaps.push(...all.map((about) => ({ ...about, ...(!x.failed && !y.failed && about.finding.verdict === 'fault' && { show }) })))
    }
    if (!x.failed && !y.failed) {
      const finding = judgePicture(set, x, y, grain, colour)
      if (finding.verdict === 'passed') fine.looks.push(i)
      else looks.push({ key: set, finding, ...(finding.verdict === 'look' && { show }) })
    }
  })
  looks.push(...secondTry(after).map((finding) => ({ key: 'second', finding })))
  return { notes, gaps, looks, fine, limit }
}

/** Where the two browsers draw the new version differently. What they did before the job too isn't the job’s fault. */
export function between(names: string[], before: Partial<Record<Engine, Drawn>>, after: Partial<Record<Engine, Drawn>>) {
  const all: Told[] = [], fine: number[] = [], undrawn: string[] = []
  const { chrome, safari } = after
  if (!chrome || !safari) return { all: [{ key: 'engines', finding: found('not checked', 'Safari’s engine and Chrome weren’t compared, as only one of them drew') }] as Told[], fine }
  names.forEach((name, i) => {
    const [a, b] = [chrome.drawings[full(i)], safari.drawings[full(i)]]
    if (a.failed || b.failed) return undrawn.push(`“${name}”`) // the drawing that failed has a finding of its own
    const [x, y] = [before.chrome?.drawings[full(i)], before.safari?.drawings[full(i)]]
    const finding = judgeEngines(name, a, b, x && y ? [x, y] : undefined)
    if (finding.verdict === 'passed') return fine.push(i)
    all.push({ key: name, finding, ...(finding.verdict !== 'not checked' && { show: { file: `photo-${i + 1}-browsers.png`, words: ['Chrome', 'Safari’s engine'], a, b, over: ENGINES, colour: ENGINE_COLOUR } }) })
  })
  if (undrawn.length) all.push({ key: 'engines', finding: found('not checked', `Safari’s engine and Chrome weren’t compared on ${undrawn.join(', ')}, as not both drew`) })
  return { all, fine }
}

interface Said { browser?: string; about: Told } // no browser: both say it

/** One cause, one line: the spots of a set that are at fault are told together, the worst with its figures and the others by name. */
export function together(said: Said[]): Told[] {
  const sets = new Map<string | Told, Said[]>()
  for (const one of said) {
    const key = one.about.spot?.set ?? one.about
    sets.set(key, [...(sets.get(key) ?? []), one])
  }
  return [...sets.values()].map((all) => {
    const worst = all.reduce((a, b) => (b.about.spot!.off > a.about.spot!.off ? b : a))
    const others = [...new Set(all.map(({ browser }) => browser))].flatMap((browser) => {
      const also = all.filter((one) => one !== worst && one.browser === browser).map((one) => at(one.about.spot!.where))
      const only = browser === worst.browser ? '' : browser ? `, in ${browser} only` : ', in both browsers'
      return also.length ? [` Also further from the reading than before${only}: ${also.join('; ')}.`] : []
    })
    const { finding, show = all.find((one) => one.about.show)?.about.show } = worst.about
    return { ...worst.about, show, finding: { ...finding, says: `${finding.says}${others.join('')}` } }
  })
}

const gapsOf = ({ spots }: Drawing) => Object.fromEntries(spots.map((spot) => [spot.where, spot.used > 0 ? spot.gap ?? NaN : NaN]))

/**
 * Both versions' gaps in Chrome, to set against the figures kept with the project. A spot that the comparison with
 * the old version has spoken about, or couldn't compare, is marked, so that it isn't said twice.
 */
export function measure(names: string[], old: Drawn | undefined, fresh: Drawn, results: { gaps: Told[]; limit: number; browser: string }[]): Figures {
  const compared = new Set<string>()
  const gaps: Record<string, Record<string, number>> = {}, was: Record<string, Record<string, number>> = {}
  names.forEach((name, i) => {
    const is = fresh.drawings[forReadings(i, names.length)], before = old?.drawings[forReadings(i, names.length)]
    // One that didn't draw is there with nothing in it, so that `--keep` sees the hole
    gaps[name] = is.failed ? {} : gapsOf(is)
    if (before && !before.failed) was[name] = gapsOf(before)
    if (before && !before.failed && !is.failed) compared.add(name)
  })
  const said = new Set(results.flatMap((r) => r.gaps.map((about) => about.key)))
  return {
    measured: { gaps },
    before: { gaps: old && was },
    told: (set, spot) => (names.includes(set) && !compared.has(set)) || said.has(`${set}: ${spot}`),
    limit: results.find((r) => r.browser === BROWSER.chrome)?.limit,
  }
}

/** One finding for what passed: it names the sets that did in every browser that compared them. */
export function passed(names: string[], fine: number[][], words: (where: string) => string, browsers: string[] = []): Finding[] {
  const sets = names.flatMap((name, i) => (fine.length && fine.every((in_) => in_.includes(i)) ? [name] : []))
  if (!sets.length) return []
  const where = sets.length === names.length ? 'in every set' : `in ${sets.map((name) => `“${name}”`).join(', ')}`
  return [found('passed', words(browsers.length ? `${where}, in ${browsers.join(' and in ')}` : where))]
}
