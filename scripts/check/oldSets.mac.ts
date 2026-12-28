import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

// Before the modules load: they must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-old-sets-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { KEPT, keepFile, keepSet, oldSets } = await import('./oldSets.ts')
const { unpack } = await import('./versions.ts')
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }))
vi.setConfig({ testTimeout: 600_000 })

interface Kept { scene: { lights: unknown[]; panels: { aim?: string }[]; second?: unknown }; saved: { name: string; scene: unknown }[]; stamps?: unknown }

describe('keeping a set', () => {
  it('has three lights, one board that doesn’t follow one, and no dates, from the first release', async () => {
    const set = (await keepSet(await unpack('f618ada'))) as Kept
    expect(set.scene.lights).toHaveLength(3)
    expect(set.scene.panels).toHaveLength(1)
    expect(set.scene.panels[0]).not.toHaveProperty('aim')
    expect(set).not.toHaveProperty('stamps')
    expect(set.saved).toHaveLength(1)
    expect(set.saved[0].scene).toEqual(set.scene)
  })

  it('says what is in the file that it writes, and what isn’t', async () => {
    const { file, says } = await keepFile('782df8e', join(temp, 'kept-again'))
    expect(says).toBe(`kept a set from that release, with 3 lights, a V-flat and 1 person, also saved under a name, in ${file}. Whatever else a set can hold in that release isn’t in it, and has to be added to keepSet first.`)
  })

  it('never writes over one that is there', async () => {
    const was = readFileSync(join(KEPT, 'f618ada.json'), 'utf8')
    await expect(keepFile('f618ada')).rejects.toThrow('already a set kept from that release')
    expect(readFileSync(join(KEPT, 'f618ada.json'), 'utf8')).toBe(was)
  })
})

function folder(name: string, files: Record<string, string>) {
  const at = join(temp, name)
  mkdirSync(at)
  for (const [file, text] of Object.entries(files)) writeFileSync(join(at, file), text)
  return at
}

// A page can ask this how often it has been asked the same, and so do something only the first time
const asked = new Map<string, number>()
const counter = createServer(({ url = '' }, response) => {
  asked.set(url, (asked.get(url) ?? 0) + 1)
  response.writeHead(200, { 'access-control-allow-origin': '*' }).end(String(asked.get(url)))
})
await new Promise<void>((ready) => counter.listen(0, '127.0.0.1', ready))
afterAll(() => (counter.closeAllConnections(), counter.close()))
const times = (word: string) => `await (await fetch('http://127.0.0.1:${(counter.address() as AddressInfo).port}/${word}')).text()`

/**
 * A made-up app: a top bar with a Set-ups menu, a gear list and a reading, drawn from what `catchlight:1` holds.
 * `change` is code that puts something else in the place of one of its parts.
 */
const app = (name: string, change = '') => folder(name, {
  'index.html': `<!doctype html><body><header class="top"><button class="setups-btn">Set-ups</button></header><main class="col-gear"></main><dl class="meter"></dl><footer></footer><script type="module">
    const first = { lights: [{ tag: 'A', small: 'Softbox', power: '1/4' }, { tag: 'B', small: 'Strip', power: '1/8' }], panels: [] }
    const kept = JSON.parse(localStorage.getItem('catchlight:1') ?? 'null')
    let load = (scene) => scene ?? first // what the page opens with
    let pick = (scene) => scene // what a press in the menu puts on
    let listed = (saved) => saved
    let rows = (all) => all
    let face = (scene) => 'f/8'
    let note = (scene) => '12 cm sharp'
    let shut = (panel) => panel.remove()
    let label = (name) => name
    ${change}
    const row = ([name, small, read, letter]) => '<button class="gear-row">' + (letter ? '<b class="letter">' + letter + '</b>' : '') + '<span class="gear-name">' + name + (small ? '<small>' + small + '</small>' : '') + '</span>' + (read ? '<span class="gear-read">' + read + '</span>' : '') + '</button>'
    const draw = (scene) => {
      document.querySelector('main').innerHTML = rows([
        ...scene.lights.map((l) => ['AD200 Pro II', l.small, l.power, l.tag]),
        ...scene.panels.map((p) => p.name.split(', ')),
        ['Camera', '', '85 mm'],
        ...(scene.second ? [['Person 1'], ['Person 2']] : [['Subject']]),
        [scene.outdoors ? 'Outdoors' : 'Backdrop and room'],
      ]).map(row).join('')
      document.querySelector('footer').innerHTML = note ? '<div class="ring-top"><span>Aperture</span><output>f/8</output><small>' + note(scene) + '</small></div>' : ''
      document.querySelector('dl').innerHTML = face ? '<div><dt>Face</dt><dd>' + face(scene) + '</dd></div>' : ''
    }
    draw(load(kept?.scene))
    const button = document.querySelector('.setups-btn')
    button.onclick = () => {
      const open = document.querySelector('.pop-panel:not(#leaving)')
      if (open) return open.remove()
      const panel = Object.assign(document.createElement('div'), { className: 'pop-panel' })
      for (const set of [...listed(kept?.saved ?? []), { name: 'Rembrandt', scene: first }]) {
        const one = Object.assign(document.createElement('button'), { className: 'setup', textContent: label(set.name) })
        one.onclick = () => { draw(pick(set.scene)); shut(panel) }
        panel.append(one)
      }
      button.after(panel)
    }
  </script>`,
})

