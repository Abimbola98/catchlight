import { describe, expect, it } from 'vitest'
import { type Turn, beforeOpen, busiest, judgeSize, judgeTime, judgeTurns, steady } from './speed.ts'

const t = (ms: number[], ready = 300) => ({ ms, ready: ms.map(() => ready) })

describe('busiest', () => {
  it('goes by the busiest of the graphics chips', () => expect(busiest('"Device Utilization %"=3,"x"=1\n"Device Utilization %"=41')).toBe(41))
  it('says nothing where ioreg says nothing', () => expect(busiest('')).toBeNull())
})

describe('steady', () => {
  it('goes by the two quickest turns', () => {
    expect(steady([31, 25, 24.4])).toBe(true)
    expect(steady([24.4, 76.7, 80.1])).toBe(false)
  })
  it('can’t tell from one turn, or from turns that were never timed', () => {
    expect(steady([25])).toBe(false)
    expect(steady([25, NaN, 0])).toBe(false)
  })
})

describe('judgeTime', () => {
  it('asks about a photo that takes a third longer', () => {
    const f = judgeTime('chrome', t([24.4, 25.0, 31]), t([32.5, 33.1, 40]))
    expect(f).toMatchObject({ check: 'time', verdict: 'ask', says: expect.stringContaining('33% longer') })
    expect(f.says).toMatch(/In Chrome.*32\.5 ms.*was 24\.4.*more passes, or a bigger photo/)
  })
  it('asks about a tenth, and lets less through', () => {
    expect(judgeTime('chrome', t([25, 25]), t([27.5, 27.5])).verdict).toBe('ask')
    expect(judgeTime('chrome', t([25, 25]), t([27.4, 27.4])).verdict).toBe('passed')
  })
  it('lets a twentieth through', () => expect(judgeTime('chrome', t([24.4, 25.0]), t([25.6, 26.0])).verdict).toBe('passed'))
  it('says when it got quicker, rather than about as long', () =>
    expect(judgeTime('chrome', t([40, 40]), t([25, 25]))).toMatchObject({ verdict: 'passed', says: expect.stringContaining('quicker') }))
  it('says too busy, not slower', () =>
    expect(judgeTime('chrome', t([24.4, 76.7, 80.1]), t([32.5, 64.7, 78.0]))).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('too busy to tell') }))
  it('says too busy, not as quick, when only one version was unsteady', () => {
    expect(judgeTime('chrome', t([25, 25]), t([25, 60])).verdict).toBe('not checked')
    expect(judgeTime('chrome', t([25, 60]), t([25, 25], 9000)).verdict).toBe('not checked')
  })
  it('says nothing of turns that had to share the graphics chip, however well they agree', () => {
    for (const after of [25, 33, 20]) {
      expect(judgeTime('safari', t([25, 25]), t([after, after]), true)).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('too busy to tell') })
    }
  })
  it('never passes what it didn’t time', () => {
    expect(judgeTime('safari', t([25, 25]), t([]))).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('too few') })
    expect(judgeTime('safari', t([25, 25]), { ms: [25, 25], ready: [] })).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('to start') })
  })
  it('takes a start of nought as a start that was timed', () => expect(judgeTime('chrome', t([25, 25], 0), t([25, 25], 0)).verdict).toBe('passed'))
  it('asks when the photo is slow to start', () => {
    const f = judgeTime('safari', t([25, 25]), t([25, 25], 9000))
    expect(f).toMatchObject({ verdict: 'ask', says: expect.stringContaining('8.7 seconds') })
    expect(f.says).toContain('Safari’s engine')
  })
  it('lets 2 seconds more to start through', () => expect(judgeTime('safari', t([25, 25]), t([25, 25], 2300)).verdict).toBe('passed'))
})

