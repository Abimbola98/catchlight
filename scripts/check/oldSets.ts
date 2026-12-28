/** Keeps real sets from past releases, and checks that the job's two versions still open them. */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { visit, type Answer, type Visit } from './browsers.ts'
import { sideBySide, type Sheet } from './pictures.ts'
import type { Finding } from './sums/report.ts'
import { ROOT, build, git, temporary, unpack, type Version } from './versions.ts'

/** One file for each release that saved differently, named for its commit. They are never made again. */
export const KEPT = fileURLToPath(new URL('./old-sets/', import.meta.url))

const WINDOW = { w: 1280, h: 1500 } // room for all of Set, for its picture
const PATIENCE = 12 // seconds for the gear list to be there and still
const QUIET = 150 // milliseconds with nothing changing

/*
 * Keeping a set. This runs in past releases, whose buttons never change their names. Each press has to be
 * seen to do something, or the file would hold less than it should and nobody would know.
 */
const MAKE = `
  M.end = performance.now() + 20000
  await M.ready()
  const rows = () => document.querySelectorAll('.gear-row').length
  const grows = async (what, act) => {
    const had = rows()
    await act()
    await M.until(what, () => rows() > had)
    await M.settle()
  }
  const first = (button) => async () => {
    await M.press(button)
    const choice = await M.until('The list behind “' + button + '”', () => document.querySelector('.pop-panel button'))
    choice.click()
  }
  await grows('Another light in the gear list', first('Add light'))
  await grows('A board in the gear list', first('Add reflector or flag'))
  const two = !!M.button('Add person')
  if (two) await grows('A second person in the gear list', () => M.press('Add person'))
  await M.wait(600) // the app has saved by then
  const kept = JSON.parse(localStorage.getItem('catchlight:1') ?? 'null')
  const lights = document.querySelectorAll('.gear-row .letter').length
  if (kept?.scene?.lights?.length !== lights || !kept.scene.panels?.length || !!kept.scene.second !== two) throw new Error('What it saved doesn’t hold everything that was put on the set')
  return kept`

/** What the app finds under `catchlight:1` once that release has had a light, a board and, where it can, a second person added. */
export async function keepSet(v: Version): Promise<unknown> {
  const [answer] = await visit('chrome', [{ folder: await build(v), steps: [{ ...WINDOW, code: MAKE }] }])
  if ('failed' in answer) throw new Error(`Couldn’t keep a set from that release: ${answer.failed}`)
  return answer.ok[0]
}

