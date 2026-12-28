/**
 * The figures kept with the project, in `today.json`. Each job is compared with the one before it, so a little worse
 * each time would never show. These are what stays put until somebody says otherwise.
 */

import type { Check } from './needed.ts'
import type { Engine, Finding } from './report.ts'
import { BROWSER, type Sizes, bigger, megabytes, sizesInWords, weighed } from './speed.ts'

export interface Today { gaps: Record<string, Record<string, number>>; ms: Record<Engine, number>; sizes: Sizes } // gaps: by set, then spot, in stops
interface How {
  limit?: number // in stops: wider where two drawings of one version differ by more than a twentieth
  told?: (set: string, spot: string) => boolean // already a fault, or already "couldn't compare": not to be said twice
}

const LIMIT = 0.05
const KEEP = 'If that’s meant, run `npm run check -- --keep`.'
const ENGINES: Engine[] = ['chrome', 'safari']

const names = (...of: (object | undefined)[]) => [...new Set(of.flatMap((o) => Object.keys(o ?? {})))]
const off = (gap: number) => (Math.abs(gap) < 0.005 ? 'level with the reading' : `${Math.abs(gap).toFixed(2)} of a stop ${gap > 0 ? 'brighter' : 'darker'} than the reading`)
const unmatched = (what: string, kept: boolean): Finding => ({
  check: 'photo',
  verdict: 'not checked',
  says: kept
    ? `${what} is among the figures kept with the project, but wasn’t measured. ${KEEP}`
    : `${what} was measured, but isn’t among the figures kept with the project. ${KEEP}`,
})

function gaps(kept: Today['gaps'], now: Today['gaps'], { limit = LIMIT, told }: How): Finding[] {
  const found: Finding[] = []
  let compared = 0, faults = 0
  for (const set of names(kept, now)) {
    const was = kept?.[set], is = now[set]
    const spots = names(was, is).filter((spot) => !told?.(set, spot))
    if (!was || !is) {
      if (spots.length) found.push(unmatched(`The set “${set}”`, !!was))
      continue
    }
    for (const spot of spots) {
      const where = `${set}: at ${spot === 'backdrop' ? 'the backdrop' : spot}`
      if (!(spot in was) || !(spot in is)) found.push(unmatched(`${set}, ${spot}`, spot in was))
      else if (!Number.isFinite(was[spot]) || !Number.isFinite(is[spot])) {
        found.push({ check: 'photo', verdict: 'not checked', says: `${where}, couldn’t compare the photo with the figure kept with the project.` })
      } else {
        compared++
        if (Math.abs(is[spot] - was[spot]) <= limit) continue
        faults++
        found.push({ check: 'photo', verdict: 'fault', says: `${where}, the photo is ${off(is[spot])}. The figure kept with the project is ${off(was[spot]).replace(' than the reading', '')}. ${KEEP}` })
      }
    }
  }
  if (compared && !faults) {
    found.push({ check: 'photo', verdict: 'passed', says: `The photo is within ${limit.toFixed(2)} of a stop of the figure kept with the project at ${compared === 1 ? '1 spot' : `${compared} spots`}.` })
  }
  return found
}

function sizes(kept: Sizes | undefined, now: Sizes): Finding {
  const say = (verdict: Finding['verdict'], says: string): Finding => ({ check: 'size', verdict, says })
  if (!weighed(kept) || !weighed(now)) return say('not checked', `The download couldn’t be set against the figures kept with the project. ${KEEP}`)
  if (bigger(kept, now)) return say('ask', `The download is a tenth bigger or more than the figures kept with the project. ${sizesInWords(kept, now)} ${KEEP}`)
  return say('passed', `The download hasn’t grown by a tenth over the figures kept with the project. ${sizesInWords(kept, now)}`)
}

/** Only what this run measured is judged. Times are left out: they depend on the Mac. */
export function judgeToday(kept: Today, measured: Partial<Today>, how: How = {}): Finding[] {
  return [
    ...(measured.gaps ? gaps(kept.gaps, measured.gaps, how) : []),
    ...(measured.sizes ? [sizes(kept.sizes, measured.sizes)] : []),
  ]
}

/** What `--keep` wouldn't have the whole of, or has a doubt about. A file with holes in it would switch a check off without a word. */
export function holes(measured: Partial<Today>, findings: Finding[] = []): Check[] {
  const unsure = new Set(findings.flatMap((f) => (f.verdict === 'not checked' ? [f.check] : [])))
  const sets = Object.values(measured.gaps ?? {})
  const found: [Check, boolean][] = [
    ['photo', !sets.length || sets.some((spots) => !Object.keys(spots).length || !Object.values(spots).every(Number.isFinite))],
    ['time', !ENGINES.every((engine) => Number.isFinite(measured.ms?.[engine]) && measured.ms![engine] > 0)],
    ['size', !weighed(measured.sizes)],
  ]
  return found.filter(([check, holed]) => holed || unsure.has(check)).map(([check]) => check)
}

/** Every figure, by name, as it is printed. */
function figures(today: Today | null): Map<string, string> {
  const all = new Map<string, string>()
  if (!today) return all
  for (const [set, spots] of Object.entries(today.gaps ?? {})) {
    for (const [spot, gap] of Object.entries(spots)) all.set(`${set}, ${spot}`, `${gap > 0 ? '+' : ''}${Number(gap).toFixed(2)}`)
  }
  for (const engine of ENGINES) if (today.ms?.[engine] !== undefined) all.set(`${BROWSER[engine]}`, `${today.ms[engine].toFixed(1)} ms`)
  if (today.sizes) {
    all.set('before the app opens', `${megabytes(today.sizes.first)} MB`)
    all.set('the whole download', `${megabytes(today.sizes.all)} MB`)
  }
  return all
}

/** For a job that changes the file, so that whoever reads the report sees what it moved. */
export function changed(before: Today | null, after: Today | null): Finding | null {
  if (JSON.stringify(before) === JSON.stringify(after)) return null
  const old = figures(before), now = figures(after)
  const lines = [...new Set([...old.keys(), ...now.keys()])].flatMap((name) => {
    const was = old.get(name) ?? 'none', is = now.get(name) ?? 'none'
    // The unit once, after the new figure
    return was === is ? [] : [`${name}: ${is === 'none' ? was : was.replace(/ (ms|MB)$/, '')} → ${is}`]
  })
  const said = lines.length ? lines.join('; ') : 'only past the last figure shown'
  return { verdict: 'look', says: `This job changes the figures kept with the project, old → new (the photo’s are in stops): ${said}.` }
}
