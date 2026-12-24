/** `npm run check`: compares a finished job with the version it started from, and writes a report. */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync, writeSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ALWAYS, CALLED, needed, unseen, type Check } from './sums/needed.ts'
import { report, type Finding } from './sums/report.ts'
import { HOME, build, run, scratch, stopAll, tidy, unpack, versions, why, type Version } from './versions.ts'

/** What every check is handed. */
export interface Job {
  before: string
  after: string
  files: string[]
  folder: string // the report's, for pictures and anything else to look at
  unpack(commit: string): Promise<Version>
  build(version: Version): Promise<string>
  broken?: boolean // the new version doesn't build
}

const EVERY = Object.keys(CALLED) as Check[]
const NEEDS_BUILD: Check[] = ['screens', 'sets', 'photo', 'time', 'size', 'ipad']
// In seconds
const TESTS = 15 * 60
const ALONE = 5 * 60
const BUILD = 10 * 60
const AGAIN = 5 // tests run again by themselves, at most
const NAMED = 5 // skipped tests named, at most

const oneLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim()
const found = (verdict: Finding['verdict'], says: string, see?: string): Finding => ({ check: 'tests', verdict, says, ...(see && { see: [see] }) })

// Each file is written beside its name and renamed, so that there is never half a report
function keep(path: string, text: string) {
  writeFileSync(`${path}.part`, text)
  renameSync(`${path}.part`, path)
}

interface Named { file: string; name: string[] }
interface Tried extends Named { passed: boolean; why: string[] }
interface Results {
  tried: Tried[] // passed or failed
  skipped: Named[]
  unloaded: { file: string; message: string }[]
  failedGroups: number // files and `describe`s
}

/** Runs Vitest, and reads what it says about each test from the list it writes, not from what it prints. */
async function vitest(cwd: string, command: string, args: string[], list: string, limit: number) {
  // `CI` as on the live site, where a forgotten `.only` fails instead of hiding the other tests
  const ran = await run(command, [...args, '--reporter=default', '--reporter=json', `--outputFile.json=${list}`], { cwd, limit, env: { CI: '1' } })
  return { ...ran, results: read(list, cwd) }
}

function read(list: string, cwd: string): Results {
  let written: any = {}
  try { written = JSON.parse(readFileSync(list, 'utf8')) } catch { /* it never got as far as writing one */ }
  const root = realpathSync(cwd)
  const results: Results = { tried: [], skipped: [], unloaded: [], failedGroups: written.numFailedTestSuites ?? 0 }
  for (const { name, message, assertionResults } of written.testResults ?? []) {
    const file = relative(root, name)
    if (message) results.unloaded.push({ file, message: message.split('\n')[0] })
    for (const t of assertionResults) {
      const test = { file, name: [...t.ancestorTitles, t.title] }
      if (t.status === 'passed' || t.status === 'failed') results.tried.push({ ...test, passed: t.status === 'passed', why: t.failureMessages })
      else results.skipped.push(test)
    }
  }
  return results
}

const ranOut = (t: Tried) => t.why.length > 0 && t.why.every((words) => words.split('\n')[0].includes('Test timed out'))
const called = (t: Named) => `“${t.name.join(' ')}” in ${t.file}`
const fails = (t: Tried) => found('fault', `A test fails: ${called(t)}`, 'tests.txt')

/** A group whose setting up or clearing away fails is only counted, never listed: more failed than the failed tests account for. */
function groupFailed({ tried, unloaded, failedGroups }: Results): boolean {
  const known = new Set(unloaded.map((u) => JSON.stringify([u.file])))
  for (const t of tried.filter((t) => !t.passed)) {
    // The file, and each group above the test
    for (let n = 0; n < t.name.length; n++) known.add(JSON.stringify([t.file, ...t.name.slice(0, n)]))
  }
  return failedGroups > known.size
}

/** A test that only ran out of time gets another go by itself, because long ones do when the Mac is busy. */
async function alone(cwd: string, t: Tried, list: string): Promise<{ wrong: Finding | null; out: string }> {
  // Vitest matches names joined by ` > `, though the list it writes joins them by spaces
  const only = `^${t.name.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' (?:> )?')}$`
  const { ok, out, late, results } = await vitest(cwd, 'npx', ['--no-install', 'vitest', 'run', t.file, '-t', only, '--testTimeout=120000'], list, ALONE)
  const failed = results.tried.filter((again) => !again.passed)
  const unknown = found('not checked', `A test ran out of time, even by itself, so it isn’t known whether it passes: ${called(t)}`, 'tests.txt')
  const judged = () => {
    if (failed.some((again) => !ranOut(again))) return fails(t)
    if (failed.length || late) return unknown
    if (!ok) return found('fault', `${results.tried.length ? 'A test passes by itself, but the run around it fails' : 'A test can’t be run again by itself'}: ${called(t)}`, 'tests.txt')
    // Passing means it was seen to pass: a name that matches nothing also ends well
    return results.tried.length ? null : unknown
  }
  return { wrong: judged(), out }
}

