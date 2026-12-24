/** A version's folder as a website on this Mac, and what the map services say to a page in it. */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import { json } from 'node:stream/consumers'
import { HOME } from './versions.ts'

// The only addresses outside this Mac that a check may ask. Pages are sent to the check's own server for them, under `OUTSIDE`.
export const MAPS = ['tiles.openfreemap.org', 'tiles.mapterhorn.com', 'postpass.geofabrik.de']
export const OUTSIDE = '/_outside/'
const TEXT = '; charset=utf-8'
const TYPES: Record<string, string> = {
  '': `text/html${TEXT}`, '.html': `text/html${TEXT}`, '.js': `text/javascript${TEXT}`, '.mjs': `text/javascript${TEXT}`, '.css': `text/css${TEXT}`, '.json': 'application/json', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
}
const MAP = 20 // seconds for a map service to answer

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

export async function site(where: string, posted?: (body: unknown) => void) {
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
