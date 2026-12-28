/** Opens every screen of both versions at three widths, in Chrome and in Safari's engine, and says what changed. */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { visit, type Answer, type Engine, type Step } from './browsers.ts'
import { against, sideBySide, type Sheet } from './pictures.ts'
import { called, drawings, inTurn, judge, pairUp, type Got, type Result, type Seen, type Side, type View, type Width } from './sums/layout.ts'
import type { Finding } from './sums/report.ts'
import { BROWSER, inFull, tell } from './sums/tell.ts'
import { temporary } from './versions.ts'

const SIDES: Side[] = ['before', 'after']
const ENGINES: Engine[] = ['chrome', 'safari']

/** What the app finds saved, for each of the sets it is opened with. */
const LAYOUTS: Record<string, { scene?: { name: string } }> = JSON.parse(readFileSync(new URL('./layouts.json', import.meta.url), 'utf8'))
const SETS: Record<string, string> = {
  two: 'with two people', // first, as it has what a saved set brings, and a name in the gear list for everything
  first: 'as it first opens',
  one: 'with one person',
  long: 'with a long name',
  outdoor: 'with lights outdoors',
  typed: 'with a light of your own',
  wide: 'with a landscape picture',
}
const EVERY = Object.keys(SETS), FULL = ['two', 'outdoor'] // the second are those that every kind of screen is opened with
const SHOWN = SETS.two // the one whose pictures are always kept

// In pixels. `tall` is a window that the whole page has room in, for its picture, and `open` one with everything in the settings open.
const SIZES: Record<Width, { w: number; tall: number; open: number }> = {
  phone: { w: 390, tall: 3200, open: 3600 },
  tablet: { w: 820, tall: 2400, open: 2400 },
  desktop: { w: 1280, tall: 1500, open: 2000 },
}
const OVER: View['of'][] = ['lists', 'menu'] // these lie open over the page
const LIST = 2200 // for one of them, with its button scrolled to the top
const WIDTHS = Object.keys(SIZES) as Width[]
const USUAL = 900 // as high as a window usually is, to judge what is out of sight in
const height = ({ of, width }: View) => (OVER.includes(of) ? LIST : SIZES[width][of === 'settings' ? 'open' : 'tall'])

const TOGETHER = 6 // pages open in each browser: most of a step is waiting
const PATIENCE = 22 // seconds for a view to open and come to rest. `visit` allows a step 30, and wouldn't know what kept it.
// How long nothing may have changed, in milliseconds. A map and a card are drawn in several goes.
const QUIET: Record<View['of'], number> = { set: 150, settings: 150, lists: 150, menu: 150, location: 500, card: 700, place: 700 }
const AFRESH = 50 // and once a page that was still is laid out again

/** Two versions of a page may differ only because a minute went by, so each opens at the same moment of a summer morning in London. */
const MORNING = `
  const now = Date.now.bind(Date), on = Date.UTC(2027, 5, 21, 9) - now()
  window.Date = new Proxy(Date, {
    construct: (D, how) => (how.length ? new D(...how) : new D(now() + on)),
    apply: (D) => String(new D(now() + on)),
    get: (D, name) => (name === 'now' ? () => now() + on : Reflect.get(D, name)),
  })`

/*
 * What follows runs in the page, wherever the view before has left it, and does no harm where its view is open already.
 * It has to open both versions. So where a job gives something another name, the new one goes beside the old:
 * '.gear-row, .kit-row' for a class, and 'Shot card', 'Card' for a button.
 */

const LOCATION = `
  if (!document.querySelector('.maplibregl-canvas')) await M.press('Location')
  // The app colours the map once it has loaded
  await M.until('The map', () => (broken(), document.querySelector('.maplibregl-canvas')?.style.filter))`

const CARD = `
  if (!document.querySelector('.card-sheet')) await M.press('Shot card')
  await M.until('The card’s picture', () => document.querySelector('.card-sheet img'))
  // What shows through from under the card isn't the card, not even the top bar that it hangs from
  document.body.style.visibility = 'hidden'
  document.querySelector('dialog.card').style.visibility = 'visible'`

// The person's shape comes by itself, and nothing asks for a new drawing when it does. Turning the view has them drawn, with their shadow.
const PLACE = `
  if (!document.querySelector('.city canvas')) {
    await M.press('Location')
    await M.press('3D')
    await M.until('The 3D place', () => (broken(), document.querySelector('.city canvas')))
    await M.rest(${QUIET.place})
    broken()
    const unsteady = (why) => { throw Object.assign(new Error(why), { kind: 'unsteady' }) }
    const person = () => performance.getEntriesByType('resource').some((file) => /figure[^/]*\\.bin/.test(file.name) && file.responseEnd)
    while (!person()) performance.now() > M.end ? unsteady('the person never came') : await M.wait(50)
    const turn = async (button) => {
      if (!button) unsteady('it has no button to turn the view with')
      button.click()
      await M.settle(300)
    }
    await turn(M.button('Through the lens'))
    await turn(M.button('Look round'))
  }`

