import { describe, expect, it } from 'vitest'
import { once, type Drawing } from './compare.ts'
import { EMPTY, between, compared, drawnWith, measure, pagesToTry, passed, stopped, together, unmatched, twice, type Answered, type Drawn } from './photo.ts'

const NAMES = ['One', 'Two', 'Three'] // the second has the rim light
const STEPS = 5 // a warm-up, the three sets, and the second without its rim
const SPOTS = ['Person 1, camera right', 'Person 1, camera left', 'backdrop']

const drawing = (more: Partial<Drawing> = {}): Drawing => ({
  ...EMPTY, passes: 120, spots: SPOTS.map((where) => ({ where, gap: 0.1, used: 300 })), blocks: [0.18, 0.18], colours: [[118, 118], [118, 118], [118, 118]], across: 2, ...more,
})
/** One version's drawings, the old one's with the first set once more. `as` changes the step it is given. */
const drawn = (as: (step: number) => Partial<Drawing> = () => ({}), old = false): Drawn => ({ drawings: Array.from({ length: STEPS + (old ? 1 : 0) }, (_, step) => drawing(as(step))) })
const failedFrom = (at: number, failed = 'the graphics chip refused it') => (step: number) => (step >= at ? { failed, spots: [], blocks: [], colours: [] } : {})
const says = (told: { finding: { says: string } }[]) => told.map(({ finding }) => finding.says)

