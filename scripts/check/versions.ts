/** Unpacks and builds two commits outside the project, and runs commands that can all be stopped. */

import { type ChildProcess, type ChildProcessByStdio, type SpawnOptions, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

export const HOME = resolve(process.env.CATCHLIGHT_CHECKS || join(homedir(), 'Library/Caches/catchlight-check'))
export const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const UNUSED = 14 * 24 * 3600 * 1000
const MOST = 2_000_000 // characters of what a command prints

export interface Version { commit: string; folder: string } // folder: HOME/copies/<commit>
export interface Ran { ok: boolean; out: string; late?: boolean } // late: stopped for running out of time

// Each command leads a group of its own, so the programs it starts in turn can be stopped with it
const running = new Set<number>()

export function stop(pid: number) {
  try { process.kill(-pid, 'SIGKILL') } catch { /* all gone already */ }
  running.delete(pid)
}

// Folders that this check alone is using
const own = new Set<string>()

function discard(folder: string) {
  try { rmSync(folder, { recursive: true, force: true, maxRetries: 3 }) } catch { /* `tidy` gets it in the end */ }
  own.delete(folder)
}

/** For a check that is stopped: the programs it started, and the folders they were working in. */
export function stopAll() {
  running.forEach(stop)
  own.forEach(discard)
}
process.on('exit', stopAll)

// Meant for this process only: under Vitest they would make a development build, run the Mac-only tests
// inside `npm test`, or mark the built site as a test link
const MINE = /^(NODE_ENV|CHECK_MAC|VERCEL_ENV|TEST|FORCE_COLOR)$|^(VITEST|VITE_)/
const inherited = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !MINE.test(name))), NO_COLOR: '1' })

/** Starts a program that `stopAll` stops, with everything it starts in turn. */
export function start(command: string, args: string[], o: SpawnOptions): ChildProcess {
  const child = spawn(command, args, { ...o, env: { ...inherited(), ...o.env }, detached: true })
  if (child.pid) running.add(child.pid)
  return child
}

/** `limit` is in seconds. */
export function run(command: string, args: string[], o: { cwd: string; limit: number; env?: Record<string, string>; heard?: (out: string) => void }): Promise<Ran> {
  return new Promise((done) => {
    let out = '', late = false, drain: NodeJS.Timeout | undefined
    const child = start(command, args, { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] }) as ChildProcessByStdio<null, Readable, Readable>
    const { pid } = child
    const add = (words: string) => {
      out = (out + words).slice(-MOST)
      o.heard?.(out) // as it comes, for what mustn’t wait until the end
    }
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    const timer = setTimeout(() => {
      late = true
      add(`\nStopped after ${o.limit} s\n`)
      if (pid) stop(pid)
    }, o.limit * 1000)
    const end = (ok: boolean) => {
      clearTimeout(timer)
      clearTimeout(drain)
      done(late ? { ok: false, out, late } : { ok, out })
    }
    child.on('error', (e) => {
      add(`${e.message}\n`)
      end(false)
    })
    child.on('exit', () => {
      if (pid) stop(pid) // what it left behind
      // Something that left the group could hold these open for ever
      drain = setTimeout(() => {
        child.stdout.destroy()
        child.stderr.destroy()
      }, 2000)
    })
    child.on('close', (code) => end(code === 0))
  })
}

/** The line of a command's output that says what went wrong. */
export function why(out: string): string {
  // Not the source code that a failure shows
  const lines = out.split('\n').map((line) => line.trim()).filter((line) => line && !/^\d+\s*\|/.test(line))
  // Not a line ending in a colon: that only introduces the one that says it
  return lines.find((line) => /^\[\w+\]|^No test files found|\berror\b/i.test(line) && !line.endsWith(':')) ?? lines.at(-1) ?? 'nothing was printed'
}

export const git = (repo: string, ...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 })
export const listed = (words: string) => words.split('\0').filter(Boolean)

