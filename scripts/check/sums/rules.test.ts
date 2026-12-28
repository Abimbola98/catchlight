import { expect, it } from 'vitest'
import { additions, addresses, blocked, commands, goneAgain, GUIDE, guides, inMessages, keys, names, newFiles, pictures, unkeyed, type Changed } from './rules.ts'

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

it('asks for something to be seen to about a link that the README names and the site doesn’t allow', () => {
  const [found] = addresses([now('src/a.ts', 'https://only.readme/x')], '', 'only.readme')
  expect(found).toMatchObject({ verdict: 'look', says: expect.stringContaining('See that it’s only a link: the site blocks loading from it.') })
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
  '<p>\n  {/* https://nowhere.com */}\n</p>',
  '<p>{/* https://nowhere.com */}</p>',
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
    ['look', expect.stringContaining('A picture, a.png, was added in commit abc1234')],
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

const app = ['src/engine/meter.ts', 'src/ui/Dial.tsx', 'scripts/check/faults.ts', '.claude/launch.json', 'package.json']
const inCode = 'const origin = main // and lib, ignored: .claude/worktrees reopened scratch<T>'
const reads = (tracked: string[], code: string) => (text: string) => names({ path: 'a.md', text }, tracked, code, ['dev']).map((f) => f.says.replace('a.md names ', '').replace(', which isn’t in the app.', ''))
const told = reads(app, inCode)

it.each([
  'f/1.4', 'and/or', 'origin/main', 'src/engine/meter.ts:12', 'meter.ts:18-20', '**/*.ts', 'src/**/*.ts', 'src/engine/*', '<name>.ts', 'src/{engine,ui}/meter.ts', '.claude/<kind>.json',
  '.claude/worktrees', 'scratch<T>', './src/engine', '/src/ui/', 'src/engine/meter.ts#L12', 'src/engine/meter.ts:12:5', 'meter.ts#L12', 'meter.ts:12:5', '../ui/Dial.tsx', '../../package.json', '$ROOT/package.json',
  'src/engine/…', 'src/ui/[name].tsx', 'src/engine/meter.ts,src/ui/Dial.tsx', '$ARGUMENTS', '~/lost/gone.ts', '$HOME/lost/gone.ts', 'https://example.com/gone.ts',
  '.blend', '.exr', '.ts', '.tsx', '.test.ts', '.mac.ts', '.CR3',
])('doesn’t call %s gone', (name) => expect(told(`\`${name}\``)).toEqual([]))

it.each(['engine/metre', 'src/gone', 'lib/thing', 'gone.ts:3', '*.swift', 'src/<name>/meter.py', 'reopen', 'gone.ts#L3', '../gone.ts', '$ROOT/gone.ts', 'httpThing', '~~lost~~', 'origin[lost]', 'lost\\.thing', '.gitignore', '.env', '.env.local'])('calls %s gone', (name) => expect(told(`\`${name}\``)).toEqual([name]))

it('reads commands and paths wherever they stand', () => {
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
    'Then `src/astray.ts`, and **src/bold.ts**: is src/asked.ts? Or [this](src/linked.ts), src/whose.ts’s.',
  ].join('\n')
  const gone = ['npm run gone', 'npm run lost', 'npm run astray', ...['astray', 'bold', 'asked', 'linked', 'whose', 'lost'].map((name) => `src/${name}.ts`), 'scripts/check/gone.ts', 'src/engine/lost.ts']
  expect(told(text).sort()).toEqual(gone.sort())
})

// A reader that has to know where things open and close goes quiet after one mark it misjudges
it.each([
  ['a fence on a list line', '1. ```sh\n   npm run gone\n   node src/gone.ts\n   ```', ['npm run gone', 'src/gone.ts']],
  ['what comes after such a fence', '1. ```sh\n   npm ci\n   ```\n\nThen use `goneThing` and `gone.ts`.', ['goneThing', 'gone.ts']],
  ['a stray backtick in the same line', 'A ` mark, then `goneThing` and `gone.ts`.', ['goneThing', 'gone.ts']],
  ['a stray backtick in the item before', '- the ` key\n- `goneThing`\n- `gone.ts`', ['goneThing', 'gone.ts']],
  ['a fence that is never closed', '```\nnpm run lost\n\nThen `gone.ts`.', ['gone.ts', 'npm run lost']],
  ['a command named without its script', 'Each `npm run` takes a while, and `npm run --silent` says less.', []],
  ['an option before a script', '`npm run --silent dev`, `npm run --silent gone` or `npm -s run lost`.', ['npm run gone', 'npm run lost']],
  ['a command broken over two quoted lines', '> Use `npm\n> run gone` now.', ['npm run gone']],
  ['marks around a script', '_npm run dev_, **npm run gone** and npm  run  "lost".', ['npm run gone', 'npm run lost']],
  ['a template string in a fenced block', '```ts\nconst at = `src/engine/${name}.ts`, to = `${folder}/x`\n```', []],
] as [string, string, string[]][])('isn’t thrown by %s', (_, text, gone) => expect(told(text)).toEqual(gone))

it('finds a key in a commit’s message, without repeating it', () => {
  const found = inMessages(`\x01abc1234\0Say how\n\n?key=${shape}\n\x01def5678\0Tidy\n`)
  expect(found.map((f) => [f.verdict, f.says])).toEqual([['fault', 'A key is in the message of commit abc1234, and a push would send it.']])
})

it('shows a picture that came and went', () => {
  const files = [{ commit: 'abc1234', path: 'docs/a.png' }, { commit: 'def5678', path: 'docs/a.png' }, { commit: 'abc1234', path: 'src/a.ts' }]
  expect(goneAgain([], files, [], { has: () => false, read: () => '' }).map((f) => [f.verdict, f.says])).toEqual([
    ['look', 'A picture, docs/a.png, was added in commit abc1234 and has gone since, but a push would still send it. Look that it isn’t a photo of anyone.'],
  ])
})

const full = ['src/engine/meter.ts', 'src/engine/gear.ts', 'src/ui/Dial.tsx', 'scripts/check/faults.ts', '.claude/skills/light/SKILL.md', 'src/ui/Dial.test.tsx.snap', 'docs/three.js-notes.md', 'docs/café+50%~open!.md']
const paths = reads(full, 'const origin = main')
const fenced = (line: string) => `\`\`\`sh\n${line}\n\`\`\``

it.each(['scripts/check/<gone>.py', 'src/nowhere/{a,b}.ts', 'src/nowhere/${x}.ts', 'src/{engine,ui}/lost.ts'])('reads %s in a command whole', (path) =>
  expect(paths(fenced(`node ${path}`))).toEqual([path]),
)

it.each(['scripts/check/<fault>.ts', 'src/engine/{gear,meter}.ts', 'src/engine/${x}.ts', 'src/{engine,ui}/meter.ts', '.claude/skills/<name>/SKILL.md'])('doesn’t call %s in a command gone', (path) =>
  expect(paths(fenced(`node ${path}`))).toEqual([]),
)

it.each([
  ['a path with a blank, in a span with a space', '`node src/nowhere/<name>.ts now`', ['src/nowhere/<name>.ts']],
  ['two paths with only a comma between them', 'src/engine/gear.ts,src/gone.ts and {src/lost.ts,src/engine/meter.ts}', ['src/gone.ts', 'src/lost.ts']],
  ['brackets around a path', 'cat <src/gone.ts >src/lost.ts', ['src/gone.ts', 'src/lost.ts']],
  ['marks at the end of a sentence', '**Then read src/gone.ts.**', ['src/gone.ts']],
  ['dashes and dots', 'src/gone.ts… and src/lost.ts—now', ['src/gone.ts', 'src/lost.ts']],
  ['a full stop with no space after it', 'Read src/gone.ts.src/lost.ts has the rest.', ['src/gone.ts', 'src/lost.ts']],
  ['a folder right before a path', 'src/ui…src/engine/gear.ts, and src/ui/**src/gone.ts**', ['src/gone.ts']],
  ['paths in brackets after a folder', 'src/{engine/gone.ts,ui/Dial.tsx}', ['engine/gone.ts']],
  ['Markdown’s own backslashes', 'src/my\\_gone.ts, src/\\*/gone.ts, src/\\<name>/gear\\.ts and and/or\\/src/gone.ts', ['src/my_gone.ts', 'src/*/gone.ts', 'src/gone.ts']],
  ['template strings in a sample of code', fenced('const at = `Shoot-${day}`, to = `out/${n}.png`, from = `src/engine/${x}.ts`'), []],
  ['a template string for a folder that has nothing like it', fenced('const at = `src/nowhere/${x}.ts`'), ['src/nowhere/${x}.ts']],
] as [string, string, string[]][])('reads %s', (_, text, gone) => expect(paths(text)).toEqual(gone))

it.each([
  'https://example.com/src/gone.ts', 'http://localhost:5173/src/gone.ts', 'https://<name>/src/gone.ts', 'https://example.com/<name>@{version}/docs/gone.md', '~/src/gone.ts', '$HOME/.claude/gone.json', '${HOME}/.claude/gone.json',
  '/Users/me/src/gone.ts', 'node_modules/three/src/gone.js', 'packages/*/src/gone.ts', 'packages/$name/src/gone.ts', 'node_modules/…/src/gone.ts', 'vendor/c++/src/gone.ts', 'my-src/gone.ts', 'mysrc/gone.ts', '.src/gone.ts', '$src/gone.ts', 'lib/gone.ts',
])('leaves %s alone, which is somewhere else', (path) => expect(paths(`Read ${path} and "${path}".`)).toEqual([]))

it('doesn’t read a folder on into the next name, past a mark that no name can hold', () => {
  const ends = [...' \n"\'‘’“”`()=[]{}<>|;,—–', '\\n', '<br>', '</b>']
  expect(ends.filter((mark) => paths(`src/ui/${mark}README.md`).length)).toEqual([])
})

// Rather than one test for each case somebody thought of: each kind of path, with everything beside it that a guide might hold
const lost = [
  'src/gone.ts', 'engine/gone.ts', 'src/ui/Gone.test.tsx', 'docs/two.js-gone.md', 'docs/gone@2x.png', 'docs/café+50%~gone!.md', 'src/<name>/gone.ts', 'src/nowhere/<file name>.ts', 'src/nowhere/{a,b}.ts', 'src/nowhere/{a.ts, b}', 'src/nowhere/x[0-9].ts',
  'src/nowhere/gone.{ts,tsx}', 'src/nowhere/gone.${x}', 'src/{engine,ui}/lost.ts', 'src/nowhere/${x}.ts', 'src/$name/gone.ts', 'src/engine/…/gone.ts', 'src/.../gone.ts', 'src/**/*.py', '.claude/skills/[name]/GONE.md',
]
const kept = [
  'src/engine/gear.ts', 'engine/gear.ts', 'src/ui/Dial.test.tsx.snap', 'docs/three.js-notes.md', 'docs/café+50%~open!.md', 'src/<name>/gear.ts', 'src/engine/<file name>.ts', 'src/engine/g[a-e]ar.ts', 'src/engine/{gear,meter}.ts', 'src/engine/{gear.ts, meter.ts}',
  'src/engine/gear.{ts,tsx}', 'src/engine/gear.${x}', 'src/{engine,ui}/meter.ts', 'src/engine/${x}.ts', 'src/$name/gear.ts', 'src/…/gear.ts', 'src/.../gear.ts', 'src/**/*.ts', '.claude/skills/[name]/SKILL.md',
]
const marks = [...Array.from({ length: 95 }, (_, n) => String.fromCharCode(32 + n)).filter((mark) => !/[A-Za-z0-9]/.test(mark)), ...'…—–“”‘’\n\t']
// `.src/`, `$src/` and `~/src/` are other folders
const fair = (before: string) => !/(^|[^.])\.$|\$_?$|~\/$/.test(before)
const pairs = marks.flatMap((one) => marks.map((two) => one + two)).filter(fair)
const before = [
  ...marks.filter(fair), '<br>', '<code>', '</b>', '<example>Read ', '<!-- ', '](', '[more](', '| ', '--at=', 'at:', 'So...', 'this--', 'Done.', '${ROOT}/', '$ROOT/', '$ROOT/../', '<root>/', '{root}/', '../../', '**/', '…/', '~~/',
  'https://example.com,', 'Use it for:\\n', 'the ` key, ', '- the ` key\n- `', '1. ```sh\n   node ', 'src/ui/<br>',
]
const after = [...marks, '</code>', '<br>more', '<!--old-->', '](x)', ':12', ':12:5', '#L12', '-based', '.Then', '’s', '__', '...', '\\nThen', '\n```', ' `key`']
// The words of the paths that have gone are in the code here, so nothing but the path can tell
const beside = reads(full, [...lost, ...before, ...after].join(' ').replace(/\W+/g, ' '))
const between = (path: string, n: number) => before.map((mark, k) => mark + path + after[(k + n) % after.length])

it('tells a path that has gone whatever stands beside it, and tells only the path', () => {
  const one = lost.flatMap((path, n) => between(path, n).map((text) => [text, path]))
  const two = pairs.map((pair) => [`${pair}src/gone.ts${pair}src/lost.ts${pair}`, 'src/gone.ts, src/lost.ts'])
  expect([...one, ...two].filter(([text, gone]) => beside(text).join(', ') !== gone)).toEqual([])
})

it('says nothing of a path that is there, whatever stands beside it', () => {
  const one = kept.flatMap(between), two = pairs.map((pair) => `${pair}src/engine/gear.ts${pair}src/ui/Dial.tsx${pair}`)
  expect([...one, ...two].filter((text) => beside(text).length)).toEqual([])
})

it.each([['…', 14], ['{}', 14], ['$a', 14], ['**/$a', 12]])('doesn’t take for ever over a row of %s', (blank, times) => {
  const path = `src/${blank.repeat(times)}/gone.ts`
  expect(beside(path)).toEqual([path])
}, 5000)

// Its own policy is what the live site sends, and a browser goes by nothing else
const allowing = (...hosts: string[]) => JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: `default-src 'self'; connect-src 'self' ${hosts.map((host) => `https://${host}`).join(' ')}` }] }] })

it('finds an address that the site has stopped allowing while the code still has it', () => {
  const uses = (path: string, ...hosts: string[]) => ({ path, text: hosts.map((host) => `fetch('https://${host}/x')`).join('\n') })
  const code = [uses('src/a.ts', 'maps.org'), uses('src/b.ts', 'tiles.org', 'maps.org'), uses('src/c.ts', 'tiles.org', 'tiles.org'), uses('src/d.ts', 'tiles.org', 'never.org', 'sun.org')]
  expect(blocked(code, allowing('maps.org', 'tiles.org', 'sun.org'), allowing()).map((f) => [f.check, f.verdict, f.says])).toEqual([
    ['rules', 'fault', 'vercel.json no longer allows maps.org, which src/a.ts and 1 more file still have, so the live site would block it.'],
    ['rules', 'fault', 'vercel.json no longer allows tiles.org, which src/b.ts and 2 more files still have, so the live site would block it.'],
    ['rules', 'fault', 'vercel.json no longer allows sun.org, which src/d.ts still has, so the live site would block it.'],
  ])
  // Still let through, by its own name or by another
  expect(blocked(code, allowing('maps.org', 'tiles.org', 'sun.org'), allowing('*')).concat(blocked(code, allowing('maps.org'), allowing('maps.org')))).toEqual([])
})

it('says nothing of an address that has gone from the code as well, or that is only a source in a comment', () => {
  const code = ['', '// From https://maps.org', '/* https://maps.org */', 'the maps.org map', 'https://tiles.maps.org'].map((text, n) => ({ path: `src/${n}.ts`, text }))
  expect(blocked(code, allowing('maps.org'), allowing())).toEqual([])
  expect(blocked([{ path: 'src/a.ts', text: "'https://maps.org'" }], allowing('maps.org'), '')).toEqual([])
})

it('leaves out what runs on the server, where a page’s policy doesn’t count', () => {
  const code = [{ path: 'api/maps.ts', text: "fetch('https://maps.org')" }]
  expect(blocked(code, allowing('maps.org'), allowing())).toEqual([])
  expect(blocked([...code, { path: 'src/a.ts', text: code[0].text }], allowing('maps.org'), allowing()).map((f) => f.says)).toEqual(['vercel.json no longer allows maps.org, which src/a.ts still has, so the live site would block it.'])
})

it('points to a test, build or check command that is another now, or has gone', () => {
  const file = (scripts: Record<string, string>, more = {}) => JSON.stringify({ scripts, ...more })
  const old = file({ test: 'vitest run', build: 'vite build', check: 'node run.ts', dev: 'vite' })
  expect(commands(old, file({ test: 'vitest run', build: 'vite build', check: 'node run.ts', dev: 'vite --open' }, { version: '2' }))).toEqual([])
  expect(commands(old, file({ test: 'true', check: 'node run.ts' })).map((f) => [f.check, f.verdict, f.says])).toEqual([
    ['rules', 'look', 'The “test” command in package.json has changed. See that it still does all it did. Before: vitest run. Now: true'],
    ['rules', 'look', 'The “build” command in package.json has gone. See that nothing still needs it. Before: vite build. Now: nothing'],
  ])
  expect(commands(file({}), file({ check: 'node run.ts' })).map((f) => f.says)).toEqual(['The “check” command in package.json is new. See that it does its whole job. Before: nothing. Now: node run.ts'])
  expect(commands(old, '').map((f) => f.verdict)).toEqual(['look', 'look', 'look'])
  expect(commands(old, '{').map((f) => [f.verdict, f.says])).toEqual([['not checked', 'package.json can’t be read, so its “test”, “build” and “check” commands weren’t compared']])
})

const version = (tracked: string[], ...docs: [string, string][]) => ({ tracked, code: '', checks: '', scripts: [] as string[], guides: docs.map(([path, text]) => ({ path, text })) })
const [with_, without] = [['CLAUDE.md', 'src/a.ts', 'src/b.ts'], ['CLAUDE.md', 'src/a.ts']]
const judged = (before: ReturnType<typeof version>, after: ReturnType<typeof version>) => guides(before, after).map((f) => `${f.check} ${f.verdict}: ${f.says}`)

it('doesn’t blame a job for a name that the same guide already had wrong, and doesn’t drop it either', () => {
  const doc: [string, string] = ['CLAUDE.md', 'See `src/a.ts`, and later make `src/later/*`.']
  expect(judged(version(with_, doc), version(with_, doc))).toEqual(['names passed: Every name in the guides that was in the app before is still there. Missing before this job as well: src/later/*'])
  expect(judged(version(with_, ['CLAUDE.md', 'See `src/a.ts`.']), version(with_, ['CLAUDE.md', 'See `src/a.ts`.']))).toEqual(['names passed: Every name in CLAUDE.md is still in the app'])
})

it('tells of a name that the job removes, or writes wrong into a guide', () => {
  const doc: [string, string] = ['CLAUDE.md', 'See `src/b.ts` and `src/later/*`.']
  expect(judged(version(with_, doc), version(without, doc))).toEqual([
    'names fault: `src/b.ts` isn’t in the app any more, and 1 guide still names it: CLAUDE.md',
    'names passed: Missing before this job as well, so not counted against it: src/later/*',
  ])
  expect(judged(version(with_, ['CLAUDE.md', '']), version(with_, ['CLAUDE.md', 'See `src/wrong.ts`.']))).toEqual(['names fault: CLAUDE.md names src/wrong.ts, which isn’t in the app.'])
  // Another guide having had it wrong is no excuse
  const other: [string, string] = ['AGENTS.md', 'See `src/wrong.ts`.']
  expect(judged(version(with_, ['CLAUDE.md', ''], other), version(with_, ['CLAUDE.md', 'See `src/wrong.ts`.'], other))[0]).toBe('names fault: CLAUDE.md names src/wrong.ts, which isn’t in the app.')
})

it('blames a job for what a guide that is new in it names wrongly', () => {
  const old = version(with_, ['CLAUDE.md', ''])
  expect(judged(old, version(with_, ['CLAUDE.md', ''], ['.agents/skills/a/SKILL.md', 'See `src/wrong.ts`.']))).toEqual(['names fault: .agents/skills/a/SKILL.md names src/wrong.ts, which isn’t in the app.'])
  expect(judged(old, version(['src/a.ts'])).map((said) => said.split(':')[0])).toEqual(['names not checked'])
})

it('reads every guide', () => {
  const read = ['CLAUDE.md', 'AGENTS.md', '.claude/agents/a.md', '.claude/skills/a/SKILL.md', '.agents/skills/a/SKILL.md']
  expect([...read, 'README.md', 'docs/CLAUDE.md', '.agents/skills/a/notes.md'].filter((path) => GUIDE.test(path))).toEqual(read)
})

it('tells one thing gone once, by the fullest of its names, with every guide that names it', () => {
  const docs: [string, string][] = [['CLAUDE.md', '`shaders.test.ts`, `render/shaders.test.ts:3` and `npm run lost`'], ['AGENTS.md', '`src/render/shaders.test.ts`, `shaders.test.ts` and `npm run lost`']]
  const old = { ...version(['CLAUDE.md', 'src/render/shaders.test.ts'], ...docs), scripts: ['lost'] }
  expect(judged(old, version(['CLAUDE.md'], ...docs))).toEqual([
    'names fault: `src/render/shaders.test.ts` isn’t in the app any more, and 2 guides still name it: CLAUDE.md, AGENTS.md',
    'names fault: `npm run lost` isn’t in the app any more, and 2 guides still name it: CLAUDE.md, AGENTS.md',
  ])
})

it('keeps two files of one name apart', () => {
  const doc: [string, string] = ['CLAUDE.md', '`a/x.ts` and `b/x.ts`']
  expect(judged(version(['CLAUDE.md', 'a/x.ts', 'b/x.ts'], doc), version(['CLAUDE.md'], doc))).toHaveLength(2)
})

const holding = (tracked: string[], code: string, checks: string, text: string) => ({ ...version(['CLAUDE.md', ...tracked], ['CLAUDE.md', text]), code, checks })
const gone = (name: string) => [`names fault: \`${name}\` isn’t in the app any more, and 1 guide still names it: CLAUDE.md`]
const verdicts = (before: ReturnType<typeof version>, after: ReturnType<typeof version>) => guides(before, after).map((f) => f.verdict)

it('doesn’t let the checks’ own files vouch for a name that the app has lost', () => {
  const at = (code: string) => holding([], code, 'reopen', 'See `reopen`.')
  expect(judged(at('reopen'), at(''))).toEqual(gone('reopen'))
  const file = (...tracked: string[]) => holding(tracked, '', "'ipad.ts'", 'See `ipad.ts`.')
  expect(judged(file('src/ipad.ts', 'scripts/check/ipad.ts'), file('scripts/check/ipad.ts'))).toEqual(gone('ipad.ts'))
})

it('looks in the checks’ own files for a name that the app never had', () => {
  const at = (checks: string) => holding([], '', checks, 'See `plantIt`.')
  expect(verdicts(at('plantIt'), at('plantIt'))).toEqual(['passed'])
  // New in this job, in the checks and in the guide
  expect(verdicts({ ...at(''), guides: [] }, at('plantIt'))).toEqual(['passed'])
  expect(judged(at('plantIt'), at(''))).toEqual(gone('plantIt'))
})

it('has a file of the checks that is named by its whole path, whatever the app says', () => {
  const at = (code: string) => holding(['scripts/check/run.ts'], code, '', 'See `scripts/check/run.ts`.')
  expect(verdicts(at('node scripts/check/run.ts'), at(''))).toEqual(['passed'])
})

// The app has the word too, as any code would, but the name is the checks’ own
it('looks in both for a file or folder that only the checks have', () => {
  const at = (code: string) => holding(['scripts/check/sums/rules.ts'], code, 'sums rules drawing', 'See `sums`, `rules` and `rules.ts`.')
  expect(verdicts(at('sums rules'), at(''))).toEqual(['passed'])
  // One that the app has a file of is the app’s
  const both = (...tracked: string[]) => holding(tracked, 'rules', 'rules', 'See `rules`.')
  expect(judged(both('src/rules.ts', 'scripts/check/rules.ts'), { ...both('scripts/check/rules.ts'), code: '' })).toEqual(gone('rules'))
})

it('hides the greater part of a key too, as a long word is often cut short', () => {
  expect([shape, shape.slice(0, 37), shape.slice(0, 14)].map((key) => unkeyed(`‘${key}…’`))).toEqual(['‘(a key)…’', '‘(a key)…’', '‘(a key)…’'])
  expect(unkeyed(shape.slice(0, 13))).toBe(shape.slice(0, 13))
})
