/** Opens finished versions in Chrome and in Safari's engine, out of sight, and runs steps in the page. */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { json } from 'node:stream/consumers'
import { setTimeout as rest } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { Engine } from './sums/report.ts'
import { HOME, ROOT, made, run, start, stop, temporary, why } from './versions.ts'

export type { Engine }
export interface Step { w: number; h: number; code: string; shot?: string } // code runs in the page and returns something JSON can hold; shot is a picture to write
export interface Visit { folder: string; kept?: unknown; before?: string; steps: Step[] } // kept: what the app finds under `catchlight:1`
export type Answer = { ok: unknown[]; noMap: string[] } | { failed: string } // noMap: outside addresses that gave no answer

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url))
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// The only addresses outside this Mac that a check may ask. Pages are sent to the check's own server for them, under `OUTSIDE`.
const MAPS = ['tiles.openfreemap.org', 'tiles.mapterhorn.com', 'postpass.geofabrik.de']
const OUTSIDE = '/_outside/'
const TEXT = '; charset=utf-8'
const TYPES: Record<string, string> = {
  '': `text/html${TEXT}`, '.html': `text/html${TEXT}`, '.js': `text/javascript${TEXT}`, '.mjs': `text/javascript${TEXT}`, '.css': `text/css${TEXT}`, '.json': 'application/json', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
}
// In seconds
const LIMIT = 30
const START = 30 // for a browser to start
const CLOSE = 3 // for it to close a page
const SLACK = 3 // what Safari's engine gets on top, as it keeps to the limit itself
const MAP = 20 // for a map service to answer
const TICK = 0.25

interface Said { status: number; type: string; body: Buffer }

function keep(path: string, data: string | Buffer) {
  writeFileSync(`${path}.${process.pid}`, data)
  renameSync(`${path}.${process.pid}`, path)
}

function known(path: string): Said | null {
  try {
    return { ...JSON.parse(readFileSync(`${path}.json`, 'utf8')), body: readFileSync(path) }
  } catch {
    return null
  }
}

async function fromMap(url: string): Promise<Said | null> {
  const path = join(HOME, 'map', createHash('sha1').update(url).digest('hex'))
  const before = known(path)
  if (before) return before
  // A service that sends us on to another address might send us anywhere
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(MAP * 1000) })
  // To the app a 404 says that nothing is there. Anything else that isn't a success says nothing.
  if (!r.ok && r.status !== 404) return null
  const about = { url, status: r.status, type: r.headers.get('content-type') ?? 'application/octet-stream' }
  const body = Buffer.from(await r.arrayBuffer())
  mkdirSync(join(HOME, 'map'), { recursive: true })
  keep(`${path}.json`, JSON.stringify(about))
  keep(path, body)
  return { ...about, body }
}

// Each address once while this check runs, whoever wants it and whatever came of it
const asked = new Map<string, Promise<Said | null>>()
function outside(url: string) {
  if (!asked.has(url)) asked.set(url, fromMap(url).catch(() => null))
  return asked.get(url)!
}

/** The headers that this version's own `vercel.json` has for a path: those of every block whose `source` fits. */
function rules(folder: string): (path: string) => Record<string, string> {
  const at = join(folder, 'vercel.json')
  const written: { source: string; headers: { key: string; value: string }[] }[] = existsSync(at) ? (JSON.parse(readFileSync(at, 'utf8')).headers ?? []) : []
  const blocks = written.map(({ source, headers }) => ({
    // A regular expression already, but for `:name`, one part of the path, which `*` makes any number of them
    fits: new RegExp(`^${source.replace(/\/:\w+([*+?]?)/g, '(?:/[^/]*)$1')}$`),
    headers: Object.fromEntries(headers.map(({ key, value }) => [key.toLowerCase(), value])),
  }))
  return (path) => Object.assign({}, ...blocks.filter(({ fits }) => fits.test(path)).map(({ headers }) => headers))
}