function commitCalled(name: string, repo: string): string {
  try {
    return git(repo, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`).trim()
  } catch {
    throw new Error(`There is no commit called “${name}” here`)
  }
}

function leftMain(after: string, repo: string): string {
  try {
    return git(repo, 'merge-base', 'origin/main', after).trim()
  } catch {
    throw new Error('Couldn’t find where this branch left origin/main. Say what to compare with: --before <commit>')
  }
}

export function versions(o: { after?: string; before?: string }, repo = ROOT): { after: string; before: string; files: string[] } {
  if (!o.after) {
    const loose = listed(git(repo, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all')).length
    if (loose) throw new Error(`Commit first: ${loose === 1 ? '1 file isn’t' : `${loose} files aren’t`} committed`)
  }
  const after = commitCalled(o.after ?? 'HEAD', repo)
  const before = o.before ? commitCalled(o.before, repo) : leftMain(after, repo)
  const files = listed(git(repo, 'diff', '--name-only', '-z', '--no-renames', before, after))
  if (!files.length) throw new Error('Nothing to check: the two versions hold the same files')
  return { after, before, files }
}

function used(path: string) {
  const now = new Date()
  utimesSync(path, now, now)
}

/** Makes a folder beside its final name and renames it into place, so that a check cut short, or two at once, never leave half a one. */
export async function made(path: string, make: (part: string) => Promise<void>) {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    const part = mkdtempSync(join(dirname(path), `.${basename(path)}-`))
    try {
      await make(part)
      try {
        renameSync(part, path)
      } catch (e) {
        if (!existsSync(path)) throw e // otherwise another check got there first, and theirs will do
      }
    } finally {
      rmSync(part, { recursive: true, force: true })
    }
  }
  used(path)
}

async function must(command: string, args: string[], cwd: string, limit: number) {
  const { ok, out } = await run(command, args, { cwd, limit })
  if (!ok) throw new Error(`${command} ${args[0]} didn’t work: ${why(out)}`)
}

/** Packages are installed once for each `package-lock.json`, and shared by every copy that has it. */
async function packages(copy: string): Promise<string | null> {
  const lock = join(copy, 'package-lock.json')
  if (!existsSync(lock)) return null
  const at = join(HOME, 'packages', createHash('sha256').update(readFileSync(lock)).digest('hex').slice(0, 12))
  await made(at, async (part) => {
    for (const file of ['package.json', 'package-lock.json', '.npmrc']) if (existsSync(join(copy, file))) copyFileSync(join(copy, file), join(part, file))
    await must('npm', ['ci'], part, 600)
    mkdirSync(join(part, 'node_modules'), { recursive: true }) // npm makes none when there is nothing to install
  })
  return join(at, 'node_modules')
}

async function link(copy: string) {
  const from = await packages(copy)
  if (!from) return
  const at = join(copy, 'node_modules')
  // Left alone when it is right, as another check may be copying this folder
  try {
    if (readlinkSync(at) === from) return
  } catch { /* there is none yet */ }
  const part = join(copy, `.node_modules-${process.pid}`)
  rmSync(part, { force: true })
  symlinkSync(from, part)
  renameSync(part, at)
}

export async function unpack(commit: string, repo = ROOT): Promise<Version> {
  const full = commitCalled(commit, repo)
  const folder = join(HOME, 'copies', full)
  await made(folder, async (part) => {
    const tar = `${part}.tar`
    try {
      await must('git', ['archive', '--format=tar', `--output=${tar}`, full], repo, 120)
      await must('tar', ['-xf', tar], part, 120)
    } finally {
      rmSync(tar, { force: true })
    }
  })
  await link(folder) // every time: the packages may have been cleared away since
  return { commit: full, folder }
}

/** Works in an empty folder that nobody else uses, and deletes it. */
export async function temporary<T>(name: string, work: (folder: string) => Promise<T>): Promise<T> {
  mkdirSync(join(HOME, 'scratch'), { recursive: true })
  const folder = mkdtempSync(join(HOME, 'scratch', `${name}-`))
  own.add(folder)
  try {
    return await work(folder)
  } finally {
    discard(folder)
  }
}

/** Works in a copy of its own: Vite refuses to build one folder twice at once, and two builds would write to one `dist`. */
export function scratch<T>(v: Version, work: (folder: string) => Promise<T>): Promise<T> {
  return temporary(v.commit.slice(0, 7), (folder) => {
    // The packages come along as the link they are. A link another check is half way through making doesn't.
    cpSync(v.folder, folder, { recursive: true, verbatimSymlinks: true, filter: (from) => !basename(from).startsWith('.node_modules-') })
    return work(folder)
  })
}

/** The app as the live site builds it, with that version's `vercel.json` beside `index.html`. */
export async function build(v: Version): Promise<string> {
  const to = join(HOME, 'built', v.commit)
  await made(to, (part) => scratch(v, async (folder) => {
    const args = ['--no-install', 'vite', 'build', '--manifest', '--outDir', part, '--emptyOutDir']
    const { ok, out } = await run('npx', args, { cwd: folder, limit: 600, env: { VERCEL_ENV: 'production' } })
    if (!ok) throw new Error(`Version ${v.commit.slice(0, 7)} didn’t build: ${why(out)}`)
    if (existsSync(join(folder, 'vercel.json'))) copyFileSync(join(folder, 'vercel.json'), join(part, 'vercel.json'))
  }))
  return to
}

const TOOLS = fileURLToPath(new URL('.', import.meta.url))

/**
 * The page that draws the standard sets (`drawing/`), built with `@app` meaning that version's `src`. `tools` is the
 * folder that holds the page: the one that is running, or an older version's own where that one's renderer needs it.
 */
export async function buildDrawing(v: Version, tools = TOOLS): Promise<string> {
  const page = join(tools, 'drawing'), sets = join(tools, 'sets.json')
  // Named for the page as well as the version, or a change to the page would go unnoticed
  const hash = createHash('sha256')
  for (const file of [...readdirSync(page).sort().map((name) => join(page, name)), sets]) hash.update(basename(file)).update(readFileSync(file))
  const to = join(HOME, 'drawing', `${v.commit}-${hash.digest('hex').slice(0, 12)}`)
  await made(to, (part) => scratch(v, async (folder) => {
    const at = join(folder, 'check-page')
    for (const kind of ['drawing', 'sums']) cpSync(join(tools, kind), join(at, kind), { recursive: true })
    const config = {
      root: join(at, 'drawing'), base: './', resolve: { alias: { '@app': join(folder, 'src') } },
      build: { outDir: part, emptyOutDir: true, target: 'es2023', chunkSizeWarningLimit: 5000, assetsInlineLimit: 0 },
    }
    writeFileSync(join(at, 'vite.config.mjs'), `export default ${JSON.stringify(config)}\n`)
    const { ok, out } = await run('npx', ['--no-install', 'vite', 'build', '--config', join(at, 'vite.config.mjs')], { cwd: folder, limit: 600 })
    if (!ok) throw new Error(`The page that draws the photo didn’t build with version ${v.commit.slice(0, 7)}: ${why(out)}`)
    copyFileSync(sets, join(part, 'sets.json'))
  }))
  return to
}

/** Deletes what hasn't been used for 14 days: copies, builds, drawing pages, reports, packages, the programs for Safari's engine, and anything left half made. */
export function tidy() {
  for (const folder of [HOME, ...['copies', 'built', 'drawing', 'reports', 'packages', 'scratch'].map((kind) => join(HOME, kind))]) {
    if (!existsSync(folder)) continue
    for (const name of readdirSync(folder)) {
      // The programs stand in `HOME` itself, beside what the map services said, which is kept for good
      if (folder === HOME && !name.includes('safari-')) continue
      try {
        if (Date.now() - statSync(join(folder, name)).mtimeMs <= UNUSED) continue
        // Out of the way in one step first, so that a check cut short here can't leave half of it under its name
        const going = join(folder, `.going-${name}`)
        renameSync(join(folder, name), going)
        rmSync(going, { recursive: true, force: true })
      } catch { /* another check is tidying too */ }
    }
  }
}
