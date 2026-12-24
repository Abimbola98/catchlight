import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Before the module loads: it must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-versions-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { HOME, run, tidy, unpack, versions, why } = await import('./versions.ts')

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
    tidy()
    expect([existsSync(old), existsSync(used)]).toEqual([false, true])
  })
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
  ])('picks the line that says what went wrong from %j', (out, line) => expect(why(out)).toBe(line))
  it('keeps what was meant for this process to itself', async () => {
    process.env.VERCEL_ENV = 'preview'
    const ran = await node(`console.log(JSON.stringify(Object.keys(process.env).filter((k) => /^(NODE_ENV|CHECK_MAC|VERCEL_ENV|TEST$|VITEST|VITE_)/.test(k))))`)
    delete process.env.VERCEL_ENV
    expect(JSON.parse(ran.out)).toEqual([])
  })
})