const light = (tag: string, small = 'Softbox') => ({ tag, small, power: '1/4' })
const SCENE = { lights: [light('A'), light('B', 'Strip'), light('C')], panels: [{ name: 'V-flat, white side' }] }
const KEPT_SET = JSON.stringify({ scene: SCENE, saved: [{ name: 'To check with', scene: SCENE }] })
const sets = folder('sets', { 'f618ada.json': KEPT_SET })
const two = folder('two-sets', { 'f618ada.json': KEPT_SET, '425af59.json': KEPT_SET, '782df8e.json': KEPT_SET })

const ALL = 'saved on 22 December, 23 December at 07:03 and 23 December at 07:45'
const one = 'a set saved on 22 December', One = 'A set saved on 22 December'
const SHORT = 'it shows 2 lights where the set has 3 and no V-flat'

describe('older sets in two made-up versions', () => {
  const good = app('good')
  let n = 0
  async function check(before: string, after: string, kept = sets, using = oldSets) {
    const report = folder(`report-${++n}`, {})
    const findings = await using(before, after, report, { kept, patience: 3, limit: 6 })
    for (const name of findings.flatMap((each) => each.see ?? [])) expect(existsSync(join(report, name)), name).toBe(true)
    return findings
  }
  const said = async (before: string, after: string, kept = sets) => (await check(before, after, kept)).map(({ verdict, says }) => `${verdict}: ${says.replace(' The pictures leave the photo out, which has a check of its own.', '')}`)

  it('passes all in one finding, which says what was looked at', async () => {
    expect(await said(good, good, two)).toEqual([`passed: All 3 sets saved by past releases show the same as before: the gear list with its settings, the readings under the picture, and the camera’s dials (aperture with what is sharp, shutter and ISO), both as the page opens and from the Set-ups menu (${ALL})`])
  })
  it('does not pass a set that both versions put their starting set in the place of', async () => {
    const lost = app('both-fall-back', `load = () => first; pick = () => first`)
    expect(await said(lost, lost)).toEqual([`not checked: The version this job started from doesn’t open ${one} either: ${SHORT}.`])
  })
  it('calls it a fault where only the new one does', async () => {
    expect(await said(good, app('new-falls-back', `load = () => first; pick = () => first`))).toEqual([`fault: ${One} opens without its AD200 Pro II and V-flat.`])
  })
  it('says which way of opening it fails', async () => {
    expect(await said(good, app('open-only', `load = () => first`))).toEqual([`fault: ${One} opens without its AD200 Pro II and V-flat as the page opens.`])
  })
  it('calls a set gone from the Set-ups menu a fault', async () => {
    expect(await said(good, app('unlisted', `listed = () => []`))).toEqual([`fault: ${One} is no longer in the Set-ups menu.`])
  })
  it('notices a press in the menu that does nothing', async () => {
    expect(await said(good, app('dead-press', `pick = (scene) => scene.lights.length > 2 ? first : scene`))).toEqual([`fault: ${One} opens without its AD200 Pro II and V-flat when opened from the Set-ups menu.`])
  })
  it('calls a lost V-flat a fault, though another row has been added', async () => {
    const swapped = app('swapped', `rows = (all) => [...all.filter(([name]) => name !== 'V-flat'), ['Haze']]`)
    expect(await said(good, swapped)).toEqual([`fault: ${One} opens without its V-flat.`])
  })
  it('has a row that every page has looked at, when it goes', async () => {
    expect(await said(good, app('no-camera', `rows = (all) => all.filter(([name]) => name !== 'Camera')`))).toEqual([`look: ${One} opens differently: the gear list no longer has “Camera, 85 mm”.`])
  })
  it('has another setting and another reading looked at, saying each change once for all the sets that have it', async () => {
    const other = app('other', `rows = (all) => all.map(([name, small, read, letter]) => [name, small, letter === 'A' ? '1/2' : read, letter]); face = () => 'f/11'`)
    expect(await said(good, other, two)).toEqual([`look: Sets ${ALL} open differently: in the gear list, light A had “1/4” and now has “1/2”; under the picture, “Face” read “f/8” and now reads “f/11”.`])
  })
  it('calls a blank page a fault, with a picture that says it leaves the photo out', async () => {
    const blank = app('blank', `if (kept) { document.body.innerHTML = ''; throw new Error('gone') }`)
    const [first, ...more] = await check(good, blank, two)
    expect(more).toEqual([])
    expect(first).toMatchObject({ verdict: 'fault', see: ['set-saved-22-december.png'], says: `Sets ${ALL} no longer open. What the page did: The app never came. The pictures leave the photo out, which has a check of its own.` })
  })
  it('calls an empty list a fault', async () => {
    expect(await said(good, app('empty', 'if (kept) rows = () => []'))).toEqual([expect.stringMatching(/^fault: A set saved on 22 December no longer opens\./)])
  })
  it('calls a page that never answers with a set saved a fault', async () => {
    expect(await said(good, app('hangs', 'if (kept) for (;;);'))).toEqual([expect.stringMatching(/^fault: A set saved on 22 December no longer opens\. What the page did: no answer/)])
  })
  it('has one that opens only at the second try looked at', async () => {
    const once = app('once', `if (kept && ${times('once')} === '1') rows = () => []`)
    expect(await said(good, once)).toEqual([expect.stringMatching(/^look: A set saved on 22 December opened in the new version only at the second try\. The first: The gear list never came/)])
  })
  it('does not blame the job for what neither version opens', async () => {
    const empty = app('neither', 'if (kept) rows = () => []')
    expect(await said(empty, empty)).toEqual([expect.stringMatching(/^not checked: The version this job started from doesn’t open a set saved on 22 December either: The gear list never came/)])
  })
  it('can’t compare where only the new version opens it', async () => {
    expect(await said(app('old-empty', 'if (kept) rows = () => []'), good)).toEqual([expect.stringMatching(/^not checked: A set saved on 22 December couldn’t be compared, as only the new version opens it\. The old one: The gear list never came/)])
  })
  it('says both where the old version can’t be told and the new one doesn’t open it', async () => {
    const busy = app('busy-old', `if (kept) setInterval(() => document.body.append('.'), 20)`)
    expect(await said(busy, app('new-empty', 'if (kept) rows = () => []'))).toEqual([expect.stringMatching(/^not checked: A set saved on 22 December couldn’t be checked in the old version: .+\. Nor did the new one open it: The gear list never came/)])
  })
  it('can’t tell where the list never stands still', async () => {
    const busy = app('busy', `if (kept) setInterval(() => document.body.append('.'), 20)`)
    expect(await said(good, busy)).toEqual([expect.stringMatching(/^not checked: A set saved on 22 December couldn’t be checked in the new version/)])
  })
  it('can’t tell where a version shows no gear list with nothing saved', async () => {
    expect(await said(good, app('renamed', `rows = () => []`))).toEqual([expect.stringMatching(/^not checked: The new version’s gear list couldn’t be read even with nothing saved/)])
  })
  it('can’t tell where a page never loads', async () => {
    expect(await said(good, folder('stuck', { 'index.html': '<!doctype html><script>for (;;);</script>' }))).toEqual([expect.stringMatching(/^not checked: The new version’s gear list couldn’t be read even with nothing saved, so no older set could be checked: no answer/)])
  })
  it('loses only the one that it can’t use, and names it', async () => {
    const mixed = folder('mixed', { 'f618ada.json': KEPT_SET, '425af59.json': '{ not', '782df8e.json': '{}', 'stray.json': KEPT_SET })
    const found = await said(good, good, mixed)
    expect(found).toEqual([
      expect.stringMatching(/^not checked: The kept set “stray\.json” couldn’t be used: /),
      expect.stringMatching(/^not checked: The kept set “425af59\.json” couldn’t be used: /),
      expect.stringMatching(/^not checked: The kept set “782df8e\.json” couldn’t be used: it holds no set/),
      expect.stringMatching(/^passed: 1 set saved by past releases shows the same as before: .+ \(saved on 22 December\)$/),
    ])
  })
  it('keeps what it found where a picture can’t be made', async () => {
    vi.resetModules()
    vi.doMock('./pictures.ts', () => ({ sideBySide: () => Promise.reject(new Error('no room')) }))
    const { oldSets: without } = await import('./oldSets.ts')
    vi.doUnmock('./pictures.ts')
    const found = await check(good, app('no-picture', `listed = () => []`), sets, without)
    expect(found).toMatchObject([{ verdict: 'fault', says: `${One} is no longer in the Set-ups menu.` }, { verdict: 'not checked', says: 'Not every picture could be put together: no room' }])
    expect(found[0]).not.toHaveProperty('see')
  })
  const BOARD = `first.panels.push({ name: 'V-flat, white side' })`
  const PASSED = [expect.stringMatching(/^passed: 1 set saved by past releases shows|^passed: All 1 sets? saved/)]
  it('passes where only the set that the app starts on has a board or a second person', async () => {
    expect(await said(good, app('starts-board', BOARD))).toEqual(PASSED)
    expect(await said(good, app('starts-two', 'first.second = true'))).toEqual(PASSED)
    const both = app('both-start-board', BOARD)
    expect(await said(both, both)).toEqual(PASSED)
  })
  it('has a board that is shown under another name looked at', async () => {
    const renamed = app('renamed-board', `rows = (all) => all.map(([name, ...more]) => (name === 'V-flat' ? ['Folding panel', ...more] : [name, ...more]))`)
    expect(await said(good, renamed)).toEqual([expect.stringMatching(/^look: A set saved on 22 December opens differently: .*“Folding panel, white side”/)])
  })
  it('still sees that both versions fall back, where the set they start on has a board', async () => {
    const lost = app('fall-back-board', `${BOARD}; load = () => first; pick = () => first`)
    expect(await said(lost, lost)).toEqual([`not checked: The version this job started from doesn’t open ${one} either: it shows 2 lights where the set has 3.`])
  })
  it('does not call readings the same where there are none', async () => {
    const none = app('no-readings', 'face = null')
    expect(await said(none, none)).toEqual(['old', 'new'].map((side) => expect.stringMatching(new RegExp(`^not checked: The ${side} version’s gear list couldn’t be read .+: A reading under the picture never came`))))
  })
  it('closes a menu that stays open after a set is pressed', async () => {
    expect(await said(good, app('stays-open', 'shut = () => {}'))).toEqual(PASSED)
  })
  it('finds a saved set by its name anywhere in its button', async () => {
    expect(await said(good, app('words-ahead', `label = (name) => '★ ' + name`))).toEqual(PASSED)
  })
  it('has a note on a dial that changes looked at', async () => {
    expect(await said(good, app('other-note', `note = () => '60 cm sharp'`))).toEqual([`look: ${One} opens differently: on the dials, “Aperture” read “f/8 12 cm sharp” and now reads “f/8 60 cm sharp”.`])
  })
  it('does not call dials the same where there are none', async () => {
    const none = app('no-dials', 'note = null')
    expect(await said(none, none)).toEqual(['old', 'new'].map((side) => expect.stringMatching(new RegExp(`^not checked: The ${side} version’s gear list couldn’t be read .+: A dial never came`))))
  })
  it('still calls a lost V-flat a fault where the app starts outdoors', async () => {
    expect(await said(good, app('starts-outdoors', `first.outdoors = true; rows = (all) => all.filter(([name]) => name !== 'V-flat')`))).toEqual([`fault: ${One} opens without its V-flat.`])
  })
  it('waits for a menu that is slow to close by itself', async () => {
    expect(await said(good, app('slow-menu', `shut = (panel) => { panel.id = 'leaving'; setTimeout(() => panel.remove(), 500) }`))).toEqual(PASSED)
  })
  it('says when there is nothing to try', async () => {
    expect(await said(good, good, folder('no-sets', {}))).toEqual([expect.stringMatching(/^not checked: /)])
  })
})
