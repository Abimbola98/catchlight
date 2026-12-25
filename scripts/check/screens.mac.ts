import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Engine } from './browsers.ts'
import type { Seen } from './sums/layout.ts'

// Before the modules load: they must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-screens-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { visit } = await import('./browsers.ts')
const { screens } = await import('./screens.ts')
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }))
// Longer than any of it can take, so that what went wrong is what the check says and not that a test ran out of time
vi.setConfig({ testTimeout: 300_000 })
// No map service may be asked anything: here they are out of reach, and one address never says even that
vi.stubGlobal('fetch', (url: string) => (url.endsWith('never') ? new Promise(() => {}) : Promise.reject(new Error('no network'))))

function folder(name: string, files: Record<string, string> = {}) {
  mkdirSync(join(temp, name))
  for (const [file, text] of Object.entries(files)) writeFileSync(join(temp, name, file), text)
  return join(temp, name)
}

describe.each<Engine>(['chrome', 'safari'])('in %s', (engine) => {
  const blank = folder(`blank-${engine}`, { 'index.html': '<!doctype html><title>Blank</title><style>body { margin: 0; font: 16px/20px Helvetica } p { margin: 0 }</style><body>' })
  /** What a page of 400 by 300 answers to each of these. */
  async function ask(codes: string[]): Promise<unknown[]> {
    const [answer] = await visit(engine, [{ folder: blank, steps: codes.map((code) => ({ w: 400, h: 300, code })) }])
    if ('failed' in answer) throw new Error(answer.failed)
    return answer.ok
  }

  const BOX = 'width: 60px; white-space: nowrap; overflow'
  const at = (top: number, more = '') => `position: absolute; top: ${top}px; ${more}`
  const cases: [what: string, html: string, words: string[], wrong?: string[]][] = [
    ['words that a box cuts off', `<p style="${BOX}: hidden">Words in a box</p>`, ['Words in a box'], ['cut | p | Words in a box']],
    ['words that end in “…” on purpose', `<p style="${BOX}: hidden; text-overflow: ellipsis">Words in a box</p>`, ['Words in a box']],
    ['words that can be scrolled to', `<p style="${BOX}: auto">Words in a box</p>`, ['Words in a box']],
    ['words squeezed to nothing', `<p style="${BOX}: hidden; width: 0">Words in a box</p>`, [], ['hidden altogether | p | Words in a box']],
    ['words for a screen reader', `<p style="${BOX}: hidden; ${at(0)} width: 1px; height: 1px">Words in a box</p>`, []],
    ['words past the side', `<p style="${at(0, 'left: -30px')}">Words past the side</p>`, ['Words past the side'], ['off the window | p | Words past the side']],
    ['a page that is too wide', `<p style="width: 500px">Words</p>`, ['Words'], ['wider than the window | html | ']],
    ['words over others', `<p style="${at(0)}">First words</p><p style="${at(8)}">Second words</p>`, ['First words', 'Second words'], ['over each other | p / p | First words / Second words']],
    ['words that are only close', `<p style="${at(0)}">First words</p><p style="${at(16)}">Second words</p>`, ['First words', 'Second words']],
    ['a sentence that wraps round a bold word', '<p style="width: 90px">Words and <b>some bold ones</b> and more of them</p>', ['Words and', 'and more of them', 'some bold ones']],
    ['a sentence written in pieces', '<p id="pieces"></p>', ['1/4 +0.3']],
    ['what nobody sees', '<p style="display: none">A</p><p style="visibility: hidden">B</p><p style="opacity: 0">C</p><details><summary>D</summary>E</details>', ['D']],
    ['a list that is open over the page', '<p>Under it</p><div style="position: fixed; top: 0">In the list</div>', ['Under it', 'In the list']],
    ['a bar that stays while the page scrolls', '<p style="position: sticky; top: 0">The bar</p><p style="height: 2000px">Under the bar</p>', ['The bar', 'Under the bar']],
    ['a dialog', '<p>Under it</p><dialog>In the dialog</dialog>', ['In the dialog']],
    ['a list to choose from', '<select><option>One<option selected>Two</select>', ['Two']],
    ['a box to type in', '<input value="0.94 m"><input placeholder="Find a light">', ['0.94 m', 'Find a light']],
    ['a drawing, with words in it', '<svg width="90" height="30"><path d="M0 0h9v9"/><text y="20">f/8</text></svg>', ['', 'f/8']],
    ['a box with something in it, and one with nothing', '<div style="border: 1px solid"><p>Words</p></div><i style="display: block; height: 9px; background: black"></i>', ['Words', '']],
  ]
  it('sees what a person sees, and what is wrong with it', async () => {
    const found = await ask(cases.map(([, html]) => `
      document.body.innerHTML = ${JSON.stringify(html)}
      document.querySelector('#pieces')?.append('1/4', ' +', '0.3')
      document.querySelector('dialog')?.showModal()
      scrollTo(0, 20)
      await M.settle(0)
      return M.seen()`)) as Seen[]
    expect(found.map(({ parts, wrong }, i) => [cases[i][0], parts.map(({ words }) => words), wrong])).toEqual(cases.map(([what, , words, wrong = []]) => [what, words, wrong]))
    // As much of the box as can be seen, or all that can be scrolled to
    expect([found[0].parts[0].box[2], found[2].parts[0].box[2] > 90]).toEqual([60, true])
  })

  it('waits until a page has come to rest', async () => {
    const [n] = await ask(['let n = 0; const timer = setInterval(() => { document.body.dataset.n = ++n; if (n === 6) clearInterval(timer) }, 40); await M.rest(100); return n'])
    expect(n).toBe(6)
  })

  it.each([
    ['it was still changing', 'setInterval(() => { document.body.dataset.n = performance.now() }, 5)'],
    ['it still said “Adding it up…”', `document.body.innerHTML = '<p>Adding it up…</p>'`],
    ['something in it still moved or faded', 'document.body.animate([{ opacity: 0.5 }, { opacity: 1 }], 99999)'],
    ['it was still waiting for an answer', `fetch('https://tiles.openfreemap.org/never')`],
    ['a picture was still on its way', `document.body.append(Object.assign(new Image(), { src: '_outside/tiles.openfreemap.org/never' }))`],
  ])('owns up that %s', async (why, code) => {
    expect(await ask([`${code}; M.end = performance.now() + 400; return M.rest(100).then(() => 'at rest', ({ message, kind }) => [message, kind])`])).toEqual([[why, 'restless']])
  })

  it('gives up on what never comes, and at once when the app has stopped', async () => {
    const press = (html: string, patience: number) => `document.body.innerHTML = '${html}'; M.end = performance.now() + ${patience}; return M.press('Go').catch((e) => e.message)`
    const stopped = '<div role="alert"><strong>The app has stopped.</strong> <span>Reload the page</span></div>'
    expect(await ask([press('<button hidden>Go</button>', 200), press('<button onclick="this.textContent = 1"> Go </button>', 200), 'return document.body.textContent', press(stopped, 60_000)])).toEqual(['A button that says “Go” never came', null, '1', 'The app has stopped. Reload the page'])
  })

  it('leaves a page where it was scrolled to when it lays it out again', async () => {
    expect(await ask([`document.body.innerHTML = '<p style="height: 2000px">Words</p>'; scrollTo(0, 700); M.afresh(); await M.settle(0); return [scrollY, M.seen().parts.length]`])).toEqual([[700, 1]])
  })
})

