import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

interface Kept { scene: { lights: unknown[]; panels: { aim?: string }[]; second?: unknown }; stamps?: unknown }

describe('keeping a set', () => {
  it('has three lights, one board that doesn’t follow one, and no dates, from the first release', async () => {
    const set = (await keepSet(await unpack('f618ada'))) as Kept
    expect(set.scene.lights).toHaveLength(3)
    expect(set.scene.panels).toHaveLength(1)
    expect(set.scene.panels[0]).not.toHaveProperty('aim')
    expect(set).not.toHaveProperty('stamps')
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

/** A made-up app: a top bar, and a gear list of what `catchlight:1` holds. `change` is run on the rows before they are shown. */
const app = (name: string, change = '') => folder(name, {
  'index.html': `<!doctype html><title>App</title><body><header class="top">Top</header><main class="col-gear"></main><script>
    let set = JSON.parse(localStorage.getItem('catchlight:1'))
    let rows = set ? set.rows : [['Subject']]
    ${change}
    document.querySelector('main').innerHTML = rows.map(([name, small]) => '<button class="gear-row"><span class="gear-name">' + name + (small ? '<small>' + small + '</small>' : '') + '</span></button>').join('')
  </script>`,
})

const ROWS = [['AD200 Pro II', 'Softbox'], ['V-flat', 'white side'], ['Camera']]
const sets = folder('sets', { 'f618ada.json': JSON.stringify({ rows: ROWS }) })
const two = folder('two-sets', { 'f618ada.json': JSON.stringify({ rows: ROWS }), '425af59.json': JSON.stringify({ rows: ROWS }), '782df8e.json': JSON.stringify({ rows: ROWS }) })

describe('keeping a set where the buttons don’t do their work', () => {
  /** A made-up release, standing where its build would. */
  function release(name: string, body: string) {
    const built = join(temp, 'home', 'built', name)
    mkdirSync(built, { recursive: true })
    writeFileSync(join(built, 'index.html'), `<!doctype html><body><header class="top">Top</header><main class="col-gear"><button class="gear-row">Camera</button>${body}</main>`)
    return { commit: name, folder: built }
  }

  it('says which button isn’t there', async () => {
    await expect(keepSet(release('no-button', ''))).rejects.toThrow('A button that says “Add light” never came')
  })
  it('says which press did nothing', async () => {
    const body = '<button onclick="document.body.insertAdjacentHTML(\'beforeend\', \'<div class=pop-panel><button>AD200</button></div>\')">Add light</button>'
    await expect(keepSet(release('dead-button', body))).rejects.toThrow('Another light in the gear list never came')
  })
})

describe('older sets in two made-up versions', () => {
  const good = app('good')
  let n = 0
  async function check(before: string, after: string, kept = sets) {
    const report = folder(`report-${++n}`, {})
    const findings = await oldSets(before, after, report, { kept, patience: 3, limit: 6 })
    for (const name of findings.flatMap((one) => one.see ?? [])) expect(existsSync(join(report, name)), name).toBe(true)
    return findings
  }

  it('passes all in one finding', async () => {
    expect(await check(good, good, two)).toEqual([{ check: 'sets', verdict: 'passed', says: 'All 3 sets saved by past releases open as before' }])
  })
  it('calls a blank page a fault, with a picture, and says the time where two releases share a day', async () => {
    const blank = app('blank', `if (set) { document.body.innerHTML = ''; throw new Error('gone') }`)
    const found = await check(good, blank, two)
    expect(found.map((one) => one.says.split(' What the page')[0])).toEqual([
      'A set saved on 22 December no longer opens.',
      'A set saved on 23 December at 07:03 no longer opens.',
      'A set saved on 23 December at 07:45 no longer opens.',
    ])
    expect(found[0]).toMatchObject({ verdict: 'fault', see: ['set-saved-22-december.png'] })
  })
  it('calls an empty list a fault', async () => {
    expect(await check(good, app('empty', 'if (set) rows = []'))).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('no longer opens') }])
  })
  it('calls a page that never answers with a set saved a fault', async () => {
    expect(await check(good, app('hangs', 'if (set) for (;;);'))).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('no longer opens. What the page did: no answer') }])
  })
  it('names what has gone', async () => {
    expect(await check(good, app('fewer', `rows = rows.filter(([name]) => name !== 'V-flat')`))).toMatchObject([{ verdict: 'fault', says: 'A set saved on 22 December opens without its V-flat.' }])
  })
  it('has other words looked at', async () => {
    const other = app('other', `rows = rows.map(([name, small]) => [name, small === 'Softbox' ? 'Bare bulb' : small])`)
    expect(await check(good, other)).toMatchObject([{ verdict: 'look', says: 'A set saved on 22 December opens with other words in its gear list: no longer “AD200 Pro II, Softbox”, and now “AD200 Pro II, Bare bulb”.' }])
  })
  it('does not blame the job for what neither version opens', async () => {
    const empty = app('neither', 'if (set) rows = []')
    expect(await check(empty, empty)).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('Neither version opens a set saved on 22 December') }])
  })
  it('can’t tell where a version shows no gear list with nothing saved', async () => {
    expect(await check(good, app('renamed', `rows = []`))).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('The new version’s gear list couldn’t be read even with nothing saved') }])
  })
  it('can’t tell where a page never loads', async () => {
    expect(await check(good, folder('stuck', { 'index.html': '<!doctype html><script>for (;;);</script>' }))).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('The new version’s gear list couldn’t be read even with nothing saved, so no older set could be checked: no answer') }])
  })
  it('can’t tell where the list never stands still', async () => {
    const busy = app('busy', `if (set) setInterval(() => document.body.append('.'), 20)`)
    expect(await check(good, busy)).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('couldn’t be checked in the new version') }])
  })
  it('says when there is nothing to try', async () => {
    expect(await check(good, good, folder('no-sets', {}))).toMatchObject([{ verdict: 'not checked' }])
  })
})
