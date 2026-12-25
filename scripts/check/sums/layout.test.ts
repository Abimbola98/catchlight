import { describe, expect, it } from 'vitest'
import { type Got, type Part, type Result, type Seen, type View, called, compare, differs, inFull, inTurn, judge, pairUp, tell } from './layout.ts'
import type { Engine } from './report.ts'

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

const VIEWS: View[] = (['phone', 'tablet', 'desktop'] as const).flatMap((width) => [
  { of: 'set', name: 'Set', width, with: 'as it first opens' },
  { of: 'set', name: 'Set', width, with: 'with two people' },
  { of: 'card', name: 'The shot card', width, with: 'with two people' },
])
const [first, two, card] = VIEWS
const shown = (parts: Part[] = [], wrong: string[] = []): Got => ({ seen: seen(parts, wrong), tall: seen(parts) })
/** What came of every view in both browsers: all is well, but for what `odd` says of one. */
const results = (odd: (view: View, engine: Engine) => Partial<Result> | undefined, engines: Engine[] = ['chrome', 'safari']): Result[] =>
  VIEWS.flatMap((view) => engines.map((engine) => ({ view, engine, changes: nothing, alike: true, ...odd(view, engine) })))
const said = (all: Result[]) => tell(all, VIEWS).map(({ verdict, says }) => `${verdict}: ${says}`)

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

