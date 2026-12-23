import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Store, answer } from './answer.ts'
import type { Entries } from './entries.ts'

const text = (entries: unknown) => JSON.stringify({ entries })
const send = (entries: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) => new Request('https://x.test/api/sync', { method: 'POST', headers, body: text(entries) })
const ask = () => new Request('https://x.test/api/sync')

/** A store in memory that counts what is written to it. */
function memory(first?: string) {
  let kept = first === undefined ? null : { text: first, mark: '0' }
  let writes = 0
  const store: Store = {
    read: async () => kept,
    write: async (t, mark) => {
      if (mark !== (kept?.mark ?? null)) return false
      kept = { text: t, mark: String(++writes) }
      return true
    },
  }
  return { store, writes: () => writes, kept: () => (kept ? (JSON.parse(kept.text) as { entries: Entries }).entries : null) }
}

afterEach(() => vi.restoreAllMocks())

describe('answering a device', () => {
  it('starts with nothing, and says so without leaving a copy on the way', async () => {
    const r = await answer(ask(), memory().store)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(await r.json()).toEqual({ entries: {} })
  })

  it('puts what it is sent together with what it has, and sends back both', async () => {
    const m = memory(text({ a: { at: 5, value: 'kept' }, b: { at: 5, value: 'kept' }, c: { at: 5, value: 'kept' } }))
    const both = { a: { at: 6, value: 'sent' }, b: { at: 5, value: 'kept' }, c: { at: 7, value: null }, d: { at: 1, value: 'sent' } }
    const r = await answer(send({ a: both.a, b: { at: 4, value: 'sent' }, c: both.c, d: both.d }), m.store)
    expect(await r.json()).toEqual({ entries: both })
    expect(m.kept()).toEqual(both)
    expect(await (await answer(ask(), m.store)).json()).toEqual({ entries: both })
  })

  it('writes nothing when nothing is new', async () => {
    const m = memory(text({ a: { at: 5, value: 'kept' } }))
    const r = await answer(send({ a: { at: 5, value: 'sent' } }), m.store)
    expect(await r.json()).toEqual({ entries: { a: { at: 5, value: 'kept' } } })
    await answer(send({}), m.store)
    expect(m.writes()).toBe(0)
  })

  it('loses nothing when several devices send at once', async () => {
    const m = memory()
    const sent = [1, 2, 3, 4].map((n) => ({ [`set/${n}`]: { at: n, value: n } }))
    const answers = await Promise.all(sent.map((s) => answer(send(s), m.store)))
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(m.kept()).toEqual(Object.assign({}, ...sent))
  })

  it('gives up, and says so, when it can never get a word in', async () => {
    const r = await answer(send({ a: { at: 1, value: 1 } }), { read: async () => null, write: async () => false })
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ error: 'busy' })
  })

  it('never writes over a file it cannot read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const damaged of ['', 'not json', '{}', '[]', text([]), text({ a: 1 })]) {
      const m = memory(damaged)
      expect((await answer(ask(), m.store)).status).toBe(502)
      expect((await answer(send({ a: { at: 1, value: 1 } }), m.store)).status).toBe(502)
      expect(m.writes()).toBe(0)
    }
  })

  it('says when there is no store, or it does not answer', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const none = await answer(ask(), 'no-store')
    expect([none.status, await none.json()]).toEqual([503, { error: 'no-store' }])
    const down = await answer(ask(), { read: () => Promise.reject(new Error('secret detail')), write: async () => true })
    expect([down.status, await down.json()]).toEqual([502, { error: 'store' }])
    expect(said).toHaveBeenCalledOnce()
  })

  it('turns down what it does not understand', async () => {
    const m = memory()
    for (const bad of [null, [], 7, { a: 1 }, { a: { at: 'x', value: 1 } }, { a: { at: 1 } }]) expect((await answer(send(bad), m.store)).status).toBe(400)
    expect((await answer(new Request('https://x.test/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x' }), m.store)).status).toBe(400)
    expect((await answer(send({ a: { at: 1, value: 1 } }, { 'content-type': 'text/plain' }), m.store)).status).toBe(415)
    expect((await answer(new Request('https://x.test/api/sync', { method: 'DELETE' }), m.store)).status).toBe(405)
    expect((await answer(send({ a: { at: 1, value: 'x'.repeat(4_000_000) } }), m.store)).status).toBe(413)
    expect(m.writes()).toBe(0)
  })
})
