/** `npm run check`: compares a finished job with the version it started from, and writes a report. */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { KEPT, todays, type Figures } from './figures.ts'
import { ipad } from './ipad.ts'
import { keepFile, oldSets } from './oldSets.ts'
import { photo } from './photo.ts'
import { screens } from './screens.ts'
import { sizes, time } from './speed.ts'
import { ALWAYS, CALLED, needed, unseen, type Check } from './sums/needed.ts'
import { report, type Finding } from './sums/report.ts'
import { judgeSize } from './sums/speed.ts'
import { additions, addresses, blocked, commands, goneAgain, GUIDE, guides, inMessages, keys, newFiles, pictures, shipped, inChecks, unkeyed, type Tree } from './sums/rules.ts'
import { keepRefused } from './sums/today.ts'
import { HOME, ROOT, build, git, listed, run, scratch, stopAll, tidy, unpack, versions, why, type Version } from './versions.ts'

/** What every check is handed. */
export interface Job {
  before: string
  after: string
  files: string[]
  folder: string // the report's, for pictures and anything else to look at
  unpack(commit: string): Promise<Version>
  build(version: Version): Promise<string>
  broken?: boolean // the new version doesn't build
  figures: Figures
}

const EVERY = Object.keys(CALLED) as Check[]
const REPORTER = fileURLToPath(new URL('./reporter.mjs', import.meta.url))
// The names of the errors that only mean something ran out of time
const OUT_OF_TIME = ['TestTimeoutError', 'HookTimeoutError']
const NEEDS_BUILD: Check[] = ['screens', 'sets', 'photo', 'time', 'size', 'ipad']
// In seconds
const TESTS = 15 * 60
const ALONE = 5 * 60
const BUILD = 10 * 60
const AGAIN = 5 // tests run again by themselves, at most
const NAMED = 5 // skipped tests named, at most
// Words in these don't show that a name is still in the app: the guides themselves, the lock file and the tests
const VOUCHES_NOT = /\.md$|(^|\/)package-lock\.json$|\.test\.tsx?$|\.mac\.ts$/
// Each commit on its own, oldest first. A merge shows only what it did beyond joining the two sides.
const LOG = ['-c', 'core.quotepath=false', 'log', '--reverse', '--no-renames', '--diff-merges=remerge', '--no-show-signature', '--no-color', '--format=%x01%h']

const oneLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim()
const found = (verdict: Finding['verdict'], says: string, see?: string): Finding => ({ check: 'tests', verdict, says, ...(see && { see: [see] }) })

// What is printed goes through `say` or `end`, and what is written through `keep`, so that no key gets out
const say = (words: string) => console.log(unkeyed(words))

// Each file is written beside its name and renamed, so that there is never half a report
function keep(path: string, text: string) {
  writeFileSync(`${path}.part`, unkeyed(text))
  renameSync(`${path}.part`, path)
}

interface Wrong { name: string; message: string }
interface Named { file: string; name: string[] } // no name: the file itself
interface Tried extends Named { state: string; errors: Wrong[] }
interface Results {
  tests: Tried[]
  groups: (Named & { errors: Wrong[] })[] // those that failed to start or to finish
  loose: Wrong[] // errors that nobody caught
}

/** Runs Vitest, and has our own reporter write down what it found, so that nothing is read from what it prints. */
async function vitest(cwd: string, command: string, args: string[], list: string, limit: number) {
  // `CI` as on the live site, where a forgotten `.only` fails instead of hiding the other tests
  const ran = await run(command, [...args, '--reporter=default', `--reporter=${REPORTER}`], { cwd, limit, env: { CI: '1', CHECK_LIST: list } })
  return { ...ran, results: read(list) }
}

function read(list: string): Results {
  try {
    const text = readFileSync(list, 'utf8')
    keep(list, text) // the reporter wrote it as the tests had it
    return JSON.parse(text)
  } catch {
    return { tests: [], groups: [], loose: [] } // it never got as far as writing one
  }
}

const ran = (t: Tried) => t.state === 'passed' || t.state === 'failed'
const failing = (results: Results) => results.tests.filter((t) => t.state === 'failed')
const ranOut = (errors: Wrong[]) => errors.length > 0 && errors.every((e) => OUT_OF_TIME.includes(e.name))
const firstLine = (e: Wrong) => e.message.split('\n')[0] || e.name
const called = (t: Named) => (t.name.length ? `“${t.name.join(' ')}” in ${t.file}` : t.file)
const fails = (t: Tried) => found('fault', `A test fails: ${called(t)}`, 'tests.txt')

