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
  const app = (name: string, test: string) => {
    const at = folder(name, {
      'package.json': JSON.stringify({ type: 'module', scripts: { test: 'vitest run', build: 'node -e 0' } }),
      'vite.config.js': 'export default { test: { testTimeout: 200 } }',
      'src/a.test.js': `import { describe, it, expect, beforeAll, afterAll } from 'vitest'\nconst wait = () => new Promise((r) => setTimeout(r, 800))\ndescribe('a (made-up) set', () => {\n${test}\n})`,
    })
    symlinkSync(join(ROOT, 'node_modules'), join(at, 'node_modules'))
    return at
  }
  async function check(name: string, test: string) {
    const at = app(name, test), report = folder(`${name}-report`, { '.keep': '' })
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

  const meter = (hook: string, test = `it('reads', () => {})`) => `describe('the meter', () => { ${hook}; ${test} })`
  const hookFails = { verdict: 'fault', says: expect.stringMatching(/group of tests.*left open/) }
  it.each([
    ['before', `beforeAll(() => { throw new Error('left open') })`],
    ['after', `afterAll(() => { throw new Error('left open') })`],
  ])('does not lose a group that fails %s its tests behind one that was only slow', async (when, hook) => {
    expect(await check(`hook-${when}`, `it('is slow', wait)\n${meter(hook)}`)).toMatchObject([hookFails, ...(when === 'before' ? [{ verdict: 'not checked' }] : []), built])
  }, 60_000)
  it('does not pass a slow test whose own group then fails', async () => {
    const found = await check('own-hook', meter(`afterAll(() => { throw new Error('left open') })`, `it('is slow', wait)`))
    expect(found).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('passes by itself') }, built])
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

// Stands in for Vitest, writing the list it would
const onePassed = `const to = process.argv.find((a) => a.startsWith('--outputFile.json=')).slice(18)
const passed = { status: 'passed', ancestorTitles: [], title: 'a', failureMessages: [] }
process.getBuiltinModule('node:fs').writeFileSync(to, JSON.stringify({ testResults: [{ name: process.cwd() + '/a.test.js', message: '', assertionResults: [passed] }] }))`

describe('the command, in a made-up project', () => {
  const project = folder('project', {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node test.js', build: 'node build.js' } }),
    'test.js': onePassed, 'build.js': '', '.gitignore': 'dist\n',
  })
  cpSync(join(ROOT, 'scripts/check'), join(project, 'scripts/check'), { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: project, encoding: 'utf8' }).trim()
  const commit = (files: Record<string, string>) => {
    folder('project', files)
    git('add', '-A')
    git('commit', '-qm', 'work')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-qb', 'main')
  const first = commit({})

  const start = (...args: string[]) => {
    const child = spawn(process.execPath, [join(project, 'scripts/check/run.ts'), ...args], { env: { ...process.env, CATCHLIGHT_CHECKS: join(temp, 'home') } })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const done = new Promise<{ code: number | null; out: string; last: string }>((r) => child.on('close', (code) => r({ code, out, last: out.trim().split('\n').at(-1)! })))
    return { child, done }
  }
  const command = (...args: string[]) => start(...args).done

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
  it('writes a report, owning up to what it did not run', async () => {
    commit({ 'src/sync/client.ts': '' })
    const { code, out, last } = await command('--before', first)
    expect(code).toBe(0)
    const at = last.replace('Finished: ', '')
    expect(last).toBe(`Finished: ${at}`)
    const report = readFileSync(join(at, 'report.md'), 'utf8')
    expect(out).toContain(report)
    expect(report).toMatch(/^# Not fully checked/)
    expect(report).toContain('- This job changes syncing between devices, which no check here tries.')
    expect(report).toContain('- The working rules: Not run this time')
    expect(report).toContain('## Passed\n\nThe tests pass. The app builds.')
    expect(report).toContain('Not needed for this change: the photo, how long the photo takes, the simulated iPad.')
    expect(JSON.parse(readFileSync(join(at, 'findings.json'), 'utf8')).length).toBeGreaterThan(2)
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
  it.each(['SIGTERM', 'SIGINT'] as const)('stops all it started on %s, and still ends on Finished', async (signal) => {
    const mark = join(temp, `pid-${signal}`)
    const waits = `const c = process.getBuiltinModule('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(mark)}, String(c.pid))`
    commit({ 'test.js': waits })
    const { child, done } = start('tests', '--before', first)
    await expect.poll(() => existsSync(mark) && readFileSync(mark, 'utf8'), { timeout: 30_000 }).toBeTruthy()
    child.kill(signal)
    const { code, last } = await done
    expect([code, last]).toEqual([signal === 'SIGINT' ? 130 : 143, 'Finished: stopped before the end, so nothing is checked'])
    const pid = Number(readFileSync(mark, 'utf8'))
    await expect.poll(() => { try { process.kill(pid, 0); return true } catch { return false } }).toBe(false)
    expect(readdirSync(join(temp, 'home/scratch'))).toEqual([])
  }, 60_000)
})
