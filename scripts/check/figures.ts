/** What a run measured, set against the figures kept in `today.json`, and written there with `--keep`. */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CALLED, type Check } from './sums/needed.ts'
import type { Finding } from './sums/report.ts'
import { type Today, changed, holes, judgeToday } from './sums/today.ts'
import { ROOT, git } from './versions.ts'

const FILE = 'scripts/check/today.json'
export const KEPT: Check[] = ['photo', 'time', 'size'] // the checks that `--keep` runs, as their figures are kept

/** Filled in by the checks as they run. `told` and `limit` come from the comparison with the old version. */
export interface Figures { measured: Partial<Today>; told?: (set: string, spot: string) => boolean; limit?: number }

function committed(commit: string): Today | null {
  return git(ROOT, 'ls-tree', '--name-only', commit, '--', FILE).trim() ? JSON.parse(git(ROOT, 'show', `${commit}:${FILE}`)) : null
}

function onDisk(path: string): Today | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const round = (n: number, places: number) => Number(n.toFixed(places))
function rounded({ gaps, ms, sizes }: Today): Today {
  const each = <T, U>(of: Record<string, T>, to: (one: T) => U) => Object.fromEntries(Object.entries(of).map(([name, one]) => [name, to(one)]))
  return { gaps: each(gaps, (spots) => each(spots, (gap) => round(gap, 3))), ms: each(ms, (n) => round(n, 1)) as Today['ms'], sizes }
}

/** `--keep`: writes what this run measured, unless any of it is missing or in doubt. */
function write(measured: Partial<Today>, findings: Finding[]): { written: boolean; says: Finding } {
  const short = holes(measured, findings)
  if (short.length) {
    const says = `Today’s figures weren’t written, as these weren’t fully measured: ${short.map((check) => CALLED[check]).join(', ')}.`
    return { written: false, says: { verdict: 'not checked', says } }
  }
  const path = join(ROOT, FILE), now = rounded(measured as Today)
  const moved = changed(onDisk(path), now)
  writeFileSync(path, `${JSON.stringify(now, null, 2)}\n`)
  return { written: true, says: { verdict: 'look', says: `Today’s figures are written to ${FILE}, ready to commit. ${moved?.says ?? 'They are as they were.'}` } }
}

export function todays({ measured, told, limit }: Figures, findings: Finding[], commits: { before: string; after: string }, keep: boolean): Finding[] {
  const out: Finding[] = []
  if (keep) {
    const { written, says } = write(measured, findings)
    out.push(says)
    if (written) return out
  }
  try {
    const old = committed(commits.before), now = committed(commits.after)
    const moved = changed(old, now)
    if (moved) out.push(moved)
    if (!measured.gaps && !measured.sizes) return out
    // By the new version's own file, so that a job which changes the app and the figures is judged by the new ones
    if (!now) return [...out, { verdict: 'not checked', says: 'No figures are kept with the project, so a slow drift wasn’t looked for.' }]
    return [...out, ...judgeToday(now, measured, { told, limit })]
  } catch (e) {
    return [...out, { verdict: 'not checked', says: `The figures kept with the project couldn’t be read: ${(e as Error).message}` }]
  }
}
