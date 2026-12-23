import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import code from './sw.js?raw'

const FILES = ['/assets/index-1.js', '/assets/figure-1.bin']
type Handler = (e: { request?: object; respondWith?: (r: Promise<Response>) => void; waitUntil?: (p: Promise<unknown>) => void }) => void

/** The worker as a browser runs it, with a site that answers through `site`. */
function start(name = 'v1', boxes = new Map<string, Map<string, Response>>()) {
  const on: Record<string, Handler> = {}
  const asked: string[] = []
  const line = { site: async (path: string): Promise<Response> => new Response(`site ${path}`) }
  const get = (to: string | { url: string }) => {
    const path = typeof to === 'string' ? to : new URL(to.url).pathname
    asked.push(path)
    return line.site(path)
  }
  const caches = {
    keys: async () => [...boxes.keys()],
    delete: async (n: string) => boxes.delete(n),
    open: async (n: string) => {
      const box = boxes.get(n) ?? boxes.set(n, new Map()).get(n)!
      return {
        match: async (path: string) => box.get(path)?.clone(),
        // As browsers do it: everything arrives in order, or nothing is kept
        addAll: async (paths: string[]) => {
          const all = await Promise.all(paths.map(get))
          if (all.some((r) => !r.ok)) throw new TypeError('bad response')
          paths.forEach((p, i) => box.set(p, all[i]))
        },
      }
    },
  }
  const self = { addEventListener: (what: string, f: Handler) => { on[what] = f }, skipWaiting: () => {} }
  const filled = code.replace("'__NAME__'", JSON.stringify(name)).replace("['__FILES__']", JSON.stringify(FILES))
  new Function('self', 'caches', 'fetch', 'location', filled)(self, caches, get, { origin: 'https://x.test' })
  const life = (what: 'install' | 'activate') => new Promise((done, fail) => on[what]({ waitUntil: (p) => p.then(done, fail) }))
  return {
    asked, line, boxes, life,
    /** What the worker answers, or 'left alone' */
    ask: async (url: string, more: object = {}) => {
      let said: Promise<Response> | null = null
      on.fetch({ request: { method: 'GET', mode: 'cors', url: new URL(url, 'https://x.test').href, ...more }, respondWith: (r) => { said = r } })
      return said ? await (await (said as Promise<Response>)).text() : 'left alone'
    },
  }
}
const visit = { mode: 'navigate' }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('the kept copy of the app', () => {
  it('is filled in by the build', () => {
    expect(code).toContain("const NAME = '__NAME__'\n")
    expect(code).toContain("const FILES = ['__FILES__']\n")
  })

  it('opens with no signal, all of it', async () => {
    const w = start()
    await w.life('install')
    w.line.site = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await w.ask('/', visit)).toBe('site /')
    for (const f of FILES) expect(await w.ask(f)).toBe(`site ${f}`)
  })

  it('gives way to the site whenever that answers', async () => {
    const w = start()
    await w.life('install')
    w.line.site = async () => new Response('newer version, or the sign-in')
    expect(await w.ask('/', visit)).toBe('newer version, or the sign-in')
  })

  it('steps in when the signal is too weak to answer', async () => {
    const w = start()
    await w.life('install')
    w.line.site = () => new Promise(() => {})
    const said = w.ask('/', visit)
    await vi.advanceTimersByTimeAsync(3900)
    expect(await Promise.race([said, 'still waiting'])).toBe('still waiting')
    await vi.advanceTimersByTimeAsync(200)
    expect(await said).toBe('site /')
  })

  it('keeps nothing when signed out or cut off, and the last copy still opens', async () => {
    const before = start('v1')
    await before.life('install')
    const w = start('v2', before.boxes)
    w.line.site = async (path) => new Response('no', { status: path === FILES[1] ? 401 : 200 })
    await expect(w.life('install')).rejects.toThrow()
    before.line.site = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await before.ask('/', visit)).toBe('site /')
  })

  it('clears away the last version', async () => {
    const before = start('v1')
    await before.life('install')
    const w = start('v2', before.boxes)
    await w.life('install')
    await w.life('activate')
    expect([...w.boxes.keys()]).toEqual(['v2'])
  })

  it('leaves saved sets, other sites and anything it does not know alone', async () => {
    const w = start()
    await w.life('install')
    for (const url of ['/api/sync', '/assets/newer-2.js', 'https://tiles.openfreemap.org/', 'https://tiles.openfreemap.org/assets/index-1.js']) expect(await w.ask(url)).toBe('left alone')
    expect(await w.ask('/', { method: 'POST' })).toBe('left alone')
    expect(await w.ask('/.well-known/vercel/jwt', visit)).toBe('left alone')
    expect(await w.ask('https://vercel.com/', visit)).toBe('left alone')
  })
})
