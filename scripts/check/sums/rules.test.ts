import { expect, it } from 'vitest'
import { additions, addresses, goneAgain, keys, names, newFiles, pictures, type Changed } from './rules.ts'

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

it('counts an address as new only if the old version of the app didn’t have it', () => {
  const link = "'https://nowhere.com/x'", moved = [now('src/b.ts', link), now('src/a.ts', '', link)]
  expect(addresses(moved, '', '')).toEqual([])
  // Split off: the file it came from hasn't changed
  expect(addresses([now('src/b.ts', link)], '', '', [link])).toEqual([])
  expect(addresses([now('src/b.ts', link)], '', '', ['https://elsewhere.com'])).toHaveLength(1)
  // Neither a test nor a document is the app
  expect(addresses([now('src/b.ts', link), now('src/a.test.ts', '', link), now('docs/a.md', '', link)], '', '')).toHaveLength(1)
})

it.each([
  '// From https://nowhere.com',
  '  const LEAF = 4 // https://nowhere.com',
  '/* https://nowhere.com */',
  '/**\n * Measured by https://nowhere.com\n */',
  'a()\n  /* one\n https://nowhere.com */ b()',
])('leaves out an address in a comment: %j', (text) => expect(addresses([now('src/a.ts', text)], '', '')).toEqual([]))

it.each([
  "const u = 'https://nowhere.com'",
  '<a href="https://nowhere.com">',
  "go('/assets/*', 'https://nowhere.com') /* */",
  '/* a */ fetch(`https://nowhere.com`) /* b */',
  "// about /*\nfetch('https://nowhere.com') /* */",
])('counts an address outside one: %j', (text) => expect(addresses([now('src/a.ts', text)], '', '')).toHaveLength(1))

// An address that was only a source in a comment before is new to the app once it is loaded
it('doesn’t count the old version’s comments as having an address', () => {
  expect(addresses([now('src/a.ts', "'https://nowhere.com'", '// https://nowhere.com')], '', '')).toHaveLength(1)
})

const patch = `\x01abc1234

diff --git a/src/a b.ts b/src/a b.ts
--- /dev/null
+++ b/src/a b.ts\t
@@ -0,0 +1,2 @@
+one ${shape}
+++ two
diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -1 +1 @@
-${shape}
+three
\x01def5678

diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -3,0 +4 @@
+four
`

it('reads what each commit added to each file', () => {
  expect(additions(patch)).toEqual([
    { commit: 'abc1234', path: 'src/a b.ts', lines: [`one ${shape}`, '++ two'] },
    { commit: 'abc1234', path: 'b.ts', lines: ['three'] },
    { commit: 'def5678', path: 'b.ts', lines: ['four'] },
  ])
  expect(newFiles('\x01abc1234\0\ndocs/a.jpg\0b c.ts\0\x01def5678\0\x010a0a0a0\0\nd.png\0')).toEqual([
    { commit: 'abc1234', path: 'docs/a.jpg' },
    { commit: 'abc1234', path: 'b c.ts' },
    { commit: '0a0a0a0', path: 'd.png' },
  ])
})

it('finds a key or a photo that came and went, once, without repeating the key', () => {
  const added = [{ commit: 'abc1234', path: 'src/a.ts', lines: [`x ${shape}`] }, { commit: 'def5678', path: 'src/a.ts', lines: [shape] }]
  const files = [{ commit: 'abc1234', path: 'docs/me.jpg' }, { commit: 'def5678', path: 'docs/me.jpg' }, { commit: 'abc1234', path: 'a.png' }]
  expect(goneAgain(added, files, [now('src/a.ts', 'clean', '')], { has: () => false, read: () => '' }).map((f) => [f.verdict, f.says])).toEqual([
    ['fault', 'A key was in src/a.ts in commit abc1234 and has gone since, but a push would still send it.'],
    ['fault', 'A photo, docs/me.jpg, was added in commit abc1234 and has gone since, but a push would still send it.'],
  ])
})

it('leaves what is still there to be reported as it is now', () => {
  const added = [{ commit: 'abc1234', path: 'old.ts', lines: [shape] }]
  // Moved since, so it is still there under another name
  expect(goneAgain(added, [{ commit: 'abc1234', path: 'me.jpg' }], [now('new.ts', shape)], { has: () => true, read: () => '' })).toEqual([])
  // Taken out and put back, so the file ends as it began and isn't among the changed ones
  expect(goneAgain(added, [], [], { has: () => true, read: () => shape })).toEqual([])
})

it('stops photos, and shows pictures that are new or changed', () => {
  expect(pictures(['public/apple-touch-icon.png'])[0].says).toBe('public/apple-touch-icon.png is a new or changed picture. Look that it isn’t a photo of anyone.')
})

const app = ['src/engine/meter.ts', 'src/ui/Dial.tsx', 'scripts/check/faults.ts', '.claude/launch.json']
const inCode = 'const origin = main // and lib, ignored: .claude/worktrees reopened scratch<T>'
const told = (text: string) => names({ path: 'a.md', text }, app, inCode, ['dev']).map((f) => f.says.replace('a.md names ', '').replace(', which isn’t in the app.', ''))

it.each([
  'f/1.4', 'and/or', 'origin/main', 'src/engine/meter.ts:12', 'meter.ts:18-20', '**/*.ts', 'src/**/*.ts', 'src/engine/*', '<name>.ts', 'src/{engine,ui}/meter.ts', '.claude/<kind>.json',
  '.claude/worktrees', 'scratch<T>', './src/engine', '/src/ui/',
])('doesn’t call %s gone', (name) => expect(told(`\`${name}\``)).toEqual([]))

it.each(['engine/metre', 'src/gone', 'lib/thing', 'gone.ts:3', '*.swift', 'src/<name>/meter.py', 'reopen'])('calls %s gone', (name) => expect(told(`\`${name}\``)).toEqual([name]))

it('reads fenced blocks and spans that run over a line, as commands', () => {
  const text = [
    'Run `npm run\ngone` or `node\n> scripts/check/gone.ts x`, and `npm run dev`.',
    '```sh',
    'npm run lost -- rules',
    'node scripts/check/faults.ts bright && cat "src/engine/lost.ts:4", or (src/ui/Dial.tsx).',
    "import { x } from './lost.ts'",
    'const goneToo = gone.ts + other/lost.ts',
    'src/lost.ts',
    '```',
    '  ~~~~',
    '  npm run astray',
    '  ~~~~',
    'Then `src/astray.ts`.',
  ].join('\n')
  expect(told(text)).toEqual(['npm run gone', 'scripts/check/gone.ts', 'npm run lost', 'src/engine/lost.ts', 'src/lost.ts', 'npm run astray', 'src/astray.ts'])
})

it('doesn’t let a stray backtick run past the end of its paragraph', () => {
  expect(told('The ` key.\n\nSee `src/gone.ts`.')).toEqual(['src/gone.ts'])
  expect(told('``a ` b`` then `src/gone.ts`')).toEqual(['src/gone.ts'])
})

it('reads a fence that is never closed to the end', () => expect(told('```\nnpm run lost')).toEqual(['npm run lost']))
