import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRecipe } from '../engine/presets.ts'
import { type Entries, isEntries, merge, newer, toEntries } from './entries.ts'

const KEY = 'catchlight:1'
const NOW = Date.UTC(2026, 11, 22, 12)
const MINE = 'ad200proii'
const SHOOT = { name: 'Brockwell Park', lat: 51.4505, lon: -0.1064, zone: 'Europe/London', date: '2027-03-06', minutes: 990, heading: 210, sky: 'hazy', ground: 'grass', shade: 'open', mapShade: null }

let inHand: Map<string, string> | null = null

/** A browser with its own memory, opening the app with whatever it kept before. */
async function device(kept?: object) {
  const memory = new Map(kept ? [[KEY, JSON.stringify(kept)]] : [])
  const pickUp = () => {
    if (inHand === memory) return
    vi.advanceTimersByTime(400) // the one put down finishes writing to its own memory
    inHand = memory
    vi.stubGlobal('localStorage', { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v) })
  }
  const open = async () => {
    pickUp()
    vi.resetModules()
    vi.stubGlobal('window', globalThis)
    return { ...(await import('../state.ts')), ...(await import('../engine/gear.ts')) }
  }
  let app = await open()
  const now = () => {
    pickUp()
    return app.useApp.getState()
  }
  return {
    now,
    names: () => now().saved.map((s) => s.name),
    light: (id: string) => app.lightSpec(id).name,
    entries: () => toEntries(now()),
    receive: (e: Entries) => {
      pickUp()
      app.receive(e)
    },
    /** closes the app and opens it again */
    reopen: async () => {
      pickUp()
      vi.advanceTimersByTime(400)
      app = await open()
    },
  }
}
type Device = Awaited<ReturnType<typeof device>>

/** The store, and a visit to it: send what is newer here, then take in what is newer there. */
function storeroom() {
  let kept: Entries = {}
  return {
    kept: () => kept,
    visit: (d: Device) => {
      kept = merge(kept, plain(newer(d.entries(), kept)))
      d.receive(plain(kept))
    },
  }
}