/** Writes one into the folder of kept sets, and says which file that is. */
export async function keepFile(commit: string, folder = KEPT): Promise<string> {
  const full = git(ROOT, 'rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim()
  const file = join(folder, `${full.slice(0, 7)}.json`)
  // A past release never changes, so a second one could only put something else in place of the real thing
  const there = () => new Error(`There is already a set kept from that release, and it stays as it is: ${file}`)
  if (existsSync(file)) throw there()
  const kept = await keepSet(await unpack(full))
  mkdirSync(folder, { recursive: true })
  writeFileSync(file, `${JSON.stringify(kept)}\n`, { flag: 'wx' })
  return file
}

/*
 * Reading a set, in the job's two versions. `sums/steps.test.ts` holds the names in it to the app's own source.
 * So where a job gives one of them another name, the new one goes beside the old: '.gear-row .gear-name, .kit-row .kit-name'.
 */
const READ = `
  try {
    await M.up()
    await M.until('The gear list', () => document.querySelector('.gear-row .gear-name'))
    await M.rest(${QUIET})
    await M.up() // or it stopped while the list was being drawn
    const names = [...document.querySelectorAll('.gear-row .gear-name')]
    return { rows: names.map((name) => [...name.childNodes].map((part) => part.textContent.trim()).filter(Boolean)) }
  } catch (e) {
    return { trouble: e.message, kind: e.kind ?? 'shut' }
  }`

/** `shut`: the page was blank, stopped or had an empty list. `unsure`: there was no telling. */
type Got = { rows: string[][] } | { trouble: string; kind: 'shut' | 'unsure' }
interface Seen { got: Got; first?: string } // first: what a first try came to, where it took a second

interface How { kept?: string; patience?: number; limit?: number } // so that a test needn't take a minute

const reading = (patience: number, shot?: string) => ({ ...WINDOW, code: `M.end = performance.now() + ${patience * 1000}\n${READ}`, shot })

function came(answer: Answer): Seen {
  if ('failed' in answer) return { got: { trouble: answer.failed, kind: 'shut' } }
  const said = answer.ok[0] as { rows: string[][] } | { trouble: string; kind: string }
  const got: Got = 'rows' in said ? said : { trouble: said.trouble, kind: said.kind === 'shut' ? 'shut' : 'unsure' }
  return { got, first: answer.first }
}

/** Opens them all, and those that didn't open once more by themselves, as the Mac may have been busy. */
async function open(visits: Visit[], limit?: number): Promise<Seen[]> {
  const seen = (await visit('chrome', visits, { limit })).map(came)
  for (const [i, { got }] of seen.entries()) {
    // A page that gave no answer has had its two tries from `visit` already
    if ('rows' in got || got.trouble.startsWith('no answer')) continue
    const [again] = (await visit('chrome', [visits[i]], { limit })).map(came)
    seen[i] = 'rows' in again.got ? { got: again.got, first: got.trouble } : again
  }
  return seen
}

const found = (verdict: Finding['verdict'], says: string, see?: string): Finding => ({ check: 'sets', verdict, says, ...(see && { see: [see] }) })
const list = (words: string[]) => [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' and ')
const quoted = (rows: string[][]) => list(rows.map((row) => `“${row.join(', ')}”`))

/** When each release was made, in London, oldest first. The time is only said where two were made on the same day. */
function days(commits: string[]): Map<string, string> {
  const say = (when: Date, how: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...how }).format(when)
  const made = commits.map((commit) => ({ commit, when: new Date(git(ROOT, 'log', '-1', '--format=%cI', commit, '--').trim()) }))
  const all = made.sort((a, b) => a.when.getTime() - b.when.getTime()).map(({ commit, when }) => ({ commit, day: say(when, { day: 'numeric', month: 'long' }), time: say(when, { hour: '2-digit', minute: '2-digit' }) }))
  return new Map(all.map(({ commit, day, time }) => [commit, all.filter((other) => other.day === day).length > 1 ? `${day} at ${time}` : day]))
}

/** What the new version's gear list has that the old one's hasn't, and the other way round. */
function apart(before: string[][], after: string[][]): { lost: string[][]; extra: string[][] } {
  const extra = [...after], lost: string[][] = []
  for (const row of before) {
    const at = extra.findIndex((other) => other.join() === row.join())
    if (at < 0) lost.push(row)
    else extra.splice(at, 1)
  }
  return { lost, extra }
}

/** What a set that opened in both versions says, or nothing where it is as it was. */
function changed(day: string, before: string[][], after: string[][]): Omit<Finding, 'check'> | null {
  const { lost, extra } = apart(before, after)
  if (!lost.length && !extra.length) return null
  const fewer = before.length - after.length
  if (fewer > 0) {
    // One that only has other words now, such as another modifier, is still there
    const others = extra.map(([name]) => name)
    const gone = lost.filter(([name]) => {
      const at = others.indexOf(name)
      if (at >= 0) others.splice(at, 1)
      return at < 0
    })
    if (gone.length === fewer) return { verdict: 'fault', says: `A set saved on ${day} opens without its ${list(gone.map(([name]) => name))}.` }
    return { verdict: 'fault', says: `A set saved on ${day} opens with less in its gear list. It had ${quoted(lost)}${extra.length ? `, and now has ${quoted(extra)}` : ''}.` }
  }
  const says = [lost.length && `no longer ${quoted(lost)}`, extra.length && `now ${quoted(extra)}`].filter(Boolean).join(', and ')
  return { verdict: 'look', says: `A set saved on ${day} opens with other words in its gear list: ${says}.` }
}

