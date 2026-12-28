import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-run-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { runCheck, tests } = await import('./run.ts')
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

function folder(name: string, files: Record<string, string>) {
  const at = join(temp, name)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, file)), { recursive: true })
    writeFileSync(join(at, file), text)
  }
  return at
}

const job = (at: string, report: string) => ({ before: '', after: 'x', files: [], folder: report, unpack: async () => ({ commit: 'x', folder: at }), build: async () => '' })

describe('the tests check, on a made-up app', () => {
  const app = (name: string, test: string, top = '') => {
    const at = folder(name, {
      'package.json': JSON.stringify({ type: 'module', scripts: { test: 'vitest run', build: 'node -e 0' } }),
      'vite.config.js': 'export default { test: { testTimeout: 200, hookTimeout: 200 } }',
      'src/a.test.js': `import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'\nimport { existsSync, writeFileSync } from 'node:fs'\nconst wait = () => new Promise((r) => setTimeout(r, 800))\n${top}\ndescribe('a (made-up) set', () => {\n${test}\n})`,
    })
    symlinkSync(join(ROOT, 'node_modules'), join(at, 'node_modules'))
    return at
  }
  async function check(name: string, test: string, top = '') {
    const at = app(name, test, top), report = folder(`${name}-report`, { '.keep': '' })
    return tests(job(at, report))
  }

  const built = { verdict: 'passed', says: 'The app builds' }

  it('passes a test that ran out of time once, then passed by itself', async () => {
    const found = await check('once', `it('is slow [1]', wait)\nit('is quick', () => {})`)
    expect(found).toMatchObject([{ verdict: 'passed', says: 'The tests pass' }, built])
    expect(readFileSync(join(temp, 'once-report', 'tests.txt'), 'utf8')).toContain('Test timed out')
  }, 60_000)
  // Its own limit is one the second run can't raise, so it runs out both times
  it('does not pass one that ran out of time twice', async () => {
    expect(await check('twice', `it('never ends in time', wait, 100)`)).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('“a (made-up) set never ends in time” in src/a.test.js') }, built])
  }, 60_000)
  it('calls a test that fails a fault, beside one that only ran out of time', async () => {
    const found = await check('wrong', `it('is slow', wait)\nit('is wrong', () => expect(1).toBe(2))`)
    expect(found).toMatchObject([{ verdict: 'fault', says: 'A test fails: “a (made-up) set is wrong” in src/a.test.js' }, built])
  }, 60_000)
  it('calls one that fails when run again a fault', async () => {
    const found = await check('again', `it('is slow, then wrong', async () => { await wait(); expect(1).toBe(2) })`)
    expect(found).toMatchObject([{ verdict: 'fault' }, built])
  }, 60_000)
  it('calls tests that do not load a fault', async () => {
    expect(await check('broken', `throw new Error('will not load')`)).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('will not load') }, built])
  }, 60_000)

  const meter = (hook: string, test = `it('reads', () => {})`) => `describe('meter', () => { ${hook}; ${test} })`
  const group = (words: string) => ({ verdict: 'fault', says: `“a (made-up) set meter” in src/a.test.js fails to start or to finish: ${words}` })
  const passed = { verdict: 'passed', says: 'The tests pass' }
  const skipped = { verdict: 'not checked', says: expect.stringContaining('skipped') }
  const unsettled = { verdict: 'not checked', says: expect.stringContaining('didn’t settle whether it passes') }
  const throws = `() => { throw new Error('left open') }`

  it.each([
    ['before', `beforeAll(${throws})`, [group('left open'), skipped]],
    ['after', `afterAll(${throws})`, [group('left open')]],
    // Not an `Error` by name, which the line picked out of the printed words would miss
    ['with a slip in the code after', `afterAll(() => { null.x })`, [group('Cannot read properties of null (reading \'x\')')]],
  ])('does not lose a group that fails %s its tests behind one that was only slow', async (when, hook, says) => {
    expect(await check(`hook-${when.replaceAll(' ', '-')}`, `it('is slow', wait)\n${meter(hook)}`)).toMatchObject([...says, built])
  }, 60_000)
  // Run again by itself, the slow test leaves nothing behind for the group to trip on
  it('does not lose a slow test’s own group, which fails only when all of it runs', async () => {
    const found = await check('own-hook', `describe('meter', () => { let left = false; afterAll(() => { if (left) throw new Error('left open') }); it('leaves', () => { left = true }); it('is slow', wait) })`)
    expect(found).toMatchObject([group('left open'), built])
  }, 60_000)
  it('keeps the fault when the group also fails around the test run by itself', async () => {
    expect(await check('own-hook-always', meter(`afterAll(${throws})`, `it('is slow', wait)`))).toMatchObject([group('left open'), unsettled, built])
  }, 60_000)
  it.each([
    ['same-names', `describe('meter', () => { it('is slow', wait) })\ndescribe('meter', () => { it('is slow too', wait) })`],
    ['each-same-title', `describe.each([1, 2])('a set', () => { it('is slow', wait) })`],
    ['slow-before-each', meter('beforeEach(wait)')],
  ])('makes no fault of what was only slow: %s', async (name, body) => {
    expect(await check(name, body)).toMatchObject([passed, built])
  }, 60_000)
  it('does not call a group a fault that only ran out of time', async () => {
    const found = await check('slow-hook', meter('beforeAll(wait, 300)'))
    expect(found).toMatchObject([{ verdict: 'not checked', says: 'A group of tests ran out of time starting or finishing, so it isn’t known whether it works: “a (made-up) set meter” in src/a.test.js' }, skipped, built])
  }, 60_000)
  it('does not call it a fault when a test can’t be run again', async () => {
    const hook = `beforeAll(async () => { if (existsSync('ran')) await wait(); writeFileSync('ran', '') }, 300)`
    expect(await check('busy-again', meter(hook, `it('is slow', wait)`))).toMatchObject([unsettled, built])
  }, 60_000)
  it('names a whole file that fails to start', async () => {
    const found = await check('file-hook', `it('reads', () => {})`, `beforeAll(() => { throw new Error('no figure') })`)
    expect(found).toMatchObject([{ verdict: 'fault', says: 'The tests in src/a.test.js fail to start or to finish: no figure' }, skipped, built])
  }, 60_000)
  it('calls an error that nobody caught a fault', async () => {
    const found = await check('loose', `it('leaves a promise', () => { Promise.reject(new Error('nobody caught me')) })`)
    expect(found).toMatchObject([{ verdict: 'fault', says: 'The tests end with an error that nobody caught: nobody caught me' }, built])
  }, 60_000)
  it('calls a file with no tests in it a fault', async () => {
    const at = app('empty', '')
    writeFileSync(join(at, 'src/a.test.js'), 'export const nothing = 1')
    const found = await tests(job(at, folder('empty-report', { '.keep': '' })))
    expect(found).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('No test suite found') }, built])
  }, 60_000)
  it('does not let a forgotten `only` hide the rest', async () => {
    const found = await check('only', `it.only('is looked at', () => {})\nit('is wrong', () => expect(1).toBe(2))`)
    expect(found[0]).toMatchObject({ verdict: 'fault', says: expect.stringContaining('is looked at') })
    expect(found.map((f) => f.says).join()).not.toContain('tests pass')
  }, 60_000)
  it('names what was skipped, beside what passed', async () => {
    const found = await check('skips', `it('is fine', () => {})\nit.skip('is wrong', () => expect(1).toBe(2))\nit.todo('is to come')`)
    expect(found).toMatchObject([
      { verdict: 'passed', says: 'The other tests pass' },
      { verdict: 'not checked', says: '2 tests were skipped, so they weren’t checked: “a (made-up) set is wrong” in src/a.test.js, “a (made-up) set is to come” in src/a.test.js' },
      built,
    ])
  }, 60_000)
  it('does not pass when nothing ran', async () => {
    const found = await check('all-skipped', `it.skip('is wrong', () => expect(1).toBe(2))`)
    expect(found).toMatchObject([{ verdict: 'not checked', says: expect.stringContaining('1 test was skipped') }, built])
  }, 60_000)
  it('says that no tests were found, when none were', async () => {
    const at = app('none', '')
    rmSync(join(at, 'src'), { recursive: true })
    const found = await tests(job(at, folder('none-report', { '.keep': '' })))
    expect(found).toMatchObject([{ verdict: 'fault', says: 'The tests end with an error: No test files found, exiting with code 1' }, built])
  }, 60_000)
  it('keeps what a test said when it was run again', async () => {
    await check('reason', `it('is slow, then wrong', async () => { await wait(); expect('the meter').toBe('the photo') })`)
    expect(readFileSync(join(temp, 'reason-report', 'tests.txt'), 'utf8')).toContain("expected 'the meter' to be 'the photo'")
  }, 60_000)
  it('runs no more than five again, and says so as it goes', async () => {
    const said = vi.spyOn(console, 'log').mockImplementation(() => {})
    const found = await check('many', Array.from({ length: 7 }, (_, n) => `it('is slow ${n}', wait)`).join('\n'))
    const lines = said.mock.calls.filter(([words]) => String(words).startsWith('Running a test again'))
    said.mockRestore()
    expect(lines).toHaveLength(5)
    expect(found).toMatchObject([{ verdict: 'not checked', says: '2 more tests ran out of time and weren’t run again, so it isn’t known whether they pass' }, built])
  }, 90_000)
  it('can check the same copy twice at once', async () => {
    const at = app('both', `it('is fine', () => {})`)
    writeFileSync(join(at, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'vitest run', build: 'vite build' } }))
    writeFileSync(join(at, 'vite.config.js'), `export default { plugins: [{ name: 'slow', buildStart: () => new Promise((r) => setTimeout(r, 2000)) }] }`)
    writeFileSync(join(at, 'index.html'), '<!doctype html>')
    const both = await Promise.all([1, 2].map((n) => tests(job(at, folder(`both-report-${n}`, { '.keep': '' })))))
    const passed = [{ says: 'The tests pass' }, built]
    expect(both).toMatchObject([passed, passed])
    expect(existsSync(join(at, 'dist'))).toBe(false)
    expect(readdirSync(join(temp, 'home/scratch'))).toEqual([])
  }, 60_000)
})

