import { describe, expect, it } from 'vitest'
import { type Got, type Part, type Seen, type View, compare, differs, inTurn, judge, pairUp } from './layout.ts'

const part = (words: string, y = 0, more: Partial<Part> = {}): Part => ({ path: 'ul.menu>li>button', box: [10, y, 80, 20], words, ...more })
const seen = (parts: Part[], wrong: string[] = []): Seen => ({ parts, wrong })
const nothing = { wrong: [], gone: [], added: [], reworded: [], resized: [], shifted: 0 }

describe('compare', () => {
  it('blames a job only for what is new', () => {
    const old = 'cut | div.caption>div>h2 | Loop and white fill', fresh = 'off the window | li>button.gear-row>span.gear-read | 1/4 +0.3'
    expect(compare(seen([], [old]), seen([], [old, fresh]))).toEqual({ ...nothing, wrong: [fresh] })
    expect(compare(seen([], [old]), seen([]))).toEqual(nothing)
  })

  it('tells a cause from its effects', () => {
    const list = (tall: number) => [part('Plan', 0, { box: [10, 0, 80, 20 + tall] }), ...['Side', '3D set', 'Fit'].map((words, i) => part(words, 30 + tall + i * 30))]
    const { resized, ...others } = compare(seen(list(0)), seen(list(20)))
    expect(resized).toHaveLength(1)
    expect(resized[0]).toContain('Plan')
    expect(others).toEqual({ wrong: [], gone: [], added: [], reworded: [], shifted: 3 })
  })

  it('notices words', () => {
    // Longer words are wider, and what stands beside them makes room: neither is news of its own
    const bar = (words: string, wide: number) => seen([part('Undo'), part(words, 0, { box: [100, 0, wide, 20] }), part('Redo', 0, { box: [110 + wide, 0, 40, 20] })])
    expect(compare(bar('Add light', 60), bar('Add a light', 70))).toEqual({ ...nothing, reworded: ['Add light → Add a light'], shifted: 1 })
  })

  it('allows a pixel', () => {
    expect(compare(seen([part('Plan')]), seen([part('Plan', 0, { box: [10, 0, 80.9, 20] })]))).toEqual(nothing)
    expect(compare(seen([part('Plan')]), seen([part('Plan', 0, { box: [10, 0, 81.1, 20] })])).resized).toHaveLength(1)
  })

  it('knows an old fault by its new words', () => {
    const tags = (reading: string, wrong: string[]) => seen([part('147° right', 0, { path: 'g.note>text' }), part(reading, 0, { path: 'g.tag>text' })], wrong)
    const over = (reading: string) => `over each other | g.note>text / g.tag>text | “147° right” over “${reading}”`
    expect(compare(tags('f/8', [over('f/8')]), tags('f/9', [over('f/9')]))).toEqual({ ...nothing, reworded: ['f/8 → f/9'] })
    // But not where the words had been in order
    expect(compare(tags('f/8', []), tags('f/9', [over('f/9')])).wrong).toEqual([over('f/9')])
  })
})

it('finds what is the same thing in both lists', () => {
  expect(pairUp(['A', 'Reflector', 'Flag', 'Camera'], ['A', 'Flag', 'Camera'])).toEqual([[0, 0], [1, null], [2, 1], [3, 2]])
  expect(pairUp(['V-flat', 'Camera'], ['V flat', 'Camera', 'Floor'])).toEqual([[0, 0], [1, 1], [null, 2]])
  // Standing somewhere else doesn't make it another thing
  expect(pairUp(['A', 'B', 'C'], ['B', 'C', 'A'])).toEqual([[0, 2], [1, 0], [2, 1]])
})

it('tells of the screens in the order people meet them', () => {
  const view = (of: View['of'], width: View['width']): View => ({ of, name: of, width, with: '' })
  const views = [view('place', 'phone'), view('set', 'desktop'), view('lists', 'phone'), view('set', 'phone')]
  expect(views.sort(inTurn).map(({ of, width }) => `${of} ${width}`)).toEqual(['set phone', 'set desktop', 'lists phone', 'place phone'])
})

it('calls two pictures different by more than chance', () => {
  const wide = 100_000, picture = (off: number, by: number) => new Uint8Array(wide * 3).fill(100).map((n, i) => (i % 3 === 1 && i < off * 3 ? n + by : n))
  const from = (off: number, by: number) => differs(picture(0, 0), picture(off, by), 3)
  // A few that stand out, or many that barely do
  expect([from(10, 17), from(11, 17)]).toEqual([false, true])
  expect([from(100, 16), from(101, 1)]).toEqual([false, true])
})

const shown = (parts: Part[] = [], wrong: string[] = []): Got => ({ seen: seen(parts, wrong), tall: seen(parts) })

describe('judge', () => {
  const shut: Got = { trouble: 'The map never came', kind: 'shut' }, restless: Got = { trouble: 'it was still changing', kind: 'restless' }, map: Got = { trouble: '', kind: 'map' }
  const untried: Got = { trouble: '', kind: 'untried' }

  it('blames the new version alone for what doesn’t open', () => {
    expect(judge(shown(), shut)).toMatchObject({ miss: { verdict: 'fault', kind: 'shut', words: 'The map never came' } })
    expect(judge(shut, shown())).toMatchObject({ miss: { verdict: 'not checked', kind: 'old' } })
    expect(judge(shut, shut)).toMatchObject({ miss: { verdict: 'fault', kind: 'shut both' } })
  })

  it('tells what is gone and what is new', () => {
    const wrong = ['cut | h3 | Haze machine']
    expect(judge(shown(), null)).toMatchObject({ miss: { verdict: 'fault', kind: 'gone' } })
    // Nothing to set beside it, but what is wrong with it is plain
    expect(judge(null, shown([], wrong))).toMatchObject({ miss: { verdict: 'not checked', kind: 'new' }, changes: { wrong } })
    // Nobody knows whether these opened before
    for (const before of [null, untried]) expect(judge(before, shut)).toMatchObject({ miss: { verdict: 'fault', kind: 'shut now' } })
  })

  it('judges nothing it couldn’t look at', () => {
    for (const got of [restless, map, untried]) {
      expect(judge(shown(), got)).toMatchObject({ miss: { verdict: 'not checked', kind: got.kind } })
      expect(judge(got, shown())).toMatchObject({ miss: { verdict: 'not checked', kind: got.kind } })
    }
    // Without the map there is no telling why it didn't open
    expect(judge(map, shut)).toMatchObject({ miss: { kind: 'map' } })
  })

  it('looks at a taller window where nothing has changed in the usual one', () => {
    const tall = (y: number): Got => ({ seen: seen([part('Plan')]), tall: seen([part('Plan', y)]) })
    expect(judge(tall(0), tall(9))).toMatchObject({ changes: { shifted: 1 }, taller: true })
    expect(judge(shown([part('Plan')]), shown([part('Plan', 9)]))).toMatchObject({ changes: { shifted: 1 }, taller: false })
  })
})
