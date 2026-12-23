import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRecipe } from '../engine/presets.ts'
import { type Store, answer } from './answer.ts'
import type { Entries } from './entries.ts'

const NOW = Date.UTC(2026, 11, 22, 12)
const MIN = 60_000

type Line = 'good' | 'none' | 'cut off' | 'signed out' | 'sent to sign in' | 'no function' | 'no store' | 'crashed'

/** The app open in one browser, with the real answers behind a line that can go wrong. Other devices are played by putting things in the store. */
async function open(first: { kept?: object; store?: Entries; line?: Line } = {}) {
  const memory = new Map(first.kept ? [['catchlight:1', JSON.stringify(first.kept)]] : [])
  memory.set('catchlight:google-key', 'AIza-secret')
  let file = first.store ? { text: JSON.stringify({ entries: first.store }), mark: '0' } : null
  const net = { line: first.line ?? ('good' as Line), asked: 0, sent: [] as { body: string; keepalive: boolean }[] }
  const store: Store = {
    read: async () => file,
    write: async (text, mark) => (mark === (file?.mark ?? null) ? ((file = { text, mark: text }), true) : false),
  }
  const page = new EventTarget() as EventTarget & { visibilityState: string }
  page.visibilityState = 'visible'
  const win = Object.assign(new EventTarget(), { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) })
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', win)
  vi.stubGlobal('localStorage', { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v) })
  vi.stubGlobal('fetch', async (to: string, init: RequestInit = {}) => {
    net.asked++
    expect(init.redirect).toBe('manual')
    switch (net.line) {
      case 'none': throw new TypeError('Failed to fetch')
      case 'cut off': return new Response('{"entries":{"pl', { headers: { 'content-type': 'application/json' } })
      case 'signed out': return Response.json({ error: 'auth' }, { status: 401 })
      case 'sent to sign in': return { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() }
      case 'no function': return new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
      case 'crashed': return new Response('FUNCTION_INVOCATION_FAILED', { status: 500, headers: { 'content-type': 'text/plain' } })
    }
    if (init.body) net.sent.push({ body: String(init.body), keepalive: !!init.keepalive })
    return answer(new Request(new URL(to, 'https://x.test'), init), net.line === 'no store' ? 'no-store' : store)
  })
  vi.resetModules()
  const { useApp } = await import('../state.ts')
  const { startSync, useSync } = await import('./client.ts')
  startSync()
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  await pass(0)
  return {
    net, pass, memory,
    app: () => useApp.getState(),
    state: () => useSync.getState().state,
    store: () => (file ? (JSON.parse(file.text) as { entries: Entries }).entries : {}),
    /** another device changes something */
    elsewhere: (e: Entries) => { file = { text: JSON.stringify({ entries: { ...(file ? (JSON.parse(file.text) as { entries: Entries }).entries : {}), ...e } }), mark: String(Date.now()) } },
    look: async (at: 'visible' | 'hidden') => {
      page.visibilityState = at
      page.dispatchEvent(new Event('visibilitychange'))
      await pass(0)
    },
    online: async () => {
      win.dispatchEvent(new Event('online'))
      await pass(0)
    },
  }
}

const set = (name: string, at = NOW) => ({ at, value: { name, scene: { ...buildRecipe('rembrandt'), name } } })
const names = (e: Entries) => Object.values(e).flatMap((x) => (x.value as { name?: string; scene?: object } | null)?.scene ? [(x.value as { name: string }).name] : [])

