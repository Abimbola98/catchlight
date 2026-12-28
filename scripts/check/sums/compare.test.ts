import { describe, expect, it } from 'vitest'
import { apart, differing, judgeEngines, judgeIpad, judgePicture, judgeReadings, once, readings, roomy, type Drawing, type Spot } from './compare.ts'

const drawn = (gap: number, used = 300): Drawing => ({
  failed: '', passes: 120, ready: 0, ms: 30, layers: 'RGBA32F', spots: [{ where: 'Person 1, camera right', gap, used }], blocks: [0.18, 0.18], shown: [118, 118], colours: [[118, 118], [118, 118], [118, 118]], across: 2, picture: '',
})
const tinted = (red: number[], green: number[], blue: number[]) => ({ ...drawn(0.1), colours: [red, green, blue] })
const plain = tinted([118, 118], [118, 118], [118, 118]), bluer = tinted([118, 118], [118, 118], [142, 118])
const measured = (spot: Partial<Spot>) => ({ ...drawn(0.1), spots: [{ where: 'Person 1, camera right', gap: null as never, used: 300, ...spot }] })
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
  it.each([[NaN], [null]])('says a fault where a lit spot has no gap any more (%s)', (gap) =>
    expect(judgeReadings('x', drawn(0.1), drawn(gap as number))[0]).toMatchObject({ verdict: 'fault', says: 'x: at Person 1, camera right, the photo is black, or it or its reading is no longer a number.' }))
  it.each([
    [{ photo: 0, meter: 40 }, 'the photo is now black.'],
    [{ photo: null as never, meter: 40 }, 'the light in the photo is no longer a number.'],
    [{ photo: 3, meter: 0 }, 'the reading is now nothing.'],
    [{ photo: 3, meter: null as never }, 'the reading is no longer a number.'],
  ])('says which it is where that can be told (%o)', (spot, words) =>
    expect(judgeReadings('x', drawn(0.1), measured(spot))).toMatchObject([{ verdict: 'fault', says: `x: at Person 1, camera right, ${words}` }]))
  it('never passes what it could not compare: no spots, or nothing to begin with', () => {
    expect(judgeReadings('x', drawn(0.1), drawn(0.1, 0))[0].verdict).toBe('not checked')
    expect(judgeReadings('x', drawn(0.1), drawn(null as never, 0))[0].verdict).toBe('not checked')
    expect(judgeReadings('x', drawn(null as never), drawn(null as never))[0].verdict).toBe('not checked')
    expect(judgeReadings('x', drawn(null as never), drawn(0.1))[0].verdict).toBe('not checked')
  })
  it('tells a photo that didn’t draw in plain words first, with the page’s own after', () => {
    const none = (failed: string) => judgeReadings('x', drawn(0.1), { ...drawn(0.1), failed, spots: [] })[0].says
    expect(none('only 0 of 3 passes in 20 s')).toBe('x: the new version’s photo didn’t draw at all in 20 seconds. The page said: only 0 of 3 passes in 20 s')
    expect(none('the graphics chip refused it')).toBe('x: the new version’s photo didn’t draw at all. The page said: the graphics chip refused it')
  })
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

describe('the picture as it is shown', () => {
  it('doesn’t pass a photo whose light is the same and whose colours aren’t', () => {
    expect(judgePicture('x', plain, bluer)).toMatchObject({ verdict: 'look', says: 'x: the light in it is as it was, but the picture isn’t: where it differs most, near the left edge, its blue is 24 of 255 stronger. 50% of it differs by more than grain.' })
    expect(judgePicture('x', bluer, plain).says).toContain('its blue is 24 of 255 weaker')
  })
  it('lets the grain in the colours through', () => expect(judgePicture('x', plain, tinted([119, 118], [118, 117], [118, 118])).verdict).toBe('passed'))
  it('goes by the limit for colours that it is given', () => expect(judgePicture('x', plain, bluer, 0.1, 30).verdict).toBe('passed'))
  it('never passes a picture whose colours couldn’t be compared', () => {
    expect(judgePicture('x', plain, { ...plain, colours: [] }).verdict).toBe('not checked')
    expect(judgeEngines('x', plain, { ...plain, colours: [] }).verdict).toBe('not checked')
  })
  it('doesn’t let the two browsers differ in colour alone', () =>
    expect(judgeEngines('x', plain, bluer, [plain, plain])).toMatchObject({ verdict: 'fault', says: 'x: Safari’s engine and Chrome draw different photos. The light in them is the same, but the pictures aren’t: where they differ most, near the left edge, Safari’s blue is 24 of 255 stronger.' }))
  it('frames the squares that differ by either measure', () => {
    const other = { ...plain, blocks: [0.18, 0.36] }
    expect(differing(plain, { ...bluer, blocks: other.blocks }, 0.1, 2)).toEqual([true, true])
    expect(differing(plain, bluer, 0.1, 2)).toEqual([true, false])
  })
})

describe('a square that can’t be measured', () => {
  const holed = (...blocks: number[]) => ({ ...lit(...blocks), across: 2 })
  it('is left out, and the rest is compared', () => {
    expect(judgeEngines('x', holed(null as never, 0.18), holed(null as never, 0.72)).verdict).toBe('fault')
    expect(judgePicture('x', holed(null as never, 0.18), holed(null as never, 0.18)).verdict).toBe('passed')
    expect(apart([null as never, 0.18], [null as never, 0.36], 2).share).toBe(1)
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
  it('calls a black photo black, whatever Chrome’s is like', () => expect(judgeIpad([], [0, 0])).toMatchObject({ verdict: 'fault', says: expect.stringContaining('black') }))
  it('knows the images an older iPad has no room for', () => {
    expect(roomy('RGBA32F RGBA16F RGBA16F')).toBe(false)
    expect(roomy('RGBA32F RGBA32F RGBA32F')).toBe(true)
  })
})
