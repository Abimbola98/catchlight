import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { plant } from './faults.ts'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-faults-')))
const repo = join(temp, 'repo'), planting = join(temp, 'tmp'), usual = process.env.TMPDIR
mkdirSync(repo)
mkdirSync(planting)
// Planting works in a temporary folder of this test's own, as other chats use the shared one
process.env.TMPDIR = planting
afterAll(() => {
  if (usual === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = usual
  rmSync(temp, { recursive: true, force: true })
})

const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), text)
}
const temporary = () => readdirSync(planting)

git('init', '-qb', 'main')
// Planting commits as whoever this repository says
git('config', 'user.name', 'a')
git('config', 'user.email', 'a@b.invalid')
write('src/render/bvh.ts', 'const LEAF = 4\n')
write('src/render/shaders.ts', 'uint(uSample) + 1u\n') // only one of the two that `harmless` swaps
write('src/location/google.ts', '// Google\n')
write('src/styles.css', '.a {}\n')
git('add', '-A')
git('commit', '-qm', 'one')

/** Runs a plant, and checks that it left the repository as it found it. */
async function tidily<T>(work: () => Promise<T>): Promise<T> {
  const state = () => [git('worktree', 'list'), git('for-each-ref'), git('rev-parse', 'HEAD'), git('status', '--porcelain'), ...temporary()]
  const before = state()
  try {
    return await work()
  } finally {
    expect(state()).toEqual(before)
  }
}

it('plants a commit that no branch holds, with a message like a job’s', async () => {
  const commit = await tidily(() => plant('slow', 'HEAD', repo))
  expect(git('show', `${commit}:src/render/bvh.ts`)).toBe('const LEAF = 24')
  expect(git('log', '-1', '--format=%B', commit)).toBe('Use bigger groups of triangles for the person')
  expect(git('rev-parse', `${commit}^`)).toBe(git('rev-parse', 'HEAD'))
  expect(git('branch', '-a', '--contains', commit)).toBe('')
  expect(git('tag', '--contains', commit)).toBe('')
})

it('puts a made-up key in the commit and nowhere else', async () => {
  const commit = await tidily(() => plant('key', 'HEAD', repo))
  expect(git('show', `${commit}:src/location/google.ts`)).toMatch(/AIza[0-9A-Za-z]{35}\n\/\/ Google/)
  expect(readFileSync(join(repo, 'src/location/google.ts'), 'utf8')).toBe('// Google\n')
})

it('clears up when the old text isn’t there', async () => {
  await expect(tidily(() => plant('bright', 'HEAD', repo))).rejects.toThrow('0 times, not once')
  await expect(tidily(() => plant('harmless', 'HEAD', repo))).rejects.toThrow('float(uSample)')
})

it('clears up when the old text is there twice', async () => {
  write('src/render/bvh.ts', 'const LEAF = 4\nconst LEAF = 4\n')
  git('commit', '-qam', 'two')
  await expect(tidily(() => plant('slow', 'HEAD', repo))).rejects.toThrow('2 times, not once')
})
