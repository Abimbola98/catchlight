import { describe, expect, it } from 'vitest'
import type { Building } from './buildings.ts'
import { counted } from './counted.ts'
import type { Land } from './land.ts'
import type { Spot } from './spot.ts'
import type { Tree } from './trees.ts'

const thing = {} as Building
const tree = (over: Partial<Tree> = {}): Tree => ({ x: 0, y: 0, top: 10, base: 2, reach: 3, drops: true, guessed: true, ...over })
const land = (bare = true): Land => ({ rise: () => 0, bare })
/** Level but for a rise in the west. */
const ridge = (high: number) => Float32Array.from({ length: 720 }, (_, i) => (i > 530 && i < 550 ? high : 0))
const spot = (over: Partial<Spot> = {}): Spot => ({
  at: '', state: 'ready', hills: 'ready', trees: 'ready', line: null, stand: null, floor: 0,
  houses: Array(1093).fill(thing), woods: [thing], singles: [tree(), tree({ guessed: false })], land: land(), ridge: ridge(22), ...over,
})

describe('what the shade counts', () => {
  it('is everything, with the guesses owned up to', () => {
    const { line, notes } = counted(spot(), 51.5)
    expect(line).toBe('Counts buildings, hills and mapped trees. Tree heights are estimated.')
    expect(notes).toEqual([
      '1,093 buildings within 600 m, by the heights on OpenStreetMap.',
      'Hills out to 57 km. The land stands highest in the W, 22° up.',
      '2 trees within 350 m and woods within 600 m. Where the map gives no height, a tree is taken to be 10 m tall and a wood 15 m.',
      'Trees that drop their leaves count as bare from about 18 November to 21 April. Bare branches let through nearly half of the sun, and leaves almost none.',
      'Not known: trees nobody has mapped, hedges, awnings and new buildings. Check on site.',
    ])
  })
  it('claims no estimate when every tree has a height on the map', () => {
    const { line, notes } = counted(spot({ woods: [], singles: [tree({ guessed: false })] }), 51.5)
    expect(line).toBe('Counts buildings, hills and mapped trees.')
    expect(notes[2]).toBe('1 tree within 350 m.')
  })
  it('says when a level town has no trees on the map', () => {
    const { line, notes } = counted(spot({ woods: [], singles: [], ridge: ridge(0.3) }), 51.5)
    expect(line).toBe('Counts buildings and hills. No trees are mapped here.')
    expect(notes).toContain('Hills out to 57 km. The land is level here.')
    expect(notes).toContain('No trees are on the map here.')
  })
  it('says what did not load, and leaves it out of the rest', () => {
    const { line, notes } = counted(spot({ hills: 'failed', trees: 'failed', land: null, ridge: null, singles: [] }), 51.5)
    expect(line).toBe('Hills and single trees did not load, so they are not counted.')
    expect(notes).toContain('Not counted, because the data did not load: hills and single trees.')
    expect(notes.join(' ')).toContain('Woods within 600 m.')
    expect(notes.join(' ')).not.toContain('57 km')
  })
  it('names the woods as missing with the buildings, as the two load together', () => {
    const { line, notes } = counted(spot({ state: 'failed', houses: [], woods: [] }), 51.5)
    expect(line).toBe('Buildings and woods did not load, so they are not counted.')
    expect(notes).toContain('Not counted, because the data did not load: buildings and woods.')
  })
  it('names every part when nothing loads', () => {
    const { line, notes } = counted(spot({ state: 'failed', hills: 'failed', trees: 'failed', houses: [], woods: [], singles: [], land: null, ridge: null }), 51.5)
    expect(line).toBe('Buildings, hills, woods and single trees did not load, so they are not counted.')
    expect(notes).toEqual([
      'Not counted, because the data did not load: buildings, hills, woods and single trees.',
      'Not known: trees nobody has mapped, hedges, awnings and new buildings. Check on site.',
    ])
  })
  it('never says there are no trees when it could not find out', () => {
    const { line, notes } = counted(spot({ trees: 'failed', singles: [], woods: [] }), 51.5)
    expect(line).toBe('Single trees did not load, so they are not counted.')
    expect(notes.join(' ')).not.toContain('No trees are on the map')
  })
  it.each(['failed', 'loading'] as const)('never says there are no trees with the woods %s, though no single tree is mapped', (state) => {
    expect(counted(spot({ state, houses: [], woods: [], singles: [] }), 51.5).notes.join(' ')).not.toContain('No trees')
  })
  it('says what is still on its way', () => {
    expect(counted(spot({ hills: 'loading', trees: 'loading' }), 51.5).line).toBe('Adding hills and single trees…')
    expect(counted(spot({ state: 'loading', houses: [], woods: [] }), 51.5).line).toBe('Adding buildings and woods…')
  })
  it('warns that a survey from above can take a tall building for a hill', () => expect(counted(spot({ land: land(false) }), 51.5).notes[1]).toContain('tall buildings far off can pass for hills'))
  it('leaves winter out where trees keep their leaves', () => {
    expect(counted(spot({ singles: [tree({ drops: false })] }), 6.5).notes.join(' ')).not.toContain('bare')
    expect(counted(spot({ woods: [], singles: [tree({ drops: false })] }), 51.5).notes.join(' ')).not.toContain('bare')
  })
})
