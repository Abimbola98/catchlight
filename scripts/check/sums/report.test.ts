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

it.each(['fault', 'passed'] as const)('shows ten of a kind at most: %s', (verdict) => {
  const many = (n: number) => report(Array.from({ length: n }, (_, i) => f(verdict, `Number ${i + 1}.`)), about)
  expect(many(10)).not.toContain('more')
  expect(many(13)).toContain('Number 10.')
  expect(many(13)).not.toContain('Number 11.')
  expect(many(13)).toContain('And 3 more, in findings.json beside this report.')
})