const MENU = `
  const button = await M.until('Its button', () => document.querySelector('.setups-btn'))
  button.click()
  const list = await M.until('The menu', () => document.querySelector('.pop-panel'))`

const row = (i: number) => `
  const row = await M.until('That row of the gear list', () => document.querySelectorAll('.gear-row')[${i}])
  row.click()
  await M.until('Its settings', () => row.getAttribute('aria-pressed') === 'true' && document.querySelector('.inspector'))
  for (const more of document.querySelectorAll('.inspector details')) more.open = true`

/** The list behind one of the buttons over the gear list, or the form that it has for a light of your own. */
const list = (i: number, form: boolean) => `
  const button = await M.until('That button', () => document.querySelectorAll('.gear-add .pop > button')[${i}])
  // A list gets what room there is under its button, so that has to go up, even past the end of the page. The bar stays above it.
  if (!document.querySelector('#further')) document.body.append(Object.assign(document.createElement('div'), { id: 'further', style: 'position: absolute; top: 0; width: 1px; height: 9999px' }))
  button.style.scrollMarginTop = '120px'
  button.scrollIntoView()
  await M.settle(0)
  button.click()
  const list = await M.until('Its list', () => document.querySelector('.pop-panel'))
  // Whichever of the two was open last is still open
  const stands = () => !!list.querySelector('form') === ${form}
  if (!stands()) list.querySelector('.add > .link').click()
  await M.until('${form ? 'The form' : 'The list'}', stands)`

const START = `
  for (const button of document.querySelectorAll('.pop > [aria-expanded=true]')) button.click()
  document.activeElement?.blur()
  document.querySelector('#further')?.remove()
  scrollTo(0, 0)
  for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0
  // What the app says where the map or the 3D place should be
  const broken = () => {
    const said = document.querySelector('.stage .photo-wait strong') ?? document.querySelector('.stage [role=alert] h2')
    if (said) throw new Error(said.textContent)
  }`

// Everything in the gear list by the words that name it, and the buttons over it
const GEAR = `
  rows: [...document.querySelectorAll('.gear-row')].map((row) => {
    const letter = row.querySelector('.letter'), name = row.querySelector('.gear-name') ?? row
    return [letter, name.firstChild, letter ? null : name.querySelector('small')].map((part) => part?.textContent.trim()).filter(Boolean)
  }),
  buttons: [...document.querySelectorAll('.gear-add .pop > button')].map((button) => [button.textContent.trim()]),`

type None = Extract<Got, { kind: string }>
/** Something to open and look at, and how. A version without it has no way to. `why` says what kept it from being tried in either. */
interface Stop { view: View; how: Partial<Record<Side, string>>; why?: None }
/** What is looked at in one page, one after the other. */
interface Trip { set: string; width: Width; stops: Stop[] }
interface Gear { rows: string[][]; buttons: string[][]; words: string[] } // words: all that Set says
type Said = ({ seen: Seen; outgrown: boolean } & Partial<Gear>) | None

function step({ view, how }: Stop, side: Side, { set, width }: Trip, patience: number, h: number, shot?: string): Step {
  const saved = LAYOUTS[set].scene?.name, over = OVER.includes(view.of)
  const code = `
    // Others in the same page would only wait as long, and then for the same reason
    if (M.stuck) return { trouble: '', kind: 'untried' }
    M.end = performance.now() + ${patience * 1000}
    try {
      await M.up()
      ${saved ? `if (!document.body.textContent.includes(${JSON.stringify(saved)})) throw new Error('the saved set isn’t there')` : ''}
      ${START}
      ${how[side]}
      document.activeElement?.style.setProperty('caret-color', 'transparent') // it blinks
      await M.rest(${QUIET[view.of]})
      M.afresh()
      await M.rest(${AFRESH})
      await M.up() // or it stopped when the view was opened
      return { seen: M.seen(${over}), outgrown: M.outgrown(${over ? 'list' : ''}),${view.of === 'set' ? GEAR : ''} }
    } catch (e) {
      M.stuck = true
      return { trouble: e.message, kind: e.kind ?? 'shut' }
    }`
  return { w: SIZES[width].w, h, code, shot }
}

