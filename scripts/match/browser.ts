/**
 * Runs headless browser pages for `scripts/match/` on both macOS (via `scripts/check/browsers.ts` `visit`)
 * and Linux (using system Chrome/Chromium with SwiftShader WebGL2), without modifying `scripts/check/`.
 */

import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { setTimeout as rest } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { type Answer, type Engine, type Step, type Visit, missing, visit, within } from '../check/browsers.ts'
import { MAPS, OUTSIDE, site } from '../check/server.ts'
import { ROOT, run, why } from '../check/versions.ts'

export type { Answer, Engine, Step, Visit }

const LINUX_CHROME = [
  process.env.CHROME,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter((p): p is string => Boolean(p))

const IN_PAGE = fileURLToPath(new URL('../check/inPage.js', import.meta.url))
const START = 30
const LIMIT = 60
const CLOSE = 3

function linuxChrome(): string | null {
  return LINUX_CHROME.find((p) => existsSync(p)) ?? null
}

/** Browser engines available on this computer for `scripts/match/`. */
export async function availableEngines(): Promise<Engine[]> {
  const out: Engine[] = []
  for (const engine of ['chrome', 'safari'] as const) {
    if ((await missing(engine)) === null || (engine === 'chrome' && linuxChrome() !== null)) out.push(engine)
  }
  return out
}

interface Cdp {
  ask(method: string, more?: object): Promise<any>
  ears: Map<string, (message: { method: string; params: any }) => void>
  said(): string
  over(): boolean
  stop(): void
}

function connectPipe(bin: string, args: string[]): Cdp {
  const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], detached: true })
  const [, , errors, to, from] = child.stdio as unknown as [null, null, Readable, Writable, Readable]
  const waiting = new Map<number, { method: string; yes(result: unknown): void; no(err: Error): void }>()
  const ears: Cdp['ears'] = new Map()
  let sent = 0
  let part = ''
  let said = ''
  let over = false

  const stop = () => {
    over = true
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* already gone */
      }
    }
  }
  const end = () => {
    over = true
    waiting.forEach(({ no }) => no(new Error('Chrome stopped')))
    waiting.clear()
  }
  const hear = (message: string) => {
    const { id, result, error, ...unasked } = JSON.parse(message)
    if (!id) return ears.get(unasked.sessionId)?.(unasked)
    const entry = waiting.get(id)
    if (!entry) return
    waiting.delete(id)
    if (error) entry.no(new Error(`Chrome couldn’t do “${entry.method}”: ${error.message}`))
    else entry.yes(result)
  }
  child.on('error', (e) => {
    said += e.message
    end()
  })
  child.on('exit', stop)
  child.on('close', end)
  to.on('error', () => {})
  errors.setEncoding('utf8').on('data', (words: string) => {
    said = (said + words).slice(-2000)
  })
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
    stop,
    ask: (method, more) =>
      new Promise((yes, no) => {
        if (over) return no(new Error('Chrome stopped'))
        waiting.set(++sent, { method, yes, no })
        to.write(`${JSON.stringify({ id: sent, method, ...more })}\0`)
      }),
  }
}

const ahead = ({ kept, before = '' }: Visit, drawing: boolean) =>
  `{ ${before}\n}\n(${readFileSync(IN_PAGE, 'utf8')})(${JSON.stringify({
    kept: kept === undefined ? null : JSON.stringify(kept),
    maps: MAPS,
    outside: OUTSIDE,
    drawing,
  })})`

const inside = ({ w, h, code }: Step) => `
  while (innerWidth !== ${w} || innerHeight !== ${h}) await M.wait(5)
  await M.frame()
  await M.frame()
  try {
    M.step = (async () => { ${code}
    })()
    return JSON.stringify([await M.step])
  } catch (e) {
    return JSON.stringify({ threw: String(e).replace(/^Error: /, '') })
  }`