/** As much of the app as the steps go by. */
const PAGE = `<!doctype html><title>App</title>
<style>body { margin: 0; font: 16px/20px Helvetica } ul { margin: 0; padding: 0; list-style: none } .top { background: #eee } .pop-panel { position: fixed; top: 200px; left: 10px; background: #fff }</style>
<header class="top"><b id="name"></b> <button>Location</button> <button>Shot card</button></header>
<section class="stage">The plan</section>
<div class="col-gear">
  <div class="gear-add"><div class="pop"><button aria-expanded="false">Add light</button></div><div class="pop"><button aria-expanded="false">Add flag</button></div></div>
  <ul><li><button class="gear-row"><b class="letter">A</b><span class="gear-name">Lamp<small>small</small></span></button></li><li><button class="gear-row"><span class="gear-name">Camera</span></button></li></ul>
  <section class="inspector"></section>
</div>
<script src="app.js"></script>`
const CODE = `
const find = (s) => document.querySelector(s), stage = find('.stage')
find('#name').textContent = JSON.parse(localStorage.getItem('catchlight:1') ?? '{}').scene?.name ?? 'My set'
const does = {
  Location() { find('.col-gear').hidden = true; stage.innerHTML = '<canvas class="maplibregl-canvas" style="filter: none"></canvas><button>3D</button>' },
  '3D'() {
    stage.innerHTML = '<div class="city"><canvas></canvas><button>Look round</button><button>Through the lens</button></div>'
    fetch('figure-1.bin')
  },
  'Shot card'() {
    document.body.insertAdjacentHTML('beforeend', '<dialog class="card"><div class="card-sheet"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2290%22 height=%2290%22/%3E"></div></dialog>')
    find('dialog').showModal()
  },
  Other() { find('.pop-panel').innerHTML = '<div class="add"><form>Its name</form><button class="link">Other</button></div>' },
}
addEventListener('click', ({ target }) => {
  does[target.textContent]?.()
  const row = target.closest('.gear-row')
  if (row) {
    for (const other of document.querySelectorAll('.gear-row')) other.ariaPressed = other === row
    find('.inspector').innerHTML = '<details><summary>More</summary>About ' + row.textContent + '</details>'
  }
  if (!target.ariaExpanded) return
  const open = target.ariaExpanded === 'false'
  target.ariaExpanded = open
  find('.pop-panel')?.remove()
  if (open) target.insertAdjacentHTML('afterend', '<div class="pop-panel"><div class="add">' + target.textContent + ' from here<button class="link">Other</button></div></div>')
})`

