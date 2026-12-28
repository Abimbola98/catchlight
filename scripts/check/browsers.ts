/** Opens finished versions in Chrome and in Safari's engine, out of sight, and runs steps in the page. */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { setTimeout as rest } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { MAPS, OUTSIDE, site } from './server.ts'
import type { Engine } from './sums/report.ts'
import { HOME, ROOT, made, run, start, stop, temporary, why } from './versions.ts'

export type { Engine }
export interface Step { w: number; h: number; code: string; shot?: string } // code runs in the page and returns something JSON can hold; shot is a picture to write
export interface Visit { folder: string; kept?: unknown; before?: string; steps: Step[] } // kept: what the app finds under `catchlight:1`
/** noMap: outside addresses that a step had to do without. first: what the first try came to, where it took a second. */
export type Answer = { ok: unknown[]; noMap: string[]; first?: string } | { failed: string }

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url))
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// In seconds
const LIMIT = 30
const START = 30 // for a browser to start
const CLOSE = 3 // for it to close a page
const SLACK = 3 // what Safari's engine gets on top, as it keeps to the limit itself
const TICK = 0.25

/** No answer, because time ran out, or because the page or its browser has gone. Worth another try. */
class Lost extends Error {}
/** The browser couldn't do what it was told to. Worth another try too, but after that it still isn't the page's doing. */
class Refused extends Lost {}

/** Gives `work` so many seconds, and as many again, or as many as it says, each time it winds the clock. A timer would count the time that this Mac slept as well. */
export async function within<T>(seconds: number, words: string, work: (wind: (next?: number) => void) => Promise<T>): Promise<T> {
  let left = seconds, clock: NodeJS.Timeout | undefined
  const out = new Promise<never>((_, no) => {
    clock = setInterval(() => { if ((left -= TICK) <= 0) no(new Lost(words)) }, TICK * 1000)
  })
  try {
    return await Promise.race([work((next = seconds) => { left = next }), out])
  } finally {
    clearInterval(clock)
  }
}

interface Line {
  ask(method: string, more?: object): Promise<any>
  ears: Map<string, (message: { method: string; params: any }) => void> // for what comes unasked, by Chrome's name for the page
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
  let context = '', session = '', end = (_: Lost) => {}, leave = () => {}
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
      browser.ears.set(session, ({ method, params }) => {
        // Whatever was being run in it will never answer
        if (method === 'Inspector.targetCrashed') end(new Lost('the page crashed'))
        // Nor may a picture of it, once another page has taken its place
        if (method === 'Page.frameNavigated' && !params.frame.parentId) leave()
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
    picture: () => new Promise((yes, no) => {
      leave = () => yes(null)
      ask('Page.captureScreenshot', { format: 'png' }).then(({ data }) => yes(data), no)
    }),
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
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--hide-scrollbars',
    '--disable-backgrounding-occluded-windows', // or a page that another one covers stops drawing until that one closes
    'about:blank',
  ], 'Browser.getVersion', { MAC_CHROMIUM_TMPDIR: folder }) // or each one stopped would leave a folder behind in the shared temporary one
  return { ...browser, page: () => chromePage(browser), slack: 0 }
}

/** Safari's engine as a program, compiled once for as long as its source stays the same. */
async function compiled(): Promise<string> {
  const source = file('safari.swift'), about = file('safari.plist')
  const at = join(HOME, `safari-${createHash('sha256').update(readFileSync(source)).update(readFileSync(about)).digest('hex').slice(0, 12)}`)
  await made(at, async (part) => {
    const withPlist = ['-sectcreate', '__TEXT', '__info_plist', about].flatMap((word) => ['-Xlinker', word])
    const { ok, out } = await run('swiftc', ['-O', '-swift-version', '5', source, '-o', join(part, 'catchlight-check'), ...withPlist], { cwd: part, limit: 300 })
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
  // Or a page would be narrower on a day when a mouse is plugged in
  const browser = await started('Safari’s engine', await compiled(), [String(limit), folder, '-AppleShowScrollBars', 'WhenScrolling'], 'hello')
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
      const ok: unknown[] = [], without = new Set<string>()
      const note = () => web.noMap().forEach((url) => without.add(url))
      for (const step of v.steps) {
        await page.size(step.w, step.h)
        const said = await page.run(inside(step))
        note() // an answer that comes later is too late for this step
        if (said === null) return LEFT
        const answer = JSON.parse(said)
        if (!Array.isArray(answer)) return { failed: answer.threw }
        ok.push(answer[0])
        wind()
        await loaded(page, web.at)
        if (!step.shot) continue
        const picture = await page.picture()
        note()
        if (picture === null) return LEFT
        writeFileSync(step.shot, picture, 'base64')
      }
      return { ok, noMap: [...without] }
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
  // Alone and in a new browser, so that nothing but the page itself can be the reason. Once two pages of a version have given no answer
  // twice, the others that gave none will do the same, and half a minute for each would keep whoever asked from hearing of it.
  const hung = new Map<string, number>()
  for (const [i, first] of answers.entries()) {
    const { folder } = visits[i], so = hung.get(folder) ?? 0
    if (!(first instanceof Lost) || (so > 1 && !(first instanceof Refused))) continue
    await round([i], 1)
    const second = answers[i]
    if (second instanceof Lost) hung.set(folder, so + 1)
    else if ('ok' in second) second.first = first.message
  }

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
