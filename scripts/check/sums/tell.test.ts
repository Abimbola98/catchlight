import { describe, expect, it } from 'vitest'
import { type Miss, type Result, type View, WIDTHS, called } from './layout.ts'
import type { Engine } from './report.ts'
import { inFull, tell } from './tell.ts'

const nothing = { wrong: [], gone: [], added: [], reworded: [], resized: [], shifted: 0 }

const VIEWS: View[] = WIDTHS.flatMap((width) => [
  { of: 'set', name: 'Set', width, with: 'as it first opens' },
  { of: 'set', name: 'Set', width, with: 'with two people' },
  { of: 'card', name: 'The shot card', width, with: 'with two people' },
])
const [first, two, card] = VIEWS
/** What came of every view in both browsers: all is well, but for what `odd` says of one. */
const results = (odd: (view: View, engine: Engine) => Partial<Result> | undefined, engines: Engine[] = ['chrome', 'safari']): Result[] =>
  VIEWS.flatMap((view) => engines.map((engine) => ({ view, engine, changes: nothing, alike: true, ...odd(view, engine) })))
const said = (all: Result[]) => tell(all, VIEWS).map(({ verdict, says }) => `${verdict}: ${says}`)
const missed = (kind: Miss['kind'], words = '', by?: Miss['by'], verdict: Miss['verdict'] = 'not checked'): Pick<Result, 'miss'> => ({ miss: { verdict, kind, words, by } })

