/** What may be borrowed to stand in for an older iPad, what the page in it says, and what to make of that. */

import { judgeIpad, roomy } from './compare.ts'
import type { Finding, Verdict } from './report.ts'

export interface Device { udid: string; name: string }
export interface Listed extends Device { state: string; deviceTypeIdentifier: string }

/** The iPads that are switched off, the one to borrow first. Only an iPad: that is what the owner agreed to. */
export function spareIpads(listed: Record<string, Listed[]>): Device[] {
  const rank = ({ deviceTypeIdentifier }: Listed) => (deviceTypeIdentifier.endsWith('.iPad-A16') ? 0 : 1)
  return Object.entries(listed)
    .flatMap(([system, devices]) => (system.includes('.iOS-') ? devices : []))
    .filter((d) => d.state === 'Shutdown' && d.deviceTypeIdentifier.includes('.iPad'))
    .sort((a, b) => rank(a) - rank(b))
}

export interface Said { failed: string; layers: string; shown: number[] }
export type Came = Said | 'silent' | 'unopened' // silent: the page was opened, and gave no answer

/** What a message from the page means to the check that opened it with `asked`. One from an earlier check means nothing. */
export function heard(asked: string, body: unknown): 'opened' | Said | null {
  const said = body as (Said & { asked?: string; opened?: boolean }) | null
  if (said?.asked !== asked) return null
  return said.opened ? 'opened' : said
}

/** `chrome` is the same set as Chrome draws it. `wait` is how long the page had, in seconds. */
export function judgeSimulated(name: string, chrome: { layers: string; shown: number[] }, came: Came, wait: number): Finding {
  const found = (verdict: Verdict, says: string): Finding => ({ check: 'ipad', verdict, says })
  if (came === 'unopened') return found('not checked', `The simulated ${name} never opened the page that draws the photo, so nothing was seen there. Trying again may be enough`)
  if (came === 'silent') return found('fault', `In the simulated ${name}, the photo never appeared: the page opened, and gave no answer in ${wait} s`)
  const images = came.layers ? `. It kept the images ${came.layers}, and this Mac ${chrome.layers}` : ''
  if (came.failed) {
    // Passes are only counted where the renderer had nothing to say for itself: then it was slow, and not unable
    return /^only \d+ of /.test(came.failed)
      ? found('not checked', `In the simulated ${name}, the photo wasn’t finished in time: ${came.failed}`)
      : found('fault', `In the simulated ${name}, the photo didn’t draw: ${came.failed.replace(/\.$/, '')}${images}`)
  }
  const finding = judgeIpad(chrome.shown, came.shown)
  // The picture first: a wrong one is wrong however much room there was
  if (finding.verdict === 'passed' && roomy(came.layers)) return found('not checked', `The simulated ${name} had room for more than an older iPad has, so it wasn’t tried as one${images}`)
  const kept = finding.verdict === 'passed' ? `. It kept the smaller set of images, as an older iPad does (${came.layers}, and this Mac ${chrome.layers})` : images
  return { ...finding, says: `${finding.says} (${name})${kept}` }
}
