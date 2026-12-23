/**
 * Answers a device that asks what is kept, or sends what it changed. The website's function (`api/sync.ts`) and the
 * stand-in for `npm run dev` both use this, each with its own store.
 */

import { type Entries, isEntries, merge, newer } from './entries.ts'

export interface Store {
  /** What is kept, with a mark that changes each time it is written. Null if nothing has been kept yet. */
  read: () => Promise<{ text: string; mark: string } | null>
  /** Writes only while the mark still stands, so two devices sending at once cannot lose each other's changes. False if it did not. */
  write: (text: string, mark: string | null) => Promise<boolean>
}

/** A function may send back 4.5 MB at most. This is well over a thousand sets. */
const MOST = 4_000_000

const say = (status: number, body: { entries: Entries } | { error: string }) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** Throws if it cannot be read, so that a damaged file is left for someone to look at and never written over. */
function parse(text: string): Entries {
  const { entries } = JSON.parse(text) as { entries?: unknown }
  if (!isEntries(entries)) throw new Error('What is kept cannot be read')
  return entries
}

/** In place of a store it takes a word for why there is none, and passes it on. */
export async function answer(request: Request, store: Store | string): Promise<Response> {
  if (typeof store === 'string') return say(503, { error: store })
  try {
    if (request.method === 'GET') {
      const kept = await store.read()
      return say(200, { entries: kept ? parse(kept.text) : {} })
    }
    if (request.method !== 'POST') return say(405, { error: 'method' })
    // Only this site's own pages can send this type, so no other site can write here through the owner's browser
    if (!request.headers.get('content-type')?.startsWith('application/json')) return say(415, { error: 'type' })
    const sent = ((await request.json().catch(() => null)) as { entries?: unknown } | null)?.entries
    if (!isEntries(sent)) return say(400, { error: 'entries' })

    for (let go = 0; go < 6; go++) {
      const kept = await store.read()
      const before = kept ? parse(kept.text) : {}
      // Writes are what the free plan counts most closely, so nothing new means nothing written
      if (!Object.keys(newer(sent, before)).length) return say(200, { entries: before })
      const entries = merge(before, sent)
      const text = JSON.stringify({ entries })
      if (text.length > MOST) return say(413, { error: 'full' })
      if (await store.write(text, kept?.mark ?? null)) return say(200, { entries })
    }
    return say(503, { error: 'busy' })
  } catch (e) {
    console.error('The store did not answer:', e instanceof Error ? `${e.name}: ${e.message}` : e)
    return say(502, { error: 'store' })
  }
}