async function visitLinuxChrome(visits: Visit[], o: { limit?: number; drawing?: boolean }): Promise<Answer[]> {
  const bin = linuxChrome()
  if (!bin) throw new Error('Google Chrome / Chromium was not found on this machine')
  const limit = o.limit ?? LIMIT
  const drawing = o.drawing ?? true
  const profile = mkdtempSync(join(tmpdir(), 'catchlight-match-chrome-'))
  const cdp = connectPipe(bin, [
    '--headless=new',
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--hide-scrollbars',
    '--disable-backgrounding-occluded-windows',
    'about:blank',
  ])

  const cleanup = () => {
    cdp.stop()
    rmSync(profile, { recursive: true, force: true })
  }

  try {
    await within(START, `Chrome gave no answer in ${START} s`, () => cdp.ask('Browser.getVersion'))
    const answers: Answer[] = []
    for (const v of visits) {
      const web = await site(v.folder)
      let context = ''
      let session = ''
      try {
        const answer = await within<Answer>(limit, `no answer in ${limit} s`, async (wind) => {
          context = (await cdp.ask('Target.createBrowserContext')).browserContextId
          await cdp.ask('Browser.setDownloadBehavior', { params: { behavior: 'deny', browserContextId: context } })
          const first = v.steps[0]
          const { targetId } = await cdp.ask('Target.createTarget', {
            params: { url: 'about:blank', browserContextId: context, width: first.w, height: first.h },
          })
          session = (await cdp.ask('Target.attachToTarget', { params: { targetId, flatten: true } })).sessionId
          const ask = (method: string, params = {}) => cdp.ask(method, { params, sessionId: session })
          const size = (width: number, height: number) =>
            ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

          let crashed: Error | null = null
          cdp.ears.set(session, ({ method }) => {
            if (method === 'Inspector.targetCrashed') crashed = new Error('the page crashed')
            if (method === 'Page.javascriptDialogOpening') ask('Page.handleJavaScriptDialog', { accept: false }).catch(() => {})
          })

          await Promise.all([
            ask('Page.enable'),
            ask('Inspector.enable'),
            size(first.w, first.h),
            ask('Page.addScriptToEvaluateOnNewDocument', { source: ahead(v, drawing) }),
          ])
          const nav = await ask('Page.navigate', { url: web.at })
          if (nav.errorText) throw new Error(`The page didn’t open: ${nav.errorText}`)

          const waitLoaded = async () => {
            for (;;) {
              if (crashed) throw crashed
              const { result } = await ask('Runtime.evaluate', {
                expression: `(async () => {
                  await new Promise((r) => setTimeout(r))
                  if (!${JSON.stringify(web.at)}.startsWith(location.origin) || document.readyState !== 'complete' || window.M?.leaving) return 'not yet'
                  return window.M ? 'here' : 'bare'
                })()`,
                awaitPromise: true,
                returnByValue: true,
              })
              if (result.value === 'here') return
              if (result.value === 'bare') throw new Error('inPage helper did not run before the page loaded')
              await rest(20)
            }
          }
          await waitLoaded()

          const ok: unknown[] = []
          const without = new Set<string>()
          const note = () => web.noMap().forEach((url) => without.add(url))

          for (const step of v.steps) {
            if (crashed) throw crashed
            await size(step.w, step.h)
            const { result, exceptionDetails } = await ask('Runtime.evaluate', {
              expression: `(async () => {${inside(step)}\n})()`,
              awaitPromise: true,
              returnByValue: true,
            })
            note()
            if (exceptionDetails) {
              return { failed: exceptionDetails.exception?.description?.split('\n')[0] ?? exceptionDetails.text ?? 'evaluation failed' }
            }
            const parsed = JSON.parse(result.value)
            if (!Array.isArray(parsed)) return { failed: parsed.threw }
            ok.push(parsed[0])
            wind()
            await waitLoaded()
            if (step.shot) {
              const { data } = await ask('Page.captureScreenshot', { format: 'png' })
              note()
              writeFileSync(step.shot, data, 'base64')
            }
          }
          return { ok, noMap: [...without] }
        })
        answers.push(answer)
      } catch (e) {
        answers.push({ failed: (e as Error).message })
      } finally {
        cdp.ears.delete(session)
        if (context) {
          await within(CLOSE, '', () => cdp.ask('Target.disposeBrowserContext', { params: { browserContextId: context } })).catch(() => {})
        }
        web.stop()
      }
    }
    return answers
  } catch (e) {
    throw new Error(`${(e as Error).message}${cdp.said() ? `: ${why(cdp.said())}` : ''}`)
  } finally {
    cleanup()
  }
}

/**
 * Runs visits in the given browser engine. Uses `scripts/check/browsers.ts`'s `visit` when that
 * engine is natively supported (Chrome and Safari's engine on macOS), and falls back to Linux
 * Chrome with SwiftShader WebGL2 otherwise.
 */
export async function runVisits(
  engine: Engine,
  visits: Visit[],
  o: { together?: number; limit?: number; drawing?: boolean } = {},
): Promise<Answer[]> {
  if ((await missing(engine)) === null) return visit(engine, visits, o)
  if (engine === 'chrome') return visitLinuxChrome(visits, o)
  throw new Error(`${engine} is not available on this computer`)
}

/**
 * Builds a temporary Vite page rooted at `entryDir` into `outDir` with `@app` -> `src/` and
 * Catchlight's `vercel.json` CSP copied beside `index.html`.
 */
export async function buildHarness(entryDir: string, outDir: string, opts: { csp?: boolean } = {}): Promise<string> {
  const cfgPath = join(entryDir, 'vite.config.mjs')
  const config = {
    root: entryDir,
    base: '/',
    resolve: { alias: { '@app': join(ROOT, 'src') } },
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2023',
      chunkSizeWarningLimit: 5000,
      assetsInlineLimit: 0,
    },
  }
  writeFileSync(cfgPath, `export default ${JSON.stringify(config)}\n`)
  const { ok, out } = await run('npx', ['--no-install', 'vite', 'build', '--config', cfgPath], { cwd: ROOT, limit: 300 })
  if (!ok) throw new Error(`Harness page didn’t build: ${why(out)}`)
  if (opts.csp !== false && existsSync(join(ROOT, 'vercel.json'))) {
    copyFileSync(join(ROOT, 'vercel.json'), join(outDir, 'vercel.json'))
  }
  return outDir
}
