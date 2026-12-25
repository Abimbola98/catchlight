import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Before the module loads: it must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-versions-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { HOME, build, run, tidy, unpack, versions, why } = await import('./versions.ts')

const repo = join(temp, 'repo')
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
const write = (file: string, text: string) => writeFileSync(join(repo, file), text)
const commit = () => (git('add', '-A'), git('commit', '-qm', 'work'), git('rev-parse', 'HEAD'))
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

let first = '', second = ''
beforeAll(() => {
  mkdirSync(repo)
  git('init', '-qb', 'main')
  write('a.txt', 'one\n')
  write('old name é.txt', 'kept\n')
  first = commit()
  git('update-ref', 'refs/remotes/origin/main', first)
  git('checkout', '-qb', 'work')
  write('a.txt', 'two\n')
  renameSync(join(repo, 'old name é.txt'), join(repo, 'new name.txt'))
  second = commit()
})
afterAll(() => rmSync(temp, { recursive: true, force: true }))

describe('two versions', () => {
  it('takes what was committed, not what is in the folder', async () => {
    write('a.txt', 'not committed\n')
    const v = await unpack(second, repo)
    git('checkout', '-q', 'a.txt')
    expect(v).toEqual({ commit: second, folder: join(HOME, 'copies', second) })
    expect(readFileSync(join(v.folder, 'a.txt'), 'utf8')).toBe('two\n')
  })
  it('leaves nothing half made, even with two at once', async () => {
    rmSync(join(HOME, 'copies'), { recursive: true, force: true })
    await Promise.all([unpack(first, repo), unpack(first, repo)])
    expect(readdirSync(join(HOME, 'copies'))).toEqual([first])
  })
  it('will not start while something is uncommitted', () => {
    write('loose.txt', '')
    expect(() => versions({}, repo)).toThrow(/Commit first: 1 file/)
    rmSync(join(repo, 'loose.txt'))
  })
  it('will not compare a version with itself', () => expect(() => versions({ before: second }, repo)).toThrow(/Nothing to check/))
  it('says which commit it could not find', () => expect(() => versions({ after: 'nope' }, repo)).toThrow(/no commit called “nope”/))
  it('starts where the branch left main', () => {
    git('checkout', '-q', 'main')
    write('later.txt', '')
    git('update-ref', 'refs/remotes/origin/main', commit())
    git('checkout', '-q', 'work')
    expect(versions({}, repo)).toEqual({ after: second, before: first, files: ['a.txt', 'new name.txt', 'old name é.txt'] })
  })
  it('forgets what has not been used for 14 days', async () => {
    const [old, used] = [(await unpack(first, repo)).folder, (await unpack(second, repo)).folder]
    const then = new Date(Date.now() - 15 * 24 * 3600 * 1000)
    utimesSync(old, then, then)
    utimesSync(used, then, then)
    await unpack(second, repo)
    expect(statSync(used).mtimeMs).toBeGreaterThan(then.getTime())
    mkdirSync(join(HOME, 'packages/0ld/node_modules'), { recursive: true })
    utimesSync(join(HOME, 'packages/0ld'), then, then)
    tidy()
    expect([existsSync(old), existsSync(used), readdirSync(join(HOME, 'packages'))]).toEqual([false, true, []])
  })
  it('forgets the older programs for Safari’s engine too, but nothing that a map service said', () => {
    const then = new Date(Date.now() - 15 * 24 * 3600 * 1000)
    const put = (name: string, at?: Date) => {
      mkdirSync(join(HOME, name), { recursive: true })
      writeFileSync(join(HOME, name, 'a'), '')
      if (at) for (const path of [join(HOME, name, 'a'), join(HOME, name)]) utimesSync(path, at, at)
    }
    for (const name of ['safari-0ld', '.safari-0ld-x1', 'map']) put(name, then)
    for (const name of ['safari-new', '.safari-new-x2']) put(name)
    tidy()
    expect(readdirSync(HOME).filter((name) => /safari|map|going/.test(name)).sort()).toEqual(['.safari-new-x2', 'map', 'safari-new'])
    expect(readdirSync(join(HOME, 'map'))).toEqual(['a'])
    for (const name of ['.safari-new-x2', 'map', 'safari-new']) rmSync(join(HOME, name), { recursive: true })
  })
})

