/** The owner's private Vercel Blob store, as the website's function sees it. The browser never loads this. */

import { get, put } from '@vercel/blob'
import type { Store } from './answer.ts'

/** The live site and the test links on pull requests each have their own file, so nothing under test can reach the real sets. */
const FILES: Record<string, string> = { production: 'live/kept.json', preview: 'test/kept.json' }

/** The store, or what is missing: Vercel's word on whether this is the live site or a test link, or a store connected to the project. */
export function storeFor(env: Record<string, string | undefined>): Store | 'no-site' | 'no-store' {
  const file = FILES[env.VERCEL_ENV ?? '']
  if (!file) return 'no-site'
  if (!env.BLOB_STORE_ID && !env.BLOB_READ_WRITE_TOKEN) return 'no-store'
  const access = 'private'
  const read: Store['read'] = async () => {
    // Past Vercel's cache, which can be a minute behind. Unsquashed, because squashing changes the mark.
    const found = await get(file, { access, useCache: false, headers: { 'accept-encoding': 'identity' }, abortSignal: AbortSignal.timeout(10_000) })
    return found?.statusCode === 200 ? { text: await new Response(found.stream).text(), mark: found.blob.etag.replace(/^W\//, '') } : null
  }
  return {
    read,
    write: async (text, mark) => {
      try {
        const only = mark ? { allowOverwrite: true, ifMatch: mark } : { allowOverwrite: false }
        await put(file, text, { access, contentType: 'application/json', abortSignal: AbortSignal.timeout(10_000), ...only })
        return true
      } catch (e) {
        // Turned down because another device wrote first, or for some other reason?
        if (((await read())?.mark ?? null) !== mark) return false
        throw e
      }
    },
  }
}