describe('tell', () => {
  const off = (words: string, row = 'li') => `off the window | ${row}>button.gear-row>span.gear-read | ${words}`
  const passed = (all: string[]) => all.find((says) => says.startsWith('passed'))

  it('says a fault once, where it was seen first', () => {
    const all = said(results((view) => (view.of === 'set' && view.width === 'phone' ? { changes: { ...nothing, wrong: [off('1/4 +0.3', 'li.on'), off('1/1')] } } : undefined)))
    expect(all.filter((says) => says.startsWith('fault'))).toEqual(['fault: The reading in the gear list runs off the window in Set at phone width, as it first opens: “1/4 +0.3”, and 1 more like it (li.on>button.gear-row>span.gear-read). The same in 1 more view'])
  })

  it('names a browser only where the other doesn’t agree', () => {
    const wrong = { changes: { ...nothing, wrong: [off('1/1')] } }
    const [both, one] = [results((v) => (v === first ? wrong : undefined)), results((v, engine) => (v === first && engine === 'safari' ? wrong : undefined))].map(said)
    expect(both[0]).not.toMatch(/Chrome|Safari/)
    expect(one[0]).toMatch(/^fault: In Safari’s engine only: The reading/)
    // Nobody else to agree
    expect(said(results((v) => (v === first ? wrong : undefined), ['safari']))[0]).not.toMatch(/Safari/)
  })

  it('doesn’t take a browser that couldn’t look for one that disagrees', () => {
    const wrong = { ...nothing, wrong: [off('1/1')] }, restless = { verdict: 'not checked', kind: 'restless', words: 'it was still changing' } as const
    const all = said(results((v, engine) => (v === first ? (engine === 'chrome' ? { changes: wrong } : { miss: restless }) : undefined)))
    expect(all[0]).toMatch(/^fault: The reading/)
    expect(all[1]).toMatch(/^not checked: In Safari’s engine only: Set/)
  })

  it('keeps faults apart that only share a vague place', () => {
    const cut = (path: string, words: string) => `cut | section.inspector>${path} | ${words}`
    const all = said(results((v) => (v === first ? { changes: { ...nothing, wrong: [cut('p.hint', 'Part of it is in the picture.'), cut('label.range', 'Turn the head')] } } : undefined)))
    expect(all.filter((says) => says.startsWith('fault'))).toHaveLength(2)
  })

  it('puts words over words down to the ones that are in all of them', () => {
    const over = (path: string, words: string) => `over each other | div.fields>div.field>label / ${path} | “Height” over “${words}”`
    const all = said(results((v) => (v === first ? { changes: { ...nothing, wrong: [over('p.verdict>strong', 'f/8'), over('div.toggles>span', 'Grid')] } } : undefined)))
    expect(all.filter((says) => says.startsWith('fault'))).toHaveLength(1)
    expect(all[0]).toContain('“Height” over “f/8”')
  })

  it('says a change once, and counts the views that have nothing new', () => {
    const changes = { ...nothing, gone: ['div.top-end>button | Undo', 'div.top-end>button.icon>svg | '], reworded: ['Add light → Add a light'], shifted: 3 }
    const all = said(results((view) => (view.of === 'set' ? { changes: view === two ? { ...changes, added: ['div.top-end>button | Reset'] } : changes, alike: false } : undefined)))
    expect(all).toEqual([
      'look: Set at phone width, as it first opens, has changed. Gone: “Undo”, an icon or a drawing (div.top-end>button.icon>svg). Other words: “Add light” is now “Add a light”. Moved: 3 parts. The same in 4 more views',
      'look: Set at phone width, with two people, has changed. New: “Reset”. Moved: 3 parts',
      expect.stringMatching(/^passed: The shot card at phone, tablet and desktop width/),
    ])
  })

  it('says once that a place has another size, whichever words stand there', () => {
    const changes = (kind: 'resized' | 'gone') => (v: View) => (v.of === 'set' ? { changes: { ...nothing, [kind]: [`header.insp-head>strong | ${v === first ? 'AD200 Pro II' : 'Camera'}`] } } : undefined)
    expect(said(results(changes('resized'))).filter((says) => says.startsWith('look'))).toEqual(['look: Set at phone width, as it first opens, has changed. Another size: “AD200 Pro II”. The same in 5 more views'])
    // What is gone from there is another thing each time
    expect(said(results(changes('gone'))).filter((says) => says.startsWith('look'))).toHaveLength(2)
  })

  it('names up to ten changes in a view, and none that is a fault already', () => {
    const resized = Array.from({ length: 13 }, (_, i) => `ul.menu>li>button | Part ${i + 1}`)
    const [fault, look] = said(results((v) => (v === first ? { changes: { ...nothing, wrong: [`cut | ${resized[0]}`], resized } } : undefined)))
    expect(fault).toMatch(/^fault: Something in the list of reflectors and flags is cut off .+: “Part 1” /)
    expect(look).toContain('Another size: “Part 2”, “Part 3”')
    expect(look).toMatch(/“Part 11”, and 2 more$/)
  })

  it('has nothing to add where a fault is all there is', () => {
    const all = said(results((v) => (v === first ? { changes: { ...nothing, wrong: [off('1/1')] }, alike: false } : undefined)))
    expect(all.map((says) => says.split(':')[0])).toEqual(['fault', 'passed'])
    expect(passed(all)).toContain('Set as it opens in 1 of 2 views at phone width')
  })

  it('marks what only one browser has, where the other has something else', () => {
    const changes = { ...nothing, gone: ['h2 | Loop'] }
    const all = said(results((v, engine) => (v === first ? { changes: engine === 'chrome' ? { ...changes, resized: ['p | Soft light'] } : changes } : undefined)))
    expect(all[0]).toBe('look: Set at phone width, as it first opens, has changed. Gone: “Loop”. Another size: “Soft light” (in Chrome only)')
  })

  it('says no more than it saw where only the pictures differ', () => {
    expect(said(results((view) => (view.of === 'card' ? { alike: false } : undefined)))[0]).toBe('look: The shot card at phone width, with two people, looks different, though nothing in it moved. The same in 2 more views')
    expect(said(results((v) => (v === card ? { changes: { ...nothing, shifted: 1 } } : undefined)))[0]).toBe('look: The shot card at phone width, with two people, has changed. Moved: 1 part')
  })

  it('claims only what it looked at and found the same', () => {
    expect(said(results(() => undefined))).toEqual([expect.stringMatching(/^passed: Set as it opens and the shot card at phone, tablet and desktop width, in Chrome and Safari’s engine\. /)])
    const miss = { verdict: 'not checked', kind: 'restless', words: 'it was still changing' } as const
    const all = said(results((v, engine) => (v === two && engine === 'chrome' ? { miss } : undefined)))
    expect(all[0]).toBe('not checked: In Chrome only: Set at phone width, with two people, never came to rest, so it wasn’t looked at: it was still changing')
    expect(passed(all)).toContain('Set as it opens in 1 of 2 views at phone width and all at tablet and desktop width')
    expect(tell(results((v) => (v === first ? { alike: false } : undefined)), VIEWS).at(-1)!.fine).toEqual(VIEWS.slice(1))
    // The pages say “No picture preview” where it goes
    expect(passed(all)).toMatch(/\. The photo is left out here, and has a check of its own$/)
    // What nobody answered for isn't claimed either
    expect(passed(said(results(() => undefined).filter(({ view }) => view !== card)))).toContain('the shot card at tablet and desktop width')
    expect(said(results(() => ({ miss }))).some((says) => says.startsWith('passed'))).toBe(false)
  })

  it('says once why views weren’t tried, whichever screens they are', () => {
    const miss = { verdict: 'not checked', kind: 'untried', words: '' } as const
    const all = said(results((v) => (v === first ? { miss: { verdict: 'fault', kind: 'shut', words: 'no answer in 30 s' } } : { miss })))
    expect(all).toEqual([
      'fault: Set at phone width, as it first opens, doesn’t open any more: no answer in 30 s',
      'not checked: Set at phone width, with two people, wasn’t tried, as one before it couldn’t be looked at. The same in 7 more views',
    ])
  })

  it('ends in the app’s own words without a second full stop', () => {
    const miss = { verdict: 'fault', kind: 'shut', words: 'The map could not load.' } as const
    expect(said(results((v) => (v.of === 'card' ? { miss } : undefined)))[0]).toBe('fault: The shot card at phone width, with two people, doesn’t open any more: The map could not load. The same in 2 more views')
    expect(said(results((v) => (v === card ? { miss } : undefined)))[0]).toMatch(/could not load$/)
  })

  it('says when a view outgrows its picture', () => {
    const all = tell(results((v) => (v === card ? { outgrown: true } : undefined)), VIEWS)
    expect(all[0]).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('taller than its picture') })
    expect(all.at(-1)!.says).toContain('the shot card at tablet and desktop width')
  })
})

it('writes everything down in full, for whoever mends it', () => {
  const changes = { ...nothing, wrong: ['cut | h2 | Loop'], resized: ['h2 | Loop'], shifted: 2 }
  const text = inFull(results((v) => (v === two ? { changes, alike: false } : undefined)))
  expect(text).toBe([`${called(two)}: Chrome, Safari’s engine`, '  fault: cut | h2 | Loop', '  another size: h2 | Loop', '  moved: 2', '  the pictures differ', ''].join('\n'))
})