describe('judgeTurns', () => {
  const turn = (ms: number, ready = NaN, failed = ''): Turn => ({ failed, ms, ready })
  const fine = [turn(25, 340), turn(25.5, 350), turn(26), turn(26)]
  const slow = (done: number, ms: number) => turn(ms, NaN, `only ${done} of 60 passes in 20 s`)
  const says = (after: Turn[], chip: Parameters<typeof judgeTurns>[2] = 'quiet', before = fine) => judgeTurns('chrome', [before, after], chip)

  it('passes, and hands on the quickest pass', () => {
    const { findings, ms } = says(fine)
    expect(findings).toMatchObject([{ verdict: 'passed', says: expect.stringContaining('0.3 s, was 0.3') }])
    expect(ms).toBe(25)
  })
  it('goes by the cold starts alone to say it is slower to start', () =>
    expect(says([turn(25, 6340), turn(25, 6300), turn(25), turn(25)]).findings).toMatchObject([{ verdict: 'ask', says: expect.stringContaining('6.0 seconds slower to start') }]))
  it('counts a cold start even where the drawing timed after it didn’t come out', () =>
    expect(says([turn(3000, 6340, 'only 8 of 60 passes in 20 s'), turn(25, 6300), turn(25), turn(25)]).findings).toMatchObject([
      { verdict: 'ask', says: expect.stringContaining('6.0 seconds slower to start') }, { verdict: 'not checked' },
    ]))
  it('doesn’t pass a start it has only one cold try of, or none', () => {
    for (const after of [[turn(25), turn(25)], [turn(25, 340), turn(25)]]) {
      expect(says(after).findings).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('to start wasn’t checked') }])
    }
  })
  it('puts a photo too slow to finish to the owner, going by the passes it did', () => {
    const { findings, ms } = says([slow(20, 990), slow(21, 960)])
    expect(findings).toMatchObject([{ verdict: 'ask', says: expect.stringContaining('takes at least 38 times as long') }])
    expect(ms).toBeUndefined()
  })
  const none = () => turn(NaN, NaN, 'only 0 of 3 passes in 20 s')
  it('puts a photo that never started to the owner, where the old one drew and the chip was quiet', () =>
    expect(says([none(), none()]).findings).toMatchObject([{ verdict: 'ask', says: 'In Chrome, the photo hadn’t started after 20 seconds. Before, it took 0.3.' }]))
  it('doesn’t where the chip couldn’t be watched, the old one didn’t draw, or it was tried once', () => {
    for (const found of [says([none(), none()], 'unwatched'), says([none(), none()], 'quiet', [none(), none()]), says([none()]), says([none(), turn(NaN, NaN, 'no context')])]) {
      expect(found.findings).toMatchObject([{ verdict: 'not checked' }])
    }
  })
  it('can’t tell how much slower where the old version was unsteady', () => {
    expect(says([slow(20, 990), slow(21, 960)], 'quiet', [turn(25), turn(60)]).findings[0].verdict).toBe('not checked')
  })
  it('doesn’t call a photo slower that had to share the chip', () => {
    for (const after of [fine, [slow(20, 990), slow(21, 960)], []]) {
      const found = says(after, 'shared')
      expect(found.findings).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('too busy to tell') }])
      expect(found.ms).toBeUndefined()
    }
  })
  it('judges the turns that came out, and owns up to the rest', () =>
    expect(says([turn(25, 340), turn(25, 340), turn(26), slow(30, 600)]).findings).toMatchObject([
      { verdict: 'passed' }, { verdict: 'not checked', says: expect.stringContaining('1 of 4 drawings of the new version') },
    ]))
  it('says when the chip couldn’t be watched', () =>
    expect(says(fine, 'unwatched').findings[0].says).toContain('couldn’t be watched'))
  it('says which version never drew', () =>
    expect(says(fine, 'quiet', [turn(NaN, NaN, 'no context')]).findings).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('the version this job started from didn’t draw it: no context') }]))
})

describe('judgeSize', () => {
  it('asks about a download a tenth bigger', () => {
    expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: 4.2e6, all: 5.5e6 }).verdict).toBe('ask')
    expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: 3.9e6, all: 5.2e6 }).verdict).toBe('passed')
  })
  it('asks when only what comes later grew, and gives both figures', () =>
    expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: 3.74e6, all: 5.6e6 })).toMatchObject({
      check: 'size', verdict: 'ask', says: expect.stringMatching(/3\.74 MB, was 3\.74.*5\.60 MB, was 5\.03 \(11% more\)/),
    }))
  it('never passes what it didn’t weigh', () => expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: NaN, all: 0 }).verdict).toBe('not checked'))
})

describe('beforeOpen', () => {
  const manifest = {
    'index.html': { file: 'a/index.js', isEntry: true, imports: ['_shared', '_other'], dynamicImports: ['map'], css: ['a/index.css'], assets: ['a/figure.bin'] },
    _shared: { file: 'a/shared.js', css: ['a/shared.css'], assets: ['a/font.woff2'] },
    _other: { file: 'a/other.js', imports: ['_shared', 'index.html'] },
    map: { file: 'a/map.js', imports: ['_shared'], css: ['a/map.css'] },
  }
  it('takes what the entry loads without being asked, each file once', () =>
    expect(beforeOpen(manifest).sort()).toEqual(['a/figure.bin', 'a/font.woff2', 'a/index.css', 'a/index.js', 'a/other.js', 'a/shared.css', 'a/shared.js', 'index.html']))
  it('won’t weigh a build it can’t follow', () => {
    expect(() => beforeOpen({ map: manifest.map })).toThrow()
    expect(() => beforeOpen({ 'index.html': manifest['index.html'] })).toThrow()
  })
})