let versions = 0
/** The made-up app, with some of its words changed. */
function app(...changes: [from: string, to: string][]) {
  const made = changes.reduce(([page, code], [from, to]) => {
    expect((page + code).includes(from)).toBe(true)
    return [page.replaceAll(from, to), code.replaceAll(from, to)]
  }, [PAGE, CODE])
  return folder(`app-${++versions}`, { 'index.html': made[0], 'app.js': made[1], 'figure-1.bin': '' })
}
const where = () => folder(`report-${++versions}`)
const said = (findings: { verdict: string; says: string }[]) => findings.map(({ verdict, says }) => `${verdict}: ${says}`)

/** `screens`, where each browser can be used so many times, and is busy from then on. */
async function busyAfter(left: Record<Engine, number>): Promise<typeof screens> {
  vi.resetModules()
  vi.doMock('./browsers.ts', async (original) => {
    const real = await original<typeof import('./browsers.ts')>()
    const some: typeof visit = (engine, ...how) => (left[engine]-- > 0 ? real.visit(engine, ...how) : Promise.reject(new Error('it is busy')))
    return { ...real, visit: some }
  })
  const module = await import('./screens.ts')
  vi.doUnmock('./browsers.ts')
  return module.screens
}

const SAME = 'Nothing there is gone, new, reworded, resized, moved or drawn differently, and no words are newly cut off, out of sight or over others. The photo is left out here, and has a check of its own'