describe('a check that says nothing', () => {
  it('is not taken to have passed', async () => {
    const found = await runCheck('rules', job('', ''), async () => [])
    expect(found).toEqual([{ check: 'rules', verdict: 'not checked', says: 'It ran but gave no answer' }])
  })
})

// Stands in for Vitest, writing the list our reporter would
const onePassed = `const list = { tests: [{ file: 'a.test.js', name: ['a'], state: 'passed', errors: [] }], groups: [], loose: [] }
process.getBuiltinModule('node:fs').writeFileSync(process.env.CHECK_LIST, JSON.stringify(list))`

describe('the command, in a made-up project', () => {
  const project = folder('project', {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node test.js', build: 'node build.js' } }),
    'test.js': onePassed, 'build.js': '', '.gitignore': 'dist\n',
  })
  cpSync(join(ROOT, 'scripts/check'), join(project, 'scripts/check'), { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: project, encoding: 'utf8', stdio: 'pipe' }).trim()
  const commit = (files: Record<string, string>) => {
    folder('project', files)
    git('add', '-A')
    git('commit', '-qm', 'work')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-qb', 'main')
  const first = commit({})

  const start = (args: string[], env: Record<string, string> = {}) => {
    const child = spawn(process.execPath, [join(project, 'scripts/check/run.ts'), ...args], { env: { ...process.env, CATCHLIGHT_CHECKS: join(temp, 'home'), ...env } })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const done = new Promise<{ code: number | null; out: string; last: string }>((r) => child.on('close', (code) => r({ code, out, last: out.trim().split('\n').at(-1)! })))
    return { child, done }
  }
  const command = (...args: string[]) => start(args).done

  it.each([
    [['photos'], /couldn’t start.*no check called “photos”/],
    [['--also', 'nope'], /couldn’t start.*no check called “nope”/],
    [['--before', 'abc123'], /couldn’t start.*no commit called “abc123”/],
    [['--sideways'], /couldn’t start.*sideways/],
  ])('ends on Finished when %j stops it starting', async (args, says) => {
    const { code, last } = await command(...args)
    expect([code, last.startsWith('Finished')]).toEqual([2, true])
    expect(last).toMatch(says)
  })
  it('won’t --keep the figures of a version that isn’t checked out', async () => {
    commit({ 'src/other.ts': '' })
    const { code, out, last } = await command('--keep', '--after', first, '--before', 'HEAD')
    expect([code, last.startsWith('Finished')]).toEqual([2, true])
    expect(last).toMatch(/couldn’t start.*checked out/)
    expect(out).not.toContain('Checking')
  })
  it('writes a report, owning up to what it did not run', async () => {
    commit({ 'src/sync/client.ts': '' })
    const { code, out, last } = await command('tests', 'rules', 'names', '--before', first)
    expect(code).toBe(0)
    const at = last.replace('Finished: ', '')
    expect(last).toBe(`Finished: ${at}`)
    const report = readFileSync(join(at, 'report.md'), 'utf8')
    expect(out).toContain(report)
    expect(report).toMatch(/^# Not fully checked/)
    expect(report).toContain('- This job changes syncing between devices, which no check here tries.')
    expect(report).toContain('- The screens: Not run this time')
    expect(report).toContain('- The names in the guides: CLAUDE.md isn’t there, so its names weren’t checked')
    expect(report).toContain('## Passed\n\nThe tests pass. The app builds. No keys or photos, no new outside address written out in the code that isn’t listed, and none that vercel.json no longer allows.')
    expect(report).toContain('Not needed for this change: the photo, how long the photo takes, the simulated iPad.')
    expect(JSON.parse(readFileSync(join(at, 'findings.json'), 'utf8')).length).toBeGreaterThan(2)
  }, 60_000)
  it('looks at the screens of both versions once they are built', async () => {
    // Nothing here can be built, so that is as far as it gets
    expect((await command('screens', '--before', first)).out).toMatch(/- The screens: Couldn’t run: Version [0-9a-f]{7} didn’t build/)
  }, 60_000)
  it('does not say the tests pass when none ran', async () => {
    commit({ 'test.js': '' })
    const { out } = await command('tests', '--before', first)
    commit({ 'test.js': onePassed })
    expect(out).toContain('The tests and the build: No test ran, so nothing is known about them')
    expect(out).not.toContain('The tests pass')
  }, 60_000)
  it('leaves what needs the build unchecked when there is no build, and exits 1', async () => {
    commit({ 'build.js': `console.log('src/a.ts(1,1): error TS1005: oh'); process.exit(1)` })
    const { code, out } = await command('--before', first)
    expect(code).toBe(1)
    expect(out).toMatch(/^# 1 fault found/m)
    expect(out).toContain('The app doesn’t build: src/a.ts(1,1): error TS1005: oh')
    expect(out).toContain('- The screens: Not run, because the app doesn’t build')
  }, 60_000)
  it('reads the rules and the names from the commits, also those that came and went', async () => {
    const shape = 'AIza' + 'x'.repeat(35)
    git('checkout', '-qb', 'rules')
    const base = commit({ 'CLAUDE.md': 'See `test.js`.', 'src/key.ts': '' })
    commit({ 'src/key.ts': shape, 'docs/me.jpg': 'a photo' })
    rmSync(join(project, 'docs/me.jpg'))
    commit({ 'src/key.ts': '' })
    // One that was only ever in the joining of two branches
    git('checkout', '-qb', 'side')
    commit({ 'src/side.ts': '' })
    git('checkout', '-q', 'rules')
    git('merge', '-q', '--no-ff', '--no-commit', 'side')
    commit({ 'src/merged.ts': shape })
    const after = commit({ 'src/merged.ts': '', 'src/a.ts': "fetch('https://nowhere.example.org')", 'CLAUDE.md': 'See `test.js` and `src/vanished.ts`.' })
    git('checkout', '-q', 'main')

    const { code, out } = await command('rules', 'names', '--before', base, '--after', after)
    expect(code).toBe(1)
    expect(out).toContain('A key was in src/key.ts in commit ')
    expect(out).toContain('A key was in src/merged.ts in commit ')
    expect(out).toContain('A photo, docs/me.jpg, was added in commit ')
    expect(out).toContain('src/a.ts now has the address nowhere.example.org')
    expect(out).toContain('CLAUDE.md names src/vanished.ts, which isn’t in the app.')
    expect(out).toMatch(/^# 5 faults found/m)
    expect(out).not.toContain(shape)
  }, 60_000)
  it('points to a command in package.json that is another now', async () => {
    const file = (test: string) => JSON.stringify({ type: 'module', scripts: { test, build: 'node build.js' } })
    git('checkout', '-qb', 'commands')
    const base = commit({ 'package.json': file('node test.js --all') })
    const after = commit({ 'package.json': file('node test.js --quick') })
    git('checkout', '-q', 'main')

    const { code, out } = await command('rules', '--before', base, '--after', after)
    expect([code, out]).toEqual([0, expect.stringContaining('The “test” command in package.json has changed. See that it still does all it did. Before: node test.js --all. Now: node test.js --quick')])
  }, 60_000)
  // The file that uses it hasn't changed
  it('names an address that the site has stopped allowing, and says so when it can’t tell', async () => {
    const site = (asks: string, more = {}) => JSON.stringify({ headers: [{ source: '/(.*)', ...more, headers: [{ key: 'Content-Security-Policy', value: `connect-src 'self' ${asks}` }] }] })
    git('checkout', '-qb', 'site')
    const base = commit({ 'vercel.json': site('https://tiles.example.org'), 'src/map.ts': "fetch('https://tiles.example.org')" })
    const after = commit({ 'vercel.json': site('') })
    const unclear = commit({ 'vercel.json': site('', { has: [{ type: 'host', value: 'example.org' }] }), 'docs/me.jpg': 'a photo' })
    git('checkout', '-q', 'main')

    const [stopped, partly] = await Promise.all([after, unclear].map((to) => command('rules', '--before', base, '--after', to)))
    expect([stopped.code, stopped.out]).toEqual([1, expect.stringContaining('- The working rules: vercel.json no longer allows tiles.example.org, which src/map.ts still has, so the live site would block it.\n')])
    // The rest of the rules are still looked at
    expect(partly.out).toContain('- The working rules: docs/me.jpg is a photo')
    expect(partly.out).toContain('## Not checked\n\n- The working rules: vercel.json gives the headers for /(.*) to some visits only')
  }, 60_000)
  // Settings that change how git prints its log
  it('finds what came and went however git is set up, also in a commit’s message', async () => {
    const shape = 'AIza' + 'y'.repeat(35)
    git('checkout', '-qb', 'settings')
    const base = commit({ 'src/key.ts': '' })
    commit({ 'src/key.ts': shape, 'docs/a.png': 'a picture' })
    rmSync(join(project, 'docs/a.png'))
    commit({ 'src/key.ts': '', 'src/kept.ts': 'so that something differs' })
    git('commit', '-q', '--allow-empty', '-m', `Say how: ?key=${shape}`)
    const after = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'main')

    const settings = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'color.ui', GIT_CONFIG_VALUE_0: 'always', GIT_CONFIG_KEY_1: 'color.diff', GIT_CONFIG_VALUE_1: 'always' }
    const { out } = await start(['rules', '--before', base, '--after', after], settings).done
    expect(out).toContain('A key was in src/key.ts in commit ')
    expect(out).toContain('A key is in the message of commit ')
    expect(out).toContain('A picture, docs/a.png, was added in commit ')
    expect(out).toMatch(/^# 2 faults found/m)
    expect(out).not.toContain(shape)
  }, 60_000)
  it('never writes out a key, in a file or on the screen', async () => {
    const shape = 'AIza' + 'z'.repeat(35)
    const file = (build: string) => JSON.stringify({ type: 'module', scripts: { test: 'node test.js', build } })
    git('checkout', '-qb', 'keys')
    const base = commit({ 'package.json': file('node build.js'), 'src/key.ts': '' })
    const after = commit({ 'package.json': file(`node build.js ${shape}`), 'test.js': `console.log('${shape}')\n${onePassed.replace("name: ['a']", `name: ['${shape}']`)}`, 'build.js': 'console.log(process.argv[2])' })
    git('checkout', '-q', 'main')

    const { out, last } = await command('tests', 'rules', '--before', base, '--after', after)
    const at = last.replace('Finished: ', '')
    const written = ['report.md', 'findings.json', 'tests.txt', 'tests.json', 'build.txt'].map((name) => readFileSync(join(at, name), 'utf8'))
    for (const text of [out, ...written]) {
      expect(text).toContain('(a key)')
      expect(text).not.toContain(shape)
    }
    const stopped = await command('--before', shape)
    expect(stopped.last).toBe('Finished: couldn’t start. There is no commit called “(a key)” here')
  }, 60_000)
  // A few commits of a large model make an answer of this size
  it('reads the commits of a large file', async () => {
    git('checkout', '-qb', 'large')
    const base = commit({ 'src/key.ts': '' })
    const after = commit({ 'src/model.obj': `${'v'.repeat(999)}\n`.repeat(70_000) })
    git('checkout', '-q', 'main')

    const { code, out } = await command('rules', '--before', base, '--after', after)
    expect([code, out]).toEqual([0, expect.stringContaining('No keys or photos')])
  }, 60_000)
  it.each(['SIGTERM', 'SIGINT'] as const)('stops all it started on %s, and still ends on Finished', async (signal) => {
    const mark = join(temp, `pid-${signal}`)
    const waits = `const c = process.getBuiltinModule('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(mark)}, String(c.pid))`
    commit({ 'test.js': waits })
    const { child, done } = start(['tests', '--before', first])
    await expect.poll(() => existsSync(mark) && readFileSync(mark, 'utf8'), { timeout: 30_000 }).toBeTruthy()
    child.kill(signal)
    const { code, last } = await done
    expect([code, last]).toEqual([signal === 'SIGINT' ? 130 : 143, 'Finished: stopped before the end, so nothing is checked'])
    const pid = Number(readFileSync(mark, 'utf8'))
    await expect.poll(() => { try { process.kill(pid, 0); return true } catch { return false } }).toBe(false)
    expect(readdirSync(join(temp, 'home/scratch'))).toEqual([])
  }, 60_000)
})
