import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Engine, Step, Visit } from './browsers.ts'

// Before the module loads: it must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-browsers-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { missing, visit } = await import('./browsers.ts')
const { serve } = await import('./server.ts')
const { HOME } = await import('./versions.ts')

// Longer than any visit can take, so that what went wrong is what the visit says and not that a test ran out of time
vi.setConfig({ testTimeout: 120_000 })

// No test may ask a map service anything: this is all they say here, and any other address fails
const late = () => new Promise<Response>((r) => setTimeout(() => r(new Response('at last')), 600))
const SAID: Record<string, (how: RequestInit) => Response | Promise<Response>> = {
  'https://tiles.openfreemap.org/styles/made-up': () => Response.json({ tiles: 'https://tiles.openfreemap.org/tile one.pbf', about: 'https://www.openfreemap.org/' }),
  'https://tiles.openfreemap.org/tile one.pbf': () => new Response('a tile'),
  'https://tiles.mapterhorn.com/7/0/0.webp': () => new Response('', { status: 404 }),
  'https://postpass.geofabrik.de/api/interpreter?data=busy': () => new Response('', { status: 500 }),
  'https://postpass.geofabrik.de/api/interpreter?data=moved': (how) => (how.redirect === 'error' ? Promise.reject(new Error('sent on')) : new Response('from who knows where')),
  'https://postpass.geofabrik.de/api/interpreter?data=late-chrome': late,
  'https://postpass.geofabrik.de/api/interpreter?data=late-safari': late,
}
const inside = globalThis.fetch
const outside = vi.fn(async (url: string, how: RequestInit) => {
  if (!SAID[url]) throw new Error('no network')
  return SAID[url](how)
})
vi.stubGlobal('fetch', outside)
const asked = (url: string) => outside.mock.calls.filter(([u]) => u === url).length

async function listening(host: string, hear: (path: string) => unknown) {
  const server = createServer((request, response) => {
    const said = hear(request.url!.slice(1))
    response.writeHead(200, { 'access-control-allow-origin': '*' }).end(String(said))
  })
  server.on('upgrade', (request, socket) => (hear(request.url!.slice(1)), socket.destroy()))
  await new Promise<void>((ready) => server.listen(0, host, ready))
  afterAll(() => (server.closeAllConnections(), server.close()))
  return (server.address() as AddressInfo).port
}
// A page can reach this one, and so say how far it got. It answers with how often it has heard the same.
const heard: string[] = [], hooks: Record<string, () => void> = {}
const count = (word: string) => heard.filter((w) => w === word).length
const bell = await listening('127.0.0.1', (word) => (heard.push(word), hooks[word]?.(), count(word)))
const ring = (word: string) => `(await (await fetch('http://127.0.0.1:${bell}/${word}')).text())`
// This stands in for the world outside, and must hear nothing
const overheard: string[] = []
const world = `localhost:${await listening('localhost', (word) => overheard.push(word))}`

function folder(name: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(temp, name, file)), { recursive: true })
    writeFileSync(join(temp, name, file), text)
  }
  return join(temp, name)
}
const plain = folder('plain', { 'index.html': '<!doctype html><p>One line</p>' })
const step = (code: string, more: Partial<Step> = {}): Step => ({ w: 390, h: 800, code, ...more })
const one = (code: string, more: Partial<Visit> = {}): Visit => ({ folder: plain, steps: [step(code)], ...more })

// Chrome's command holds the check's own profile folder, and the Swift program is in a folder of the check's
const MARK = { chrome: join(HOME, 'scratch', 'chrome-'), safari: join(HOME, 'safari-') }
const ours = (engine: Engine) => execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(MARK[engine]))
const number = (line: string) => Number.parseInt(line, 10)
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

/** The programs that hold the pages. Nothing of ours is in the command of Safari's, but macOS knows whose they are. */
function pages(engine: Engine): number[] {
  if (engine === 'chrome') return ours(engine).filter((line) => line.includes('--type=renderer')).map(number)
  const theirs = (pid: number) => execFileSync('launchctl', ['print', `pid/${pid}`], { encoding: 'utf8' }).matchAll(/^\s+([1-9]\d*)\s+-\s+com\.apple\.WebKit\.WebContent\./gm)
  return ours(engine).flatMap((line) => [...theirs(number(line))].map((m) => Number(m[1])))
}