function groupFault(g: Results['groups'][number]): Finding {
  if (ranOut(g.errors)) return found('not checked', `A group of tests ran out of time starting or finishing, so it isn’t known whether it works: ${called(g)}`, 'tests.txt')
  const which = g.name.length ? `${called(g)} fails` : `The tests in ${g.file} fail`
  return found('fault', `${which} to start or to finish: ${firstLine(g.errors.find((e) => !OUT_OF_TIME.includes(e.name))!)}`, 'tests.txt')
}

/** A test that only ran out of time gets another go by itself, because long ones do when the Mac is busy. */
async function alone(cwd: string, t: Tried, list: string): Promise<{ wrong: Finding | null; out: string }> {
  // Vitest matches the names of the groups and the test joined by ` > `, and older ones by a space
  const only = `^${t.name.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' (?:> )?')}$`
  const longer = ['--testTimeout=120000', '--hookTimeout=120000']
  const { ok, out, late, results } = await vitest(cwd, 'npx', ['--no-install', 'vitest', 'run', t.file, '-t', only, ...longer], list, ALONE)
  const failed = failing(results)
  const judged = () => {
    if (failed.some((again) => !ranOut(again.errors))) return fails(t)
    // Passing means it was seen to pass: a name that matches nothing also ends well
    if (ok && !late && !failed.length && results.tests.some((again) => again.state === 'passed')) return null
    return found('not checked', `A test ran out of time, and running it by itself didn’t settle whether it passes: ${called(t)}`, 'tests.txt')
  }
  return { wrong: judged(), out }
}

async function faults(cwd: string, folder: string, { ok, out, results }: { ok: boolean; out: string; results: Results }): Promise<Finding[]> {
  const failed = failing(results)
  const slow = failed.filter((t) => ranOut(t.errors)), again = slow.slice(0, AGAIN)
  const wrong = [
    ...results.groups.map(groupFault),
    ...results.loose.map((e) => found('fault', `The tests end with an error that nobody caught: ${firstLine(e)}`, 'tests.txt')),
    ...failed.filter((t) => !ranOut(t.errors)).map(fails),
  ]
  if (!ok && !wrong.length && !failed.length) wrong.push(found('fault', `The tests end with an error: ${why(out)}`, 'tests.txt'))

  let printed = out
  // One at a time, as they would otherwise slow each other down
  for (const [n, t] of again.entries()) {
    say(`Running a test again by itself (${n + 1} of ${again.length}): ${called(t)}`)
    const rerun = await alone(cwd, t, join(folder, `tests-again-${n + 1}.json`))
    printed += `\n--- Run again by itself: ${called(t)}\n${rerun.out}`
    keep(join(folder, 'tests.txt'), printed)
    if (rerun.wrong) wrong.push(rerun.wrong)
  }
  const left = slow.length - again.length
  if (left) wrong.push(found('not checked', `${left} more ${left === 1 ? 'test ran out of time and wasn’t' : 'tests ran out of time and weren’t'} run again, so it isn’t known whether ${left === 1 ? 'it passes' : 'they pass'}`, 'tests.txt'))
  return wrong
}

function skips(skipped: Named[]): Finding[] {
  if (!skipped.length) return []
  const n = skipped.length, more = n > NAMED ? ` and ${n - NAMED} more` : ''
  return [found('not checked', `${n === 1 ? '1 test was skipped, so it wasn’t' : `${n} tests were skipped, so they weren’t`} checked: ${skipped.slice(0, NAMED).map(called).join(', ')}${more}`, 'tests.txt')]
}

async function suite(cwd: string, folder: string): Promise<Finding[]> {
  const first = await vitest(cwd, 'npm', ['test', '--'], join(folder, 'tests.json'), TESTS)
  keep(join(folder, 'tests.txt'), first.out)
  if (first.late) return [found('not checked', `The tests didn’t finish in ${TESTS / 60} minutes`, 'tests.txt')]
  const wrong = await faults(cwd, folder, first)
  const { tests } = first.results
  const skipped = skips(tests.filter((t) => !ran(t)))
  if (wrong.length) return [...wrong, ...skipped]
  // Ending well is not enough: a run with no tests in it does too
  if (!tests.some(ran)) return skipped.length ? skipped : [found('not checked', 'No test ran, so nothing is known about them', 'tests.txt')]
  return [found('passed', skipped.length ? 'The other tests pass' : 'The tests pass'), ...skipped]
}

async function builds(cwd: string, job: Job): Promise<Finding> {
  const { ok, out, late } = await run('npm', ['run', 'build'], { cwd, limit: BUILD })
  keep(join(job.folder, 'build.txt'), out)
  if (ok) return found('passed', 'The app builds')
  if (late) return found('not checked', `The build didn’t finish in ${BUILD / 60} minutes`, 'build.txt')
  job.broken = true
  return found('fault', `The app doesn’t build: ${why(out)}`, 'build.txt')
}

