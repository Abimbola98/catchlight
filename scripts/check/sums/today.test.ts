import { describe, expect, it } from 'vitest'
import { type Today, changed, holes, judgeToday, keepRefused } from './today.ts'

const SPOT = 'Person 1, camera right'
const today = (gap = 0.17, more: Partial<Today> = {}): Today => ({
  gaps: { 'One soft light': { [SPOT]: gap } }, ms: { chrome: 24, safari: 35 }, sizes: { first: 3.74e6, all: 5.03e6 }, ...more,
})
// Unless it says otherwise, the version this job started from had the kept figures
const judge = (kept: Today, measured: Partial<Today>, how?: Parameters<typeof judgeToday>[2]) => judgeToday(kept, measured, { before: kept, ...how })
const verdicts = (measured: Partial<Today>, how?: Parameters<typeof judgeToday>[2]) => judge(today(), measured, how).map((f) => f.verdict)

describe('judgeToday', () => {
  it('stops a slow drift', () => {
    for (const gap of [0.23, 0.11]) {
      expect(judge(today(), { gaps: today(gap).gaps })).toMatchObject([{ check: 'photo', verdict: 'fault', says: expect.stringContaining('npm run check -- --keep') }])
    }
    expect(verdicts({ gaps: today(0.21).gaps })).toEqual(['passed'])
  })
  it('says which way it has gone, and from what', () =>
    expect(judge(today(), { gaps: today(-0.2).gaps })[0].says).toContain(`at ${SPOT}, the photo is 0.20 of a stop darker than the reading. The figure kept with the project is 0.17 of a stop brighter.`))
  it('calls the backdrop by its name', () =>
    expect(judge(today(0.1, { gaps: { x: { backdrop: 0.05 } } }), { gaps: { x: { backdrop: 0.2 } } })[0].says).toContain('x: at the backdrop, the photo'))
  it('takes a wider limit where two drawings of one version differ by more', () => expect(verdicts({ gaps: today(0.23).gaps }, { limit: 0.08 })).toEqual(['passed']))
  it('leaves alone a spot that has been spoken for', () => expect(verdicts({ gaps: today(0.9).gaps }, { told: () => true })).toEqual([]))
  it('asks about a download a tenth bigger than the kept one', () => {
    expect(judge(today(), { sizes: { first: 4.2e6, all: 5.1e6 } }, { before: { sizes: { first: 4e6, all: 5e6 } } })).toMatchObject([{ check: 'size', verdict: 'ask', says: expect.stringContaining('4.20 MB, was 3.74') }])
    expect(verdicts({ sizes: { first: 3.8e6, all: 5.1e6 } })).toEqual(['passed'])
  })
  it('leaves time out', () => expect(judge(today(), { ms: { chrome: 48, safari: 70 } })).toEqual([]))
  it('says nothing about what this run didn’t measure', () => expect(judge(today(), {})).toEqual([]))
  it('notices a renamed set', () => {
    const f = judge(today(), { gaps: { 'One big light': { [SPOT]: 0.17 } } })
    expect(f.map((x) => x.verdict)).toEqual(['not checked', 'not checked'])
    expect(f[0].says).toContain('One soft light')
    expect(f[1].says).toContain('One big light')
  })
  it('names a spot that is only on one side', () => {
    const f = judge(today(), { gaps: { 'One soft light': { backdrop: 0.05 } } })
    expect(f.map((x) => x.verdict)).toEqual(['not checked', 'not checked'])
    expect(f[0].says).toContain(SPOT)
    expect(f[1].says).toContain('backdrop')
  })
  it.each([NaN, null])('never passes what it could not compare (%s)', (gap) => {
    expect(verdicts({ gaps: today(gap as number).gaps })).toEqual(['not checked'])
    expect(judge(today(gap as number), { gaps: today().gaps }).map((f) => f.verdict)).toEqual(['not checked'])
  })
  it('never passes sizes it has nothing to set against', () =>
    expect(judge({ gaps: {} } as unknown as Today, { sizes: today().sizes }).map((f) => f.verdict)).toEqual(['not checked']))
})

describe('judgeToday, going by the version before', () => {
  const run = (before: number, now: number, kept = 0.17) => judgeToday(today(kept), { gaps: today(now).gaps }, { before: today(before) })
  it.each([[0.23, 0.23], [0.23, 0.245], [0.3, 0.25]])('doesn’t blame a job for what was so before it (%s, then %s)', (before, now) => {
    expect(run(before, now)).toMatchObject([{ verdict: 'look', says: expect.stringContaining('It was so before this job') }])
  })
  it('doesn’t say it was so where it was not quite, and gives the old figure', () => {
    expect(run(0.22, 0.235)).toMatchObject([{ verdict: 'look', says: expect.stringContaining('Before this job it was 0.05 from it, and this job moved it by no more than grain does.') }])
    expect(run(0.22, 0.235)[0].says).not.toContain('was so before')
  })
  it.each([[0.24, 0.1], [0.11, 0.23]])('faults a job that moved it from one side of the kept figure to the other (%s, then %s)', (before, now) =>
    expect(run(before, now)).toMatchObject([{ verdict: 'fault' }]))
  it('faults a job that took it further', () => {
    expect(run(0.23, 0.26)).toMatchObject([{ verdict: 'fault' }])
    expect(run(0.2, 0.23)).toMatchObject([{ verdict: 'fault' }])
  })
  it('doesn’t fault or excuse where the old figure is missing', () => {
    expect(judgeToday(today(), { gaps: today(0.3).gaps }).map((f) => f.verdict)).toEqual(['not checked'])
    expect(run(NaN, 0.3).map((f) => f.verdict)).toEqual(['not checked'])
  })

  const sized = (first: number, all = 5.03e6) => ({ first, all })
  const size = (before: number, now: number) => judgeToday(today(), { sizes: sized(now) }, { before: { sizes: sized(before) } })
  it('asks where this job and those before it add up to a tenth', () =>
    expect(size(4e6, 4.2e6)).toMatchObject([{ verdict: 'ask' }]))
  it('doesn’t say a download was so before where it wasn’t', () => {
    const found = size(4.1139e6, 4.1145e6)
    expect(found).toMatchObject([{ verdict: 'look', says: expect.stringContaining('Before this job it wasn’t') }])
    expect(found[0].says).not.toContain('was so before')
  })
  it.each([[4.2e6, 4.2e6], [4.3e6, 4.2e6], [4.2e6, 4.2000002e6]])('doesn’t ask where this job didn’t make it bigger (%s, then %s)', (before, now) =>
    expect(size(before, now)).toMatchObject([{ verdict: 'look', says: expect.stringContaining('It was so before this job') }]))
  it('tells one growth once: nothing where the job alone is a tenth, which is asked already', () => expect(size(3.74e6, 4.2e6)).toEqual([]))
  it('can’t say whose growth it is without the old size', () => expect(judgeToday(today(), { sizes: sized(4.2e6) }).map((f) => f.verdict)).toEqual(['not checked']))
})

describe('keepRefused', () => {
  it('writes only the figures of what is checked out', () => {
    expect(keepRefused('abc', 'abc')).toBeNull()
    expect(keepRefused('abc', 'def')).toContain('checked out')
  })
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