/** Those that are working flat out. */
const busy = (engine: Engine) => pages(engine).filter((pid) => Number(execFileSync('ps', ['-o', '%cpu=', '-p', String(pid)], { encoding: 'utf8' })) > 50)

/** A picture's size, and the colour of its first corner, which is the same however its rows are packed. */
function picture(file: string) {
  const png = readFileSync(file), parts: Buffer[] = []
  for (let i = 8; i < png.length; i += png.readUInt32BE(i) + 12) if (png.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(png.subarray(i + 8, i + 8 + png.readUInt32BE(i)))
  return { size: [png.readUInt32BE(16), png.readUInt32BE(20)], corner: [...inflateSync(Buffer.concat(parts)).subarray(1, 4)] }
}

afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }))

// The two browsers side by side, to be done in half the time, but one test after another in each
describe.concurrent.each(['chrome', 'safari'] as const)('%s', (engine) => void describe('out of sight', { concurrent: false }, () => {
  const open = (visits: Visit[], o: Parameters<typeof visit>[2] = {}) => visit(engine, visits, { limit: 10, ...o })
  const tell = (word: string) => `await ${ring(`${engine}-${word}`)};`
  const told = (word: string) => count(`${engine}-${word}`)
  const wait = (ms: number) => `await new Promise((r) => setTimeout(r, ${ms}));`

  it('opens a finished page and answers', async () => {
    expect(await open([one('return 1 + 1')])).toEqual([{ ok: [2], noMap: [] }])
  })

  // Side by side, `expect.poll` works only from the test's own
  it('gives up on a page that never answers', async ({ expect }) => {
    // With rubbish to clear away: Safari's engine clears a step that nothing holds on to along with it, and calls that an error
    const rubbish = 'const old = []; window.making = setInterval(() => { for (let i = 0; i < 60; i++) old[i] = new Array(2e5).fill(i) }, 5);'
    const from = performance.now()
    expect(await open([one(`${tell('never')} ${rubbish} await new Promise(() => {})`), one('return 1 + 1')], { limit: 3 })).toEqual([{ failed: 'no answer in 3 s' }, { ok: [2], noMap: [] }])
    expect(performance.now() - from).toBeLessThan(12_000)
    expect(told('never')).toBe(2)
    await expect.poll(() => ours(engine)).toEqual([])
  })

  it('reaches nothing outside', async () => {
    const to = `${world}/${engine}`
    const code = `
      const tried = (start) => new Promise((r) => start(() => r('answered'), () => r('refused')))
      navigator.sendBeacon('http://${to}-beacon')
      return Promise.all([
        tried((yes, no) => fetch('https://example.com').then(yes, no)),
        tried((yes, no) => fetch('http://${to}-fetch').then(yes, no)),
        tried((yes, no) => Object.assign(new Image(), { onload: yes, onerror: no, src: 'http://${to}-image' })),
        tried((yes, no) => { const x = new XMLHttpRequest(); x.onload = yes; x.onerror = no; x.open('GET', 'http://${to}-request'); x.send() }),
        tried((yes, no) => Object.assign(new WebSocket('ws://${to}-socket'), { onopen: yes, onerror: no })),
        tried((yes, no) => { new Worker(URL.createObjectURL(new Blob(["fetch('http://${to}-worker').then(() => postMessage(1), () => postMessage(0))"]))).onmessage = (e) => (e.data ? yes() : no()) }),
      ])`
    expect(await open([one(code)])).toEqual([{ ok: [Array(6).fill('refused')], noMap: [] }])
    // From here it does answer, so the silence means something
    await inside(`http://${to}-from here`)
    expect(overheard.filter((word) => word.startsWith(engine))).toEqual([`${engine}-from%20here`])
  })

  it('asks a map service once', async () => {
    const url = `https://tiles.openfreemap.org/${engine}`, asks = one(`return (await fetch('${url}')).ok`)
    expect(await open([asks, asks])).toEqual([{ ok: [false], noMap: [url] }, { ok: [false], noMap: [url] }])
    expect(asked(url)).toBe(1)
  })

  it('names an address that answered too late for the page', async () => {
    const url = `https://postpass.geofabrik.de/api/interpreter?data=late-${engine}` // each its own, as an answer is late only once
    const code = `await fetch('${url}', { signal: AbortSignal.timeout(100) }).catch(() => {}); ${wait(900)}`
    expect(await open([one(code)])).toEqual([{ ok: [null], noMap: [url] }])
  })

  it('hands on what a map service said, to the map’s own worker too', async () => {
    const code = `
      const style = await (await fetch(new Request('https://tiles.openfreemap.org/styles/made-up'))).json()
      const said = new Promise((r) => { new Worker(URL.createObjectURL(new Blob(["fetch('" + style.tiles + "').then((r) => r.text()).then(postMessage)"]))).onmessage = (e) => r(e.data) })
      return [style.about, await said]`
    expect(await open([one(code)])).toEqual([{ ok: [['https://www.openfreemap.org/', 'a tile']], noMap: [] }])
  })

  it('keeps the trouble of one page from the others, and tries again only what gave no answer', async () => {
    const visits = [
      one(`${tell('busy')} while (true) {}`),
      one(`${tell('wrong')} throw new Error('too dark')`),
      one(`${tell('left')} location.reload(); ${wait(1500)} return 1`),
      { folder: plain, steps: [wait(1500), `${wait(1500)} ${tell('well')} return 'well'`].map((code) => step(code)) }, // still going when the first has run out of time
    ]
    let still: number[] | undefined
    hooks[`${engine}-well`] = () => { still = busy(engine) }
    expect(await open(visits, { limit: 2 })).toEqual([{ failed: 'no answer in 2 s' }, { failed: 'too dark' }, { failed: 'the page was left before the step had finished' }, { ok: [null, 'well'], noMap: [] }])
    expect([...['busy', 'wrong', 'left', 'well'].map(told), still]).toEqual([2, 1, 1, 1, []])
  })

  it('names a page that crashes, without waiting for its limit', async () => {
    const held = new Set<number>()
    hooks[`${engine}-up`] = () => pages(engine).forEach((pid) => (held.add(pid), process.kill(pid, 'SIGKILL')))
    const from = performance.now()
    expect(await open([one(`${tell('up')} await new Promise(() => {})`)])).toEqual([{ failed: 'the page crashed' }])
    expect(performance.now() - from).toBeLessThan(9000)
    expect([told('up'), held.size >= 2]).toEqual([2, true])
  })

  it('gives each step its size first, and takes a picture as tall as that', async () => {
    const at = folder('sized', { 'index.html': `<!doctype html><script>addEventListener('resize', () => { window.seen = innerWidth + ' × ' + innerHeight })</script>` })
    const shots = ['tall', 'wide'].map((name) => join(temp, `${engine}-${name}.png`))
    // Its size is read at once, and the colour changes late, so a picture taken too early shows the one before
    const paint = (colour: string) => `const size = window.seen ?? innerWidth + ' × ' + innerHeight + ' from the start'; ${wait(200)} document.documentElement.style.background = '${colour}'; return size`
    const steps = [step(paint('blue')), step(paint('red'), { h: 3200, shot: shots[0] }), step(paint('lime'), { w: 1280, h: 1500, shot: shots[1] })]
    expect(await open([{ folder: at, steps }])).toEqual([{ ok: ['390 × 800 from the start', '390 × 3200', '1280 × 1500'], noMap: [] }])
    const [tall, wide] = shots.map(picture)
    expect([tall.size, wide.size]).toEqual([[390, 3200], [1280, 1500]])
    // Each engine writes its own shade of a colour, so only which one it is
    expect([tall, wide].map(({ corner }) => corner.indexOf(Math.max(...corner)))).toEqual([0, 1])
  })

  it('finds what was kept, and after a reload what the page made of it', async () => {
    const look = step(`return localStorage.getItem('catchlight:1')`)
    const change = step(`localStorage.setItem('catchlight:1', 'changed'); location.reload()`, { shot: join(temp, `${engine}-reloaded.png`) })
    expect(await open([{ folder: plain, kept: { units: 'm' }, steps: [look, change, look] }, { folder: plain, steps: [look] }])).toEqual([{ ok: ['{"units":"m"}', null, 'changed'], noMap: [] }, { ok: [null], noMap: [] }])
  })

  it('runs `before` ahead of everything else, and says when it is broken', async () => {
    const at = folder('early', { 'index.html': '<!doctype html><script>window.saw = window.early</script>' })
    expect(await open([{ folder: at, before: 'window.early = typeof M // so far', steps: [step('return [saw, typeof M]')] }])).toEqual([{ ok: [['undefined', 'object']], noMap: [] }])
    await expect(open([one('return 1', { before: 'nonsense(' })])).rejects.toThrow('`before`')
  })

  it('gives back what JSON can hold, and nothing as null', async () => {
    const steps = ['let x = 1 // no answer', 'return NaN', 'return new Date(0)', 'return { a: undefined, b: [undefined] }', 'return "☀️\\0"'].map((code) => step(code))
    expect(await open([{ folder: plain, steps }])).toEqual([{ ok: [null, null, '1970-01-01T00:00:00.000Z', { b: [null] }, '☀️\0'], noMap: [] }])
  })

  it('takes a no for the answer when a page asks something', async () => {
    expect(await open([one(`alert('Saved'); return confirm('Delete it?')`)])).toEqual([{ ok: [false], noMap: [] }])
  })

  it('leaves alone whatever the person at this Mac has copied', async () => {
    // With a stand-in for the browser's own, so that not even this test could touch it
    const before = `window.copied = 0; for (const way of ['write', 'writeText']) Clipboard.prototype[way] = async () => { copied++ }`
    const code = `const said = await Promise.allSettled([navigator.clipboard.write([]), navigator.clipboard.writeText('')]); return [...said.map((s) => s.reason?.name), copied]`
    expect(await open([one(code, { before })])).toEqual([{ ok: [['NotAllowedError', 'NotAllowedError', 0]], noMap: [] }])
  })

  it('lets everything draw but the photo', async () => {
    const PHOTO = 'Picture of the subject under this lighting'
    const asks = one(`return ['${PHOTO}', 'The map'].map((label) => { const c = document.createElement('canvas'); c.ariaLabel = label; return !!c.getContext('webgl2') })`)
    expect([await open([asks]), await open([asks], { drawing: true })]).toEqual([[{ ok: [[false, true]], noMap: [] }], [{ ok: [[true, true]], noMap: [] }]])
    // The app's own words for it, or every view would draw one
    expect(readFileSync(new URL('../../src/studio/PhotoView.tsx', import.meta.url), 'utf8')).toContain(`aria-label="${PHOTO}"`)
  })

  it('waits for the app, and says so when it has stopped', async () => {
    const app = (inside: string) => `<!doctype html><div id="root"></div><script>setTimeout(() => { root.innerHTML = '${inside}' }, 300)</script>`
    const well = folder('app', { 'index.html': app('<header class="top"></header><div class="col-gear"></div>') })
    const stopped = folder('stopped', { 'index.html': app('<div role="alert"><strong>Catchlight has stopped.</strong> <span>Reload the page</span></div>') })
    const ready = step(`await M.ready(); return !!document.querySelector('.top')`)
    expect(await open([{ folder: well, steps: [ready] }, { folder: stopped, steps: [ready] }])).toEqual([{ ok: [true], noMap: [] }, { failed: 'Catchlight has stopped. Reload the page' }])
  })

  it('shows nothing on the screen, and has no place in the Dock', async ({ expect }) => {
    const going = open([one(`${tell('shown')} ${wait(1500)}`)])
    await expect.poll(() => told('shown'), { timeout: 20_000 }).toBe(1)
    const pids = ours(engine).map(number)
    const look = `ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0))))`
    const windows: { kCGWindowOwnerPID: number; kCGWindowIsOnscreen?: boolean; kCGWindowBounds: { X: number; Width: number } }[] = JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', look], { encoding: 'utf8', maxBuffer: 64 << 20 }))
    const kinds = pids.map((pid) => execFileSync('lsappinfo', ['info', '-only', 'ApplicationType', String(pid)], { encoding: 'utf8' }))
    // The one that Safari's engine draws in counts as shown, but stands far to the left of any display
    expect(windows.filter((w) => pids.includes(w.kCGWindowOwnerPID) && w.kCGWindowIsOnscreen && w.kCGWindowBounds.X + w.kCGWindowBounds.Width > -10_000)).toEqual([])
    expect([pids.length > 0, kinds.join('').includes('Foreground')]).toEqual([true, false])
    await going
  })

  it.for([['is killed', 'SIGKILL'], ['leaves in the middle', 'SIGUSR2']] as const)('leaves nothing running when the check %s', async ([, signal], { expect }) => {
    const visits = [one(`${tell(signal)} while (true) {}`)]
    const code = `process.on('SIGUSR2', () => process.exit()); const { visit } = await import(${JSON.stringify(new URL('./browsers.ts', import.meta.url).href)}); await visit('${engine}', ${JSON.stringify(visits)})`
    const check = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' })
    await expect.poll(() => told(signal), { timeout: 20_000 }).toBe(1)
    const held = [...ours(engine).map(number), ...pages(engine)]
    check.kill(signal)
    await expect.poll(() => held.filter(alive), { timeout: 5000 }).toEqual([])
    const left = readdirSync(join(HOME, 'scratch')).filter((name) => name.startsWith(engine))
    // Nobody can tidy up after being killed. `tidy` does, two weeks later.
    expect([held.length > 1, left.length]).toEqual([true, signal === 'SIGKILL' ? 1 : 0])
    for (const name of left) rmSync(join(HOME, 'scratch', name), { recursive: true })
  })
}))

