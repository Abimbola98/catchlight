import { describe, expect, it } from 'vitest'
import { type Today, changed, holes, judgeToday } from './today.ts'

const SPOT = 'Person 1, camera right'
const today = (gap = 0.17, more: Partial<Today> = {}): Today => ({
  gaps: { 'One soft light': { [SPOT]: gap } }, ms: { chrome: 24, safari: 35 }, sizes: { first: 3.74e6, all: 5.03e6 }, ...more,
})
const verdicts = (measured: Partial<Today>, o?: Parameters<typeof judgeToday>[2]) => judgeToday(today(), measured, o).map((f) => f.verdict)

describe('judgeToday', () => {
  it('stops a slow drift', () => {
    for (const gap of [0.23, 0.11]) {
      expect(judgeToday(today(), { gaps: today(gap).gaps })).toMatchObject([{ check: 'photo', verdict: 'fault', says: expect.stringContaining('npm run check -- --keep') }])
    }
    expect(verdicts({ gaps: today(0.21).gaps })).toEqual(['passed'])
  })
  it('says which way it has gone, and from what', () =>
    expect(judgeToday(today(), { gaps: today(-0.2).gaps })[0].says).toContain(`at ${SPOT}, the photo is 0.20 of a stop darker than the reading. The figure kept with the project is 0.17 of a stop brighter.`))
  it('calls the backdrop by its name', () =>
    expect(judgeToday(today(0.1, { gaps: { x: { backdrop: 0.05 } } }), { gaps: { x: { backdrop: 0.2 } } })[0].says).toContain('x: at the backdrop, the photo'))
  it('takes a wider limit where two drawings of one version differ by more', () => expect(verdicts({ gaps: today(0.23).gaps }, { limit: 0.08 })).toEqual(['passed']))
  it('leaves alone a spot that has been spoken for', () => expect(verdicts({ gaps: today(0.9).gaps }, { told: () => true })).toEqual([]))
  it('asks about a download a tenth bigger than the kept one', () => {
    expect(judgeToday(today(), { sizes: { first: 4.2e6, all: 5.1e6 } })).toMatchObject([{ check: 'size', verdict: 'ask', says: expect.stringContaining('4.20 MB, was 3.74') }])
    expect(verdicts({ sizes: { first: 3.8e6, all: 5.1e6 } })).toEqual(['passed'])
  })
  it('leaves time out', () => expect(judgeToday(today(), { ms: { chrome: 48, safari: 70 } })).toEqual([]))
  it('says nothing about what this run didn’t measure', () => expect(judgeToday(today(), {})).toEqual([]))
  it('notices a renamed set', () => {
    const f = judgeToday(today(), { gaps: { 'One big light': { [SPOT]: 0.17 } } })
    expect(f.map((x) => x.verdict)).toEqual(['not checked', 'not checked'])
    expect(f[0].says).toContain('One soft light')
    expect(f[1].says).toContain('One big light')
  })
  it('names a spot that is only on one side', () => {
    const f = judgeToday(today(), { gaps: { 'One soft light': { backdrop: 0.05 } } })
    expect(f.map((x) => x.verdict)).toEqual(['not checked', 'not checked'])
    expect(f[0].says).toContain(SPOT)
    expect(f[1].says).toContain('backdrop')
  })
  it.each([NaN, null])('never passes what it could not compare (%s)', (gap) => {
    expect(verdicts({ gaps: today(gap as number).gaps })).toEqual(['not checked'])
    expect(judgeToday(today(gap as number), { gaps: today().gaps }).map((f) => f.verdict)).toEqual(['not checked'])
  })
  it('never passes sizes it has nothing to set against', () =>
    expect(judgeToday({ gaps: {} } as unknown as Today, { sizes: today().sizes }).map((f) => f.verdict)).toEqual(['not checked']))
})

describe('holes', () => {
  it('finds none in a whole set of figures', () => expect(holes(today())).toEqual([]))
  it('names each part that wasn’t fully measured', () => {
    expect(holes({})).toEqual(['photo', 'time', 'size'])
    expect(holes(today(NaN))).toEqual(['photo'])
    expect(holes(today(0.1, { gaps: { 'One soft light': {} } }))).toEqual(['photo'])
    expect(holes(today(0.1, { ms: { chrome: 24 } as Today['ms'] }))).toEqual(['time'])
    expect(holes(today(0.1, { sizes: { first: 3.7e6, all: 0 } }))).toEqual(['size'])
  })
})

describe('holes, going by what the checks said', () => {
  it('won’t keep the figures of a check that was in any doubt', () => {
    expect(holes(today(), [{ check: 'time', verdict: 'not checked', says: '' }, { check: 'screens', verdict: 'not checked', says: '' }])).toEqual(['time'])
    expect(holes(today(), [{ check: 'size', verdict: 'ask', says: '' }, { check: 'photo', verdict: 'fault', says: '' }])).toEqual([])
  })
})

describe('changed', () => {
  it('lists each old and new figure', () => {
    const f = changed(today(), today(0.23, { ms: { chrome: 30, safari: 35 }, sizes: { first: 4.2e6, all: 5.03e6 } }))
    expect(f).toMatchObject({ verdict: 'look' })
    for (const words of [`One soft light, ${SPOT}: +0.17 → +0.23`, 'Chrome: 24.0 → 30.0 ms', 'before the app opens: 3.74 → 4.20 MB']) expect(f!.says).toContain(words)
    expect(f!.says).not.toContain('Safari')
  })
  it('says nothing about a file that is as it was', () => expect(changed(today(), today())).toBeNull())
  it('still says the file changed when no figure shown did', () => expect(changed(today(), today(0.1701))).toMatchObject({ verdict: 'look' }))
  it('lists figures that are new or gone', () => {
    expect(changed(null, today())!.says).toContain('none → +0.17')
    expect(changed(today(), null)!.says).toContain('+0.17 → none')
    expect(changed(null, null)).toBeNull()
  })
})
