import { expect, it } from 'vitest'
import { addresses, keys, names, pictures, type Changed } from './rules.ts'

const now = (path: string, after: string, before = ''): Changed => ({ path, before, after }), shape = 'AIza' + 'x'.repeat(35)

it('finds a key without repeating it', () => {
  const [found] = keys([now('src/a.ts', `ok\n// ${shape}`)])
  expect(found).toMatchObject({ check: 'rules', verdict: 'fault', says: 'Something shaped like a Google key is in src/a.ts, line 2.' })
  expect(keys([now('src/a.ts', shape.slice(0, 38))])).toEqual([])
})

it('looks for keys in every file, and names no line in one that isn’t text', () => {
  expect(keys([now('README.md', shape), now('a.bin', `\0\n${shape}`), now('gone.ts', '', shape)]).map((f) => f.says)).toEqual([
    'Something shaped like a Google key is in README.md, line 1.',
    'Something shaped like a Google key is in a.bin.',
  ])
})

it('stops photos, and shows other new pictures', () => {
  expect(pictures(['docs/IMG_1.HEIC', 'x/a.cr3', 'y/b.jpg']).map((f) => f.verdict)).toEqual(['fault', 'fault', 'fault'])
  expect(pictures(['public/icon.png', 'src/a.ts']).map((f) => f.verdict)).toEqual(['look'])
})

it('wants every outside address in the README', () => {
  const ask = (host: string) => addresses([now('src/a.ts', `fetch('https://${host}/x')`)], 'https://in.both', 'in.both only.readme').map((f) => f.verdict)
  expect([ask('in.both'), ask('only.readme'), ask('nowhere.com'), ask('www.w3.org')]).toEqual([[], ['look'], ['fault'], []])
  expect(addresses([now('src/a.test.ts', 'https://nowhere.com')], '', '')).toEqual([])
})

// The README’s table names each service rather than its address
it('only asks to see an address that the site allows and the README doesn’t spell out', () => {
  expect(addresses([now('src/a.ts', 'https://only.allowed/x')], 'connect-src https://only.allowed;', '').map((f) => f.verdict)).toEqual(['look'])
})

it('doesn’t take part of a listed address for the whole of it', () => {
  expect(addresses([now('src/a.ts', 'https://example.com')], 'https://tiles.example.com', 'tiles.example.com example.com.evil.net').map((f) => f.verdict)).toEqual(['fault'])
})

it('counts an address once for a file, and only if the file didn’t have it', () => {
  const twice = 'https://nowhere.com/a https://nowhere.com/b'
  expect(addresses([now('src/a.ts', twice)], '', '')).toHaveLength(1)
  expect(addresses([now('src/a.ts', twice, 'https://nowhere.com'), now('src/b.ts', '', twice)], '', '')).toEqual([])
  expect(addresses([now('docs/a.md', twice), now('scripts/check/a.ts', twice)], '', '')).toEqual([])
  expect(addresses([now('api/a.ts', twice), now('public/a.js', twice), now('index.html', twice), now('scripts/offline.ts', twice)], '', '')).toHaveLength(4)
})

it('finds a name that has gone from the app', () => {
  const text = 'See `src/engine/meter.ts`, `meter.ts`, `readSet().boards`, `npm run dev`, `npm ci`, `/api/sync`, `~/Library/x`, `gone.ts`, `goneToo` and `npm run gone`.'
  const found = names({ path: 'CLAUDE.md', text }, ['src/engine/meter.ts', 'api/sync.ts'], 'function readSet() { return { boards } }', ['dev'])
  expect(found.map((f) => f.says)).toEqual(['CLAUDE.md names gone.ts, which isn’t in the app.', 'CLAUDE.md names goneToo, which isn’t in the app.', 'CLAUDE.md names npm run gone, which isn’t in the app.'])
})

it('goes by whole names and whole folders', () => {
  const gone = (name: string) => names({ path: 'a.md', text: `\`${name}\` and \`${name}\`` }, ['src/engine/emitter.ts'], 'reopened process env', []).length
  expect(['src/engine', 'engine/', 'emitter', 'process.env'].map(gone)).toEqual([0, 0, 0, 0])
  expect(['meter.ts', 'reopen', 'src/gone', 'emitter.js'].map(gone)).toEqual([1, 1, 1, 1])
})

it('never repeats a key that a guide names', () => {
  const [found] = names({ path: 'a.md', text: `\`${shape}\`` }, [], '', [])
  expect(found.says).not.toContain(shape)
})