async function site(where: string, posted?: (body: unknown) => void) {
  const folder = resolve(where)
  if (!existsSync(join(folder, 'index.html'))) throw new Error(`There is no page to open in ${folder}`)
  const headers = rules(folder), noMap = new Set<string>()
  let at = ''

  function read(path: string) {
    if (path.startsWith('/api/') || path === '/sw.js') return null // the store, and the copy for no signal
    try {
      const wanted = join(folder, path === '/' ? 'index.html' : decodeURIComponent(path))
      return wanted.startsWith(folder + sep) ? readFileSync(wanted) : null
    } catch {
      return null
    }
  }

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const { pathname, search } = new URL(request.url!, 'http://127.0.0.1')
    const send = (status: number, type: string, body: string | Buffer = '') => response.writeHead(status, { ...headers(pathname), 'content-type': type }).end(body)

    if (request.method === 'POST' && posted) {
      posted(await json(request))
      return send(200, 'application/json', '{}')
    }
    if (pathname.startsWith(OUTSIDE) && MAPS.includes(pathname.split('/')[2])) {
      const url = `https://${decodeURI(pathname.slice(OUTSIDE.length))}${search}`
      noMap.add(url)
      const said = await outside(url)
      if (!said) return send(504, 'text/plain')
      // The map's own worker goes by the addresses it finds in here
      const pointed = () => MAPS.reduce((text, host) => text.replaceAll(`https://${host}/`, `${at}${OUTSIDE.slice(1)}${host}/`), said.body.toString())
      send(said.status, said.type, /json/.test(said.type) ? pointed() : said.body)
      // It stays named if the page had stopped waiting, as the app does for a slow one. One that was kept is never slow.
      if (!response.destroyed) noMap.delete(url)
      return
    }
    const body = read(pathname)
    return body ? send(200, TYPES[extname(pathname)] ?? 'application/octet-stream', body) : send(404, 'application/json', '{}')
  }

  const server = createServer((request, response) => { answer(request, response).catch(() => response.destroy()) })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const stop = () => {
    server.close()
    server.closeAllConnections()
  }
  return { at, stop, noMap: () => [...noMap] }
}

/** The folder as a website on this Mac, with its own version's rules. `posted` hears what a page posts. */
export async function serve(folder: string, posted?: (body: unknown) => void): Promise<{ at: string; stop(): void }> {
  return site(folder, posted)
}

/** No answer, because time ran out, or because the page or its browser has gone. Worth another try. */
class Lost extends Error {}
/** The browser couldn't do what it was told to. Worth another try too, but after that it still isn't the page's doing. */
class Refused extends Lost {}

/** Gives `work` so many seconds, and as many again each time it winds the clock. A timer would count the time that this Mac slept as well. */
async function within<T>(seconds: number, words: string, work: (wind: () => void) => Promise<T>): Promise<T> {
  let left = seconds, clock: NodeJS.Timeout | undefined
  const out = new Promise<never>((_, no) => {
    clock = setInterval(() => { if ((left -= TICK) <= 0) no(new Lost(words)) }, TICK * 1000)
  })
  try {
    return await Promise.race([work(() => { left = seconds }), out])
  } finally {
    clearInterval(clock)
  }
}

interface Line {
  ask(method: string, more?: object): Promise<any>
  ears: Map<string, (message: { method: string }) => void> // for what comes unasked, by Chrome's name for the page
  said(): string
  over(): boolean
  stop(): void
}

/**
 * Both browsers take questions in JSON through one pipe and answer through another, with a nought after each.
 * The pipes close when this process ends, however it does, and then they leave by themselves.
 */