/** A trip for each width and set, with one stop in it. */
function trips(of: View['of'], name: string, how: string, sets: string[]): Trip[] {
  return WIDTHS.flatMap((width) => sets.map((set) => ({ set, width, stops: [{ view: { of, name, width, with: SETS[set] }, how: { before: how, after: how } }] })))
}

/** Tells two of the same name apart. */
const numbered = (names: string[]) => names.map((name, i) => {
  const before = names.slice(0, i).filter((other) => other === name).length
  return before ? `${name} (${before + 1})` : name
})

/** Whether one version says as much of something as the other. Then it hasn't gone from there, only the name that it is found by. */
function says(words: string[], here: Gear, there: Gear): boolean {
  const count = (gear: Gear, one: string) => gear.words.filter((other) => other === one).length
  return words.every((one) => count(there, one) >= Math.max(1, count(here, one)))
}

/** Everything in the gear list with its settings open, then the lists behind the buttons. */
function throughGear({ set, width }: Trip, { before, after }: Partial<Record<Side, Gear>> = {}): Trip {
  const trip = (stops: Stop[]) => ({ set, width, stops })
  const view = (of: View['of'], name: string): View => ({ of, name, width, with: SETS[set] })
  const none = (of: 'settings' | 'lists', kind: None['kind'], by?: Side): Stop => ({ view: view(of, of === 'settings' ? 'Everything in the gear list' : 'Every list behind the gear buttons'), how: {}, why: { trouble: '', kind, by } })
  if (!before || !after) {
    const by = before ? 'after' : after ? 'before' : undefined
    return trip([none('settings', 'untried', by), none('lists', 'untried', by)])
  }
  const paired = (which: 'rows' | 'buttons') => {
    const [a, b] = [before, after].map((gear) => numbered(gear[which].map((words) => words.join(', '))))
    return pairUp(a, b).map(([i, j]) => {
      const lost: Side | undefined = j === null && says(before[which][i!], before, after) ? 'after' : i === null && says(after[which][j!], after, before) ? 'before' : undefined
      return { name: j === null ? a[i!] : b[j], at: { before: i, after: j }, lost }
    })
  }
  const stop = (of: View['of'], { name, at, lost }: ReturnType<typeof paired>[number], how: (at: number, side: Side) => string): Stop => (lost
    ? { view: view(of, name), how: {}, why: { trouble: '', kind: 'lost', by: lost } }
    : { view: view(of, name), how: Object.fromEntries(SIDES.flatMap((side) => (at[side] === null ? [] : [[side, how(at[side], side)]]))) })
  const rows = paired('rows'), buttons = paired('buttons')
  // The settings that show beside a list must be those of the same thing in both, and not of one that only one of them has
  const beside = rows.find(({ at }) => at.before !== null && at.after !== null)
  const listed = (form: boolean) => (i: number, side: Side) => (beside ? row(beside.at[side]!) : '') + list(i, form)
  return trip([
    ...rows.map((one) => stop('settings', { ...one, name: `“${one.name}” with all settings open` }, row)),
    ...(rows.length ? [] : [none('settings', 'lost')]),
    ...buttons.map((one) => stop('lists', { ...one, name: `The list behind “${one.name}”` }, listed(false))),
    ...buttons.slice(0, 1).map((one) => stop('lists', { ...one, name: 'The form for a light of your own' }, listed(true))),
    ...(buttons.length ? [] : [none('lists', 'lost')]),
  ])
}

interface How { patience?: number; sets?: string[] } // so that a test needn't take a minute
interface Looked { view: View; engine: Engine; got: Record<Side, Got | null>; pictures: Record<Side, string>; again?: Result['again'] }

/**
 * Goes through every view of both versions in one browser. Those of a kind that doesn't open are given up after the first.
 * `stopped` is why the browser gave out, if it did, and then `looked` has only the views it had got to.
 */