describe('tell', () => {
  const off = (words: string, row = 'li') => `off the window | ${row}>button.gear-row>span.gear-read | ${words}`
  const passed = (all: string[]) => all.find((says) => says.startsWith('passed'))

  it('says a fault once, where it was seen first', () => {
    const all = said(results((view) => (view.of === 'set' && view.width === 'phone' ? { changes: { ...nothing, wrong: [off('1/4 +0.3', 'li.on'), off('1/1')] } } : undefined)))
    expect(all.filter((says) => says.startsWith('fault'))).toEqual(['fault: The reading in the gear list runs off the window in Set at phone width, as it first opens: “1/4 +0.3”, and 1 more like it. The same in 1 more view'])
  })

  it('only points to a mark that the view cuts off, apart from the faults', () => {
    const wrong = ['cut | div.city>div.city-marks>span.hour | 10:00', 'cut | div.city>div.city-tools>button.btn | Look round']
    const changes = { ...nothing, wrong, resized: ['div.city>div.city-marks>span.hour | 10:00'] }
    const all = results((v) => (v === two ? { changes } : undefined))
    expect(said(all).slice(0, 2)).toEqual([
      'look: A mark in the 3D place is cut off in Set at phone width, with two people: “10:00”. It stands where the view puts it, so it may only have moved',
      'fault: A button in the 3D place is cut off in Set at phone width, with two people: “Look round”',
    ])
    expect(tell(all, VIEWS)[0]).toMatchObject({ view: two, engine: 'chrome' })
    expect(inFull(all)).toContain('  to look at: cut | div.city>div.city-marks>span.hour | 10:00\n  fault: cut | div.city>div.city-tools>button.btn | Look round\n')
  })

  it('has words for the marks on the map', () => {
    const changes = { ...nothing, wrong: ['cut | svg>g>text.event-time | 18:42', 'cut | div.pinpoint>svg>text.dial-point | N'] }
    expect(said(results((v) => (v === two ? { changes } : undefined))).slice(0, 2)).toEqual([
      expect.stringMatching(/^look: A time on the map is cut off/),
      expect.stringMatching(/^look: A compass letter on the map is cut off/),
    ])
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
    const wrong = { ...nothing, wrong: [off('1/1')] }
    const all = said(results((v, engine) => (v === first ? (engine === 'chrome' ? { changes: wrong } : missed('restless', 'it was still changing', 'after')) : undefined)))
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
    expect(all[0]).toMatch(/^fault: A setting lies over other words in .+: “Height” over “f\/8”, and 1 more like it$/)
  })

  it('says once that words are out of reach, wherever they stand', () => {
    const wrong = [off('1/1').replace('off the window', 'out of reach'), 'out of reach | p.hint | Drag the light', 'out of reach | p.hint | Drag the light']
    expect(said(results((v) => (v.of === 'set' ? { changes: { ...nothing, wrong } } : undefined)))[0]).toBe('fault: Some words are out of reach in Set at phone width, as it first opens, as nothing scrolls to them: “1/1”, and 1 more like it. The same in 5 more views')
  })

  it('only points to what is wrong where there was nothing to compare', () => {
    const wrong = { changes: { ...nothing, wrong: [off('1/1')] } }
    for (const miss of [missed('new'), missed('old', 'The app has stopped'), missed('restless', 'it was still changing', 'before')]) {
      const all = said(results((v) => (v === two ? { ...wrong, ...miss } : undefined)))
      expect(all.slice(0, 2)).toEqual(['look: The reading in the gear list runs off the window in Set at phone width, with two people: “1/1”. There was nothing to compare that with', expect.stringMatching(/^not checked: /)])
    }
    // Where it is a fault in another view, that has said it, and it counts there
    const both = said(results((v) => (v === first ? wrong : v === two ? { ...wrong, ...missed('new') } : undefined)))
    expect(both.filter((says) => says.includes('runs off'))).toEqual(['fault: The reading in the gear list runs off the window in Set at phone width, as it first opens: “1/1”. The same in 1 more view'])
  })

  it('says a change once, and counts the views that have nothing new', () => {
    const changes = { ...nothing, gone: ['div.top-end>button | Undo', 'div.top-end>button.icon>svg | '], reworded: ['Add light → Add a light'], shifted: 3 }
    const all = said(results((view) => (view.of === 'set' ? { changes: view === two ? { ...changes, added: ['div.top-end>button | Reset'] } : changes, alike: false } : undefined)))
    expect(all).toEqual([
      'look: Set at phone width, as it first opens, has changed. Gone: “Undo”, an icon or a drawing in the top bar. Other words: “Add light” is now “Add a light”. Moved: 3 parts. The same in 5 more views',
      'look: Set at phone width, with two people, has changed. New: “Reset”. Moved: 3 parts',
      expect.stringMatching(/^passed: The shot card at phone, tablet and desktop width/),
    ])
  })

  it('says how many parts moved in all the views it speaks for', () => {
    const moved = (n: (view: View) => number) => said(results((view) => (view.of === 'set' ? { changes: { ...nothing, reworded: ['Set → Studio'], shifted: n(view) } } : undefined)))[0]
    expect(moved((view) => (view === first ? 5 : view === two ? 18 : 9))).toContain('Moved: 5 to 18 parts. The same in 5 more views')
    expect(moved((view) => (view === two ? 18 : 0))).toContain('Moved: up to 18 parts')
    expect(moved(() => 0)).not.toContain('Moved')
  })

  it('tells of a drawing that is another, whatever else has changed in that view', () => {
    const changes = { ...nothing, reworded: ['Set → Studio'] }, plan = ['div.stage-view>div.plan>canvas', 'div.stage-view>div.plan>svg'], picture = ['dialog.card>div.card-sheet>img']
    const all = tell(results((view) => ({ changes, alike: false, drawn: view.of === 'card' ? picture : view === first ? [] : plan })), VIEWS)
    expect(all.map(({ says, view }) => [says, view])).toEqual([
      ['Set at phone width, as it first opens, has changed. Other words: “Set” is now “Studio”. The same in 8 more views', first],
      ['Set at phone width, with two people, has changed. Drawn differently: the plan. The same in 4 more views', two],
      ['The shot card at phone width, with two people, has changed. Drawn differently: the picture on the card. The same in 2 more views', card],
    ])
    // As a size is, also where a fault is told of the same view
    expect(said(results((v) => (v === first ? { changes: { ...nothing, wrong: [off('1/1')] }, alike: false, drawn: plan } : undefined))).slice(0, 2)).toEqual([expect.stringMatching(/^fault/), 'look: Set at phone width, as it first opens, has changed. Drawn differently: the plan'])
  })

  it('says what a part without words is, and where, and never with a tag', () => {
    const parts = ['header.insp-head>button.toggle>i', 'ul.gear-list>li>button.icon', 'li>button.gear-row>i.swatch', 'div.stage-view>div.city>canvas', 'div>span', 'form.custom>label>input', 'div.ring>div.ring-band>svg']
    const all = said(results((v) => (v === first ? { changes: { ...nothing, gone: parts.map((path) => `${path} | `) } } : undefined)))[0]
    expect(all).toBe('look: Set at phone width, as it first opens, has changed. Gone: a mark by a switch, a button in the gear list, a patch of colour in the gear list, the 3D place, something without words, a box or a slider in the form for a light, an icon or a drawing on a dial')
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
    expect(fault).toMatch(/^fault: Something in the list of reflectors and flags is cut off .+: “Part 1”$/)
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
    expect(passed(said(results(() => undefined)))).toContain('Lengths were in metres, and there was no forecast and nothing that a place search had found')
    const still = missed('restless', 'it was still changing')
    const all = said(results((v, engine) => (v === two && engine === 'chrome' ? still : undefined)))
    expect(all[0]).toBe('not checked: In Chrome only: Set at phone width, with two people, never came to rest, so it wasn’t looked at: it was still changing')
    expect(passed(all)).toContain('Set as it opens in 1 of 2 views at phone width and all at tablet and desktop width')
    expect(tell(results((v) => (v === first ? { alike: false } : undefined)), VIEWS).at(-1)!.fine).toEqual(VIEWS.slice(1))
    // The pages say “No picture preview” where it goes
    expect(passed(all)).toMatch(/\. The photo is left out here, and has a check of its own$/)
    // What nobody answered for isn't claimed either
    expect(passed(said(results(() => undefined).filter(({ view }) => view !== card)))).toContain('the shot card at tablet and desktop width')
    for (const odd of [still, { unread: 'odd.png' }, { again: { after: 'The app has stopped' } }]) expect(said(results(() => odd)).some((says) => says.startsWith('passed'))).toBe(false)
  })

  it('says once why views weren’t tried, whichever screens they are', () => {
    const all = said(results((v) => (v === first ? missed('shut', 'no answer in 30 s', undefined, 'fault') : missed('untried', '', 'after'))))
    expect(all).toEqual([
      'fault: Set at phone width, as it first opens, doesn’t open any more: no answer in 30 s',
      'not checked: Set at phone width, with two people, wasn’t tried, as one before it couldn’t be looked at in the new version. The same in 7 more views',
    ])
  })

  it('names the version, where only one is the reason', () => {
    const says = (...how: Parameters<typeof missed>) => said(results((v) => (v === two ? missed(...how) : undefined)))[0].replace('Set at phone width, with two people, ', '')
    expect(says('endless', 'it still said “Checking the trees…”', undefined, 'fault')).toBe('fault: never finishes any more: it still said “Checking the trees…”')
    expect(says('restless', 'it was still changing', 'before')).toBe('not checked: never came to rest in the old version, so it wasn’t looked at: it was still changing')
    expect(says('restless', 'it was still changing')).toBe('not checked: never came to rest, so it wasn’t looked at: it was still changing')
    expect(says('busy', 'its letters were still on their way', 'after')).toBe('not checked: hadn’t finished in the new version when time was up, so it wasn’t looked at: its letters were still on their way')
    expect(says('unsteady', 'the person never came', 'after')).toBe('not checked: couldn’t be looked at in the same way twice in the new version: the person never came')
    // Not one finding, as they have two causes
    const all = said(results((v) => (v === first ? missed('untried', '', 'before') : v === two ? missed('untried', '', 'after') : undefined)))
    expect(all.filter((one) => one.startsWith('not checked'))).toHaveLength(2)
  })

  it('names each thing that has gone or is new', () => {
    const views: View[] = ['“A”', '“Flag”'].flatMap((name) => WIDTHS.map((width) => ({ of: 'settings' as const, name, width, with: 'with two people' })))
    for (const kind of ['gone', 'new', 'shut new'] as const) {
      const all = tell(views.map((view) => ({ view, engine: 'chrome', changes: nothing, alike: true, ...missed(kind) })), views)
      expect(all.map(({ says }) => says)).toEqual([expect.stringMatching(/^“A” at phone width, .+\. The same in 2 more views$/), expect.stringMatching(/^“Flag” at phone width, .+\. The same in 2 more views$/)])
    }
  })

  it('says once that the gear list couldn’t be gone through, and in which version', () => {
    const all = said(results((v) => (v.of === 'set' ? missed('lost', '', 'after') : undefined)))
    expect(all[0]).toBe('not checked: Set at phone width, as it first opens, couldn’t be opened. The gear list can’t be gone through in the new version, as the name that its parts are found by has gone, though their words are still there. The same in 5 more views')
    expect(said(results(() => missed('lost')))[0]).toContain('couldn’t be found')
  })

  it('takes an address with spaces in it for the one service', () => {
    const fonts = 'https://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf https://tiles.openfreemap.org/fonts/Noto Sans Italic/0-255.pbf'
    expect(said(results((v) => (v === first ? missed('map', fonts) : undefined)))[0]).toBe('not checked: Set at phone width, as it first opens, wasn’t checked, because OpenFreeMap (the map) gave no answer. Trying again may be enough')
  })

  it('doesn’t say the old version had its answers where that isn’t known', () => {
    const map = 'https://tiles.openfreemap.org/planet'
    const all = said(results((v) => (v === first ? missed('map', map, 'after') : v === two ? { miss: { ...missed('map', map, 'after').miss!, answered: true } } : undefined)))
    expect(all.slice(0, 2)).toEqual([
      'not checked: Set at phone width, as it first opens, wasn’t checked, because OpenFreeMap (the map) gave no answer in the new version. Trying again may be enough',
      expect.stringContaining('with two people, wasn’t checked, because OpenFreeMap (the map) gave no answer in the new version. The old one had its answers'),
    ])
  })

  it('says which map service gave no answer, and to which version', () => {
    const [map, hills] = ['https://tiles.openfreemap.org/planet https://tiles.openfreemap.org/planet/14', 'https://tiles.mapterhorn.com/12/1.webp https://postpass.geofabrik.de/api?data=1']
    const all = said(results((v) => (v === first ? missed('map', map) : v === two ? { miss: { ...missed('map', hills, 'after').miss!, answered: true } } : v === card ? missed('map', map, 'before') : undefined)))
    expect(all.slice(0, 3)).toEqual([
      'not checked: Set at phone width, as it first opens, wasn’t checked, because OpenFreeMap (the map) gave no answer. Trying again may be enough',
      'not checked: Set at phone width, with two people, wasn’t checked, because Mapterhorn (the hills) and Postpass (single trees) gave no answer in the new version. The old one had its answers, so this job may have changed what it asks for. If not, trying again may be enough',
      'not checked: The shot card at phone width, with two people, wasn’t checked, because OpenFreeMap (the map) gave no answer in the old version. Trying again may be enough',
    ])
  })

  it('has a look at what only the new version opened at the second try', () => {
    const again = (sides: Result['again']) => said(results((v) => (v.of === 'set' ? { again: sides } : undefined)))
    expect(again({ after: 'The app has stopped' })).toEqual([
      'look: Set at phone width, as it first opens, opened only at the second try. At first: The app has stopped. The same in 5 more views',
      expect.stringMatching(/^passed: The shot card/),
    ])
    for (const sides of [{ before: 'The app has stopped' }, { before: 'The app has stopped', after: 'The app has stopped' }]) expect(again(sides)).toEqual([expect.stringMatching(/^passed: Set as it opens and/)])
    // What didn't open then either is told already
    expect(said(results((v) => (v === first ? { again: { after: 'no answer in 30 s' }, ...missed('shut', 'The app has stopped', undefined, 'fault') } : undefined))).map((says) => says.split(':')[0])).toEqual(['fault', 'passed'])
    expect(said(results((v) => (v === first ? { again: { after: 'no answer in 30 s' }, ...missed('restless', 'it was still changing', 'after') } : undefined))).map((says) => says.split(':')[0])).toEqual(['not checked', 'look', 'passed'])
  })

  it('ends in the app’s own words without a second full stop', () => {
    const shut = missed('shut', 'The map could not load.', undefined, 'fault')
    expect(said(results((v) => (v.of === 'card' ? shut : undefined)))[0]).toBe('fault: The shot card at phone width, with two people, doesn’t open any more: The map could not load. The same in 2 more views')
    expect(said(results((v) => (v === card ? shut : undefined)))[0]).toMatch(/could not load$/)
  })

  it('says what wasn’t compared where a picture shows too little, or can’t be read', () => {
    const all = (odd: Partial<Result>) => said(results((v) => (v === card ? { ...odd, changes: { ...nothing, wrong: [off('1/1')] } } : undefined)))
    expect(all({ outgrown: true })[1]).toBe('not checked: The shot card at phone width, with two people, is taller than its picture, so how its end looks wasn’t compared. Its words were, and where everything stands')
    expect(all({ unread: 'odd.png isn’t a kind of picture this can read' })[1]).toBe('not checked: The shot card at phone width, with two people, has a picture that couldn’t be read, so how it looks wasn’t compared. Its words were, and where everything stands')
    // What its words had to say stands
    for (const odd of [{ outgrown: true }, { unread: '' }]) expect([all(odd)[0], all(odd).at(-1)]).toEqual([expect.stringMatching(/^fault: The reading/), expect.stringContaining('the shot card at tablet and desktop width')])
  })
})

