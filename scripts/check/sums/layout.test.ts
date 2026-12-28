import { describe, expect, it } from 'vitest'
import { type Got, type Part, type Picture, type Seen, type View, apart, compare, differs, drawings, inTurn, judge, pairUp, placed, redrawn } from './layout.ts'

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

  const cut = (path: string, words: string) => `cut | ${path} | ${words}`
  const over = (paths: string, a: string, b: string) => `over each other | ${paths} | “${a}” over “${b}”`
  const left = (before: string[], after: string[], ...parts: [Part[], Part[]] | []) => compare(seen(parts[0] ?? [], before), seen(parts[1] ?? [], after)).wrong

  it('knows an old fault by its words, whatever the tags around them', () => {
    expect(left([cut('div>p', '18:00')], [cut('section.day>p.hour', '18:00')])).toEqual([])
    expect(left([over('b / i', 'S', 'f/8')], [over('u / b', 'f/8', 'S')])).toEqual([])
    // Whole words only, and nothing that is wrong in another way
    expect(left([over('b / i', '12 m', 'f/8')], [over('b / i', '2 m', 'f/8')])).toHaveLength(1)
    expect(left([cut('p', 'S')], ['off the window | p | S'])).toHaveLength(1)
    const [was, is] = ['2 m', '3 m'].map((words) => [part(words, 0, { path: 'p' })])
    expect(left([cut('p', '12 m')], [cut('p', '13 m')], was, is)).toHaveLength(1)
  })

  it('lets one old fault excuse one new one', () => {
    const all = ['li.a>p', 'li.b>p', 'li.c>p'].map((path) => cut(path, '2 m'))
    expect(left([all[1]], all)).toEqual([all[0], all[2]])
    // The same with labels that have another reading now
    const [was, is] = [['1/1', '1/1'], ['1/2', '1/4']].map((all) => all.map((words) => part(words, 0, { path: 'p' })))
    expect(left([cut('p', '1/1')], [cut('p', '1/2'), cut('p', '1/4')], was, is)).toEqual([cut('p', '1/4')])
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

describe('the big drawings', () => {
  const canvas = (box: Part['box'], path = 'div.stage-view>div.plan>canvas'): Part => ({ path, box, words: '' })
  const plan = canvas([0, 40, 120, 110]), city = canvas([0, 200, 300, 150], 'div.stage-view>div.city>canvas')

  it('are those that both versions have in the same size', () => {
    const icon = canvas([5, 5, 99, 120], 'button>svg'), button = part('Plan', 0, { box: [0, 0, 300, 300] })
    const wider = { ...city, box: [0, 200, 302, 150] satisfies Part['box'] }
    expect(drawings(seen([button, icon, plan, city]), seen([button, icon, { ...plan, box: [0, 59.2, 120.4, 110] }, wider]))).toEqual([{ path: plan.path, was: plan.box, is: [0, 59.2, 120.4, 110] }])
    expect(drawings(seen([plan]), seen([]))).toEqual([])
  })

  /** A page of 200 by 300: grey, with a white drawing of 120 by 110 at `top` that has a thin black line across it, and whatever `ink` adds to that. */
  const page = (top: number, ink: (x: number, y: number) => number | undefined = () => undefined, each = 3): Picture => {
    const at = Math.round(top), pixels = new Uint8Array(200 * 300 * each).fill(120)
    for (let y = 0; y < 110; y++) for (let x = 0; x < 120; x++) pixels.fill(ink(x, y) ?? (y === 50 ? 0 : 255), ((at + y) * 200 + x) * each, ((at + y) * 200 + x) * each + 3)
    return { w: 200, h: 300, each, pixels }
  }
  const moved = (to: number, ink?: (x: number, y: number) => number | undefined, each?: number) => redrawn(page(40, undefined, each), page(to, ink, each), { path: '', was: [0, 40, 120, 110], is: [0, to, 120, 110] })

  it('are set against each other by themselves, wherever they stand', () => {
    expect([moved(40), moved(59), moved(40, () => 0), moved(59, () => 0), moved(40, () => 0, 4)]).toEqual([false, false, true, true, true])
    // What is beside them is no part of them
    const other = page(40)
    other.pixels.fill(0, 0, 200 * 40 * 3)
    expect(redrawn(page(40), other, { path: '', was: [0, 40, 120, 110], is: [0, 40, 120, 110] })).toBe(false)
    // To the pixel, as anything else is
    expect([10, 11].map((n) => moved(59, (x, y) => (y === 9 && x < n ? 200 : undefined)))).toEqual([false, true])
  })

  it('are no others for standing part of a pixel lower', () => {
    // A line then comes out between two rows, and paler
    const paler = (_x: number, y: number) => (y === 50 || y === 51 ? 128 : undefined)
    expect([moved(59.4, paler), moved(59, paler)]).toEqual([false, true])
    expect(moved(59.4, () => 0)).toBe(true)
    // A shape that has gone, of one in a hundred pixels
    expect(moved(59.4, (x, y) => (x < 12 && y < 13 ? 0 : undefined))).toBe(true)
  })

  it('are others where lines have gone, though only one way shows it', () => {
    // Lines of the old drawing that the new one hasn't got: of the drawing's 13,200 pixels, each column of 110 is 1 in 120
    const lost = (pixels: number) => redrawn(page(40, (x, y) => (x % 40 === 20 && y < pixels / 2 && x < 80 ? 0 : undefined)), page(59.4), { path: '', was: [0, 40, 120, 110], is: [0, 59.4, 120, 110] })
    // The drawing's own line is in both
    expect([lost(40), lost(88), lost(220)]).toEqual([false, false, true])
    // The same the other way round: lines that are new
    expect(moved(59.4, (x, y) => (x % 40 === 20 && x < 80 ? 0 : y === 50 ? 0 : undefined))).toBe(true)
  })

  it('are compared as far as both pictures show them', () => {
    const low = { path: '', was: [0, 40, 120, 110] satisfies Part['box'], is: [0, 240, 120, 110] satisfies Part['box'] }
    const after = { ...page(40), pixels: new Uint8Array(200 * 300 * 3).fill(255) }
    after.pixels.fill(0, 290 * 200 * 3, 291 * 200 * 3) // its line
    expect(redrawn(page(40), after, low)).toBe(false)
    expect(redrawn(page(40), { ...after, pixels: after.pixels.map(() => 0) }, low)).toBe(true)
    expect(redrawn(page(40), after, { ...low, is: [0, 400, 120, 110] })).toBe(false)
  })
})

const shown = (parts: Part[] = [], wrong: string[] = []): Got => ({ seen: seen(parts, wrong), tall: seen(parts) })

describe('judge', () => {
  const none = (kind: Extract<Got, { kind: string }>['kind'], trouble = ''): Extract<Got, { kind: string }> => ({ trouble, kind })
  const shut = none('shut', 'The map never came'), busy = none('busy', 'it still said “Checking the trees…”'), restless = none('restless', 'it was still changing'), unsteady = none('unsteady', 'the person never came')
  const map = none('map', 'https://a.org/1'), untried = none('untried'), lost = none('lost')
  const wrong = ['cut | h3 | Haze machine']

  it('blames the new version alone for what doesn’t open', () => {
    for (const before of [shown(), restless, busy, unsteady]) expect(judge(before, shut)).toMatchObject({ miss: { verdict: 'fault', kind: 'shut', words: 'The map never came' } })
    expect(judge(shut, shown())).toMatchObject({ miss: { verdict: 'not checked', kind: 'old' } })
    // Nothing to compare, or nobody knows
    expect(judge(shut, shut).miss).toEqual({ verdict: 'not checked', kind: 'shut both', words: 'The map never came' })
    for (const before of [untried, lost]) expect(judge(before, shut)).toMatchObject({ miss: { verdict: 'not checked', kind: 'shut now' } })
  })

  it('tells what is gone and what is new', () => {
    expect(judge(shown(), null)).toMatchObject({ miss: { verdict: 'fault', kind: 'gone' } })
    expect(judge(null, shown())).toMatchObject({ miss: { verdict: 'not checked', kind: 'new' } })
    // It can't have been so before
    expect(judge(null, shut)).toMatchObject({ miss: { verdict: 'fault', kind: 'shut new', words: 'The map never came' } })
  })

  it('blames the new version for never finishing what the old one had finished', () => {
    expect(judge(shown(), busy).miss).toEqual({ verdict: 'fault', kind: 'endless', words: 'it still said “Checking the trees…”' })
    for (const before of [null, restless, shut, untried]) expect(judge(before, busy).miss).toMatchObject({ verdict: 'not checked', kind: 'busy', by: 'after' })
    expect(judge(busy, busy).miss).toEqual({ verdict: 'not checked', kind: 'busy', words: busy.trouble })
    // Something may move on purpose
    expect(judge(shown(), restless).miss).toMatchObject({ verdict: 'not checked', kind: 'restless' })
  })

  it('judges nothing it couldn’t look at, and says which version is the reason', () => {
    for (const got of [restless, unsteady, map, untried, lost]) {
      expect(judge(shown(), got).miss).toEqual({ verdict: 'not checked', kind: got.kind, words: got.trouble, by: 'after', ...(got === map && { answered: true }) })
      expect(judge(got, shown()).miss).toEqual({ verdict: 'not checked', kind: got.kind, words: got.trouble, by: 'before' })
      expect(judge(got, got).miss).toEqual({ verdict: 'not checked', kind: got.kind, words: got.trouble })
    }
    // What was never tried can still be one version's doing
    expect(judge({ ...untried, by: 'after' }, { ...untried, by: 'after' }).miss).toMatchObject({ kind: 'untried', by: 'after' })
    // Without the map there is no telling why it didn't open
    expect(judge(shut, map)).toMatchObject({ miss: { kind: 'map', by: 'after' } })
    expect(judge(map, none('map', 'https://a.org/1 https://b.org/2')).miss).toEqual({ verdict: 'not checked', kind: 'map', words: 'https://a.org/1 https://b.org/2' })
  })

  it('still says what the new version did where only the old one went without the map', () => {
    expect(judge(map, shut).miss).toEqual({ verdict: 'not checked', kind: 'shut now', words: shut.trouble })
    for (const got of [busy, restless, unsteady, lost]) expect(judge(map, got).miss).toEqual({ verdict: 'not checked', kind: got.kind, words: got.trouble, by: 'after' })
    for (const got of [shown(), untried, null]) expect(judge(map, got).miss).toMatchObject({ kind: 'map', by: 'before' })
  })

  it('says the old version had its answers only where it was looked at', () => {
    expect(judge(shown(), map).miss).toMatchObject({ by: 'after', answered: true })
    for (const before of [null, shut, restless, busy, untried, lost, map]) expect(judge(before, map).miss).not.toHaveProperty('answered')
  })

  it('keeps an address with spaces in it whole', () => {
    const fonts = ['https://a.org/fonts/Noto Sans Regular/0.pbf', 'https://a.org/fonts/Noto Sans Bold/0.pbf']
    expect(judge(none('map', fonts.join(' ')), none('map', fonts[0])).miss?.words).toBe(fonts.join(' '))
  })

  it('keeps what is wrong in something that has nothing to be set against', () => {
    for (const before of [null, shut, restless, busy, untried]) expect(judge(before, shown([], wrong))).toMatchObject({ changes: { wrong }, miss: { verdict: 'not checked' } })
  })

  it('looks at a taller window where nothing has changed in the usual one', () => {
    const tall = (y: number): Got => ({ seen: seen([part('Plan')]), tall: seen([part('Plan', y)]) })
    expect(judge(tall(0), tall(9))).toMatchObject({ changes: { shifted: 1 }, taller: true })
    expect(judge(shown([part('Plan')]), shown([part('Plan', 9)]))).toMatchObject({ changes: { shifted: 1 }, taller: false })
  })
})

describe('marks that a scene puts in place', () => {
  const soft = (line: string) => placed(apart(line))
  const over = (a: string, b: string) => `over each other | ${a} / ${b} | “10:00” over “N”`
  const [hour, compass, tool, credit] = ['div.city>div.city-marks>span.hour', 'div.city>div.city-marks>span.point', 'div.city-tools>div.seg>button.on', 'div.city>p.city-credit>span']
  const [time, dial, control] = ['svg>g>text.event-time', 'div.pinpoint>svg>text.dial-point', 'div.maplibregl-ctrl>div.maplibregl-ctrl-attrib-inner>a']

  it('are only to be looked at where the view’s edge cuts them, or they lie over something in it', () => {
    expect([
      `cut | ${hour} | 10:00`, `hidden altogether | ${hour} | 18:00`, `cut | ${time} | 18:42`, `cut | ${dial} | N`,
      over(hour, compass), over(hour, tool), over(credit, hour), over(dial, time), over(control, time),
    ].filter((line) => !soft(line))).toEqual([])
  })

  it('are faults in every other way, as the rest of those views and of the page are', () => {
    expect([
      // The buttons and credits by themselves, the plan's labels and words anywhere else
      `cut | ${tool} | 3D`, `cut | ${credit} | © OpenStreetMap`, `cut | ${control} | © Mapterhorn`, over(tool, credit),
      'cut | div.plan>svg>text.tag | Key', over('g.note>text', 'g.tag>text'), 'cut | li>button.gear-row>span.gear-read | 1/4',
      // Over something outside the view, or the view itself being out of the window
      over(hour, 'div.photo-bar>div.seg>button'), over(dial, hour), `off the window | ${hour} | 10:00`, `out of reach | ${hour} | 10:00`,
    ].filter(soft)).toEqual([])
  })
})