async function look(engine: Engine, folders: Record<Side, string>, shots: string, { patience = PATIENCE, sets = EVERY }: How): Promise<{ views: View[]; looked: Looked[]; stopped?: string }> {
  const got = new Map<Stop, Partial<Record<Side, Got>>>(), first = new Map<Stop, Partial<Record<Side, string>>>(), numbers = new Map<Stop, number>()
  const gear = new Map<Trip, Partial<Record<Side, Gear>>>(), opened = new Map<Trip, Side[]>()
  const picture = (stop: Stop, side: Side) => {
    if (!numbers.has(stop)) numbers.set(stop, numbers.size)
    return join(shots, `${engine}-${side}-${numbers.get(stop)}.png`)
  }

  interface Way { trip: Trip; side: Side; stops: Stop[] }
  /** Keeps why something didn't open at the first try. Whatever came before that stands. */
  const failed = (stop: Stop, side: Side, said: string) => first.set(stop, { [side]: said, ...first.get(stop) })
  /** Writes down what came of one. Says whether that will do, or is worth another try. */
  function note({ trip, side, stops }: Way, answer: Answer): boolean {
    const keep = (stop: Stop, said: Got) => got.set(stop, { ...got.get(stop), [side]: said })
    const where = stops.length > 1 ? ', somewhere on the way through the gear list' : ''
    if ('failed' in answer) {
      stops.forEach((stop) => keep(stop, { trouble: `${answer.failed}${where}`, kind: 'shut' }))
      return true // `visit` has given it as many tries as could tell anything
    }
    if (answer.first) stops.forEach((stop) => failed(stop, side, `${answer.first}${where}`))
    const said = answer.ok as Said[]
    stops.forEach((stop, i) => {
      const [tall, usual] = [said[i], said[stops.length + i]]
      if (answer.noMap.length) keep(stop, { trouble: answer.noMap.join(' '), kind: 'map' })
      else if ('kind' in tall) keep(stop, tall)
      else if ('kind' in usual) keep(stop, usual)
      else keep(stop, { seen: usual.seen, tall: tall.seen, outgrown: tall.outgrown })
      if ('rows' in tall) gear.set(trip, { ...gear.get(trip), [side]: { rows: tall.rows!, buttons: tall.buttons!, words: tall.seen.parts.map(({ words }) => words) } })
    })
    const fine = !answer.noMap.length && said.every((one) => 'seen' in one)
    // One thing in the gear list that doesn't open is no reason to leave out the other ways through it
    if (fine || (stops.length > 1 && said.some((one) => 'seen' in one))) opened.set(trip, [...(opened.get(trip) ?? []), side])
    return fine
  }
  async function take(ways: Way[], again: boolean) {
    if (!ways.length) return
    const answers = await visit(engine, ways.map(({ trip, side, stops }) => ({
      folder: folders[side], kept: LAYOUTS[trip.set], before: MORNING,
      // The pictures first, as a page that opens in a tall window has everything in it from the start
      steps: [...stops.map((stop) => step(stop, side, trip, patience, height(stop.view), picture(stop, side))), ...stops.map((stop) => step(stop, side, trip, patience, USUAL))],
    })), { together: TOGETHER })
    const grief = ways.filter((way, i) => !note(way, answers[i]))
    if (!again) return
    for (const { side, stops } of grief) {
      for (const stop of stops) {
        const said = got.get(stop)![side]!
        if ('kind' in said && said.kind === 'shut') failed(stop, side, said.trouble)
      }
    }
    // Once more, as the Mac may have been busy, or a map service slow
    await take(grief, false)
  }
  const go = (all: Trip[]) => take(all.flatMap((trip) => SIDES.map((side) => ({ trip, side, stops: trip.stops.filter(({ how }) => side in how) }))).filter(({ stops }) => stops.length), true)
  /** The versions that it didn't open in, though they have something of it. */
  const shut = (trip: Trip) => SIDES.filter((side) => trip.stops.some(({ how }) => side in how) && !opened.get(trip)?.includes(side))
  const opens = (trip: Trip) => !shut(trip).length

  const some = FULL.filter((one) => sets.includes(one))
  const set = trips('set', 'Set', '', sets), [start] = set, full = set.filter((trip) => some.includes(trip.set))
  const others = [trips('menu', 'The Set-ups menu', MENU, some), trips('location', 'Location', LOCATION, sets), trips('card', 'The shot card', CARD, some), trips('place', 'The 3D place', PLACE, some)]
  const settings = full.map((trip) => throughGear(trip))
  /** Now that there are names to go by. */
  const named = (from: number, to?: number) => full.slice(from, to).forEach((trip, i) => { settings[from + i] = throughGear(trip, gear.get(trip)) })
  let stopped: string | undefined
  try {
    // One page of each kind before the rest of them: a version that hangs must be known for it in a minute or two, wherever it does
    await go([start])
    if (opens(start)) {
      named(0, 1)
      await go([...set.slice(1), ...others.map(([one]) => one), settings[0]])
      named(1)
      await go([settings, ...others].flatMap(([one, ...more]) => (opens(one) ? more : [])))
    }
  } catch (e) {
    stopped = (e as Error).message
  }

  /** Why something wasn't tried: the one that it had to wait for didn't open, and in which version, if it was only one. */
  const untried = ([one]: Trip[]): None => {
    const [by, both] = shut(opens(start) ? one : start)
    return { trouble: '', kind: 'untried', by: both ? undefined : by }
  }
  const stops = [set, settings, ...others].flatMap((kind) => kind.flatMap((trip) => trip.stops.map((stop) => ({ stop, why: (opens(start) && stop.why) || untried(kind) }))))
  const looked = stops.filter(({ stop }) => !stopped || got.has(stop)).map(({ stop, why }): Looked => {
    const sides = got.get(stop) ?? { before: why, after: why }
    return { view: stop.view, engine, got: { before: sides.before ?? null, after: sides.after ?? null }, pictures: { before: picture(stop, 'before'), after: picture(stop, 'after') }, again: first.get(stop) }
  })
  return { views: stops.map(({ stop }) => stop.view), looked, stopped }
}

