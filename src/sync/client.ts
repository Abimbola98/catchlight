/**
 * Keeps this browser and the owner's private store in step. The browser's own copy always comes first: the app opens
 * from it, saves to it and works from it with no signal. This takes in what other devices changed, and sends what
 * changed here once there is a connection.
 */

import { create } from 'zustand'
import { receive, useApp } from '../state.ts'
import { type Entries, isEntries, newer, toEntries } from './entries.ts'

type Trouble = 'offline' | 'signed-out' | 'failing' | 'off'

/** For the set-ups menu. `off` means there is no store behind this copy of the app. */
export const useSync = create<{ state: 'asking' | 'sending' | 'same' | Trouble }>()(() => ({ state: 'asking' }))

/** Sends these changes, or only asks if there are none. Either way the answer is everything the store has. */
async function ask(send: Entries): Promise<Entries | Trouble> {
  const body = Object.keys(send).length ? JSON.stringify({ entries: send }) : undefined
  try {
    const r = await fetch('/api/sync', {
      ...(body && { method: 'POST', body, headers: { 'content-type': 'application/json' } }),
      // Still goes out if they are closing the page. Browsers allow that for short messages only.
      keepalive: !!body && body.length < 50_000,
      // A signed-out browser is sent to Vercel's sign-in, which only works for a whole page
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    })
    if (r.type === 'opaqueredirect' || r.status === 401) return 'signed-out'
    // Where no function answers, this address gives a page or nothing
    if (!r.headers.get('content-type')?.startsWith('application/json')) return r.status < 500 ? 'off' : 'failing'
    const said = (await r.json()) as { entries?: unknown; error?: string }
    if (isEntries(said.entries)) return said.entries
    return said.error === 'no-store' || said.error === 'no-site' ? 'off' : 'failing'
  } catch {
    return 'offline' // or cut off halfway
  }
}

/** What the store had when it last answered. Null until it has. */
let known: Entries | null = null
let heardAt = 0
let sentAt = 0
/** how many times something was sent without ten minutes' rest */
let run = 0
let misses = 0
let busy = false

const unsent = () => Object.entries(newer(toEntries(useApp.getState()), known ?? {}))

// When to go next: for a set, the kit or a light, for the plan alone, and to try again
let soon = Infinity
let later = Infinity
let again = Infinity
let timer: ReturnType<typeof setTimeout>
function wait() {
  clearTimeout(timer)
  const at = Math.min(soon, later, again)
  if (at < Infinity) timer = setTimeout(visit, at - Date.now())
}
const inAMoment = () => Date.now() + 1500
/**
 * The outdoor plan changes with every nudge of the clock, and going over Vercel's 2,000 free writes a month would close
 * the store for 30 days. So it goes when they pause, soon at first and at most once a minute in a long session.
 */
const whenTheyPause = () => Math.max(Date.now() + 5000, sentAt + Math.min(6, run) * 10_000)

async function visit() {
  if (busy) return
  busy = true
  // Until the store has answered once there is no telling what it lacks
  const send = known ? Object.fromEntries(unsent()) : {}
  const heard = await ask(send)
  busy = false
  if (typeof heard === 'string') {
    misses++
    soon = later = Infinity
    // Asking again will not sign them in or make a store
    again = heard === 'offline' || heard === 'failing' ? Date.now() + Math.min(300_000, 5000 * 2 ** misses) : Infinity
    useSync.setState({ state: heard })
  } else {
    misses = 0
    heardAt = Date.now()
    if (Object.keys(send).length) {
      run = heardAt - sentAt < 600_000 ? run + 1 : 1
      sentAt = heardAt
    }
    known = heard
    receive(heard)
    // Whatever the store lacked, or changed here while it was answering
    const left = unsent()
    const more = left.some(([name]) => name !== 'plan')
    soon = more ? inAMoment() : Infinity
    later = left.length && !more ? whenTheyPause() : Infinity
    again = Infinity
    useSync.setState({ state: more ? 'sending' : 'same' })
  }
  wait()
}

export function startSync() {
  useApp.subscribe((s, old) => {
    if (s.saved !== old.saved || s.kit !== old.kit || s.custom !== old.custom) {
      soon = Math.min(soon, inAMoment())
      if (useSync.getState().state === 'same') useSync.setState({ state: 'sending' })
    } else if (s.stamps !== old.stamps && !misses) later = whenTheyPause()
    else return
    wait()
  })
  // Leaving the page is the last chance to send. Coming back to it is when they may have used another device.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' ? known && unsent().length : Date.now() - heardAt > 15_000) void visit()
  })
  window.addEventListener('online', visit)
  void visit()
}
