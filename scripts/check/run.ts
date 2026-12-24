/** `npm run check`: compares a finished job with the version it started from, and writes a report. */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync, writeSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ALWAYS, CALLED, needed, unseen, type Check } from './sums/needed.ts'
import { report, type Finding } from './sums/report.ts'
import { HOME, build, run, stopAll, tidy, unpack, versions, why, type Version } from './versions.ts'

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

const oneLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim()
const found = (verdict: Finding['verdict'], says: string, see?: string): Finding => ({ check: 'tests', verdict, says, ...(see && { see: [see] }) })

// Each file is written beside its name and renamed, so that there is never half a report
function keep(path: string, text: string) {
  writeFileSync(`${path}.part`, text)
  renameSync(`${path}.part`, path)
}

interface Tried { file: string; name: string[]; passed: boolean; why: string[] }
interface Results { tried: Tried[]; unloaded: { file: string; message: string }[] }

/** Runs Vitest, and reads what it says about each test from the list it writes, not from what it prints. */
async function vitest(cwd: string, command: string, args: string[], list: string, limit: number) {
  const ran = await run(command, [...args, '--reporter=default', '--reporter=json', `--outputFile.json=${list}`], { cwd, limit })
  return { ...ran, results: read(list, cwd) }
}

function read(list: string, cwd: string): Results {
  let files: any[] = []
  try { files = JSON.parse(readFileSync(list, 'utf8')).testResults } catch { /* it never got as far as writing one */ }
  const root = realpathSync(cwd)
  const results: Results = { tried: [], unloaded: [] }
  for (const { name, message, assertionResults } of files) {
    const file = relative(root, name)
    if (message) results.unloaded.push({ file, message: message.split('\n')[0] })
    for (const t of assertionResults) {
      if (t.status !== 'passed' && t.status !== 'failed') continue
      results.tried.push({ file, name: [...t.ancestorTitles, t.title], passed: t.status === 'passed', why: t.failureMessages })
    }
  }
  return results
}

const ranOut = (t: Tried) => t.why.length > 0 && t.why.every((words) => words.split('\n')[0].includes('Test timed out'))
const called = (t: Tried) => `“${t.name.join(' ')}” in ${t.file}`
const fails = (t: Tried) => found('fault', `A test fails: ${called(t)}`, 'tests.txt')

/** A test that only ran out of time gets another go by itself, because long ones do when the Mac is busy. */
async function alone(cwd: string, t: Tried, list: string): Promise<Finding | null> {
  // Vitest matches names joined by ` > `, though the list it writes joins them by spaces
  const only = `^${t.name.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' (?:> )?')}$`
  const { ok, late, results } = await vitest(cwd, 'npx', ['--no-install', 'vitest', 'run', t.file, '-t', only, '--testTimeout=120000'], list, ALONE)
  const wrong = results.tried.filter((again) => !again.passed)
  if (wrong.some((again) => !ranOut(again))) return fails(t)
  // Passing means it was seen to pass: a name that matches nothing also ends well
  if (ok && !late && results.tried.length) return null
  return found('not checked', `A test ran out of time, even by itself, so it isn’t known whether it passes: ${called(t)}`, 'tests.txt')
}

async function suite(cwd: string, folder: string): Promise<Finding[]> {
  const { ok, out, late, results } = await vitest(cwd, 'npm', ['test', '--'], join(folder, 'tests.json'), TESTS)
  keep(join(folder, 'tests.txt'), out)
  if (late) return [found('not checked', `The tests didn’t finish in ${TESTS / 60} minutes`, 'tests.txt')]
  const passed = [found('passed', 'The tests pass')]
  if (ok) return passed

  const failed = results.tried.filter((t) => !t.passed)
  const wrong = results.unloaded.map((u) => found('fault', `The tests in ${u.file} don’t run: ${u.message}`, 'tests.txt'))
  if ((!failed.length && !wrong.length) || /Unhandled (Errors?|Rejection)/.test(out)) wrong.push(found('fault', `The tests end with an error: ${why(out)}`, 'tests.txt'))
  // One at a time, as they would otherwise slow each other down
  for (const [n, t] of failed.entries()) {
    const again = ranOut(t) ? await alone(cwd, t, join(folder, `tests-again-${n + 1}.json`)) : fails(t)
    if (again) wrong.push(again)
  }
  return wrong.length ? wrong : passed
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
  const { folder } = await job.unpack(job.after)
  return [...(await suite(folder, job.folder)), await builds(folder, job)]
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

async function runCheck(check: Check, job: Job): Promise<Finding[] | null> {
  const runs = CHECKS[check]
  if (!runs) return null
  if (job.broken && NEEDS_BUILD.includes(check)) return [{ check, verdict: 'not checked', says: 'Not run, because the app doesn’t build' }]
  console.log(`Checking ${CALLED[check]}…`)
  try {
    return await runs(job)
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