it('writes everything down in full, for whoever mends it', () => {
  const changes = { ...nothing, wrong: ['cut | h2 | Loop'], resized: ['h2 | Loop'], shifted: 2 }
  const text = inFull(results((v) => (v === two ? { changes, alike: false, drawn: ['div.plan>svg'], again: { before: 'The app has stopped' } } : undefined)))
  expect(text).toBe([`${called(two)}: Chrome, Safari’s engine`, '  fault: cut | h2 | Loop', '  another size: h2 | Loop', '  drawn differently: div.plan>svg', '  moved: 2', '  the pictures differ', '  at the first try in the old version: The app has stopped', ''].join('\n'))
  // Whole addresses, and what is wrong where nothing could be compared
  const map: Pick<Result, 'miss'> = { miss: { ...missed('map', 'https://tiles.openfreemap.org/planet https://tiles.openfreemap.org/14', 'after').miss!, answered: true } }
  expect(inFull(results((v) => (v === two ? map : undefined), ['chrome']))).toContain('gave no answer in the new version. The old one had its answers, so this job may have changed what it asks for. If not, trying again may be enough: https://tiles.openfreemap.org/planet https://tiles.openfreemap.org/14\n')
  expect(inFull(results((v) => (v === two ? { changes, unread: 'odd.png isn’t a picture', ...missed('new') } : undefined), ['chrome']))).toMatch(/not checked: is new, .+\n {2}wrong, with nothing to compare: cut \| h2 \| Loop\n(.+\n)* {2}has a picture that couldn’t be read, .+: odd\.png isn’t a picture\n/)
})