function line(name: string, command: string, args: string[], env?: Record<string, string>): Line {
  const child = start(command, args, { env, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  const [, , errors, to, from] = child.stdio as unknown as [null, null, Readable, Writable, Readable]
  const waiting = new Map<number, { method: string; yes(result: unknown): void; no(why: Error): void }>(), ears: Line['ears'] = new Map()
  let sent = 0, part = '', said = '', over = false

  const stopIt = () => {
    over = true
    if (child.pid) stop(child.pid)
  }
  const end = () => {
    over = true
    waiting.forEach(({ no }) => no(new Lost(`${name} stopped`)))
    waiting.clear()
  }
  function hear(message: string) {
    const { id, result, error, lost, ...unasked } = JSON.parse(message)
    if (!id) return ears.get(unasked.sessionId)?.(unasked)
    const { method, yes, no } = waiting.get(id)!
    waiting.delete(id)
    if (lost) no(new Lost(lost))
    else if (error) no(new Refused(`${name} couldn’t do “${method}”: ${error.message}`))
    else yes(result)
  }
  child.on('error', (e) => {
    said += e.message
    end()
  })
  child.on('exit', stopIt) // with what it left behind, or `close` might never come
  child.on('close', end)
  to.on('error', () => {}) // it has gone, and `close` says so
  errors.setEncoding('utf8').on('data', (words: string) => { said = (said + words).slice(-2000) })
  from.setEncoding('utf8').on('data', (words: string) => {
    const [first, ...others] = words.split('\0')
    part += first
    for (const next of others) {
      hear(part)
      part = next
    }
  })

  return {
    ears,
    said: () => said,
    over: () => over,
    stop: stopIt,
    ask: (method, more) => new Promise((yes, no) => {
      if (over) return no(new Lost(`${name} stopped`))
      waiting.set(++sent, { method, yes, no })
      to.write(`${JSON.stringify({ id: sent, method, ...more })}\0`)
    }),
  }
}

/** The same for either browser, so that a step means the same in both. */
interface Page {
  open(at: string, first: string, w: number, h: number): Promise<string | null | undefined> // what kept it from opening
  size(w: number, h: number): Promise<unknown>
  run(code: string): Promise<string | null> // null, as for a picture: the page was left before this had finished
  picture(): Promise<string | null>
  close(): Promise<unknown>
}
interface Browser { page(): Page; slack: number; over(): boolean; stop(): void }

async function started(name: string, command: string, args: string[], hello: string, env?: Record<string, string>): Promise<Line> {
  const browser = line(name, command, args, env)
  try {
    await within(START, `${name} gave no answer in ${START} s`, () => browser.ask(hello))
    return browser
  } catch (e) {
    browser.stop()
    throw new Error(`${(e as Error).message} while it was starting${browser.said() && `: ${why(browser.said())}`}`)
  }
}

function chromePage(browser: Line): Page {
  let context = '', session = '', end = (_: Lost) => {}
  const over = new Promise<never>((_, no) => { end = no })
  over.catch(() => {}) // it may end while nobody is asking it anything
  const ask = (method: string, params = {}) => Promise.race([browser.ask(method, { params, ...(session && { sessionId: session }) }), over])
  const size = (width: number, height: number) => ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return {
    size,
    async open(at, first, width, height) {
      context = (await ask('Target.createBrowserContext')).browserContextId
      // A step that presses Save must leave nothing in their Downloads, whatever Chrome would do by itself. Safari's engine saves nothing.
      await ask('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: context })
      const { targetId } = await ask('Target.createTarget', { url: 'about:blank', browserContextId: context, width, height })
      session = (await ask('Target.attachToTarget', { targetId, flatten: true })).sessionId
      browser.ears.set(session, ({ method }) => {
        // Whatever was being run in it will never answer
        if (method === 'Inspector.targetCrashed') end(new Lost('the page crashed'))
        // Nor would anything until somebody pressed a button. Safari's engine takes it for a no by itself.
        if (method === 'Page.javascriptDialogOpening') ask('Page.handleJavaScriptDialog', { accept: false }).catch(() => {})
      })
      await Promise.all([ask('Page.enable'), ask('Inspector.enable'), size(width, height), ask('Page.addScriptToEvaluateOnNewDocument', { source: first })])
      return (await ask('Page.navigate', { url: at })).errorText
    },
    async run(code) {
      try {
        const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression: `(async () => {${code}\n})()`, awaitPromise: true, returnByValue: true })
        return exceptionDetails ? JSON.stringify({ threw: exceptionDetails.exception.description.split('\n')[0] }) : result.value
      } catch (e) {
        if (/navigated|execution context/i.test((e as Error).message)) return null
        throw e
      }
    },
    picture: async () => (await ask('Page.captureScreenshot', { format: 'png' })).data,
    async close() {
      end(new Lost('the page was closed'))
      browser.ears.delete(session)
      if (context) await browser.ask('Target.disposeBrowserContext', { params: { browserContextId: context } })
    },
  }
}

async function chrome(folder: string): Promise<Browser> {
  const browser = await started('Chrome', CHROME, [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${folder}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--use-mock-keychain', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--hide-scrollbars', 'about:blank',
  ], 'Browser.getVersion', { MAC_CHROMIUM_TMPDIR: folder }) // or each one stopped would leave a folder behind in the shared temporary one
  return { ...browser, page: () => chromePage(browser), slack: 0 }
}

/** Safari's engine as a program, compiled once for as long as its source stays the same. */
async function compiled(): Promise<string> {
  const source = file('safari.swift'), about = file('safari.plist')
  const at = join(HOME, `safari-${createHash('sha256').update(readFileSync(source)).update(readFileSync(about)).digest('hex').slice(0, 12)}`)
  await made(at, async (part) => {
    const inside = ['-sectcreate', '__TEXT', '__info_plist', about].flatMap((word) => ['-Xlinker', word])
    const { ok, out } = await run('swiftc', ['-O', '-swift-version', '5', source, '-o', join(part, 'catchlight-check'), ...inside], { cwd: part, limit: 300 })
    if (!ok) throw new Error(`Safari’s engine didn’t compile: ${why(out)}`)
  })
  return join(at, 'catchlight-check')
}

let pages = 0
function safariPage(browser: Line): Page {
  const page = ++pages
  const ask = (method: string, more = {}) => browser.ask(method, { page, ...more })
  return {
    open: (at, first, w, h) => ask('open', { at, first, w, h }),
    size: (w, h) => ask('size', { w, h }),
    run: (code) => ask('run', { code }),
    picture: () => ask('picture'),
    close: () => ask('close'),
  }
}

async function safari(folder: string, limit: number): Promise<Browser> {
  const browser = await started('Safari’s engine', await compiled(), [String(limit), folder], 'hello')
  return { ...browser, page: () => safariPage(browser), slack: SLACK }
}

const ahead = ({ kept, before = '' }: Visit, drawing: boolean) =>
  `{ ${before}\n}\n(${readFileSync(file('inPage.js'), 'utf8')})(${JSON.stringify({ kept: kept === undefined ? null : JSON.stringify(kept), maps: MAPS, outside: OUTSIDE, drawing })})`

/** Runs once the page has the step's size and has drawn with it. Its answer and its error are both JSON, the same from either engine. */
const inside = ({ w, h, code }: Step) => `
  while (innerWidth !== ${w} || innerHeight !== ${h}) await M.wait(5)
  await M.frame()
  await M.frame()
  try {
    // Held on to, or the engine may clear away a step that waits for ever, and call that an error
    M.step = (async () => { ${code}
    })()
    return JSON.stringify([await M.step])
  } catch (e) {
    return JSON.stringify({ threw: String(e).replace(/^Error: /, '') })
  }`

/** Waits until the page has loaded: when it opens, and again when a step has reloaded it. */
async function loaded(page: Page, at: string) {
  for (;;) {
    const stands = await page.run(`
      await new Promise((r) => setTimeout(r))
      if (!'${at}'.startsWith(location.origin) || document.readyState !== 'complete' || window.M?.leaving) return 'not yet'
      return window.M ? 'here' : 'bare'`)
    if (stands === 'here') return
    if (stands === 'bare') throw new Error('What runs ahead of the page didn’t work: look at `before`')
    await rest(20)
  }
}

const LEFT = { failed: 'the page was left before the step had finished' }

async function one(browser: Browser, v: Visit, limit: number, drawing: boolean): Promise<Answer> {
  const web = await site(v.folder), page = browser.page()
  try {
    return await within(limit + browser.slack, `no answer in ${limit} s`, async (wind) => {
      const trouble = await page.open(web.at, ahead(v, drawing), v.steps[0].w, v.steps[0].h)
      if (trouble) throw new Error(`The page didn’t open: ${trouble}`)
      await loaded(page, web.at)
      const ok: unknown[] = []
      for (const step of v.steps) {
        await page.size(step.w, step.h)
        const said = await page.run(inside(step))
        if (said === null) return LEFT
        const answer = JSON.parse(said)
        if (!Array.isArray(answer)) return { failed: answer.threw }
        ok.push(answer[0])
        wind()
        await loaded(page, web.at)
        if (!step.shot) continue
        const picture = await page.picture()
        if (picture === null) return LEFT
        writeFileSync(step.shot, picture, 'base64')
      }
      return { ok, noMap: web.noMap() }
    })
  } finally {
    // A browser that can't even do that is stuck itself
    await within(CLOSE, '', page.close).catch(browser.stop)
    web.stop()
  }
}

/** Each visit has a page and a server of its own. `limit` is in seconds, for each answer. What this computer can't do is an error, and never a visit that failed. */
export async function visit(engine: Engine, visits: Visit[], o: { together?: number; limit?: number; drawing?: boolean } = {}): Promise<Answer[]> {
  const lacks = await missing(engine)
  if (lacks) throw new Error(lacks)
  const { together = 4, limit = LIMIT, drawing = false } = o
  const answers: (Answer | Lost)[] = []

  /** Takes visits off the list for as long as one browser lasts. */
  const round = (list: number[], atOnce: number) => temporary(engine, async (folder) => {
    const browser = await (engine === 'chrome' ? chrome(folder) : safari(folder, limit))
    const work = async () => {
      for (let i = list.shift(); i !== undefined; i = browser.over() ? undefined : list.shift()) {
        answers[i] = await one(browser, visits[i], limit, drawing).catch((e) => {
          if (e instanceof Lost) return e
          throw e
        })
      }
    }
    try {
      await Promise.all(Array.from({ length: atOnce }, work))
    } finally {
      browser.stop()
    }
  })

  const list = [...visits.keys()]
  // Once, unless a browser stops: then the next one takes what was still on the list. Only one thing may draw the photo at a time.
  while (list.length) await round(list, drawing ? 1 : together)
  // Alone and in a new browser, so that nothing but the page itself can be the reason
  for (const [i, answer] of answers.entries()) if (answer instanceof Lost) await round([i], 1)

  return answers.map((answer) => {
    if (answer instanceof Refused) throw answer
    return answer instanceof Lost ? { failed: answer.message } : answer
  })
}

/** What this computer lacks, in words. */
export async function missing(engine: Engine): Promise<string | null> {
  if (engine === 'chrome') return existsSync(CHROME) ? null : 'Google Chrome isn’t in this computer’s Applications'
  if (process.platform !== 'darwin') return 'Safari’s engine is only on a Mac'
  // Asking for `swiftc` itself would put a window on the screen that offers to install it
  const tools = await run('xcode-select', ['-p'], { cwd: ROOT, limit: 10 })
  return tools.ok ? null : 'Apple’s developer tools aren’t on this Mac, and Safari’s engine needs them'
}