describe('time', () => {
  it('counts only while this Mac is awake', async () => {
    // As when it sleeps: longer than the limit goes by, and nothing here gets to run
    hooks.asleep = () => setTimeout(() => { for (const until = performance.now() + 3000; performance.now() < until;); }, 50)
    expect(await visit('chrome', [one(`await ${ring('asleep')}; await new Promise((r) => setTimeout(r, 500)); return 'awake'`)], { limit: 2 })).toEqual([{ ok: ['awake'], noMap: [] }])
    expect(count('asleep')).toBe(1)
  })
  it('is up for a browser that is stuck itself, and whatever was still to come has two tries as well', async () => {
    const tries = (['chrome', 'safari'] as const).map((engine) => {
      hooks[`${engine}-stuck`] = () => { if (count(`${engine}-stuck`) === 1) ours(engine).forEach((line) => process.kill(number(line), 'SIGSTOP')) }
      const visits = [one(`await ${ring(`${engine}-stuck`)}; await new Promise((r) => setTimeout(r, 300)); return 'on'`), one(`if (${ring(`${engine}-next`)} === '1') await new Promise(() => {}); return 'on'`)]
      return visit(engine, visits, { limit: 2, together: 1 })
    })
    const both = [{ ok: ['on'], noMap: [] }, { ok: ['on'], noMap: [] }]
    expect(await Promise.all(tries)).toEqual([both, both])
    expect([...['chrome-stuck', 'safari-stuck', 'chrome-next', 'safari-next'].map(count), ours('chrome'), ours('safari')]).toEqual([2, 2, 2, 2, [], []])
  })
})

