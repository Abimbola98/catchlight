import { expect, it } from 'vitest'
import { type About, type Finding, type Verdict, headline, report } from './report.ts'

const f = (verdict: Verdict, says = 'x'): Finding => ({ check: 'photo', verdict, says })
const about: About = { before: 'a', after: 'b', files: ['README.md'], skipped: [] }

it('never says passed while something was not checked', () => {
  expect(headline([])).toBe('Not fully checked')
  expect(headline([f('passed'), f('not checked')])).toBe('Not fully checked')
  expect(headline([f('look'), f('ask'), f('not checked')])).toBe('Not fully checked')
  expect(headline([f('not checked'), f('fault')])).toBe('1 fault found')
  expect(headline([f('fault'), f('fault'), f('look')])).toBe('2 faults found')
  expect(headline([f('passed'), f('look'), f('ask')])).toBe('No faults found, 2 things to look at')
  expect(headline([f('passed'), f('ask')])).toBe('No faults found, 1 thing to look at')
  expect(headline([f('passed')])).toBe('Passed')
})

it('says what was left out, and what no check can reach', () => {
  const says = report([f('passed')], { ...about, skipped: ['ipad'] })
  expect(says).toContain('Not needed for this change: the simulated iPad.')
  expect(says).toContain("Never checked here: Google's real city, a real phone, a real older iPad.")
})

it('says when a job changed the checks themselves', () =>
  expect(report([], { ...about, files: ['scripts/check/photo.ts'] })).toContain('This job changes the checks themselves: scripts/check/photo.ts'))

it('counts the Checker’s own instructions, and the list of tests to run, as checks', () => {
  const files = ['.claude/agents/checker.md', 'vite.config.ts', 'README.md']
  expect(report([], { ...about, files })).toContain('This job changes the checks themselves: .claude/agents/checker.md, vite.config.ts\n')
})

it('lists the worst first, and leaves out what there is none of', () => {
  const says = report([f('passed', 'P.'), f('not checked', 'N.'), f('look', 'L.'), f('ask', 'A.'), f('fault', 'F.')], about)
  expect(says.match(/^## .*/gm)).toEqual(['## Faults', '## For you to decide', '## To look at', '## Not checked', '## Passed'])
  expect(says).toContain('- The photo: F.')
  expect(report([f('passed')], about).match(/^## .*/gm)).toEqual(['## Passed'])
  expect(report([], about)).not.toContain('##')
})

it('puts no name in front of what is about the job as a whole', () => {
  const says = 'This job changes syncing between devices, which no check here tries.'
  expect(report([{ verdict: 'not checked', says }], about)).toContain(`## Not checked\n\n- ${says}\n`)
})

it('keeps what passed when the same check has something unchecked', () => {
  const says = report([f('passed', 'All six sets match.'), f('not checked', 'No check here tries syncing.')], about)
  expect(says).toContain('## Passed\n\nAll six sets match.')
})

it('puts what passed on one line', () => {
  const says = report([f('passed', 'Set opened at 390 px'), f('passed', 'All tests passed.')], about)
  expect(says).toContain('## Passed\n\nSet opened at 390 px. All tests passed.\n')
})

it('shows the files that go with a finding', () => {
  const see = ['before.png', 'after.png']
  expect(report([{ ...f('look'), see }], about)).toContain('- The photo: x\n  See: before.png, after.png')
  expect(report([{ ...f('passed', 'Opened.'), see }], about)).toContain('Opened. (See: before.png, after.png)')
})

const many = (n: number, check: Finding['check'], verdict: Verdict = 'fault'): Finding[] => Array.from({ length: n }, (_, i) => ({ check, verdict, says: `${check} ${i + 1}.` }))

it.each(['fault', 'ask', 'look', 'not checked'] as const)('shows ten from each check at most: %s', (verdict) => {
  expect(report(many(10, 'names', verdict), about)).not.toContain('more')
  const says = report([...many(13, 'names', verdict), ...many(1, 'photo', verdict), ...many(11, 'screens', verdict)], about)
  expect(says).toContain('names 10.')
  expect(says).not.toContain('names 11.')
  expect(says).toContain('- The photo: photo 1.')
  expect(says).toContain('- And 3 more about the names in the guides, in findings.json beside this report.')
  expect(says).toContain('screens 10.')
  expect(says).not.toContain('screens 11.')
  expect(says).toContain('- And 1 more about the screens, in findings.json beside this report.')
})

it('never cuts what passed, or what is about the job as a whole', () => {
  expect(report(many(13, 'screens', 'passed'), about)).toContain('screens 13.')
  const whole = report(many(13, undefined, 'not checked'), about)
  expect(whole).toContain('- undefined 13.')
  expect(whole).not.toContain('more')
})

const PHOTO = 'The pictures of the screens leave the photo out on purpose: it has checks of its own.'

it.each(['passed', 'fault', 'look'] as const)('says that the photo is left out of the pictures whenever the screens ran: %s', (verdict) =>
  expect(report(many(1, 'screens', verdict), about)).toContain(`\n\n${PHOTO}\n\n`))

it('says it too where nothing was checked but a picture was saved', () => {
  const says = report([{ check: 'screens', verdict: 'not checked', says: 'x', see: ['screens/set.png'] }], about)
  expect(says).toContain(`\n\n${PHOTO}\n\n`)
  expect(report([{ check: 'screens', verdict: 'not checked', says: 'x', see: ['screens.txt'] }], about)).not.toContain(PHOTO)
})

it('says nothing of those pictures where there are none', () => {
  expect(report([f('passed')], about)).not.toContain(PHOTO)
  expect(report(many(1, 'screens', 'not checked'), about)).not.toContain(PHOTO)
})
