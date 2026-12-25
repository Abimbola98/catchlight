import { describe, expect, it } from 'vitest'
import { type Result, type View, called } from './layout.ts'
import type { Engine } from './report.ts'
import { inFull, tell } from './tell.ts'

const nothing = { wrong: [], gone: [], added: [], reworded: [], resized: [], shifted: 0 }

const VIEWS: View[] = (['phone', 'tablet', 'desktop'] as const).flatMap((width) => [
  { of: 'set', name: 'Set', width, with: 'as it first opens' },
  { of: 'set', name: 'Set', width, with: 'with two people' },
  { of: 'card', name: 'The shot card', width, with: 'with two people' },
])
const [first, two, card] = VIEWS
/** What came of every view in both browsers: all is well, but for what `odd` says of one. */
const results = (odd: (view: View, engine: Engine) => Partial<Result> | undefined, engines: Engine[] = ['chrome', 'safari']): Result[] =>
  VIEWS.flatMap((view) => engines.map((engine) => ({ view, engine, changes: nothing, alike: true, ...odd(view, engine) })))
const said = (all: Result[]) => tell(all, VIEWS).map(({ verdict, says }) => `${verdict}: ${says}`)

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
