/** A version's folder as a website on this Mac, and what the map services say to a page in it. */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import { json } from 'node:stream/consumers'
import { headersFor } from './sums/site.ts'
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
  const part = `${path}.${process.pid}`
  try {
    writeFileSync(part, data)
    renameSync(part, path)
  } finally {
    rmSync(part, { force: true })
  }
}

function known(path: string): Said | null {
  try {
    return { ...JSON.parse(readFileSync(`${path}.json`, 'utf8')), body: readFileSync(path) }
  } catch {
    return null
  }
}

async function ask(url: string): Promise<Said | null> {
  // A service that sends us on to another address might send us anywhere
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(MAP * 1000) })
  // To the app a 404 says that nothing is there. Anything else that isn't a success says nothing.
  if (!r.ok && r.status !== 404) return null
  return { status: r.status, type: r.headers.get('content-type') ?? 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) }
}

async function fromMap(url: string): Promise<Said | null> {
  const path = join(HOME, 'map', createHash('sha1').update(url).digest('hex'))
  const before = known(path)
  if (before) return before
  const said = await ask(url).catch(() => null)
  if (!said) return null
  try {
    mkdirSync(join(HOME, 'map'), { recursive: true })
    keep(`${path}.json`, JSON.stringify({ url, status: said.status, type: said.type }))
    keep(path, said.body)
  } catch (e) {
    console.error(`Couldn’t keep what ${url} answered: ${(e as Error).message}`) // it will do for now, and the next check asks again
  }
  return said
}

// Each address once while this check runs, whoever wants it and whatever came of it
const asked = new Map<string, Promise<Said | null>>()
function outside(url: string) {
  if (!asked.has(url)) asked.set(url, fromMap(url))
  return asked.get(url)!
}

export async function site(where: string, posted?: (body: unknown) => void) {
  const folder = resolve(where)
  if (!existsSync(join(folder, 'index.html'))) throw new Error(`There is no page to open in ${folder}`)
  const rules = join(folder, 'vercel.json'), noMap = new Set<string>()
  const headers = headersFor(existsSync(rules) ? readFileSync(rules, 'utf8') : '')
  let at = ''

  function read(path: string) {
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

    // The store, and the copy for no signal: out of reach whatever is sent to them, so ahead of everything else
    if (pathname.startsWith('/api/') || pathname === '/sw.js') return send(404, 'application/json', '{}')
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

  const server = createServer((request, response) => {
    answer(request, response).catch((e: Error) => {
      console.error(`The check’s own server couldn’t answer ${request.url}: ${e.message}`)
      response.destroy()
    })
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const shut = () => {
    server.close()
    server.closeAllConnections()
  }
  return { at, stop: shut, noMap: () => [...noMap] }
}

/** The folder as a website on this Mac, with its own version's rules. `posted` hears what a page posts. */
export async function serve(folder: string, posted?: (body: unknown) => void): Promise<{ at: string; stop(): void }> {
  return site(folder, posted)
}