// The project's own packages, installed as the tool installs them, and Vite itself
describe('a version that is built', () => {
  const app = join(temp, 'app'), ROOT = fileURLToPath(new URL('../../', import.meta.url))
  const inApp = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: app, encoding: 'utf8' }).trim()

  it('can be built twice at the same moment, and nothing is left but what was built', async () => {
    mkdirSync(app)
    for (const file of ['package.json', 'package-lock.json']) copyFileSync(join(ROOT, file), join(app, file))
    writeFileSync(join(app, 'index.html'), '<!doctype html><script type="module" src="./main.js"></script>')
    writeFileSync(join(app, 'main.js'), 'document.title = import.meta.env.VERCEL_ENV')
    writeFileSync(join(app, 'vercel.json'), '{}')
    // Long enough for the second to start while the first is at it
    writeFileSync(join(app, 'vite.config.js'), `export default { envPrefix: 'VERCEL_ENV', plugins: [{ name: 'slow', buildStart: () => new Promise((r) => setTimeout(r, 2000)) }] }`)
    inApp('init', '-q')
    inApp('add', '-A')
    inApp('commit', '-qm', 'app')
    const v = await unpack(inApp('rev-parse', 'HEAD'), app)
    const [one, two] = await Promise.all([build(v), build(v)])
    expect([one, two]).toEqual([join(HOME, 'built', v.commit), join(HOME, 'built', v.commit)])
    expect(['index.html', 'vercel.json', '.vite/manifest.json'].filter((file) => !existsSync(join(one, file)))).toEqual([])
    const script = readdirSync(join(one, 'assets')).find((f) => f.endsWith('.js'))!
    expect(readFileSync(join(one, 'assets', script), 'utf8')).toContain('production')
    expect([readdirSync(join(HOME, 'built')), readdirSync(join(HOME, 'scratch'))]).toEqual([[v.commit], []])
    expect(existsSync(join(v.folder, 'dist'))).toBe(false)
  }, 300_000)
})

describe('commands', () => {
  const node = (code: string, limit = 20) => run(process.execPath, ['-e', code], { cwd: temp, limit })
  // Starts a second program that would outlive it, and says its number
  const parent = (then: string) => `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); console.log(c.pid); ${then}`

  it('says whether it worked, and what was printed', async () => {
    expect(await node('console.log(1); console.error(2); process.exit(3)')).toMatchObject({ ok: false, out: expect.stringMatching(/1[^]*2|2[^]*1/) })
    expect((await node('0')).ok).toBe(true)
    expect((await run('no-such-command', [], { cwd: temp, limit: 5 })).ok).toBe(false)
  })
  it.each([['runs out of time', 'setTimeout(() => {}, 60000)', 1], ['ends', 'process.exit(0)', 20]])('stops everything it started when it %s', async (_, then, limit) => {
    const ran = await node(parent(then), limit)
    const pid = Number(ran.out.split('\n')[0])
    expect(pid).toBeGreaterThan(0)
    await expect.poll(() => alive(pid)).toBe(false)
    expect(ran.late ?? false).toBe(limit === 1)
  })
  it.each([
    ['✗ Build failed in 14ms\nerror during build:\n  Build failed with 1 error:\n\n  [UNRESOLVED_IMPORT] Could not resolve ./x in src/main.tsx\n    at f (a.js:1:1)\n', '[UNRESOLVED_IMPORT] Could not resolve ./x in src/main.tsx'],
    ['> tsc --noEmit\n\nsrc/a.ts(1,1): error TS1005: oh\n', 'src/a.ts(1,1): error TS1005: oh'],
    ['one\ntwo\n', 'two'],
    [" FAIL  a.test.ts\n      4| it('leaves', () => { Promise.reject(new Error('x')) })\nError: x\n", 'Error: x'],
    ['No test files found, exiting with code 1\n\ninclude: src/**\nexclude:  **/.git/**\n', 'No test files found, exiting with code 1'],
  ])('picks the line that says what went wrong from %j', (out, line) => expect(why(out)).toBe(line))
  it('keeps what was meant for this process to itself', async () => {
    process.env.VERCEL_ENV = 'preview'
    const ran = await node(`console.log(JSON.stringify(Object.keys(process.env).filter((k) => /^(NODE_ENV|CHECK_MAC|VERCEL_ENV|TEST$|VITEST|VITE_)/.test(k))))`)
    delete process.env.VERCEL_ENV
    expect(JSON.parse(ran.out)).toEqual([])
  })
})