describe('where a version stopped drawing', () => {
  it('says nothing was drawn after the last set, as the one without the rim light is still to come', () => {
    const told = stopped(NAMES, drawn().drawings, drawn(failedFrom(3)).drawings)
    expect(says(told)).toContain('Three: nothing drawn after this could be checked, as the page stopped there')
  })
  it('says nothing about a rest where the last step was the one that failed', () => expect(stopped(NAMES, drawn().drawings, drawn(failedFrom(4)).drawings)).toHaveLength(1))
  it('keeps the old version’s apart from the new one’s', () => {
    const keys = stopped(NAMES, drawn(failedFrom(2)).drawings, drawn(failedFrom(2)).drawings).map(({ key }) => key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('what one browser makes of both versions', () => {
  it('has nothing to say where nothing changed', () => {
    const all = compared(NAMES, 'chrome', drawn(undefined, true), drawn())
    expect([all.notes, all.gaps, all.looks]).toEqual([[], [], []])
    expect(all.fine).toEqual({ gaps: [0, 1, 2], looks: [0, 1, 2] })
    expect(all.limit).toBe(0.05)
  })
  it('has a change of colour looked at, with a picture', () => {
    const all = compared(NAMES, 'chrome', drawn(undefined, true), drawn(() => ({ colours: [[118, 118], [118, 118], [160, 118]] })))
    expect(all.fine.looks).toEqual([])
    expect(all.looks[0]).toMatchObject({ finding: { verdict: 'look' }, show: { file: 'photo-1-chrome.png' } })
  })
  it('hands back the limit it worked out, and goes by it', () => {
    const before = drawn((step) => (step === STEPS ? { spots: SPOTS.map((where) => ({ where, gap: 0.3, used: 300 })) } : {}), true)
    expect(compared(NAMES, 'chrome', before, drawn()).limit).toBeCloseTo(0.2)
  })
  it('allows colours that the old version doesn’t agree with itself about, and says so', () => {
    const before = drawn((step) => (step === STEPS ? { colours: [[138, 118], [118, 118], [118, 118]] } : {}), true)
    const all = compared(NAMES, 'chrome', before, drawn(() => ({ colours: [[133, 118], [118, 118], [118, 118]] })))
    expect(all.looks).toEqual([])
    expect(all.notes[0].says).toContain('20 of 255')
  })
  it('says where only the new version drew at the second try', () => {
    const all = compared(NAMES, 'chrome', drawn(undefined, true), { ...drawn(), second: 'no passes' })
    expect(all.looks[0].finding).toMatchObject({ verdict: 'look', says: 'The new version’s photo only drew at the second try. The first time: no passes' })
  })
})

describe('one bad moment', () => {
  const good = { ok: [drawing(), drawing()] }, bad = { ok: [drawing(), { failed: 'only 0 of 120 passes in 20 s' }] }
  const visits = (...answers: Answered[]) => {
    let n = 0
    return { visit: async () => answers[n++], made: () => n }
  }
  it('visits once where every drawing comes', async () => {
    const { visit, made } = visits(good, good)
    expect((await twice(visit, 2)).second).toBeUndefined()
    expect(made()).toBe(1)
  })
  it('does the whole visit again where one didn’t, and the second counts', async () => {
    const { visit, made } = visits(bad, good)
    const got = await twice(visit, 2)
    expect([made(), got.second, got.drawings.map((d) => d.failed)]).toEqual([2, 'only 0 of 120 passes in 20 s', ['', '']])
  })
  it('keeps a failure that came twice', async () => {
    const { visit, made } = visits(bad, bad, bad)
    const got = await twice(visit, 2)
    expect([made(), got.second, got.drawings[1].failed]).toEqual([2, undefined, 'only 0 of 120 passes in 20 s'])
  })
  it('doesn’t try again what the visit itself gave up on, or when told not to', async () => {
    const gone = visits({ failed: 'no answer in 35 s' }, good)
    expect((await twice(gone.visit, 2)).drawings.map((d) => d.failed)).toEqual(['no answer in 35 s', 'no answer in 35 s'])
    const once = visits(bad, good)
    await twice(once.visit, 2, false)
    expect([gone.made(), once.made()]).toEqual([1, 1])
  })
  it('tells of the second try that the visit made', async () => expect((await twice(visits({ ...good, first: 'the page crashed' }).visit, 2)).second).toBe('the page crashed'))
})

describe('between the two browsers', () => {
  const at = (first: number, second: number) => () => ({ blocks: [first, second] })
  const blue = (first: number, second: number) => () => ({ colours: [[118, 118], [118, 118], [first, second]] })
  const each = (before: [Drawn, Drawn] | null, chrome: Drawn, safari: Drawn) => between(NAMES, before ? { chrome: before[0], safari: before[1] } : {}, { chrome, safari }).all[0]?.finding

  it('excuses an old difference, and only that', () => {
    expect(each([drawn(), drawn(at(0.01, 0.18))], drawn(), drawn(at(0.01, 0.18)))).toMatchObject({ verdict: 'look', says: expect.stringContaining('They did before this job too.') })
    expect(each([drawn(), drawn(at(0.001, 0.18))], drawn(), drawn(at(0.001, 0.0035)))).toMatchObject({ verdict: 'fault', says: expect.stringContaining('near the right edge') })
  })
  it('excuses an old difference in colour, and only that', () => {
    expect(each([drawn(), drawn(blue(200, 118))], drawn(), drawn(blue(200, 118)))).toMatchObject({ verdict: 'look' })
    expect(each([drawn(), drawn(blue(200, 118))], drawn(), drawn(blue(200, 180)))).toMatchObject({ verdict: 'fault', says: expect.stringContaining('near the right edge') })
  })
  it('doesn’t excuse one that has grown by more than grain', () =>
    expect(each([drawn(), drawn(at(0.09, 0.18))], drawn(), drawn(at(0.05, 0.18)))).toMatchObject({ verdict: 'fault' }))
  it('says it isn’t known whether it was so before, where the old version didn’t draw in both', () => {
    const words = 'It isn’t known whether they did before this job'
    expect(each(null, drawn(), drawn(at(0.01, 0.18)))).toMatchObject({ verdict: 'fault', says: expect.stringContaining(words) })
    expect(each([drawn(), drawn(failedFrom(1))], drawn(), drawn(at(0.01, 0.18)))).toMatchObject({ verdict: 'fault', says: expect.stringContaining(words) })
  })
  it('passes the sets that are the same, with a picture for those that aren’t', () => {
    const all = between(NAMES, {}, { chrome: drawn(), safari: drawn((step) => (step === 1 ? { blocks: [0.01, 0.18] } : {})) })
    expect(all.fine).toEqual([1, 2])
    expect(all.all[0]).toMatchObject({ key: 'One', show: { file: 'photo-1-browsers.png' } })
  })
})

describe('one cause, one line', () => {
  const off = (gaps: number[]) => () => ({ spots: SPOTS.map((where, i) => ({ where, gap: gaps[i], used: 300 })) })
  const gaps = (values: number[]) => compared(NAMES, 'chrome', drawn(undefined, true), drawn(off(values))).gaps
  const said = (chrome: number[], safari: number[]) => says(together(once([{ browser: 'Chrome', all: gaps(chrome) }, { browser: 'Safari’s engine', all: gaps(safari) }])))
  const first = 'One: at Person 1, camera left, the photo is 0.70 of a stop brighter than the reading. Before, it was 0.10 brighter.'

  it('says the worst spot of a set, then names the others', () =>
    expect(said([0.6, 0.7, 0.5], [0.6, 0.7, 0.5])[0]).toBe(`${first} Also further from the reading than before: Person 1, camera right; the backdrop.`))
  it('keeps one line to a set', () => expect(said([0.6, 0.7, 0.5], [0.6, 0.7, 0.5])).toHaveLength(3))
  it('loses nothing that only one browser says', () => {
    expect(said([0.1, 0.7, 0.1], [0.1, 0.7, 0.5])[0]).toBe(`${first} Also further from the reading than before, in Safari’s engine only: the backdrop.`)
    expect(said([0.1, 0.1, 0.5], [0.1, 0.7, 0.5])[0]).toBe(`In Safari’s engine, ${first} Also further from the reading than before, in both browsers: the backdrop.`)
  })
  it('keeps a picture, and leaves alone what isn’t a spot', () => {
    expect(together(once([{ browser: 'Chrome', all: gaps([0.6, 0.7, 0.5]) }]))[0].show?.file).toBe('photo-1-chrome.png')
    const none = compared(NAMES, 'chrome', drawn(undefined, true), drawn(failedFrom(1))).gaps
    expect(together(once([{ browser: 'Chrome', all: none }]))).toHaveLength(none.length)
  })
})

describe('what passed', () => {
  it('names the sets that passed wherever they were compared', () => {
    expect(passed(NAMES, [[0, 1, 2], [0, 2]], (where) => `Fine ${where}`, ['Chrome', 'Safari’s engine'])).toEqual([{ check: 'photo', verdict: 'passed', says: 'Fine in “One”, “Three”, in Chrome and in Safari’s engine' }])
    expect(passed(NAMES, [], (where) => where)).toEqual([])
  })
})

describe('what is set against the figures kept with the project', () => {
  const gapsOf = (gap: number) => () => ({ spots: SPOTS.map((where) => ({ where, gap, used: 300 })) })
  const measured = (old: Drawn | undefined, fresh: Drawn) => measure(NAMES, old, fresh, old ? [{ ...compared(NAMES, 'chrome', old, fresh), browser: 'Chrome' }] : [])

  it('hands on both versions’ gaps, the set with the rim light by its drawing without it', () => {
    const got = measured(drawn(gapsOf(0.1), true), drawn((step) => ({ spots: [{ where: 'backdrop', gap: step, used: 1 }] })))
    expect(got.measured.gaps).toEqual({ One: { backdrop: 1 }, Two: { backdrop: 4 }, Three: { backdrop: 3 } })
    expect(got.before.gaps!.One).toEqual({ 'Person 1, camera right': 0.1, 'Person 1, camera left': 0.1, backdrop: 0.1 })
  })
  it('leaves a set that didn’t draw there with nothing in it, and a spot with no pixels as no number', () => {
    const got = measured(drawn(undefined, true), drawn((step) => (step === 3 ? { failed: 'no' } : { spots: [{ where: 'backdrop', gap: 0.1, used: 0 }] })))
    expect(got.measured.gaps!.Three).toEqual({})
    expect(got.measured.gaps!.One).toEqual({ backdrop: NaN })
  })
  it('marks what the comparison with the old version spoke of, or couldn’t compare', () => {
    const got = measured(drawn(gapsOf(0.1), true), drawn(gapsOf(0.5)))
    expect(got.told!('One', 'backdrop')).toBe(true)
    expect(measured(drawn(gapsOf(0.1), true), drawn(gapsOf(0.1))).told!('One', 'backdrop')).toBe(false)
    expect(measured(undefined, drawn()).told!('One', 'backdrop')).toBe(true)
    expect(measured(undefined, drawn()).told!('A set since renamed', 'backdrop')).toBe(false)
    expect(measured(undefined, drawn()).before.gaps).toBeUndefined()
  })
})

describe('which page draws the old version', () => {
  const PAGE = 'scripts/check/drawing/main.ts'
  it.each(['src/render/pathtracer.ts', 'src/render/shaders.ts'])('is its own first where the job changes %s and the drawing page', (renderer) => {
    expect(pagesToTry([renderer, PAGE])).toEqual(['own', 'job'])
  })
  it('is this job’s first otherwise', () => {
    for (const files of [[], [PAGE], ['src/render/shaders.ts'], ['src/render/figure.ts', PAGE]]) expect(pagesToTry(files)).toEqual(['job', 'own'])
  })
  it('says how it was drawn, wherever that wasn’t the usual way', () => {
    expect(drawnWith('job', ['job', 'own'], 'Chrome')).toEqual([])
    expect(drawnWith('own', ['job', 'own'], 'Chrome')).toMatchObject([{ verdict: 'passed', says: expect.stringContaining('doesn’t work with it') }])
    expect(drawnWith('own', ['own', 'job'], 'Chrome')).toMatchObject([{ verdict: 'passed', says: expect.stringContaining('changes both') }])
    expect(drawnWith('job', ['own', 'job'], 'Chrome')).toMatchObject([{ verdict: 'look', says: expect.stringMatching(/its own didn’t work.*may be read wrongly/) }])
  })
  it('doesn’t say its own page didn’t work where it has none', () => {
    expect(drawnWith('job', ['own', 'job'], 'Chrome', true)).toMatchObject([{ verdict: 'look', says: expect.stringMatching(/as it has none of its own.*may be read wrongly/) }])
    expect(drawnWith('job', ['job', 'own'], 'Chrome', true)).toEqual([])
  })
})

describe('where the version before didn’t draw a set either', () => {
  const told = (old: number, fresh: number) => stopped(NAMES, drawn(failedFrom(old)).drawings, drawn(failedFrom(fresh)).drawings).filter(({ key }) => key.endsWith('new version stopped'))
  const either = { verdict: 'look', says: expect.stringContaining('didn’t draw it either') }
  const never = { verdict: 'fault', says: expect.stringContaining('never got as far as this set') }
  const plain = { verdict: 'fault', says: expect.not.stringMatching(/either|never got/) }
  const late = 'only 30 of 120 passes in 20 s'

  it('is not this job’s fault where the old one failed at that very set', () => expect(told(2, 2)).toMatchObject([{ finding: either }]))
  it('is a fault where the old one stopped at an earlier set, and says it isn’t known', () => expect(told(1, 3)).toMatchObject([{ finding: never }]))
  it('is a fault where the old version did draw it', () => expect(told(3, 2)).toMatchObject([{ finding: plain }]))
  it('is a fault where the old one only ran out of time', () => {
    for (const failed of [late, 'no answer in 35 s']) {
      const all = stopped(NAMES, drawn(failedFrom(2, failed)).drawings, drawn(failedFrom(2)).drawings).filter(({ key }) => key.endsWith('new version stopped'))
      expect(all).toMatchObject([{ finding: plain }])
    }
  })

  const gone = (step: number, drew: boolean, failed = 'the graphics chip refused it') => unmatched(NAMES, drawn(failedFrom(step)), { drew, failed }, 'Chrome')
  it('goes for the first set alone where the old version couldn’t be drawn at all', () => {
    expect(gone(1, true)).toMatchObject([{ verdict: 'look', says: expect.stringMatching(/^In Chrome, .*didn’t draw it either/) }])
    expect(gone(3, true)).toMatchObject([never])
    expect(gone(1, true, late)).toMatchObject([plain])
    expect(gone(1, false)).toMatchObject([plain])
    expect(unmatched(NAMES, drawn(), { drew: true, failed: 'no' }, 'Chrome')).toEqual([])
  })
})

describe('a second try is always told', () => {
  it('where the old version needed one as well', () => {
    const all = compared(NAMES, 'chrome', { ...drawn(undefined, true), second: 'no passes' }, { ...drawn(), second: 'no passes' })
    expect(all.looks.map(({ key }) => key)).toContain('second')
  })
  it('where the old version couldn’t be drawn', () =>
    expect(unmatched(NAMES, { ...drawn(), second: 'no passes' }, { drew: true, failed: 'no' }, 'Chrome')).toMatchObject([{ verdict: 'look', says: expect.stringContaining('only drew at the second try') }]))
})