beforeEach(() => vi.useFakeTimers({ now: NOW }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('keeping in step with the store', () => {
  it('opens with what other devices saved, and sends what they lack', async () => {
    const d = await open({ kept: { saved: [{ id: 'a', name: 'Here', at: NOW - 5, scene: buildRecipe('rembrandt') }] }, store: { 'set/b': set('There') } })
    expect(d.app().saved.map((s) => s.name)).toEqual(['There', 'Here'])
    expect(d.state()).toBe('sending')
    await d.pass(2000)
    expect(d.state()).toBe('same')
    expect(names(d.store()).sort()).toEqual(['Here', 'There'])
  })

  it('sends a new set within moments, and a deletion', async () => {
    const d = await open()
    d.app().save('Window light')
    expect(d.state()).toBe('sending')
    await d.pass(2000)
    expect(names(d.store())).toEqual(['Window light'])
    expect(d.state()).toBe('same')
    d.app().forget(d.app().saved[0].id)
    await d.pass(2000)
    expect(names(d.store())).toEqual([])
    expect(Object.values(d.store()).map((e) => e.value)).toEqual([null])
  })

  it('looks again when they come back to the page', async () => {
    const d = await open()
    d.elsewhere({ 'set/b': set('There') })
    await d.look('hidden')
    await d.pass(MIN)
    expect(d.app().saved).toEqual([])
    await d.look('visible')
    expect(d.app().saved.map((s) => s.name)).toEqual(['There'])
    // but not each time they switch windows
    const { asked } = d.net
    for (let i = 0; i < 5; i++) {
      await d.look('hidden')
      await d.pass(1000)
      await d.look('visible')
    }
    expect(d.net.asked).toBe(asked)
  })

  it('asks one thing at a time', async () => {
    const d = await open()
    d.app().save('Window light')
    const { asked } = d.net
    await Promise.all([d.look('hidden'), d.online(), d.online()])
    expect(d.net.asked).toBe(asked + 1)
  })

  it('sends what is waiting as they leave, in a way that outlives the page', async () => {
    const d = await open()
    d.app().save('Window light')
    await d.look('hidden')
    expect(names(d.store())).toEqual(['Window light'])
    expect(d.net.sent.at(-1)!.keepalive).toBe(true)
    // Browsers refuse that for long messages
    for (let i = 0; i < 60; i++) d.app().save(`Set ${i}`)
    await d.look('hidden')
    expect(d.net.sent.at(-1)!.body.length).toBeGreaterThan(50_000)
    expect(d.net.sent.at(-1)!.keepalive).toBe(false)
    expect(names(d.store())).toHaveLength(61)
  })

  it('goes easy on writing while the plan is being worked on', async () => {
    const d = await open()
    // Ten minutes of the day playing through, sixteen changes a second
    for (let i = 0; i < 10 * 60 * 16; i++) {
      d.app().setPlan({ minutes: i % 1440 })
      await d.pass(62)
    }
    expect(d.net.sent).toHaveLength(0)
    await d.pass(6000)
    expect(d.net.sent).toHaveLength(1)
    // The next change does not have to wait long
    d.app().setPlan({ heading: 90 })
    await d.pass(11_000)
    expect(d.net.sent).toHaveLength(2)
    // Half an hour of trying things, one every eight seconds
    for (let i = 0; i < 225; i++) {
      d.app().setPlan({ heading: i })
      await d.pass(8000)
    }
    expect(d.net.sent.length).toBeLessThan(40)
    await d.pass(MIN)
    expect(d.store().plan.value).toMatchObject({ heading: 224 })
    const { asked } = d.net
    await d.pass(60 * MIN)
    expect(d.net.asked).toBe(asked)
  })

  it('keeps what changed here while the answer was on its way', async () => {
    const d = await open()
    d.app().setPlan({ minutes: 600 })
    const going = d.look('hidden')
    d.app().setPlan({ minutes: 700 })
    d.app().save('Late')
    await going
    expect(d.app().plan.minutes).toBe(700)
    await d.pass(2000)
    expect(d.store().plan.value).toMatchObject({ minutes: 700 })
    expect(names(d.store())).toEqual(['Late'])
  })

  it('never sends the Google key, or the set being worked on', async () => {
    const d = await open()
    d.app().addLight('ad200proii')
    d.app().setUnits('ft')
    await d.pass(MIN)
    expect(d.net.sent).toHaveLength(0)
    d.app().save('Window light')
    d.app().own('ad600pro', 1)
    await d.pass(MIN)
    expect(d.net.sent.length).toBeGreaterThan(0)
    for (const { body } of d.net.sent) expect(body).not.toMatch(/AIza|google|units/i)
    expect(Object.keys(d.store()).map((k) => k.split('/')[0]).sort()).toEqual(['kit', 'set'])
  })
})

describe('when it cannot reach the store', () => {
  it('works with no signal, and sends everything when it is back', async () => {
    const d = await open({ line: 'none', store: { 'set/b': set('There') } })
    expect(d.state()).toBe('offline')
    d.app().save('Saved in a field')
    await d.pass(2000)
    expect(d.state()).toBe('offline')
    expect(d.app().saved.map((s) => s.name)).toEqual(['Saved in a field'])
    expect(d.memory.get('catchlight:1')).toContain('Saved in a field')
    d.net.line = 'good'
    await d.online()
    await d.pass(2000)
    expect(d.state()).toBe('same')
    expect(names(d.store()).sort()).toEqual(['Saved in a field', 'There'])
    expect(d.app().saved.map((s) => s.name).sort()).toEqual(['Saved in a field', 'There'])
  })

  it('finds the signal again by itself, without asking all the time', async () => {
    const d = await open({ line: 'none' })
    for (let i = 0; i < 60; i++) {
      d.app().setPlan({ heading: i })
      await d.pass(MIN)
    }
    expect(d.net.asked).toBeLessThan(20)
    d.net.line = 'good'
    await d.pass(5 * MIN)
    expect(d.state()).toBe('same')
    await d.pass(MIN)
    expect(d.store().plan.value).toMatchObject({ heading: 59 })
  })

  it.each<[Line, string]>([['none', 'offline'], ['cut off', 'offline'], ['crashed', 'failing'], ['signed out', 'signed-out'], ['sent to sign in', 'signed-out'], ['no function', 'off'], ['no store', 'off']])('%s: says so, and loses nothing', async (line, state) => {
    const d = await open({ kept: { saved: [{ id: 'a', name: 'Here', at: NOW - 5, scene: buildRecipe('rembrandt') }] }, line })
    expect(d.state()).toBe(state)
    d.app().save('Also here')
    await d.pass(2000)
    expect(d.state()).toBe(state)
    expect(d.app().saved.map((s) => s.name)).toEqual(['Also here', 'Here'])
    // Asking again only helps if the line might come back by itself
    const { asked } = d.net
    await d.pass(10 * MIN)
    expect(d.net.asked > asked).toBe(state === 'offline' || state === 'failing')
    d.net.line = 'good'
    await d.look('visible')
    await d.pass(2000)
    expect(d.state()).toBe('same')
    expect(names(d.store()).sort()).toEqual(['Also here', 'Here'])
  })
})