/** The tests, then the build: side by side, the tests that time things would fail. */
export async function tests(job: Job): Promise<Finding[]> {
  return scratch(await job.unpack(job.after), async (folder) => [...(await suite(folder, job.folder)), await builds(folder, job)])
}

/** A commit’s files, read from git: the folder the check runs from may stand on another one. */
function at(commit: string) {
  const tracked = listed(git(ROOT, 'ls-tree', '-r', '-z', '--name-only', commit))
  const has = new Set(tracked)
  return { tracked, has: (path: string) => has.has(path), read: (path: string) => (has.has(path) ? git(ROOT, 'show', `${commit}:${path}`) : '') }
}

/** Reads the whole of the new version, as a file that still has the address needn't have changed. */
function noLongerAllowed(old: ReturnType<typeof at>, now: ReturnType<typeof at>): Finding[] {
  try {
    return blocked(now.tracked.filter(shipped).map((path) => ({ path, text: now.read(path) })), old.read('vercel.json'), now.read('vercel.json'))
  } catch (e) {
    return [{ check: 'rules', verdict: 'not checked', says: oneLine(e) }] // and what the other rules found still stands
  }
}

async function workingRules({ before, after, files }: Job): Promise<Finding[]> {
  const old = at(before), now = at(after)
  const changed = files.map((path) => ({ path, before: old.read(path), after: now.read(path) }))
  const log = (...how: string[]) => git(ROOT, ...LOG, ...how, `${before}..${after}`)
  const lines = additions(log('-p', '-U0', '--text', '--no-ext-diff', '--no-textconv', '--default-prefix'))
  const made = newFiles(log('--diff-filter=A', '--name-only', '-z'))
  const wrong = [
    ...keys(changed),
    ...pictures(files.filter(now.has)),
    ...goneAgain(lines, made, changed, now),
    // Messages only: asking how to show merges would bring their lines too
    ...inMessages(log('--no-diff-merges', '--format=%x01%h%x00%B')),
    ...addresses(changed, now.read('vercel.json'), now.read('README.md'), old.tracked.filter(shipped).map(old.read)),
    ...noLongerAllowed(old, now),
    ...commands(old.read('package.json'), now.read('package.json')),
  ]
  return wrong.length ? wrong : [{ check: 'rules', verdict: 'passed', says: 'No keys or photos, no new outside address written out in the code that isn’t listed, and none that vercel.json no longer allows' }]
}

/** A version’s guides, and all that their names can stand for. */
function guided(commit: string): Tree {
  const { tracked, has, read } = at(commit)
  const text = (paths: string[]) => paths.map(read).filter((words) => !words.includes('\0')).join('\n')
  const vouching = tracked.filter((path) => !VOUCHES_NOT.test(path))
  const code = text(vouching.filter((path) => !inChecks(path))), checks = text(vouching.filter(inChecks))
  const scripts = Object.keys(JSON.parse(has('package.json') ? read('package.json') : '{}').scripts ?? {})
  return { tracked, code, checks, scripts, guides: tracked.filter((path) => GUIDE.test(path)).map((path) => ({ path, text: read(path) })) }
}

async function guideNames({ before, after }: Job): Promise<Finding[]> {
  return guides(guided(before), guided(after))
}

async function everyScreen({ before, after, folder, unpack, build }: Job): Promise<Finding[]> {
  return screens(await build(await unpack(before)), await build(await unpack(after)), folder)
}

async function savedSets({ before, after, folder, unpack, build }: Job): Promise<Finding[]> {
  return oldSets(await build(await unpack(before)), await build(await unpack(after)), folder)
}

async function thePhoto({ before, after, files, folder, unpack, figures }: Job): Promise<Finding[]> {
  return photo(await unpack(before), await unpack(after), folder, files, figures)
}

async function theTime({ before, after, files, unpack, figures }: Job): Promise<Finding[]> {
  const { findings, ms } = await time(await unpack(before), await unpack(after), files)
  figures.measured.ms = ms as Record<'chrome' | 'safari', number>
  return findings
}

async function theSize({ before, after, unpack, build, figures }: Job): Promise<Finding[]> {
  const old = sizes(await build(await unpack(before))), now = sizes(await build(await unpack(after)))
  figures.before.sizes = old
  figures.measured.sizes = now
  return [judgeSize(old, now)]
}

// A check with no line here counts as one that wasn't run
const CHECKS: Partial<Record<Check, (job: Job) => Promise<Finding[]>>> = { tests, rules: workingRules, names: guideNames, screens: everyScreen, sets: savedSets, photo: thePhoto, time: theTime, size: theSize, ipad: async (job) => [await ipad(await job.unpack(job.after))] }