/** As it reads back from text, where -0 and 0 are the same power. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v))
const later = (ms = 60_000) => vi.setSystemTime(Date.now() + ms)
const old = (id: string, name: string, at: number) => ({ id, name, at, scene: { ...buildRecipe('rembrandt'), name } })

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  inHand = null
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('putting two copies together', () => {
  const a = { 'set/1': { at: 5, value: 'a' }, 'set/2': { at: 9, value: 'a' } }
  it('keeps what only one of them has, and the later of what both have', () => {
    expect(merge(a, { 'set/2': { at: 10, value: 'b' }, 'set/3': { at: 1, value: 'b' } })).toEqual({ 'set/1': { at: 5, value: 'a' }, 'set/2': { at: 10, value: 'b' }, 'set/3': { at: 1, value: 'b' } })
    expect(merge(a, { 'set/2': { at: 8, value: 'b' } })).toEqual(a)
  })
  it('comes out the same whichever is first, unless they changed at the same moment', () => {
    const b = { 'set/2': { at: 10, value: 'b' }, 'set/3': { at: 1, value: null } }
    expect(merge(a, b)).toEqual(merge(b, a))
    expect(merge(a, { 'set/1': { at: 5, value: 'b' } })['set/1'].value).toBe('a')
  })
  it('lets a deletion win only over what came before it', () => {
    expect(merge(a, { 'set/1': { at: 6, value: null } })['set/1'].value).toBeNull()
    expect(merge(a, { 'set/1': { at: 4, value: null } })['set/1'].value).toBe('a')
  })
  it('sends nothing that nobody touched', () => expect(newer({ plan: { at: 0, value: 'x' } }, {})).toEqual({}))
  it('knows a list of dated things from anything else', () => {
    expect(isEntries({})).toBe(true)
    expect(isEntries(a)).toBe(true)
    for (const bad of [null, undefined, 7, 'x', [], { a: null }, { a: 1 }, { a: { value: 1 } }, { a: { at: '5', value: 1 } }, { a: { at: Number.NaN, value: 1 } }, { a: { at: 5 } }]) expect(isEntries(bad)).toBe(false)
  })
})

describe('two devices', () => {
  it('share a set saved on one of them', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Window light')
    store.visit(desk)
    store.visit(phone)
    expect(phone.names()).toEqual(['Window light'])
    expect(plain(phone.now().saved)).toEqual(plain(desk.now().saved))
    await phone.reopen()
    expect(phone.names()).toEqual(['Window light'])
  })

  it('share a set with two people, and see when one of them has left', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().addPerson()
    desk.now().save('The couple')
    store.visit(desk)
    store.visit(phone)
    const [couple] = phone.now().saved
    expect(plain(couple.scene.second)).toEqual(plain(desk.now().scene.second))
    await phone.reopen()
    expect(phone.now().saved[0].scene.second).toEqual(couple.scene.second)
    later()
    phone.now().load(couple.scene)
    phone.now().removePerson('subject')
    phone.now().save('The couple')
    store.visit(phone)
    store.visit(desk)
    expect(desk.names()).toEqual(['The couple'])
    expect('second' in desk.now().saved[0].scene).toBe(false)
    expect(desk.now().saved[0].scene.subject).toEqual(couple.scene.second)
  })

  it('keep each other’s sets when both were changed apart', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Desk')
    later()
    phone.now().save('Phone')
    store.visit(phone)
    store.visit(desk)
    store.visit(phone)
    expect(desk.names()).toEqual(['Phone', 'Desk'])
    expect(phone.names()).toEqual(['Phone', 'Desk'])
  })

  it('take the later of two saves of the same set', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Portrait')
    store.visit(desk)
    store.visit(phone)
    later()
    phone.now().edit((s) => ({ ...s, lights: s.lights.slice(0, 1) }))
    phone.now().save('Portrait')
    later()
    desk.now().addLight(MINE)
    desk.now().save('Portrait')
    store.visit(desk)
    store.visit(phone)
    store.visit(desk)
    expect(phone.now().saved).toHaveLength(1)
    expect(plain(phone.now().saved)).toEqual(plain(desk.now().saved))
    expect(phone.now().saved[0].scene.lights).toHaveLength(desk.now().scene.lights.length)
  })

  it('do not bring back a deleted set', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Old')
    desk.now().save('Keep')
    store.visit(desk)
    store.visit(phone)
    later()
    phone.now().forget(phone.now().saved.find((s) => s.name === 'Old')!.id)
    await phone.reopen() // before it could tell anyone
    store.visit(desk)
    store.visit(phone)
    store.visit(desk)
    await desk.reopen()
    expect(desk.names()).toEqual(['Keep'])
    store.visit(desk)
    expect(desk.names()).toEqual(['Keep'])
    expect(phone.names()).toEqual(['Keep'])
    // Nor on a device that never saw it
    const third = await device()
    store.visit(third)
    expect(third.names()).toEqual(['Keep'])
  })

  it('keep a set that was saved again after the other deleted it', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Ring')
    store.visit(desk)
    store.visit(phone)
    later()
    phone.now().forget(phone.now().saved[0].id)
    later()
    desk.now().save('Ring')
    store.visit(phone)
    store.visit(desk)
    store.visit(phone)
    expect(desk.names()).toEqual(['Ring'])
    expect(phone.names()).toEqual(['Ring'])
  })

  it('do not lose anything to a browser that was cleared', async () => {
    const [desk, store] = [await device(), storeroom()]
    desk.now().save('Window light')
    desk.now().own('ad600pro', 1)
    desk.now().setPlan(SHOOT as never)
    store.visit(desk)
    const cleared = await device()
    store.visit(cleared)
    store.visit(desk)
    for (const d of [cleared, desk]) {
      expect(d.names()).toEqual(['Window light'])
      expect(d.now().kit).toEqual({ [MINE]: 2, ad600pro: 1 })
      expect(d.now().plan).toMatchObject({ name: 'Brockwell Park', minutes: 990 })
    }
  })

  it('share the kit light by light, and lights typed in', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().own(MINE, 3)
    phone.now().addCustom({ id: 'my-1', name: 'Old Bowens', kind: 'flash', power: 500 })
    store.visit(desk)
    store.visit(phone)
    store.visit(desk)
    expect(desk.now().kit).toEqual({ [MINE]: 3, 'my-1': 1 })
    expect(desk.now().custom).toEqual([{ id: 'my-1', name: 'Old Bowens', kind: 'flash', power: 500 }])
    expect(desk.light('my-1')).toBe('Old Bowens')
    later()
    desk.now().removeCustom('my-1')
    desk.now().own(MINE, 0)
    store.visit(desk)
    store.visit(phone)
    expect(phone.now().kit).toEqual({})
    expect(phone.now().custom).toEqual([])
  })

  it('count a change as later than what it changed, even where the clock runs behind', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().save('Portrait')
    desk.now().own(MINE, 3)
    store.visit(desk)
    vi.setSystemTime(NOW - 3_600_000) // the phone is an hour slow
    store.visit(phone)
    phone.now().own(MINE, 1)
    phone.now().edit((s) => ({ ...s, lights: [] }))
    phone.now().save('Portrait')
    const id = phone.now().saved[0].id
    store.visit(phone)
    store.visit(desk)
    expect(desk.now().kit[MINE]).toBe(1)
    expect(desk.now().saved[0].scene.lights).toEqual([])
    phone.now().forget(id)
    store.visit(phone)
    store.visit(desk)
    expect(desk.names()).toEqual([])
  })
})

describe('the first time they meet', () => {
  it('keeps every set both browsers already had', async () => {
    const desk = await device({ saved: [old('d1', 'Clamshell', NOW - 9000), old('d2', 'Portrait', NOW - 5000)] })
    const phone = await device({ saved: [old('p1', 'Portrait', NOW - 7000)] })
    const store = storeroom()
    store.visit(desk)
    store.visit(phone)
    store.visit(desk)
    expect(desk.now().saved.map((s) => s.id)).toEqual(['d2', 'p1', 'd1'])
    expect(plain(phone.now().saved)).toEqual(plain(desk.now().saved))
  })

  it('keeps a kit they set before, whichever browser comes first', async () => {
    const desk = await device({ kit: { [MINE]: 4, sb910: 1 }, custom: [] })
    const phone = await device({ kit: { [MINE]: 2 }, custom: [] })
    const store = storeroom()
    store.visit(phone)
    store.visit(desk)
    store.visit(phone)
    expect(phone.now().kit).toEqual({ [MINE]: 4, sb910: 1 })
    // And one from before the app kept a kit at all
    const older = await device({ saved: [] })
    expect(older.now().kit).toEqual({ [MINE]: 2 })
    expect(newer(older.entries(), {})).not.toHaveProperty(`kit/${MINE}`)
  })

  it('does not swap a planned shoot for the pin a new phone starts on', async () => {
    const desk = await device({ plan: SHOOT })
    const [phone, store] = [await device(), storeroom()]
    phone.now().setPlan({ minutes: 600 })
    store.visit(phone)
    expect(store.kept().plan.value).toMatchObject({ minutes: 600 })
    store.visit(desk)
    store.visit(phone)
    expect(desk.now().plan.name).toBe('Brockwell Park')
    expect(phone.now().plan).toMatchObject({ name: 'Brockwell Park', minutes: 990 })
  })

  it('shares a plan on the starting pin while there is no other', async () => {
    const [desk, phone, store] = [await device(), await device(), storeroom()]
    desk.now().setPlan({ minutes: 600 })
    store.visit(desk)
    desk.now().setPlan({ minutes: 605 })
    store.visit(desk)
    store.visit(phone)
    expect(phone.now().plan.minutes).toBe(605)
  })
})

describe('what comes back from the store', () => {
  it('is checked before it is used', async () => {
    const d = await device({ saved: [old('1', 'Mine', NOW)], plan: SHOOT })
    const scene = buildRecipe('rembrandt')
    const at = NOW + 1
    d.receive({
      'set/1': { at, value: { name: 'Broken', scene: { ...scene, lights: null } } },
      'set/2': { at, value: { name: 'Broken', scene: {} } },
      'set/3': { at, value: { scene } },
      'set/4': { at, value: 7 },
      'set/5': { at, value: { name: 'Fine', scene } },
      'set/6': { at, value: { name: 'Broken', scene: { ...scene, second: { ...scene.subject, x: null } } } },
      'kit/x': { at, value: -1 },
      'kit/y': { at, value: 'two' },
      'light/z': { at, value: { id: 'z', name: 'Z', kind: 'torch', power: 1 } },
      plan: { at, value: { ...SHOOT, lat: 120 } },
      'later/kind': { at, value: 1 },
    })
    expect(d.names()).toEqual(['Fine', 'Mine'])
    expect(d.now().kit).toEqual({ [MINE]: 2 })
    expect(d.now().custom).toEqual([])
    expect(d.now().plan).toEqual(SHOOT)
    // None of it goes back as a change made here
    expect(Object.keys(newer(d.entries(), { plan: { at, value: 0 }, 'set/1': { at, value: 0 } }))).toEqual(['set/5'])
  })

  it('leaves alone what was changed here while the answer was on its way', async () => {
    const d = await device({ saved: [old('1', 'Mine', NOW)], plan: SHOOT })
    const answer = plain(d.entries())
    later()
    d.now().setPlan({ minutes: 600 })
    d.now().own(MINE, 5)
    d.now().forget('1')
    d.receive({ ...answer, [`kit/${MINE}`]: { at: NOW, value: 1 } })
    expect(d.now().plan.minutes).toBe(600)
    expect(d.now().kit[MINE]).toBe(5)
    expect(d.names()).toEqual([])
  })

  it('has a plan for a day that has passed opened as today', async () => {
    const d = await device()
    d.receive({ plan: { at: NOW, value: { ...SHOOT, date: '2026-12-01' } } })
    expect(d.now().plan.date).toBe('2026-12-22')
  })

  it('changes nothing on screen when there is nothing new', async () => {
    const d = await device({ saved: [old('1', 'Mine', NOW)], plan: SHOOT })
    const before = d.now()
    d.receive(plain(d.entries()))
    expect(d.now()).toBe(before)
  })
})