const found = (verdict: Finding['verdict'], says: string, see: string[] = []): Finding => ({ check: 'screens', verdict, says, ...(see.length && { see }) })
const fileName = (view: View, engine: Engine) => `${[view.name, view.width, view.with, ...(engine === 'safari' ? ['in Safari'] : [])].join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replaceAll(' ', '-')}.png`

/** Says what came of all the views, and puts the pictures that show it into the report's folder. */
async function judged(all: View[], looked: Looked[], folder: string): Promise<Finding[]> {
  const views = [...new Map(all.map((view) => [called(view), view])).values()].sort(inTurn)
  const both = (view: View) => looked.filter((one) => called(one.view) === called(view))
  const results = views.flatMap(both).map(({ view, engine, got: { before, after }, pictures, again }): Result => {
    const result: Result = { view, engine, alike: true, again, ...judge(before, after) }
    if (result.miss || !before || !after || 'kind' in before || 'kind' in after) return result
    try {
      // How much of a drawing lies under an open list depends on the list. Set and its settings show the same ones.
      return { ...result, ...against(pictures.before, pictures.after, OVER.includes(view.of) ? [] : drawings(before.tall, after.tall)) }
    } catch (e) {
      return { ...result, unread: (e as Error).message }
    }
  })
  const full = inFull(results)
  if (full) writeFileSync(join(folder, 'screens.txt'), full)

  const sheets = new Map<string, Sheet>()
  /** Has this one's pictures put together, and says what that will be called. */
  const shows = ({ view, engine, pictures }: Looked): string[] => {
    const name = fileName(view, engine), there = SIDES.filter((side) => existsSync(pictures[side]))
    if (!there.length || results.some((result) => result.unread && result.engine === engine && called(result.view) === called(view))) return []
    sheets.set(name, { to: join(folder, name), pictures: there.map((side) => ({ words: side === 'before' ? 'Before' : 'After', file: pictures[side] })) })
    return [name]
  }
  const standard = (some: View[]) => some.filter((view) => view.with === SHOWN && !['settings', 'lists'].includes(view.of)).flatMap((view) => both(view).slice(0, 1)).flatMap(shows)
  standard(views) // whatever came of them
  const findings = tell(results, views).map(({ verdict, says, view, engine, fine = [] }) =>
    found(verdict, says, view ? [...shows(both(view).find((one) => one.engine === engine)!), 'screens.txt'] : standard(fine)))
  try {
    await sideBySide([...sheets.values()], looked[0].engine)
    return findings
  } catch (e) {
    // What was found stands without them
    const made = (name: string) => statSync(join(folder, name), { throwIfNoEntry: false })?.isFile()
    return [...findings.map(({ verdict, says, see }) => found(verdict, says, see?.filter(made))), found('not checked', `Not every picture could be put together: ${(e as Error).message}`)]
  }
}

/** Two built folders, and where the pictures go. */
export async function screens(before: string, after: string, folder: string, how: How = {}): Promise<Finding[]> {
  return temporary('screens', async (shots) => {
    const all = await Promise.all(ENGINES.map(async (engine) => ({ engine, ...await look(engine, { before, after }, shots, how) })))
    const used = all.filter(({ looked }) => looked.length)
    const gaveOut = all.filter(({ stopped }) => stopped).map(({ engine, looked, stopped }) =>
      found('not checked', `${looked.length ? `${BROWSER[engine]} gave out before it had looked at everything` : `Nothing was looked at in ${BROWSER[engine]}`}: ${stopped}`))
    // Only now that every page is closed: comparing pictures would keep this process from answering them
    return [...(used.length ? await judged(used.flatMap(({ views }) => views), used.flatMap(({ looked }) => looked), folder) : []), ...gaveOut]
  })
}