describe('the server', () => {
  const rules = (source: string, ...headers: [string, string][]) => ({ source, headers: headers.map(([key, value]) => ({ key, value })) })
  const site = folder('site', {
    'index.html': '<!doctype html>', 'assets/a b.js': '1', 'sw.js': '1', 'api/sync.js': '1',
    'vercel.json': JSON.stringify({ headers: [rules('/(.*)', ['X-All', 'yes'], ['Cache-Control', 'no-store']), rules('/assets/:file*', ['cache-control', 'immutable']), rules('/other', ['X-Other', 'yes'])] }),
  })
  async function served<T>(work: (at: string) => Promise<T>, posted?: (body: unknown) => void) {
    const { at, stop } = await serve(`${site}/`, posted) // it may be written either way
    try { return await work(at) } finally { stop() }
  }

  it('gives every path all the headers that this version’s own rules have for it', () => served(async (at) => {
    const of = async (path: string) => { const { headers } = await inside(at + path); return ['x-all', 'cache-control', 'x-other', 'content-type'].map((name) => headers.get(name)) }
    expect([await of(''), await of('assets/a%20b.js')]).toEqual([['yes', 'no-store', null, 'text/html; charset=utf-8'], ['yes', 'immutable', null, 'text/javascript; charset=utf-8']])
  }))
  it('keeps the store, the offline copy and everything beside the folder out of reach', () => served(async (at) => {
    const paths = ['api/sync', 'api/sync.js', 'sw.js', 'gone.js', 'assets', '..%2Fplain%2Findex.html', '%', '_outside/example.com/']
    expect(await Promise.all(paths.map(async (path) => (await inside(at + path)).status))).toEqual(paths.map(() => 404))
    expect(asked('https://example.com/')).toBe(0)
  }))
  it('passes on what a page posts', async () => {
    const posts: unknown[] = []
    await served((at) => inside(`${at}answer`, { method: 'POST', body: '{"shown":[1]}' }), (body) => posts.push(body))
    expect(posts).toEqual([{ shown: [1] }])
  })

  const at = (url: string) => join(HOME, 'map', createHash('sha1').update(url).digest('hex'))
  it('replays an answer kept by an earlier check, and asks nobody', async () => {
    // As the first scripts kept them: the name comes from the address with its spaces
    const url = 'https://tiles.openfreemap.org/fonts/Noto Sans Bold/0-255.pbf?a=%28b%29'
    mkdirSync(dirname(at(url)), { recursive: true })
    writeFileSync(at(url), 'letters')
    writeFileSync(`${at(url)}.json`, JSON.stringify({ url, status: 200, type: 'application/x-protobuf' }))
    const said = await served(async (here) => { const r = await inside(`${here}_outside/tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf?a=%28b%29`); return [r.status, r.headers.get('content-type'), await r.text()] })
    expect([said, asked(url)]).toEqual([[200, 'application/x-protobuf', 'letters'], 0])
  })
  it('keeps a success and a 404, and nothing else', async () => {
    const urls = ['https://tiles.openfreemap.org/tile one.pbf', 'https://tiles.mapterhorn.com/7/0/0.webp', 'https://postpass.geofabrik.de/api/interpreter?data=busy', 'https://postpass.geofabrik.de/api/interpreter?data=moved']
    const statuses = await served((here) => Promise.all(urls.map(async (url) => (await inside(url.replace('https://', `${here}_outside/`))).status)))
    expect([statuses, urls.map((url) => existsSync(at(url)) && existsSync(`${at(url)}.json`))]).toEqual([[200, 404, 504, 504], [true, true, false, false]])
    expect(readdirSync(join(HOME, 'map')).filter((name) => !/^[0-9a-f]{40}(\.json)?$/.test(name))).toEqual([])
  })
})

describe('this computer', () => {
  it('says what it lacks', async () => {
    expect([await missing('chrome'), await missing('safari')]).toEqual([null, null])
    vi.stubEnv('PATH', temp)
    expect(await missing('safari')).toContain('Apple’s developer tools')
    vi.unstubAllEnvs()
  })
  it('is not to blame on the app: what can’t be opened at all is an error', async () => {
    await expect(visit('chrome', [{ folder: join(temp, 'nowhere'), steps: [step('')] }])).rejects.toThrow('nowhere')
    await expect(visit('chrome', [{ folder: plain, steps: [step('', { shot: join(temp, 'nowhere', 'a.png') })] }])).rejects.toThrow('ENOENT')
    await expect(visit('chrome', [{ folder: plain, steps: [step(''), step('', { w: -1 })] }])).rejects.toThrow('Chrome couldn’t do “Emulation.setDeviceMetricsOverride”')
  })
  it('is left as it was', () => {
    expect([ours('chrome'), ours('safari'), readdirSync(join(HOME, 'scratch'))]).toEqual([[], [], []])
  })
})
