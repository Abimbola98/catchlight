import { CALLED, type Check } from './needed.ts'

export type Engine = 'chrome' | 'safari'
// 'look' is a change to set against the note, 'ask' is for the owner to decide
export type Verdict = 'passed' | 'fault' | 'look' | 'ask' | 'not checked'
export interface Finding { check?: Check; verdict: Verdict; says: string; see?: string[] } // no check: about the job as a whole
export interface About { before: string; after: string; files: string[]; skipped: Check[] } // skipped: not needed for this change

const MOST = 10
// Outside `scripts/check`, but these too decide what gets checked: vite.config.ts says which tests run
const ALSO_CHECKS = ['.claude/agents/checker.md', 'vite.config.ts']

const LISTS: [Verdict, string][] = [
  ['fault', 'Faults'],
  ['ask', 'For you to decide'],
  ['look', 'To look at'],
  ['not checked', 'Not checked'],
]

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function headline(findings: Finding[]): string {
  const count = (...verdicts: Verdict[]) => findings.filter((f) => verdicts.includes(f.verdict)).length
  if (count('fault')) return `${many(count('fault'), 'fault')} found`
  if (!findings.length || count('not checked')) return 'Not fully checked'
  const toLookAt = count('look', 'ask')
  return toLookAt ? `No faults found, ${many(toLookAt, 'thing')} to look at` : 'Passed'
}

function item({ check, says, see }: Finding): string {
  const name = check ? `${CALLED[check][0].toUpperCase()}${CALLED[check].slice(1)}: ` : ''
  const line = `- ${name}${says}`
  return see?.length ? `${line}\n  See: ${see.join(', ')}` : line
}

/** Ten from each check, so that one with a lot to say can't hide another's. What is about the job as a whole is all shown. */
function list(all: Finding[]): string {
  const of = (check?: Check) => all.filter((f) => f.check === check)
  const shown = all.filter((f) => !f.check || of(f.check).indexOf(f) < MOST)
  const more = [...new Set(all.map((f) => f.check))].flatMap((check) =>
    check && of(check).length > MOST ? [`- And ${of(check).length - MOST} more about ${CALLED[check]}, in findings.json beside this report.`] : [])
  return [...shown.map(item), ...more].join('\n')
}

function sentence({ says, see }: Finding): string {
  const ended = /[.!?]$/.test(says) ? says : `${says}.`
  return see?.length ? `${ended} (See: ${see.join(', ')})` : ended
}

export function report(findings: Finding[], about: About): string {
  const of = (verdict: Verdict) => findings.filter((f) => f.verdict === verdict)
  const checks = about.files.filter((file) => file.startsWith('scripts/check/') || ALSO_CHECKS.includes(file))
  const passed = of('passed')
  // Pictures can be there though nothing was settled, as when the map gave no answer
  const pictured = findings.some((f) => f.check === 'screens' && (f.verdict !== 'not checked' || f.see?.some((file) => file.endsWith('.png'))))
  const parts = [
    `# ${headline(findings)}`,
    `Compared ${about.before.slice(0, 7)} (before) with ${about.after.slice(0, 7)} (after). ${many(about.files.length, 'file')} changed.`,
    checks.length ? `This job changes the checks themselves: ${checks.join(', ')}` : '',
    ...LISTS.map(([verdict, title]) => (of(verdict).length ? `## ${title}\n\n${list(of(verdict))}` : '')),
    passed.length ? `## Passed\n\n${passed.map(sentence).join(' ')}` : '',
    pictured ? 'The pictures of the screens leave the photo out on purpose: it has checks of its own.' : '',
    about.skipped.length ? `Not needed for this change: ${about.skipped.map((check) => CALLED[check]).join(', ')}.` : '',
    "Never checked here: Google's real city, a real phone, a real older iPad.",
  ]
  return `${parts.filter(Boolean).join('\n\n')}\n`
}
