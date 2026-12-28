import { describe, expect, it } from 'vitest'
import { apart, judgeEngines, judgeIpad, judgePicture, judgeReadings, once, readings, roomy, type Drawing } from './compare.ts'

const drawn = (gap: number, used = 300): Drawing => ({
  failed: '', passes: 120, ready: 0, ms: 30, layers: 'RGBA32F', spots: [{ where: 'Person 1, camera right', gap, used }], blocks: [0.18, 0.18], shown: [118, 118], across: 2, picture: '',
})
const lit = (...blocks: number[]) => ({ ...drawn(0.1), blocks })

describe('the photo against the readings', () => {
  it('finds a light drawn half a stop too bright', () =>
    expect(judgeReadings('One soft light', drawn(0.17), drawn(0.67))).toMatchObject([{ verdict: 'fault', says: 'One soft light: at Person 1, camera right, the photo is 0.67 of a stop brighter than the reading. Before, it was 0.17 brighter.' }]))
  it('lets grain and improvements through', () => {
    expect(judgeReadings('x', drawn(0.13), drawn(0.17))[0].verdict).toBe('passed')
    expect(judgeReadings('x', drawn(-0.4), drawn(0.1))[0].verdict).toBe('passed')
  })
  it('goes by the limit it is given', () => expect(judgeReadings('x', drawn(0.1), drawn(0.18), 0.1)[0].verdict).toBe('passed'))
  it('says darker, over a whole stop, and where they agreed', () =>
    expect(judgeReadings('x', drawn(0.001), drawn(-1.5))[0].says).toBe('x: at Person 1, camera right, the photo is 1.50 stops darker than the reading. Before, they agreed.'))
  it.each([[NaN, 300], [null, 300], [0.1, 0]])('never passes what it could not compare (%s, %s spots)', (gap, used) =>
    expect(judgeReadings('x', drawn(0.1), drawn(gap as number, used))[0].verdict).toBe('not checked'))
  it('never passes a spot that only one version has, and names it', () => {
    const other = { ...drawn(0.1), spots: [{ where: 'backdrop', gap: 0, used: 300 }] }
    const found = judgeReadings('x', drawn(0.1), other)
    expect(found.map((f) => f.verdict)).toEqual(['not checked', 'not checked'])
    expect(found.map((f) => f.says).join()).toMatch(/the backdrop.*|Person 1, camera right/)
  })
  it('never passes a photo with nothing measured in it', () =>
    expect(judgeReadings('x', { ...drawn(0), spots: [] }, { ...drawn(0), spots: [] })[0].verdict).toBe('not checked'))
  it('says a photo that never came is a fault', () => {
    const none = { ...drawn(0.1), failed: 'only 0 of 120 passes in 20 s', spots: [] }
    expect(judgeReadings('x', drawn(0.1), none)).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('only 0 of 120 passes') }])
    expect(judgeReadings('x', none, drawn(0.1))[0].verdict).toBe('not checked')
  })
  it('doesn’t call a photo that was only slow a fault', () =>
    expect(judgeReadings('x', drawn(0.1), { ...drawn(0.1), failed: 'only 50 of 120 passes in 20 s', spots: [] })[0].verdict).toBe('not checked'))
})

describe('one photo against another', () => {
  it('measures blocks in stops, and calls black black', () => {
    expect(apart([0.18, 0.18], [0.18, 0.36], 2)).toMatchObject({ at: [1, 0], share: 0.5 })
    expect(apart([0.18], [null as never], 1).worst).toBeGreaterThan(6)
    expect(apart([0.0001], [0.0004], 1).worst).toBeLessThan(0.2)
  })
  it('lets grain through and has a change looked at', () => {
    expect(judgePicture('x', drawn(0), drawn(0)).verdict).toBe('passed')
    expect(judgePicture('x', lit(0.18, 0.18), lit(0.18, 0.18 * 2 ** 0.06)).verdict).toBe('passed')
    expect(judgePicture('x', lit(0.18, 0.18), lit(0.18, 0.18 * 2 ** 0.3))).toMatchObject({ verdict: 'look', says: expect.stringContaining('0.30 of a stop brighter') })
  })
  it('never passes what it could not compare', () => {
    expect(judgePicture('x', lit(), lit()).verdict).toBe('not checked')
    expect(judgePicture('x', lit(0.18), lit(0.18, 0.18)).verdict).toBe('not checked')
    expect(judgePicture('x', lit(null as never), lit(null as never)).verdict).toBe('not checked')
    expect(judgePicture('x', drawn(0), { ...drawn(0), failed: 'no' }).verdict).toBe('not checked')
  })
  it('allows the two browsers half a stop', () => {
    expect(judgeEngines('x', lit(0.18), lit(0.18 * 2 ** 0.24)).verdict).toBe('passed')
    expect(judgeEngines('x', lit(0.18), lit(0.18 * 2 ** 0.6)).verdict).toBe('fault')
  })
})

describe('said once for both browsers', () => {
  const chrome = readings('x', drawn(0.1), drawn(0.6)), safari = readings('x', drawn(0.1), drawn(0.62))
  it('keeps one where they agree', () =>
    expect(once([{ browser: 'Chrome', all: chrome }, { browser: 'Safari’s engine', all: safari }])).toEqual([{ about: chrome[0] }]))
  it('names the browser where only one says it', () =>
    expect(once([{ browser: 'Chrome', all: [] }, { browser: 'Safari’s engine', all: safari }])[0].about.finding.says).toMatch(/^In Safari’s engine, x: at Person 1/))
})

describe('the simulated iPad against Chrome', () => {
  const chrome = [118, 40, 200]
  it('passes what differs by 4 out of 255', () => expect(judgeIpad(chrome, [118, 44, 200])).toMatchObject({ check: 'ipad', verdict: 'passed' }))
  it('allows 20 and no more', () => {
    expect(judgeIpad(chrome, [118, 60, 200]).verdict).toBe('passed')
    expect(judgeIpad(chrome, [118, 61, 200]).verdict).toBe('fault')
  })
  it('finds a square 130 out', () => expect(judgeIpad(chrome, [118, 170, 200])).toMatchObject({ verdict: 'fault', says: expect.stringContaining('130 out of 255') }))
  it('finds a black photo, and calls it black', () => expect(judgeIpad(chrome, [0, 0, 0])).toMatchObject({ verdict: 'fault', says: expect.stringContaining('black') }))
  it.each([[[]], [[118, 40]], [[118, null as never, 200]]])('never passes what it could not compare (%j)', (ipad) =>
    expect(judgeIpad(chrome, ipad).verdict).toBe('not checked'))
  it('knows the images an older iPad has no room for', () => {
    expect(roomy('RGBA32F RGBA16F RGBA16F')).toBe(false)
    expect(roomy('RGBA32F RGBA32F RGBA32F')).toBe(true)
  })
})