describe('screens', () => {
  it('says of every screen what became of it', async () => {
    const report = where()
    const findings = await screens(app(), app(
      ['Camera</span></button></li>', 'Floor</span></button></li><li><button class="gear-row"><span class="gear-name">Lens</span></button></li>'],
      [`'<canvas class="maplibregl-canvas" style="filter: none"></canvas>`, `'<p class="photo-wait"><strong>The map could not load.</strong> Try again</p>`],
      ['class="city"', 'class="city" style="background: tan"'],
    ), report)
    expect(said(findings)).toEqual([
      'not checked: “Lens” with all settings open at phone width, with two people, is new, so there was nothing to compare it with. The same in 5 more views',
      'fault: Location at phone width, as it first opens, doesn’t open any more: The map could not load',
      'not checked: Location at phone width, with one person, wasn’t tried, as one before it couldn’t be looked at. The same in 19 more views',
      'look: Set at phone width, as it first opens, has changed. New: “Lens”. Other words: “Camera” is now “Floor”. The same in 49 more views',
      'look: “Floor” with all settings open at phone width, with two people, has changed. Other words: “About Camera” is now “About Floor”. Moved: 1 part',
      'look: The 3D place at phone width, with two people, looks different, though nothing in it moved. The same in 5 more views',
      `passed: The shot card at phone, tablet and desktop width, in Chrome and Safari’s engine. ${SAME}`,
    ])
    const see = findings.map((finding) => finding.see ?? [])
    expect(see[1]).toEqual(['location-phone-as-it-first-opens.png', 'screens.txt'])
    // Set has changed, so its pictures are kept as well, but what passed doesn't point to them
    expect(see.at(-1)).toEqual(['phone', 'tablet', 'desktop'].map((width) => `the-shot-card-${width}-with-two-people.png`))
    expect([...see.flat(), 'set-tablet-with-two-people.png'].filter((name) => !existsSync(join(report, name)))).toEqual([])
  })

  it('names the one in which the app stops, and what a map service gave no answer for', async () => {
    const asks: [string, string] = [`fetch('figure-1.bin')`, `fetch('figure-1.bin'); fetch('https://tiles.openfreemap.org/planet')`]
    const stops: [string, string] = ['if (!target.ariaExpanded) return', `if (target.textContent === 'Add flag') document.body.innerHTML = '<div role="alert">The app has stopped.</div>'; if (!target.ariaExpanded) return`]
    expect(said(await screens(app(asks), app(asks, stops), where()))).toEqual([
      'not checked: “A, Lamp” with all settings open at phone width, with two people, wasn’t tried, as one before it couldn’t be looked at. The same in 28 more views',
      'fault: The list behind “Add flag” at phone width, with two people, doesn’t open any more: The app has stopped. The same in 5 more views',
      'not checked: The 3D place at phone width, with two people, wasn’t checked, because a map service gave no answer. Trying again may be enough',
      `passed: Set as it opens, Location and the shot card at phone, tablet and desktop width, in Chrome and Safari’s engine. ${SAME}`,
    ])
  })

  it('knows within seconds that a version has stopped, and which', async () => {
    const stopped = app(['<header class="top">', '<div role="alert">The app has stopped.</div><header hidden>'])
    const others = 'not checked: Set at phone width, with one person, wasn’t tried, as one before it couldn’t be looked at. The same in 64 more views'
    expect(said(await screens(app(), stopped, where()))).toEqual(['fault: Set at phone width, as it first opens, doesn’t open any more: The app has stopped', others])
    expect(said(await screens(stopped, app(), where()))).toEqual(['not checked: Set at phone width, as it first opens, couldn’t be compared, as only the new version opens it: The app has stopped', others])
  })

  it.each([
    ['can’t be used', 0, 'Nothing was looked at in Safari’s engine: it is busy', 'in Chrome. '],
    ['gives out halfway', 1, 'Safari’s engine gave out before it had looked at everything: it is busy', 'in Chrome and Safari’s engine. '],
  ])('keeps what was found when a browser %s', async (_, rounds, says, where_) => {
    // Chrome gives out as well, after its first round, so that this takes seconds
    const all = said(await (await busyAfter({ chrome: 1, safari: rounds }))(app(), app(), where()))
    expect(all).toContain(`not checked: ${says}`)
    expect(all.find((one) => one.startsWith('passed'))).toContain(`passed: Set as it opens in 1 of 7 views at phone width, ${where_}`)
  })

  it('keeps what it found when the pictures can’t be put together', async () => {
    const report = where()
    mkdirSync(join(report, 'set-phone-as-it-first-opens.png')) // where a picture has to go
    const findings = await screens(app(), app(['<header class="top">', '<div role="alert">The app has stopped.</div><header hidden>']), report)
    expect(findings.map(({ verdict, see }) => [verdict, see])).toEqual([['fault', ['screens.txt']], ['not checked', ['screens.txt']], ['not checked', undefined]])
    expect(findings.at(-1)!.says).toMatch(/^The pictures couldn’t be put together: /)
  })

  it('owns up when it finds nothing to open in the gear list', async () => {
    const renamed: [string, string][] = [['class="gear-row"', 'class="gear-line"'], ['class="gear-add"', 'class="gear-more"']]
    const all = said(await (await busyAfter({ chrome: Infinity, safari: 0 }))(app(...renamed), app(...renamed), where()))
    expect(all).toEqual([
      'not checked: Everything in the gear list at phone width, with two people, couldn’t be found. The same in 5 more views',
      'not checked: Every list behind the gear buttons at phone width, with two people, couldn’t be found. The same in 5 more views',
      `passed: Set as it opens, Location, the shot card and the 3D place at phone, tablet and desktop width, in Chrome. ${SAME}`,
      'not checked: Nothing was looked at in Safari’s engine: it is busy',
    ])
  })

  it('goes by names that the app has', () => {
    // Or a screen would be called shut when only a name in it had changed
    const steps = readFileSync(new URL('./screens.ts', import.meta.url), 'utf8')
    const code = ['App.tsx', 'card/ShotCard.tsx', 'location/CityView.tsx', 'location/Location.tsx', 'studio/Gear.tsx', 'studio/Inspector.tsx', 'ui/bits.tsx', 'ui/TopBar.tsx'].map((path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')).join('\n')
    const given = new Set([...code.matchAll(/className="([^"]+)"/g)].flatMap(([, names]) => names.split(' ')))
    const asked = [...steps.matchAll(/querySelector(?:All)?\('([^']+)'/g)].flatMap(([, selector]) => [...selector.matchAll(/\.([\w-]+)/g)].map(([, name]) => name))
    expect([...new Set(asked)].filter((name) => !given.has(name))).toEqual(['maplibregl-canvas'])
    for (const words of ['Location', '3D', 'Shot card', 'Look round', 'Through the lens']) {
      expect(steps).toContain(`'${words}'`)
      expect(code).toMatch(new RegExp(`name: '${words}'|>${words}</button>`))
    }
  })
})
