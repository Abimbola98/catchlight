import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Store, answer } from './answer.ts'
import { storeFor } from './blob.ts'

const pass = (claims: object) => ['{"alg":"none"}', JSON.stringify(claims), 'signed'].map((s) => btoa(s)).join('.')
const TOKEN = pass({ exp: 4e9 })
const LIVE = { VERCEL_ENV: 'production', BLOB_STORE_ID: 'store_abc' }
const TEST = { VERCEL_ENV: 'preview', BLOB_STORE_ID: 'store_abc' }

const connected = (env: typeof LIVE) => storeFor(env) as Store

/** Vercel's Blob service as its own package meets it, following its documentation, with nothing leaving this computer. */
function service() {
  const files = new Map<string, { text: string; etag: string }>()
  const asked: string[] = []
  const state = { down: false, squash: false }
  let n = 0
  const no = (status: number, code: string, message = code) => Response.json({ error: { code, message } }, { status })
  vi.stubGlobal('fetch', async (to: string | URL, init: RequestInit = {}) => {
    const url = new URL(to)
    const h = new Headers(init.headers)
    asked.push(`${init.method} ${url.origin}${url.pathname}${url.search}`)
    if (h.get('authorization') !== `Bearer ${TOKEN}`) return no(403, 'forbidden')
    if (state.down) return no(403, 'store_suspended')
    if (url.origin === 'https://abc.private.blob.vercel-storage.com' && init.method === 'GET') {
      const f = files.get(url.pathname.slice(1))
      // A copy that came through the cache may be old, and a squashed one has another mark
      if (url.searchParams.get('cache') !== '0') return no(500, 'stale')
      return f ? new Response(f.text, { headers: { etag: state.squash ? `W/${f.etag}` : h.get('accept-encoding') === 'identity' ? f.etag : '"squashed"' } }) : new Response('', { status: 404 })
    }
    if (`${url.origin}${url.pathname}` !== 'https://vercel.com/api/blob/' || init.method !== 'PUT') return no(500, 'unexpected')
    if (h.get('x-vercel-blob-access') !== 'private') return no(400, 'bad_request', 'Cannot use public access on a private store')
    const name = url.searchParams.get('pathname')!
    const had = files.get(name)
    if (h.has('x-if-match') && h.get('x-if-match') !== had?.etag) return no(412, 'precondition_failed')
    if (had && h.get('x-allow-overwrite') !== '1') return no(400, 'bad_request', 'This blob already exists, use `allowOverwrite: true` if you want to overwrite it.')
    const etag = `"${++n}"`
    files.set(name, { text: String(init.body), etag })
    return Response.json({ url: `https://abc.private.blob.vercel-storage.com/${name}`, downloadUrl: '', pathname: name, contentType: h.get('x-content-type'), contentDisposition: '', etag })
  })
  return { files, asked, state }
}

beforeEach(() => {
  vi.stubEnv('VERCEL_OIDC_TOKEN', TOKEN)
  vi.stubEnv('BLOB_STORE_ID', 'store_abc')
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the private store', () => {
  it('is only used by the live site and test links, once it is connected', () => {
    for (const env of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: 'preview' }]) expect(storeFor(env)).toBe('no-store')
    for (const env of [{}, { BLOB_STORE_ID: 'x' }, { VERCEL_ENV: 'development', BLOB_STORE_ID: 'x' }]) expect(storeFor(env)).toBe('no-site')
    for (const env of [LIVE, TEST, { VERCEL_ENV: 'preview', BLOB_READ_WRITE_TOKEN: 'x' }]) expect(storeFor(env)).toHaveProperty('write')
  })

  it('keeps a test link away from the real sets', async () => {
    const { files, asked } = service()
    const live = connected(LIVE)
    const test = connected(TEST)
    expect(await live.write('real', null)).toBe(true)
    expect(await test.read()).toBeNull()
    expect(await test.write('trial', null)).toBe(true)
    expect(await test.write('trial 2', (await test.read())!.mark)).toBe(true)
    expect(Object.fromEntries([...files].map(([name, f]) => [name, f.text]))).toEqual({ 'live/kept.json': 'real', 'test/kept.json': 'trial 2' })
    expect(asked.slice(1).every((a) => a.includes('test'))).toBe(true)
  })

  it.each([LIVE, TEST])('picks the file that goes with what the page says it is ($VERCEL_ENV)', async (env) => {
    const { files } = service()
    vi.stubEnv('VERCEL_ENV', env.VERCEL_ENV)
    vi.resetModules()
    const { PLACE } = await import('./place.ts')
    await connected(env).write('x', null)
    expect([...files.keys()]).toEqual([`${PLACE}/kept.json`])
  })

  it.each([false, true])('writes only over what it last read (squashed all the same: %s)', async (squash) => {
    service().state.squash = squash
    const store = connected(LIVE)
    expect(await store.write('first', null)).toBe(true)
    expect(await store.write('also first', null)).toBe(false)
    const { mark } = (await store.read())!
    expect(await store.write('second', mark)).toBe(true)
    expect(await store.write('from the old copy', mark)).toBe(false)
    expect((await store.read())!.text).toBe('second')
  })

  it('says so when it is refused for any other reason', async () => {
    const { state } = service()
    const store = connected(LIVE)
    await store.write('first', null)
    const { mark } = (await store.read())!
    state.down = true
    await expect(store.write('second', mark)).rejects.toThrow()
    await expect(store.read()).rejects.toThrow()
  })

  it('answers several devices at once without losing anything', async () => {
    const { files } = service()
    const sent = [1, 2, 3].map((n) => ({ [`set/${n}`]: { at: n, value: n } }))
    const answers = await Promise.all(sent.map((entries) => answer(new Request('https://x.test/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries }) }), storeFor(LIVE))))
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200])
    expect(JSON.parse(files.get('live/kept.json')!.text)).toEqual({ entries: Object.assign({}, ...sent) })
  })
})
