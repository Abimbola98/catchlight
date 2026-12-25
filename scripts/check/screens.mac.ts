import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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
  const LIST = '<p>One</p><p>Two</p><p>Three</p>'
  const cases: [what: string, html: string, words: string[], wrong?: string[]][] = [
    ['words that a box cuts off', `<p style="${BOX}: hidden">Words in a box</p>`, ['Words in a box'], ['cut | p | Words in a box']],
    ['words that end in “…” on purpose', `<p style="${BOX}: hidden; text-overflow: ellipsis">Words in a box</p>`, ['Words in a box']],
    ['words that can be scrolled to', `<p style="${BOX}: auto">Words in a box</p>`, ['Words in a box']],
    ['words squeezed to nothing', `<p style="${BOX}: hidden; width: 0">Words in a box</p>`, [], ['hidden altogether | p | Words in a box']],
    ['words for a screen reader', `<p style="${BOX}: hidden; ${at(0)} width: 1px; height: 1px">Words in a box</p>`, []],
    ['words past the side', `<p style="${at(0, 'left: -30px')}">Words past the side</p>`, ['Words past the side'], ['off the window | p | Words past the side']],
    ['a page that is too wide', `<p style="width: 500px">Words</p>`, ['Words'], ['wider than the window | html | ']],
    ['words over others', `<p style="${at(0)}">First words</p><p style="${at(8)}">Second words</p>`, ['First words', 'Second words'], ['over each other | p / p | “First words” over “Second words”']],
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
    ['a drawing that a box has squeezed to nothing', '<div style="height: 0; overflow: hidden"><svg width="90" height="30"></svg></div>', []],
    ['a page that can’t be scrolled', `<style>body { overflow: hidden }</style><p>In reach</p><p style="${at(290)}">Half of it</p><p style="${at(700)}">Far below</p>`, ['In reach', 'Half of it', 'Far below'], ['out of reach | p | Half of it', 'out of reach | p | Far below']],
    ['the same, where `html` says so', `<style>html { overflow: clip }</style><p style="height: 500px">In reach</p><p>Below</p>`, ['In reach', 'Below'], ['out of reach | p | Below']],
    ['a page that scrolls, whatever `body` says', `<style>html { overflow: auto } body { overflow: hidden }</style><p style="height: 500px">In reach</p><p>Below</p>`, ['In reach', 'Below']],
    ['a column that scrolls, in a page that can’t', `<style>body { overflow: hidden }</style><div style="height: 200px; overflow: auto"><p style="height: 500px">In reach</p><p>Below</p></div>`, ['In reach', 'Below']],
    ['an open list that runs off the window', `<div style="position: fixed; top: 250px">${LIST}</div>`, ['One', 'Two', 'Three'], ['out of reach | div>p | Three']],
    ['one that opens above it', `<div style="position: fixed; bottom: 260px">${LIST}</div>`, ['One', 'Two', 'Three'], ['out of reach | div>p | One']],
    ['one that scrolls by itself', `<div style="position: fixed; top: 250px; height: 40px; overflow: auto">${LIST}</div>`, ['One', 'Two', 'Three']],
    ['one that would scroll, but is as tall as all that is in it', `<div style="position: fixed; top: 250px; overflow: auto">${LIST}</div>`, ['One', 'Two', 'Three'], ['out of reach | div>p | Three']],
    ['a dialog that runs off the window', `<dialog style="margin: 0; border: 0; padding: 0; top: 250px; max-height: none; overflow: visible">${LIST}</dialog>`, ['One', 'Two', 'Three'], ['out of reach | dialog>p | Three']],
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

  it('leaves a page be that stands still only while a list is open over it', async () => {
    const still = `document.body.innerHTML = '<style>body { overflow: hidden }</style><p style="height: 500px">In reach</p><p>Below</p><div style="position: fixed; top: 290px">In the list</div>'`
    const found = await ask([`${still}; return [M.seen(), M.seen(true)]`]) as [Seen, Seen][]
    expect(found[0].map(({ wrong }) => wrong)).toEqual([['out of reach | p | Below', 'out of reach | div | In the list'], ['out of reach | div | In the list']])
  })

  it('waits until a page has come to rest', async () => {
    const [n] = await ask(['let n = 0; const timer = setInterval(() => { document.body.dataset.n = ++n; if (n === 6) clearInterval(timer) }, 40); await M.rest(100); return n'])
    expect(n).toBe(6)
  })

  it('asks what still scrolls without moving anything', async () => {
    // Safari's engine lays out what a closed <details> hides when it is asked how large that is, and then all around it moves
    const shut = `<div style="${SHARED}"><p>Above</p><p id="t">Words</p><div style="display: grid"><section style="min-height: 100%">${SHUT}</section></div></div>`
    const long = '<div style="height: 40px; overflow: auto"><p style="height: 90px">Long</p></div>'
    const asked = (html: string, what: string) => `document.body.innerHTML = '${html}'; M.afresh(); const top = () => document.querySelector('#t')?.getBoundingClientRect().top, was = top(), said = ${what}; return [said, top() === was]`
    expect(await ask([asked(shut, 'M.outgrown()'), asked(long, 'M.outgrown()'), asked(`<div style="visibility: hidden">${long}</div>`, 'M.outgrown()'), asked(`<ul></ul>${long}`, `[M.outgrown(document.querySelector('ul')), M.outgrown(document.querySelector('div'))]`), asked('<p style="height: 400px">Tall</p>', 'M.outgrown()')]))
      .toEqual([[false, true], [true, true], [false, true], [[false, true], true], [true, true]])
  })

  const CHANGING = 'setInterval(() => { document.body.dataset.n = performance.now() }, 5)'
  const rested = (code: string) => `${code}; M.end = performance.now() + 400; return M.rest(100).then(() => 'at rest', ({ message, kind }) => [message, kind])`
  it.each([
    ['it was still changing', 'restless', CHANGING],
    ['something in it still moved or faded', 'restless', 'document.body.animate([{ opacity: 0.5 }, { opacity: 1 }], 99999)'],
    // What it is at work on says more than that it changed
    ['it still said “Adding it up…”', 'busy', `document.body.innerHTML = '<p>Adding it up…</p>'; ${CHANGING}`],
    ['it was still waiting for an answer', 'busy', `fetch('https://tiles.openfreemap.org/never')`],
    ['a picture was still on its way', 'busy', `document.body.append(Object.assign(new Image(), { src: '_outside/tiles.openfreemap.org/never' }))`],
  ])('owns up that %s', async (why, kind, code) => {
    expect(await ask([rested(code)])).toEqual([[why, kind]])
  })

  it('doesn’t take a button that ends in “…” for an app at work', async () => {
    const html = '<button>More…</button><a href="#x">Read on…</a><label>Its name… <input></label><details><summary>Settings…</summary></details><select><option>Choose…</option></select>'
    expect(await ask([rested(`document.body.innerHTML = '${html}'`)])).toEqual(['at rest'])
  })

  it('presses whichever button is there, of the names it may have', async () => {
    const press = `document.body.innerHTML = '<button onclick="this.textContent = 1">Gear</button>'; M.end = performance.now() + 200; return M.press`
    expect(await ask([`${press}('Kit', 'Gear')`, 'return document.body.textContent', `${press}('Kit', 'Bag').catch((e) => e.message)`])).toEqual([null, '1', 'A button that says “Kit” or “Bag” never came'])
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

// A page that shares out the height it has to spare, and something closed in it, as in the settings
const SHARED = 'height: 300px; display: grid', SHUT = '<details><summary>More</summary><p>Hidden</p></details>'

/** As much of the app as the steps go by. */
const PAGE = `<!doctype html><title>App</title>
<style>body { margin: 0; font: 16px/20px Helvetica } ul { margin: 0; padding: 0; list-style: none } .top { background: #eee } .pop-panel { position: fixed; top: 200px; left: 10px; background: #fff }</style>
<header class="top"><div class="pop"><button class="setups-btn" aria-expanded="false">Set-ups</button></div><b id="name"></b> <button>Undo</button> <button>Location</button> <button>Shot card</button></header>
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

/** `screens`, with something between it and the browsers. */
async function through(change: (real: typeof visit) => typeof visit): Promise<typeof screens> {
  vi.resetModules()
  vi.doMock('./browsers.ts', async (original) => {
    const real = await original<typeof import('./browsers.ts')>()
    return { ...real, visit: change(real.visit) }
  })
  const module = await import('./screens.ts')
  vi.doUnmock('./browsers.ts')
  return module.screens
}
/** Each browser can be used so many times, and is busy from then on. */
const busyAfter = (left: Record<Engine, number>) => through((real) => (engine, ...how) => (left[engine]-- > 0 ? real(engine, ...how) : Promise.reject(new Error('it is busy'))))
/** Most of it is the same with every set and in both browsers, and this is quicker. */
const QUICK = { sets: ['two'] }
const chromeOnly = () => busyAfter({ chrome: Infinity, safari: 0 })
const NO_SAFARI = 'not checked: Nothing was looked at in Safari’s engine: it is busy'

// A page can ask this how often it has been asked the same, and so do something only the first time
const asked = new Map<string, number>()
const counter = createServer(({ url = '' }, response) => {
  asked.set(url, (asked.get(url) ?? 0) + 1)
  response.writeHead(200, { 'access-control-allow-origin': '*' }).end(String(asked.get(url)))
})
await new Promise<void>((ready) => counter.listen(0, '127.0.0.1', ready))
afterAll(() => (counter.closeAllConnections(), counter.close()))
const times = (word: string) => `await (await fetch('http://127.0.0.1:${(counter.address() as AddressInfo).port}/${word}')).text()`

const SAME = 'Nothing there is gone, new, reworded, resized, moved or drawn differently, and no words are newly cut off, out of sight, out of reach or over others. Lengths were in metres, and there was no forecast and nothing that a place search had found, as neither ever answers here. The photo is left out here, and has a check of its own'
const EVERYTHING = 'Set as it opens, the settings of everything in the gear list, the lists behind the gear buttons, the Set-ups menu, Location, the shot card and the 3D place'
const NO_MAP: [string, string] = [`'<canvas class="maplibregl-canvas" style="filter: none"></canvas>`, `'<p class="photo-wait"><strong>The map could not load.</strong> Try again</p>`]
const STOPPED: [string, string] = ['<header class="top">', '<div role="alert">The app has stopped.</div><header hidden>']

describe('screens', () => {
  it('says of every screen what became of it', async () => {
    const report = where()
    const findings = await screens(app(), app(['Camera</span></button></li>', 'Floor</span></button></li><li><button class="gear-row"><span class="gear-name">Lens</span></button></li>'], NO_MAP), report)
    expect(said(findings)).toEqual([
      'not checked: “Lens” with all settings open at phone width, with two people, is new, so there was nothing to compare it with. The same in 5 more views',
      'fault: Location at phone width, with two people, doesn’t open any more: The map could not load',
      'not checked: Location at phone width, as it first opens, wasn’t tried, as one before it couldn’t be looked at in the new version. The same in 19 more views',
      'look: Set at phone width, with two people, has changed. New: “Lens”. Other words: “Camera” is now “Floor”. Moved: up to 2 parts. The same in 56 more views',
      'look: “Floor” with all settings open at phone width, with two people, has changed. Other words: “About Camera” is now “About Floor”. Moved: 1 part. The same in 5 more views',
      `passed: The shot card and the 3D place at phone, tablet and desktop width, in Chrome and Safari’s engine. ${SAME}`,
    ])
    const see = findings.map((finding) => finding.see ?? [])
    expect(see[1]).toEqual(['location-phone-with-two-people.png', 'screens.txt'])
    // Set has changed, so its pictures are kept as well, but what passed doesn't point to them
    expect(see.at(-1)).toEqual(['the-shot-card', 'the-3d-place'].flatMap((name) => ['phone', 'tablet', 'desktop'].map((width) => `${name}-${width}-with-two-people.png`)))
    expect([...see.flat(), 'set-tablet-with-two-people.png', 'the-set-ups-menu-desktop-with-two-people.png'].filter((name) => !existsSync(join(report, name)))).toEqual([])
  })

  it('tells of a black 3D place beside a button that says something else', async () => {
    const report = where()
    const findings = await screens(app(), app(['>Undo<', '>Go back<'], ['<div class="city"><canvas>', '<div class="city"><canvas style="background: black">'], ['class="card-sheet"', 'class="card-sheet" style="background: tan"']), report, QUICK)
    expect(said(findings)).toEqual([
      expect.stringMatching(/^look: Set at phone width, with two people, has changed\. Other words: “Undo” is now “Go back”\. Moved: .+\. The same in \d+ more views$/),
      'look: The shot card at phone width, with two people, looks different, though nothing in it moved. The same in 2 more views',
      expect.stringMatching(/^look: The 3D place at phone width, with two people, has changed\. Drawn differently: the 3D place\. Moved: .+\. The same in 2 more views$/),
    ])
    expect(findings[2].see).toEqual(['the-3d-place-phone-with-two-people.png', 'screens.txt'])
  })

  it('says nothing of what a longer top bar only pushes down, or of what shows from under the card', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `<path d="M0 ${i * 9} L300 ${i * 5}" stroke="red"/>`).join('')
    const shape: [string, string][] = [
      ['body { margin: 0;', 'body { margin: 0; display: grid; height: 100vh;'],
      ['The plan', `<svg width="300" height="150">${lines}</svg>`],
      ['class="col-gear"', 'class="col-gear" style="display: grid"'],
      ['class="inspector">', `class="inspector" style="min-height: 100%">${SHUT}`],
      [`document.body.insertAdjacentHTML('beforeend', '<dialog`, `find('.top').insertAdjacentHTML('beforeend', '<dialog`],
    ]
    const all = said(await screens(app(...shape), app(...shape, ['>Undo<', `>${'Take back what was changed. '.repeat(12)}<`]), where(), QUICK))
    expect(all).toEqual([expect.stringMatching(/^look: Set at phone width, with two people, has changed\. Other words: “Undo” is now “Take back what was changed\. Take back wh…”\. Moved: /), expect.stringMatching(/^passed: The shot card at phone, tablet and desktop width, in Chrome and Safari’s engine\. /)])
  })

  it('names the one in which the app stops, and what a map service gave no answer for', async () => {
    const asks: [string, string] = [`fetch('figure-1.bin')`, `fetch('figure-1.bin'); fetch('https://tiles.openfreemap.org/planet')`]
    const stops: [string, string] = ['if (!target.ariaExpanded) return', `if (target.textContent === 'Add flag') document.body.innerHTML = '<div role="alert">The app has stopped.</div>'; if (!target.ariaExpanded) return`]
    expect(said(await screens(app(), app(asks, stops), where(), QUICK))).toEqual([
      'not checked: “A, Lamp” with all settings open at phone width, with two people, wasn’t tried, as one before it couldn’t be looked at in the new version. The same in 13 more views',
      'fault: The list behind “Add flag” at phone width, with two people, doesn’t open any more: The app has stopped. The same in 2 more views',
      'not checked: The 3D place at phone width, with two people, wasn’t checked, because OpenFreeMap (the map) gave no answer in the new version. The old one had its answers, so this job may have changed what it asks for. If not, trying again may be enough',
      `passed: Set as it opens, the Set-ups menu, Location and the shot card at phone, tablet and desktop width, in Chrome and Safari’s engine. ${SAME}`,
    ])
  })

  it('knows within seconds that a version has stopped, and which', async () => {
    const others = (version: string) => `not checked: Set at phone width, as it first opens, wasn’t tried, as one before it couldn’t be looked at in the ${version} version. The same in 70 more views`
    expect(said(await screens(app(), app(STOPPED), where()))).toEqual(['fault: Set at phone width, with two people, doesn’t open any more: The app has stopped', others('new')])
    expect(said(await screens(app(STOPPED), app(), where()))).toEqual(['not checked: Set at phone width, with two people, couldn’t be compared, as only the new version opens it: The app has stopped', others('old')])
  })

  it('blames nobody for what neither version opens', async () => {
    const all = said(await (await chromeOnly())(app(NO_MAP), app(NO_MAP), where(), QUICK))
    expect(all.filter((one) => !one.startsWith('passed'))).toEqual([
      'not checked: Location at phone width, with two people, doesn’t open, and didn’t before this job either: The map could not load',
      'not checked: Location at tablet width, with two people, wasn’t tried, as one before it couldn’t be looked at. The same in 1 more view',
      NO_SAFARI,
    ])
  })

  it('tells an app that never finishes from one that only moves', async () => {
    const works: [string, string] = [`<button>3D</button>'`, `<button>3D</button><p>Checking the trees…</p>'`], moves: [string, string] = [`find('dialog').showModal()`, `find('dialog').showModal(); find('dialog').animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 500, iterations: Infinity })`]
    const all = said(await (await chromeOnly())(app(moves), app(works), where(), { ...QUICK, patience: 6 }))
    expect(all.filter((one) => !one.startsWith('passed'))).toEqual([
      'fault: Location at phone width, with two people, never finishes any more: it still said “Checking the trees…”',
      'not checked: Location at tablet width, with two people, wasn’t tried, as one before it couldn’t be looked at in the new version. The same in 1 more view',
      'not checked: The shot card at phone width, with two people, never came to rest in the old version, so it wasn’t looked at: something in it still moved or faded',
      'not checked: The shot card at tablet width, with two people, wasn’t tried, as one before it couldn’t be looked at in the old version. The same in 1 more view',
      NO_SAFARI,
    ])
  })

  it('has a look at what opened only at the second try', async () => {
    const report = where()
    const stops = (word: string): [string, string] => [`'Shot card'() {`, `async 'Shot card'() { if (${times(word)} === '1') { document.body.innerHTML = '<div role="alert">The app has stopped.</div>'; return }`]
    // Only one view at a time presses either of these, or it would be chance which of them gets the first answer
    const late: [string, string] = [`'3D'() {`, `async '3D'() { if (${times('place')} === '1') { stage.innerHTML = '<p class="photo-wait"><strong>The 3D place could not load.</strong></p>'; return }`]
    expect(said(await (await chromeOnly())(app(stops('card-before')), app(stops('card-after'), late), report, QUICK))).toEqual([
      'look: The 3D place at phone width, with two people, opened only at the second try. At first: The 3D place could not load',
      expect.stringMatching(/^passed: .+ Location and the shot card at phone, tablet and desktop width; the 3D place at tablet and desktop width, in Chrome\. /),
      NO_SAFARI,
    ])
    // That both had to try again is no news, but nor is it lost
    const full = readFileSync(join(report, 'screens.txt'), 'utf8')
    expect(['before', 'after'].map((_, i) => full.includes(`at the first try in the ${['old', 'new'][i]} version: The app has stopped`))).toEqual([true, true])
  })

  it('knows a thing in the gear list that has another name from one that has gone', async () => {
    const renamed: [string, string][] = [['class="gear-row"', 'class="kit-row"'], ['.gear-row', '.kit-row']], all = async (...changes: [string, string][]) => said(await (await chromeOnly())(app(), app(...changes), where(), QUICK))
    expect(await all(...renamed)).toEqual([
      'not checked: “A, Lamp” with all settings open at phone width, with two people, couldn’t be opened. The gear list can’t be gone through in the new version, as the name that its parts are found by has gone, though their words are still there. The same in 5 more views',
      expect.stringMatching(/^passed: Set as it opens, the lists behind the gear buttons, the Set-ups menu, Location/),
      NO_SAFARI,
    ])
    expect((await all(['<li><button class="gear-row"><span class="gear-name">Camera</span></button></li>', '']))[0]).toBe('fault: “Camera” with all settings open at phone width, with two people, isn’t there any more. The same in 2 more views')
  })

  it('looks at everything else when a picture can’t be read', async () => {
    const report = where()
    let round = 0
    const spoiled = await through((real) => async (engine, visits, how) => {
      if (engine === 'safari') throw new Error('it is busy')
      const answers = await real(engine, visits, how), [, after] = visits
      if (!round++) writeFileSync(after.steps[0].shot!, 'no picture')
      return answers
    })
    const findings = await spoiled(app(), app(), report, QUICK)
    expect(said(findings)).toEqual([
      'not checked: Set at phone width, with two people, has a picture that couldn’t be read, so how it looks wasn’t compared. Its words were, and where everything stands',
      expect.stringMatching(/^passed: Set as it opens at tablet and desktop width; the settings of .+ at phone, tablet and desktop width, in Chrome\. /),
      NO_SAFARI,
    ])
    expect(findings.map(({ see = [] }) => see.filter((name) => !existsSync(join(report, name))))).toEqual([[], [], []])
    expect(findings[1].see).toContain('location-phone-with-two-people.png')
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
    mkdirSync(join(report, 'set-phone-with-two-people.png')) // where a picture has to go
    const findings = await screens(app(), app(STOPPED), report)
    expect(findings.map(({ verdict, see }) => [verdict, see])).toEqual([['fault', ['screens.txt']], ['not checked', ['screens.txt']], ['not checked', undefined]])
    expect(findings.at(-1)!.says).toMatch(/^Not every picture could be put together: /)
  })

  it('owns up when it finds nothing to open in the gear list', async () => {
    const renamed: [string, string][] = [['class="gear-row"', 'class="gear-line"'], ['class="gear-add"', 'class="gear-more"']]
    expect(said(await (await chromeOnly())(app(...renamed), app(...renamed), where(), QUICK))).toEqual([
      'not checked: Everything in the gear list at phone width, with two people, couldn’t be found. The same in 2 more views',
      'not checked: Every list behind the gear buttons at phone width, with two people, couldn’t be found. The same in 2 more views',
      `passed: Set as it opens, the Set-ups menu, Location, the shot card and the 3D place at phone, tablet and desktop width, in Chrome. ${SAME}`,
      NO_SAFARI,
    ])
  })

  it('has nothing to say of the same app twice', async () => {
    expect(said(await screens(app(), app(), where()))).toEqual([`passed: ${EVERYTHING} at phone, tablet and desktop width, in Chrome and Safari’s engine. ${SAME}`])
  })
})