function asked(args: string[]) {
  const text = { type: 'string' } as const
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { also: { type: 'string', multiple: true }, after: text, before: text, 'keep-set': text, keep: { type: 'boolean' } } })
  const keep = values['keep-set']
  if (keep !== undefined && args.length > (args.includes('--keep-set') ? 2 : 1)) throw new Error('--keep-set goes by itself, with the release’s commit and nothing else')
  const check = (name: string): Check => {
    if (!(EVERY as string[]).includes(name)) throw new Error(`There is no check called “${name}”. The checks are: ${EVERY.join(', ')}`)
    return name as Check
  }
  return { keep, today: !!values.keep, named: positionals.map(check), also: (values.also ?? []).map(check), after: values.after, before: values.before }
}

function newReport(commit: string): string {
  const at = new Date(), two = (n: number) => String(n).padStart(2, '0')
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
  const name = `${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}-${commit.slice(0, 7)}`
  mkdirSync(join(HOME, 'reports'), { recursive: true })
  for (let n = 1; ; n++) {
    const folder = join(HOME, 'reports', n > 1 ? `${name}-${n}` : name)
    try {
      mkdirSync(folder)
      return folder
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
}

// The Mac mustn't sleep in the middle. It lets go by itself when this process ends.
const keepAwake = () => spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {}).unref()

export async function runCheck(check: Check, job: Job, runs = CHECKS[check]): Promise<Finding[] | null> {
  if (!runs) return null
  if (job.broken && NEEDS_BUILD.includes(check)) return [{ check, verdict: 'not checked', says: 'Not run, because the app doesn’t build' }]
  say(`Checking ${CALLED[check]}…`)
  try {
    const findings = await runs(job)
    // Saying nothing would count as having run, and be named nowhere in the report
    return findings.length ? findings : [{ check, verdict: 'not checked', says: 'It ran but gave no answer' }]
  } catch (e) {
    return [{ check, verdict: 'not checked', says: `Couldn’t run: ${oneLine(e)}` }]
  }
}

let started = false

/** What there is to say at the end, and the code to end with. */
async function main(args: string[]): Promise<{ words: string; code: number }> {
  const want = asked(args)
  if (want.keep !== undefined) {
    keepAwake()
    return { words: (await keepFile(want.keep)).says, code: 0 }
  }
  const { after, before, files } = versions(want)
  const refused = want.today ? keepRefused(after, git(ROOT, 'rev-parse', 'HEAD').trim()) : null
  if (refused) throw new Error(refused)
  started = true
  tidy()
  keepAwake()
  const job: Job = { before, after, files, folder: newReport(after), unpack, build, figures: { measured: {}, before: {} } }
  const needs = [...ALWAYS, ...needed(files)]
  const wanted = [...(want.named.length ? want.named : needs), ...want.also, ...(want.today ? KEPT : [])]

  const findings: Finding[] = []
  const ran = new Set<Check>()
  for (const check of EVERY.filter((c) => wanted.includes(c))) {
    const results = await runCheck(check, job)
    if (!results) continue
    ran.add(check)
    findings.push(...results)
  }
  for (const check of EVERY.filter((c) => (needs.includes(c) || wanted.includes(c)) && !ran.has(c))) {
    const says = job.broken && NEEDS_BUILD.includes(check) ? 'Not run, because the app doesn’t build' : 'Not run this time'
    findings.push({ check, verdict: 'not checked', says })
  }
  findings.push(...todays(job.figures, findings, { before, after }, want.today))
  for (const says of unseen(files)) findings.push({ verdict: 'not checked', says })

  const written = report(findings, { before, after, files, skipped: EVERY.filter((c) => !needs.includes(c) && !wanted.includes(c)) })
  keep(join(job.folder, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`)
  keep(join(job.folder, 'report.md'), written)
  say(`\n${written}`)
  return { words: job.folder, code: findings.some((f) => f.verdict === 'fault') ? 1 : 0 }
}

/** Ends at once, taking with it everything it started. */
function end(words: string, code: number): never {
  stopAll()
  try { writeSync(1, unkeyed(`Finished: ${words}\n`)) } catch { /* nobody is listening */ }
  process.exit(code)
}

// Only when run as the command: the tests load this file too
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => end('stopped before the end, so nothing is checked', code))
  process.on('uncaughtException', (e) => end(`it stopped on an error nobody expected: ${oneLine(e)}`, 2))
  try {
    const { words, code } = await main(process.argv.slice(2))
    say(`Finished: ${words}`)
    process.exitCode = code
  } catch (e) {
    end(`couldn’t ${started ? 'finish' : 'start'}. ${oneLine(e)}`, 2)
  }
}