async function faults(cwd: string, folder: string, out: string, results: Results): Promise<Finding[]> {
  const failed = results.tried.filter((t) => !t.passed)
  const wrong = results.unloaded.map((u) => found('fault', `The tests in ${u.file} don’t run: ${u.message}`, 'tests.txt'))
  if (groupFailed(results)) wrong.push(found('fault', `A group of tests fails to start or to finish: ${why(out)}`, 'tests.txt'))
  if ((!failed.length && !wrong.length) || /Unhandled (Errors?|Rejection)/.test(out)) wrong.push(found('fault', `The tests end with an error: ${why(out)}`, 'tests.txt'))
  wrong.push(...failed.filter((t) => !ranOut(t)).map(fails))

  const slow = failed.filter(ranOut), again = slow.slice(0, AGAIN)
  let printed = out
  // One at a time, as they would otherwise slow each other down
  for (const [n, t] of again.entries()) {
    console.log(`Running a test again by itself (${n + 1} of ${again.length}): ${called(t)}`)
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
  const { ok, out, late, results } = await vitest(cwd, 'npm', ['test', '--'], join(folder, 'tests.json'), TESTS)
  keep(join(folder, 'tests.txt'), out)
  if (late) return [found('not checked', `The tests didn’t finish in ${TESTS / 60} minutes`, 'tests.txt')]
  const wrong = ok ? [] : await faults(cwd, folder, out, results)
  const skipped = skips(results.skipped)
  if (wrong.length) return [...wrong, ...skipped]
  // Ending well is not enough: a run with no tests in it does too
  if (!results.tried.length) return skipped.length ? skipped : [found('not checked', 'No test ran, so nothing is known about them', 'tests.txt')]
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

// A check with no line here counts as one that wasn't run
const CHECKS: Partial<Record<Check, (job: Job) => Promise<Finding[]>>> = { tests }

function asked(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { also: { type: 'string', multiple: true }, after: { type: 'string' }, before: { type: 'string' } } })
  const check = (name: string): Check => {
    if (!(EVERY as string[]).includes(name)) throw new Error(`There is no check called “${name}”. The checks are: ${EVERY.join(', ')}`)
    return name as Check
  }
  return { named: positionals.map(check), also: (values.also ?? []).map(check), after: values.after, before: values.before }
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
  console.log(`Checking ${CALLED[check]}…`)
  try {
    const findings = await runs(job)
    // Saying nothing would count as having run, and be named nowhere in the report
    return findings.length ? findings : [{ check, verdict: 'not checked', says: 'It ran but gave no answer' }]
  } catch (e) {
    return [{ check, verdict: 'not checked', says: `Couldn’t run: ${oneLine(e)}` }]
  }
}

let started = false

async function main(args: string[]) {
  const want = asked(args)
  const { after, before, files } = versions(want)
  started = true
  tidy()
  keepAwake()
  const job: Job = { before, after, files, folder: newReport(after), unpack, build }
  const needs = [...ALWAYS, ...needed(files)]
  const wanted = [...(want.named.length ? want.named : needs), ...want.also]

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
  for (const part of unseen(files)) findings.push({ verdict: 'not checked', says: `This job changes ${part}, which no check here tries.` })

  const written = report(findings, { before, after, files, skipped: EVERY.filter((c) => !needs.includes(c) && !wanted.includes(c)) })
  keep(join(job.folder, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`)
  keep(join(job.folder, 'report.md'), written)
  console.log(`\n${written}`)
  return { folder: job.folder, fault: findings.some((f) => f.verdict === 'fault') }
}

/** Ends at once, taking with it everything it started. */
function end(words: string, code: number): never {
  stopAll()
  try { writeSync(1, `Finished: ${words}\n`) } catch { /* nobody is listening */ }
  process.exit(code)
}

// Only when run as the command: the tests load this file too
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => end('stopped before the end, so nothing is checked', code))
  process.on('uncaughtException', (e) => end(`it stopped on an error nobody expected: ${oneLine(e)}`, 2))
  try {
    const { folder, fault } = await main(process.argv.slice(2))
    console.log(`Finished: ${folder}`)
    process.exitCode = fault ? 1 : 0
  } catch (e) {
    end(`couldn’t ${started ? 'finish' : 'start'}. ${oneLine(e)}`, 2)
  }
}
