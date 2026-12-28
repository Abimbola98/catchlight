/**
 * Draws the first standard set in Apple's simulator, whose graphics chip is as small as an older iPad's, and sets
 * the photo against Chrome's.
 */

import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { visit, within } from './browsers.ts'
import { serve } from './server.ts'
import type { Drawing } from './sums/compare.ts'
import { heard, judgeSimulated, spareIpads, type Came, type Device, type Listed, type Said } from './sums/ipad.ts'
import type { Finding } from './sums/report.ts'
import { alone } from './turn.ts'
import { ROOT, buildDrawing, run, why, type Version } from './versions.ts'

const SET = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))[0]
const HOW = { passes: 40, pace: 0 } // as the page draws it with `?post`
// In seconds
const ASK = 30, BOOT = 80, DRAW = 35, OFF = 60
const LIMITS = { open: 45, answer: 45 } // for the page to be opened, and from then to say what it drew

export type { Device }

const notChecked = (says: string): Finding => ({ check: 'ipad', verdict: 'not checked', says })
const simctl = (limit: number, args: string[], heard?: (out: string) => void) => run('xcrun', ['simctl', ...args], { cwd: ROOT, limit, heard })

/** The iPads that are switched off, or why there are none to borrow. */
async function switchedOff(): Promise<Device[] | string> {
  // Asking `xcrun` where there are no tools would put a window on the screen that offers to install them
  if (!(await run('xcode-select', ['-p'], { cwd: ROOT, limit: ASK })).ok) return 'Apple’s simulator isn’t on this Mac, as Xcode isn’t'
  let listed: Record<string, Listed[]>
  try {
    listed = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: ASK * 1000 })).devices
  } catch (e) {
    const { stderr, message } = e as Error & { stderr?: string }
    return `The simulated iPads couldn’t be listed: ${why(stderr || message)}`
  }
  const off = spareIpads(listed)
  return off.length ? off : 'No simulated iPad is switched off, and one that is on may be somebody’s'
}

/**
 * A small program that switches the device off if this check ends first, however it ends: it hears nothing more,
 * and does it by itself. The function it hands back is for the ordinary way out, and says whether it went off.
 */
function guarded(udid: string): () => Promise<boolean> {
  const child = spawn('/bin/sh', ['-c', 'read word || exec xcrun simctl shutdown "$0"', udid], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  child.on('error', () => {})
  child.stdin.on('error', () => {})
  child.unref()
  return async () => {
    const off = await simctl(OFF, ['shutdown', udid])
    // Not told that all is done where it isn't, so that it has another try
    child.stdin.end(off.ok ? 'done\n' : '')
    return off.ok
  }
}

const stillOn = (name: string) => `. The simulated ${name} couldn’t be switched off, and may still be on`

/**
 * Switches on the first of them that is still off, does the work and switches it off again. It is this check's only
 * once it has said that this check is booting it, and until then nothing here would switch it off: somebody else may
 * be starting it. So one of ours can stay on, where a start is cut short before it says so.
 */
export async function borrow<T>(devices: Device[], work: (device: Device) => Promise<T>, leftOn: (name: string) => void = () => {}): Promise<T | null> {
  for (const device of devices) {
    let release: (() => Promise<boolean>) | undefined
    try {
      // `simctl boot` ends well for a device that is on already. This one says whether it was the one to start it, and at once.
      const up = await simctl(BOOT, ['bootstatus', device.udid, '-b'], (out) => {
        if (!release && out.includes('Booting device')) release = guarded(device.udid)
      })
      if (up.ok && !release) continue
      const unsure = release ? '' : '. If it is switched on now, it has been left so, as this check can’t tell whether it was the one to switch it on'
      if (!up.ok) throw new Error(`The simulated ${device.name} didn’t start: ${why(up.out)}${unsure}`)
      return await work(device)
    } catch (e) {
      // Said with what went wrong, as there will be no finding to add it to
      if (release && !(await release())) (e as Error).message += stillOn(device.name)
      release = undefined
      throw e
    } finally {
      if (release && !(await release())) leftOn(device.name)
    }
  }
  return null
}

/** What came of opening the page there: what it drew, or how far it got. */
export async function inSimulator(device: Device, page: string, limits = LIMITS): Promise<Came> {
  const asked = `?post=${randomUUID()}`
  let opened = false, wind: ((seconds: number) => void) | undefined, hear: (said: Said) => void
  const answer = new Promise<Said>((heard) => { hear = heard })
  const web = await serve(page, (body) => {
    const said = heard(asked, body)
    if (said === 'opened') {
      // Its time starts here, however long the simulator took to get to it
      if (!opened) {
        opened = true
        wind?.(limits.answer)
      }
    } else if (said) hear(said)
  })
  try {
    const sent = await simctl(ASK, ['openurl', device.udid, web.at + asked])
    if (!sent.ok) throw new Error(`The simulated ${device.name} couldn’t be given the page: ${why(sent.out)}`)
    // Not by a timer, which would count a shut lid as a page that gave no answer. Running out of time is all that can fail here.
    return await within<Came>(opened ? limits.answer : limits.open, 'no answer', (again) => {
      wind = again
      return answer
    }).catch(() => (opened ? 'silent' : 'unopened'))
  } finally {
    web.stop()
  }
}

async function inChrome(page: string): Promise<{ failed: string } | Drawing> {
  const code = `return await window.photo.draw(${JSON.stringify(SET)}, ${JSON.stringify(HOW)})`
  const [answer] = await visit('chrome', [{ folder: page, steps: [{ w: 800, h: 800, code }] }], { drawing: true, limit: DRAW })
  return 'failed' in answer ? { failed: answer.failed } : (answer.ok[0] as Drawing)
}

/** The check itself, for whoever already holds the turn at the graphics chip. */
export async function simulated(after: Version): Promise<Finding> {
  // Asked first, so that nothing is built or drawn where there is no iPad to show it
  const off = await switchedOff()
  if (typeof off === 'string') return notChecked(off)
  const page = await buildDrawing(after)
  const chrome = await inChrome(page)
  // What Chrome can't draw is for the photo's own check to judge
  if (chrome.failed) return notChecked(`The simulated iPad’s photo couldn’t be compared, as Chrome didn’t draw it: ${chrome.failed}`)
  let left = ''
  const got = await borrow(off, async (device) => ({ name: device.name, came: await inSimulator(device, page) }), (name) => {
    left = stillOn(name)
  })
  if (!got) return notChecked('Every simulated iPad that was switched off was switched on by somebody else first')
  const finding = judgeSimulated(got.name, chrome as Drawing, got.came, LIMITS.answer)
  return { ...finding, says: finding.says + left }
}

/** Holds the turn at the graphics chip throughout, as the simulator draws with the same one. */
export const ipad = (after: Version): Promise<Finding> => alone(() => simulated(after), (words) => console.log(words))
