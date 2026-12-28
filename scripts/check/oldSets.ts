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
const NAME = 'A set to check with'
const FOCUS = 3, BLADES = 7 // a distance of their own, and not the round aperture that a set starts with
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

  // Focus and the shape of the aperture, in the releases that have them
  const camera = [...document.querySelectorAll('.gear-row')].find((row) => row.querySelector('.gear-name')?.textContent === 'Camera')
  if (!camera) throw new Error('There is no camera in the gear list')
  camera.click()
  await M.until('The camera’s settings', () => [...document.querySelectorAll('.insp-head h3')].some((heading) => heading.textContent === 'Camera'))
  // The box or list under these words
  const under = (words) => document.getElementById([...document.querySelectorAll('.field label')].find((label) => label.textContent === words)?.htmlFor)
  // Or React wouldn't hear of it
  const put = (box, value, how) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value').set.call(box, value)
    box.dispatchEvent(new Event(how, { bubbles: true }))
  }
  const manual = !!M.button('Manual')
  if (manual) {
    await M.press('Manual')
    const box = await M.until('The box for the focus distance', () => under('Focus distance'))
    box.focus()
    put(box, '${FOCUS}', 'input')
    await M.settle()
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await M.until('The focus distance, taken in', () => box.value.startsWith('${FOCUS}.'))
  }
  const shape = under('Aperture shape')
  if (shape) {
    shape.closest('details').querySelector('summary').click()
    put(shape, '${BLADES}', 'change')
    await M.until('The aperture shape, taken in', () => shape.value === '${BLADES}')
  }

  // Saved under a name as a person does it, as the app reads those by a path of its own
  const menu = await M.until('The button for the Set-ups menu', () => document.querySelector('.setups-btn'))
  menu.click()
  const name = await M.until('The box for a set’s name', () => document.querySelector('#setup-name'))
  put(name, '${NAME}', 'input')
  await M.settle()
  name.form.requestSubmit()
  await M.until('The set under its name in the Set-ups menu', () => [...document.querySelectorAll('.pop-panel .setup')].some((one) => one.textContent.startsWith('${NAME}')))

  await M.wait(600) // the app has saved by then
  const kept = JSON.parse(localStorage.getItem('catchlight:1') ?? 'null')
  const lights = document.querySelectorAll('.gear-row .letter').length
  const whole = (set) => set?.lights?.length === lights && set.panels?.length && !!set.second === two &&
    (!manual || (set.camera.focus === 'manual' && set.camera.focusDistance === ${FOCUS})) && (!shape || set.camera.blades === ${BLADES})
  if (!whole(kept?.scene) || !whole(kept.saved?.find((one) => one.name === '${NAME}')?.scene)) throw new Error('What it saved doesn’t hold everything that was put on the set')
  return kept`

/** What the app finds under `catchlight:1` once that release has had a light, a board and, where it can, a second person added, and the set saved under a name. */
export async function keepSet(v: Version): Promise<unknown> {
  const [answer] = await visit('chrome', [{ folder: await build(v), steps: [{ ...WINDOW, code: MAKE }] }])
  if ('failed' in answer) throw new Error(`Couldn’t keep a set from that release: ${answer.failed}`)
  return answer.ok[0]
}

/** What a kept set holds, in plain words. */
function holding({ lights, panels, second, camera }: Scene): string {
  const boards = panels.map((board) => `a ${board.name.split(',')[0]}`)
  const dials = [...(camera?.focus === 'manual' ? ['focus set by hand'] : []), ...(camera?.blades ? [`a ${camera.blades}-blade aperture`] : [])]
  return list([`${lights.length} lights`, ...boards, second ? '2 people' : '1 person', ...dials])
}

/** Writes one into the folder of kept sets, and says which file that is and what is in it. */
export async function keepFile(commit: string, folder = KEPT): Promise<{ file: string; says: string }> {
  const full = git(ROOT, 'rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim()
  const file = join(folder, `${full.slice(0, 7)}.json`)
  // A past release never changes, so a second one could only put something else in place of the real thing
  if (existsSync(file)) throw new Error(`There is already a set kept from that release, and it stays as it is: ${file}`)
  const kept = (await keepSet(await unpack(full))) as { scene: Scene }
  mkdirSync(folder, { recursive: true })
  writeFileSync(file, `${JSON.stringify(kept)}\n`, { flag: 'wx' })
  return { file, says: `kept a set from that release, with ${holding(kept.scene)}, also saved under a name, in ${file}. Whatever else a set can hold in that release isn’t in it, and has to be added to keepSet first.` }
}

/*
 * Reading a set, in the job's two versions. `sums/steps.test.ts` holds the names in these to the app's own source.
 * So where a job gives one of them another name, the new one goes beside the old: '.gear-row, .kit-row'.
 */

// Everything in the gear list, the readings under the picture, and the camera's dials. The words of one element are one piece,
// however many React wrote it in.
const GEAR = `
  const words = (e) => {
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), found = new Map()
    while (walk.nextNode()) found.set(walk.currentNode.parentElement, (found.get(walk.currentNode.parentElement) ?? '') + walk.currentNode.data)
    return [...found.values()].map((one) => one.trim()).filter(Boolean)
  }
  await M.until('The gear list', () => document.querySelector('.gear-row .gear-name'))
  await M.until('A reading under the picture', () => document.querySelector('.meter > *'))
  await M.until('A dial', () => document.querySelector('.ring-top'))
  await M.rest(${QUIET})
  await M.up() // or it stopped while the list was being drawn
  const rows = [...document.querySelectorAll('.gear-row')].map((row) => {
    const letter = row.querySelector('.letter'), name = row.querySelector('.gear-name')
    return { letter: letter?.textContent.trim(), name: name ? words(name) : [], cells: words(row).slice(letter ? 1 : 0) }
  })
  return { rows, readings: [...document.querySelectorAll('.meter > *')].map(words), dials: [...document.querySelectorAll('.ring-top')].map(words) }`

const attempt = (body: string) => `
  try {
    await M.up()
    ${body}
  } catch (e) {
    return { trouble: e.message, kind: e.kind ?? 'shut' }
  }`

// As the page opens
const READ = attempt(GEAR)

const MENU = `
  const button = await M.until('The button for the Set-ups menu', () => document.querySelector('.setups-btn'))
  const open = async () => {
    button.click()
    return M.until('The Set-ups menu', () => document.querySelector('.pop-panel .setup') && [...document.querySelectorAll('.pop-panel .setup')])
  }
  const press = async (one) => {
    one.click()
    // It needn't close by itself, but may take a moment to
    const by = performance.now() + 1000
    while (document.querySelector('.pop-panel') && performance.now() < by) await M.wait(50)
    if (document.querySelector('.pop-panel')) button.click()
    await M.until('The menu, closing,', () => !document.querySelector('.pop-panel'))
    await M.settle()
  }`

// With nothing saved there is nothing to press: only whether the menu opens
const OPENS = attempt(`${MENU}
    await open()
    button.click()
    return {}`)

/** Once more, from the Set-ups menu. Something else goes on first, or a press that did nothing would leave the set there, and look right. */
const fromMenu = (name: string) => attempt(`${MENU}
    const theirs = (one) => one.textContent.includes(${JSON.stringify(name)})
    const all = await open()
    if (!all.some(theirs)) return { trouble: 'It isn’t in the menu', kind: 'unlisted' }
    await press(all.find((one) => !theirs(one)))
    await press((await open()).find(theirs))
    ${GEAR}`)

interface Scene { lights: unknown[]; panels: { name: string }[]; second?: unknown; camera?: { focus?: string; blades?: number } }
interface Row { letter?: string; name: string[]; cells: string[] }
interface Shown { rows: Row[]; readings: string[][]; dials: string[][] }
/** `shut`: the page was blank, stopped or had an empty list. `unlisted`: the menu hasn't the set. `unsure`: there was no telling. */
interface Trouble { trouble: string; kind: 'shut' | 'unlisted' | 'unsure' }
type Got = Shown | Trouble
/** One visit's answers, a step each. first: what a first try came to, where it took a second. */
interface Seen { got: Got[]; first?: string }

interface How { kept?: string; patience?: number; limit?: number } // so that a test needn't take a minute

const step = (code: string, patience: number, shot?: string) => ({ ...WINDOW, code: `M.end = performance.now() + ${patience * 1000}\n${code}`, shot })

function came(answer: Answer, steps: number): Seen {
  if ('failed' in answer) return { got: Array<Got>(steps).fill({ trouble: answer.failed, kind: 'shut' }) }
  const got = (answer.ok as (Shown | { trouble: string; kind?: string })[]).map((said): Got => {
    if (!('trouble' in said)) return said
    const { trouble, kind } = said
    return { trouble, kind: kind === 'shut' || kind === 'unlisted' ? kind : 'unsure' }
  })
  return { got, first: answer.first }
}

const wrong = (got: Got[]): Trouble | undefined => got.find((one): one is Trouble => 'trouble' in one && one.kind !== 'unsure')

/** Opens them all, and those that didn't open once more by themselves, as the Mac may have been busy. */
async function open(visits: Visit[], limit?: number): Promise<Seen[]> {
  const look = async (some: Visit[]) => (await visit('chrome', some, { limit, together: 6 })).map((answer, i) => came(answer, some[i].steps.length))
  const seen = await look(visits)
  for (const [i, { got }] of seen.entries()) {
    const failed = wrong(got)
    // `visit` gives a page that never answers a second try, but stops once two of a folder's have failed twice. Those after them
    // have had one, and another half minute each would keep the answer from whoever asked.
    if (!failed || failed.trouble.startsWith('no answer')) continue
    const [again] = await look([visits[i]])
    seen[i] = wrong(again.got) ? again : { got: again.got, first: failed.trouble }
  }
  return seen
}

const found = (verdict: Finding['verdict'], says: string, see?: string): Finding => ({ check: 'sets', verdict, says, ...(see && { see: [see] }) })
const list = (words: string[]) => [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' and ')
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * When each release was made, in London, oldest first. The time is only said where two were made on the same day.
 * A name that git has no commit for is left out.
 */
function days(commits: string[]): { day: Map<string, string>; unknown: [string, string][] } {
  const say = (when: Date, how: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...how }).format(when)
  const unknown: [string, string][] = []
  const made = commits.flatMap((commit) => {
    try {
      return [{ commit, when: new Date(git(ROOT, 'log', '-1', '--format=%cI', commit, '--').trim()) }]
    } catch {
      unknown.push([commit, 'there is no release by that name here'])
      return []
    }
  })
  const all = made.sort((a, b) => a.when.getTime() - b.when.getTime()).map(({ commit, when }) => ({ commit, day: say(when, { day: 'numeric', month: 'long' }), time: say(when, { hour: '2-digit', minute: '2-digit' }) }))
  return { day: new Map(all.map(({ commit, day, time }) => [commit, all.filter((other) => other.day === day).length > 1 ? `${day} at ${time}` : day])), unknown }
}

/** A kept file: the set as it was left on, and the one saved under a name. */
interface Kept { scene: Scene; saved?: { name: string; scene: Scene }[] }

function kept(file: string): Kept {
  const set = JSON.parse(readFileSync(file, 'utf8')) as Kept
  if ([set.scene, ...(set.saved ?? []).map((one) => one.scene)].some((scene) => !Array.isArray(scene?.lights) || !Array.isArray(scene.panels))) throw new Error('it holds no set')
  return set
}

// What the gear list calls whoever is on set: one of them alone, or the first and the second of two.
// Where a job gives one another name, the new one goes beside the old.
const PEOPLE = [['Subject'], ['Person 1'], ['Person 2']]
const [, , SECOND] = PEOPLE
// And what it calls the last row, in a studio and outdoors
const GROUND = [['Backdrop and room'], ['Outdoors']]

const isPerson = (row: Row) => PEOPLE.flat().includes(row.name[0])
const isGround = (row: Row) => GROUND.flat().includes(row.name[0])
// Releases have split a board's name in two in different places
const plainly = (words: string) => words.replaceAll(',', '').replace(/\s+/g, ' ').trim()

/** How much less the gear list shows than the file holds, in words, or nothing. `plain` is the list with nothing saved, in the same version. */
function short(holds: Scene, { rows }: Shown, plain: Shown): string | null {
  const lights = rows.filter((row) => row.letter).length
  const others = rows.filter((row) => !row.letter)
  // Each row can be one board only, as two may have the same name
  const boards = holds.panels.flatMap((board) => {
    const at = others.findIndex((row) => plainly(row.name.join(' ')) === plainly(board.name))
    if (at < 0) return [`no ${board.name.split(',')[0]}`]
    others.splice(at, 1)
    return []
  })
  const person = holds.second && !others.some((row) => SECOND.includes(row.name[0])) ? ['1 person where the set has 2'] : []
  const missing = [...boards, ...person]
  // What is missing by name may only have another name now. A row that nothing else explains stands in for one.
  const unexplained = others.filter((row) => !isPerson(row) && !isGround(row) && !plain.rows.some((other) => other.name[0] === row.name[0])).length

  const said = lights < holds.lights.length ? [`${many(lights, 'light')} where the set has ${holds.lights.length}`] : []
  if (missing.length > unexplained) said.push(...(unexplained ? [`${missing.length - unexplained} fewer of its reflectors, flags and people than it has`] : missing))
  return said.length ? `it shows ${list(said)}` : null
}

/** Pairs by what a row is for: a light by its letter, anything else by its name. */
function paired(before: Row[], after: Row[]): { both: [Row, Row][]; lost: Row[]; extra: Row[] } {
  const extra = [...after], both: [Row, Row][] = [], lost: Row[] = []
  const key = (row: Row) => row.letter ?? row.name[0]
  for (const row of before) {
    const at = extra.findIndex((other) => key(other) === key(row))
    if (at < 0) lost.push(row)
    else both.push([row, extra.splice(at, 1)[0]])
  }
  return { both, lost, extra }
}

/** The pieces that one has and the other hasn't, as often as that is so. */
function without(some: string[], others: string[]): string[] {
  const left = [...others]
  return some.filter((one) => {
    const at = left.indexOf(one)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}

const quoted = (words: string[]) => list(words.map((one) => `“${one}”`))
function instead(was: string[], is: string[]): string {
  if (!was.length) return `now also has ${quoted(is)}`
  return is.length ? `had ${quoted(was)} and now has ${quoted(is)}` : `no longer has ${quoted(was)}`
}

/** Every name, setting, reading and dial that isn't as it was. */
function changes(before: Shown, after: Shown): string[] {
  const rows = paired(before.rows, after.rows)
  const gear = [
    ...rows.both.flatMap(([a, b]) => {
      const was = without(a.cells, b.cells), is = without(b.cells, a.cells)
      return was.length || is.length ? [`in the gear list, ${a.letter ? `light ${a.letter}` : `“${a.name[0]}”`} ${instead(was, is)}`] : []
    }),
    ...rows.lost.map((row) => `the gear list no longer has “${row.cells.join(', ')}”`),
    ...rows.extra.map((row) => `the gear list now has “${row.cells.join(', ')}”`),
  ]
  return [...gear, ...labelled('under the picture', before.readings, after.readings), ...labelled('on the dials', before.dials, after.dials)]
}

/** What differs between things that each begin with their name. */
function labelled(where: string, before: string[][], after: string[][]): string[] {
  const left = new Map(before.map(([name, ...values]) => [name, values.join(' ')]))
  const differ = after.flatMap(([name, ...values]) => {
    const was = left.get(name), is = values.join(' ')
    left.delete(name)
    if (was === undefined) return [`${where}, there is now a reading for “${name}”`]
    return was === is ? [] : [`${where}, “${name}” read “${was}” and now reads “${is}”`]
  })
  return [...differ, ...[...left.keys()].map((name) => `${where}, the reading for “${name}” has gone`)]
}

/** A finding about one set, in words that do for several: `{}` is where the sets are named. */
interface Said { verdict: Finding['verdict']; one: string; many: string; change?: string }
const say = (verdict: Said['verdict'], one: string, several = one): Said => ({ verdict, one, many: several })

/** What has gone from the new version's gear list, by name where it can be told. */
function fault(old: Shown, now: Shown, plain: Shown, less: string): Said {
  const { lost, extra } = paired(old.rows, now.rows)
  const everywhere = (row: Row) => !row.letter && plain.rows.some((other) => other.name[0] === row.name[0])
  const gone = list(lost.filter((row) => !everywhere(row)).map((row) => row.name[0]))
  // Where a row that every page has turns up in another's place, as “Subject” does for two people, the names would mislead
  if (gone && !extra.some((row) => everywhere(row) || isPerson(row))) return say('fault', `{} opens without its ${gone}`, `{} open without their ${gone}`)
  return say('fault', `{} opens with less than it holds: ${less}`, `{} open with less than they hold: ${less}`)
}

/** What one way of opening one set comes to. */
function judge(holds: Scene, old: Got, now: Got, plain: { old: Shown; now: Shown }): Said[] {
  const lacking = (got: Got, start: Shown) => ('trouble' in got ? got.trouble : short(holds, got, start))
  if ('trouble' in old && old.kind === 'unsure') {
    const too = lacking(now, plain.now)
    const nor = too && !('trouble' in now && now.kind === 'unsure') ? `. Nor did the new one open it: ${too}` : ''
    return [say('not checked', `{} couldn’t be checked in the old version: ${old.trouble}${nor}`)]
  }
  if ('trouble' in now && now.kind === 'unsure') return [say('not checked', `{} couldn’t be checked in the new version: ${now.trouble}`)]
  const before = lacking(old, plain.old), after = lacking(now, plain.now)
  if (before) {
    if (after) return [say('not checked', `The version this job started from doesn’t open {} either: ${before}`)]
    return [say('not checked', `{} couldn’t be compared, as only the new version opens it. The old one: ${before}`, `{} couldn’t be compared, as only the new version opens them. The old one: ${before}`)]
  }
  const was = old as Shown
  if ('trouble' in now) {
    if (now.kind === 'unlisted') return [say('fault', '{} is no longer in the Set-ups menu', '{} are no longer in the Set-ups menu')]
    return [say('fault', `{} no longer opens. What the page did: ${now.trouble}`, `{} no longer open. What the page did: ${now.trouble}`)]
  }
  if (after) return [fault(was, now, plain.old, after)]
  return changes(was, now).map((change) => ({ ...say('look', '{} opens differently', '{} open differently'), change }))
}

const WAYS = [' as the page opens', ' when opened from the Set-ups menu']

interface Heard { said: Said; days: Set<string>; ways: Set<number>; tried: Map<string, number>; commit: string }

/**
 * Says each thing once, with every set that has it. Changes that the same sets have, in the same ways, share a finding.
 * A way is named only where a set was also opened in another, which did not have it.
 */
function told(all: { said: Said; day: string; way: number; ways: number; commit: string }[]): { verdict: Finding['verdict']; says: string; commit: string; way: number }[] {
  const each = new Map<string, Heard>()
  for (const { said, day, way, ways, commit } of all) {
    const key = [said.verdict, said.one, said.change].join()
    const heard = each.get(key) ?? { said, days: new Set(), ways: new Set(), tried: new Map(), commit }
    heard.days.add(day)
    heard.ways.add(way)
    heard.tried.set(day, ways)
    each.set(key, heard)
  }
  const only = ({ said, ways, tried }: Heard) =>
    (ways.size === 1 && !said.one.includes('Set-ups menu') && [...tried.values()].some((n) => n > 1) ? WAYS[[...ways][0]] : '')
  const together = new Map<string, Heard & { changes: string[] }>()
  for (const heard of each.values()) {
    const { said, days } = heard
    const key = [said.verdict, said.one, ...days, only(heard)].join()
    const one = together.get(key) ?? { ...heard, changes: [] }
    if (said.change) one.changes.push(said.change)
    together.set(key, one)
  }
  return [...together.values()].map((heard) => {
    const { said, days, ways, changes, commit } = heard, several = days.size > 1
    const sets = several ? `sets saved on ${list([...days])}` : `a set saved on ${[...days][0]}`
    // The way goes before whatever explains
    const [first, ...rest] = (several ? said.many : said.one).split(/(?=[:.] )/)
    const words = `${first.replace('{}', sets)}${only(heard)}${rest.join('')}${changes.length ? `: ${changes.join('; ')}` : ''}`
    const ended = /[.!?]$/.test(words) ? words : `${words}.`
    return { verdict: said.verdict, says: `${ended[0].toUpperCase()}${ended.slice(1)}`, commit, way: Math.min(...ways) }
  })
}

const LEFT_OUT = ' The pictures leave the photo out, which has a check of its own.'

/** Two built folders, and where the pictures go. */
export async function oldSets(before: string, after: string, folder: string, { kept: from = KEPT, patience = PATIENCE, limit }: How = {}): Promise<Finding[]> {
  const commits = existsSync(from) ? readdirSync(from).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort() : []
  if (!commits.length) return [found('not checked', 'There are no sets kept from past releases to try')]
  const { day, unknown } = days(commits)

  return temporary('old-sets', async (shots) => {
    // With nothing saved first: where a gear list can't be read even then, that says nothing about the sets
    const plain = await open([before, after].map((built) => ({ folder: built, steps: [step(READ, patience), step(OPENS, patience)] })), limit)
    const sides = ['old', 'new'], [old, now] = plain.map(({ got }) => got[0])
    if ('trouble' in old || 'trouble' in now) {
      return plain.flatMap(({ got: [gear] }, i) => ('trouble' in gear
        ? [found('not checked', `The ${sides[i]} version’s gear list couldn’t be read even with nothing saved, so no older set could be checked: ${gear.trouble}`)]
        : []))
    }
    const findings = plain.flatMap(({ got: [, menu] }, i) => ('trouble' in menu
      ? [found('not checked', `The ${sides[i]} version’s Set-ups menu couldn’t be opened even with nothing saved, so no set was opened from it: ${menu.trouble}`)]
      : []))
    const menu = !findings.length

    const unused = (name: string, why: string) => findings.push(found('not checked', `The kept set “${name}.json” couldn’t be used: ${why}`))
    unknown.forEach(([commit, why]) => unused(commit, why))
    const sets = [...day.keys()].flatMap((commit) => {
      try {
        const set = kept(join(from, `${commit}.json`))
        const named = set.saved?.[0]
        if (!named) findings.push(found('not checked', `The set saved on ${day.get(commit)} holds none saved under a name, so the Set-ups menu wasn’t tried with it`))
        // What each way of opening it should show
        return [{ commit, set, named, holds: [set.scene, ...(named && menu ? [named.scene] : [])] }]
      } catch (e) {
        unused(commit, (e as Error).message)
        return []
      }
    })

    const shot = (commit: string, side: number, way: number) => join(shots, `${commit}-${side}-${way}.png`)
    const seen = await open(sets.flatMap(({ commit, set, named, holds }) => [before, after].map((built, side) => ({
      folder: built, kept: set,
      steps: holds.map((_, way) => step(way ? fromMenu(named!.name) : READ, patience, shot(commit, side, way))),
    }))), limit)

    const all: Parameters<typeof told>[0] = [], fine: string[] = []
    sets.forEach(({ commit, named, holds }, i) => {
      const [was, is] = [seen[2 * i], seen[2 * i + 1]], when = day.get(commit)!
      const said = holds.flatMap((scene, way) => judge(scene, was.got[way], is.got[way], { old, now }).map((one) => ({ said: one, day: when, way, ways: holds.length, commit })))
      if (!said.length && is.first && !was.first) said.push({ said: say('look', `{} opened in the new version only at the second try. The first: ${is.first}`), day: when, way: 0, ways: 1, commit })
      all.push(...said)
      // Only one that was opened every way counts as seen to be as it was
      if (!said.length && named) fine.push(when)
    })

    const sheets: Sheet[] = []
    for (const { verdict, says, commit, way } of told(all)) {
      const pictures = ['Before', 'After'].map((words, side) => ({ words, file: shot(commit, side, way) })).filter(({ file }) => existsSync(file))
      if (verdict === 'not checked' || !pictures.length) {
        findings.push(found(verdict, says))
        continue
      }
      const name = `set-saved-${day.get(commit)!.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${way ? '-from-the-menu' : ''}.png`
      if (!sheets.some(({ to }) => to === join(folder, name))) sheets.push({ to: join(folder, name), pictures })
      findings.push(found(verdict, `${says}${LEFT_OUT}`, name))
    }
    if (fine.length) {
      const which = fine.length === commits.length ? `All ${fine.length} sets saved by past releases show` : `${many(fine.length, 'set')} saved by past releases ${fine.length === 1 ? 'shows' : 'show'}`
      const ways = menu ? ', both as the page opens and from the Set-ups menu' : ' as the page opens'
      findings.push(found('passed', `${which} the same as before: the gear list with its settings, the readings under the picture, and the camera’s dials (aperture with what is sharp, shutter and ISO)${ways} (saved on ${list(fine)})`))
    }
    try {
      await sideBySide(sheets)
    } catch (e) {
      // What was found stands without them
      const made = (one: Finding) => one.see?.every((name) => existsSync(join(folder, name))) !== false
      return [...findings.map((one) => (made(one) ? one : found(one.verdict, one.says.replace(LEFT_OUT, '')))), found('not checked', `Not every picture could be put together: ${(e as Error).message}`)]
    }
    return findings
  })
}