/** What one kept set comes to. */
function judge(day: string, before: Seen, after: Seen): Omit<Finding, 'check'> | null {
  const [old, now] = [before.got, after.got]
  const unsure = (side: string, got: Got) => ('kind' in got && got.kind === 'unsure' ? { verdict: 'not checked' as const, says: `A set saved on ${day} couldn’t be checked in the ${side} version: ${got.trouble}` } : null)
  const untold = unsure('old', old) ?? unsure('new', now)
  if (untold) return untold
  if ('trouble' in old) {
    return { verdict: 'not checked', says: 'trouble' in now ? `Neither version opens a set saved on ${day}: ${now.trouble}` : `A set saved on ${day} couldn’t be compared, as only the new version opens it` }
  }
  if ('trouble' in now) return { verdict: 'fault', says: `A set saved on ${day} no longer opens. What the page did: ${now.trouble}` }
  const differs = changed(day, old.rows, now.rows)
  if (differs) return differs
  return after.first && !before.first ? { verdict: 'look', says: `A set saved on ${day} opened in the new version only at the second try. The first: ${after.first}` } : null
}

/** Two built folders, and where the pictures go. */
export async function oldSets(before: string, after: string, folder: string, { kept = KEPT, patience = PATIENCE, limit }: How = {}): Promise<Finding[]> {
  const commits = existsSync(kept) ? readdirSync(kept).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort() : []
  if (!commits.length) return [found('not checked', 'There are no sets kept from past releases to try')]
  const day = days(commits)

  return temporary('old-sets', async (shots) => {
    // With nothing saved first: where a gear list can’t be read even then, that says nothing about the sets
    const plain = await open([before, after].map((built) => ({ folder: built, steps: [reading(patience)] })), limit)
    const broken = plain.flatMap(({ got }, i) => ('trouble' in got
      ? [found('not checked', `The ${i ? 'new' : 'old'} version’s gear list couldn’t be read even with nothing saved, so no older set could be checked: ${got.trouble}`)]
      : []))
    if (broken.length) return broken

    const findings: Finding[] = [], sheets: Sheet[] = [], fine: string[] = []
    const sets = [...day.keys()].flatMap((commit) => {
      try {
        return [{ commit, set: JSON.parse(readFileSync(join(kept, `${commit}.json`), 'utf8')) as unknown }]
      } catch (e) {
        findings.push(found('not checked', `The set saved on ${day.get(commit)} couldn’t be read: ${(e as Error).message}`))
        return []
      }
    })
    const shot = (commit: string, side: number) => join(shots, `${commit}-${side}.png`)
    const seen = await open(sets.flatMap(({ commit, set }) => [before, after].map((built, side) => ({ folder: built, kept: set, steps: [reading(patience, shot(commit, side))] }))), limit)
    sets.forEach(({ commit }, i) => {
      const when = day.get(commit)!, said = judge(when, seen[2 * i], seen[2 * i + 1])
      if (!said) return fine.push(when)
      const pictures = ['Before', 'After'].map((words, side) => ({ words, file: shot(commit, side) })).filter(({ file }) => existsSync(file))
      if (said.verdict === 'not checked' || !pictures.length) return findings.push(found(said.verdict, said.says))
      const name = `set-saved-${when.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`
      sheets.push({ to: join(folder, name), pictures })
      findings.push(found(said.verdict, said.says, name))
    })
    if (fine.length) {
      findings.push(found('passed', fine.length === commits.length
        ? `All ${fine.length} sets saved by past releases open as before`
        : `${fine.length === 1 ? '1 set' : `${fine.length} sets`} saved by past releases ${fine.length === 1 ? 'opens' : 'open'} as before (saved on ${list(fine)})`))
    }
    try {
      await sideBySide(sheets)
    } catch (e) {
      // What was found stands without them
      return [...findings.map((one) => (one.see?.every((name) => existsSync(join(folder, name))) === false ? found(one.verdict, one.says) : one)), found('not checked', `Not every picture could be put together: ${(e as Error).message}`)]
    }
    return findings
  })
}
