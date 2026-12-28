import { describe, expect, it } from 'vitest'
import { heard, judgeSimulated, spareIpads, type Came } from './ipad.ts'

const chrome = { layers: 'RGBA32F RGBA32F RGBA32F', shown: [118, 40, 200] }
const SMALL = 'RGBA32F RGBA16F RGBA16F', LARGE = 'RGBA32F RGBA32F RGBA32F'
const said = (over: object = {}) => ({ failed: '', layers: SMALL, shown: [118, 40, 200], ...over })
const judged = (came: Came) => judgeSimulated('iPad (A16)', chrome, came, 45)

describe('what the simulated iPad is judged to have shown', () => {
  it('passes the same photo from the small images', () => expect(judged(said())).toMatchObject({ check: 'ipad', verdict: 'passed', says: expect.stringContaining(SMALL) }))
  it('says in plain words that it kept the smaller images, and names them after', () =>
    expect(judged(said()).says).toContain(`It kept the smaller set of images, as an older iPad does (${SMALL}, and this Mac ${LARGE})`))
  it.each([SMALL, LARGE])('calls a black photo black, whatever the room (%s)', (layers) =>
    expect(judged(said({ layers, shown: [0, 0, 0] }))).toMatchObject({ verdict: 'fault', says: expect.stringContaining('black') }))
  it('finds a different photo even where there was too much room', () => expect(judged(said({ layers: LARGE, shown: [118, 170, 200] })).verdict).toBe('fault'))
  it('doesn’t pass a photo where there was more room than an older iPad has', () => expect(judged(said({ layers: LARGE })).verdict).toBe('not checked'))
  it('calls a page that opened and said no more a fault', () => expect(judged('silent')).toMatchObject({ verdict: 'fault', says: expect.stringContaining('45 s') }))
  it('judges nothing where the page was never opened', () => expect(judged('unopened').verdict).toBe('not checked'))
  it.each(['only 0 of 40 passes in 20 s', 'only 12 of 40 passes in 20 s'])('never makes a fault of a slow start (%s)', (failed) =>
    expect(judged(said({ failed, shown: [] })).verdict).toBe('not checked'))
  it('calls it a fault when the renderer says it can’t draw, and names the images', () =>
    expect(judged(said({ failed: 'The graphics chip in this device cannot draw it.', shown: [] }))).toMatchObject({ verdict: 'fault', says: expect.stringMatching(/cannot draw it.*RGBA16F/) }))
  it('names no images where none are known', () =>
    expect(judged(said({ failed: 'no WebGL', layers: '', shown: [] })).says).not.toContain('images'))
})

describe('what the page in the simulator says', () => {
  it('hears that it was opened, and then what it drew', () => {
    expect(heard('?post=a', { asked: '?post=a', opened: true })).toBe('opened')
    expect(heard('?post=a', { asked: '?post=a', ...said() })).toMatchObject(said())
  })
  it.each([{ asked: '?post=old', opened: true }, { asked: '?post=old', ...said() }, said(), null])('doesn’t hear a page from an earlier check (%j)', (body) =>
    expect(heard('?post=a', body)).toBeNull())
})

describe('what may be borrowed', () => {
  const device = (name: string, type: string, state = 'Shutdown') => ({ udid: name, name, state, deviceTypeIdentifier: `com.apple.CoreSimulator.SimDeviceType.${type}` })
  const listed = (...devices: ReturnType<typeof device>[]) => ({ 'com.apple.CoreSimulator.SimRuntime.iOS-27-3': devices })
  it('takes only iPads that are switched off, the A16 first', () =>
    expect(spareIpads(listed(
      device('iPhone 17', 'iPhone-17'), device('iPad mini', 'iPad-mini'), device('iPad on', 'iPad-Air', 'Booted'), device('iPad (A16)', 'iPad-A16'),
    )).map((d) => d.name)).toEqual(['iPad (A16)', 'iPad mini']))
  it('goes by what a device is, not by what it has been named', () =>
    expect(spareIpads(listed(device('iPad', 'iPhone-17'), device('Mine', 'iPad-A16'))).map((d) => d.name)).toEqual(['Mine']))
  it('borrows no iPhone where no iPad is off', () => expect(spareIpads(listed(device('iPhone 17', 'iPhone-17')))).toEqual([]))
})
