/**
 * Draws the first standard set in Apple's simulator, whose graphics chip is as small as an older iPad's, and sets
 * the photo against Chrome's.
 */

import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { visit } from './browsers.ts'
import { serve } from './server.ts'
import { judgeIpad, onlySlow, roomy, type Drawing } from './sums/compare.ts'
import type { Finding, Verdict } from './sums/report.ts'
import { alone } from './turn.ts'
import { ROOT, buildDrawing, run, why, type Version } from './versions.ts'

const SET = JSON.parse(readFileSync(new URL('./sets.json', import.meta.url), 'utf8'))[0]
const HOW = { passes: 40, pace: 0 } // as the page draws it with `?post`
// In seconds
const ASK = 30, BOOT = 80, ANSWER = 45, DRAW = 35, OFF = 60

export interface Device { udid: string; name: string }
/** What the page posts: first that it was opened, then what it drew. `asked` is what it was opened with. */
interface Said { asked: string; opened?: boolean; failed: string; layers: string; shown: number[] }

const found = (verdict: Verdict, says: string): Finding => ({ check: 'ipad', verdict, says })
const simctl = (limit: number, ...args: string[]) => run('xcrun', ['simctl', ...args], { cwd: ROOT, limit })

/** The devices that are switched off, the one to borrow first, or why there are none. */
async function switchedOff(): Promise<Device[] | string> {
  const none = 'Apple’s simulator isn’t on this Mac, as Xcode isn’t'
  // Asking `xcrun` where there are no tools would put a window on the screen that offers to install them
  if (!(await run('xcode-select', ['-p'], { cwd: ROOT, limit: ASK })).ok) return none
  let listed: Record<string, (Device & { state: string })[]>
  try {
    listed = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: ASK * 1000 })).devices
  } catch {
    return none
  }
  const rank = ({ name }: Device) => (name === 'iPad (A16)' ? 0 : name.startsWith('iPad') ? 1 : 2)
  const off = Object.entries(listed).flatMap(([system, devices]) => (system.includes('.iOS-') ? devices : [])).filter((d) => d.state === 'Shutdown')
  return off.length ? off.sort((a, b) => rank(a) - rank(b)) : 'No simulated iPad or iPhone is switched off, and one that is on may be somebody’s'
}

/**
 * A small program that switches the device off if this check ends first, however it ends: it hears nothing more,
 * and does it by itself. The function it hands back is for the ordinary way out.
 */
function guarded(udid: string): (ours: boolean) => Promise<void> {
  const child = spawn('/bin/sh', ['-c', 'read word || exec xcrun simctl shutdown "$0"', udid], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  child.on('error', () => {})
  child.stdin.on('error', () => {})
  child.unref()
  return async (ours) => {
    const off = ours ? await simctl(OFF, 'shutdown', udid) : null
    if (off && !off.ok) console.log(`Couldn’t switch off the simulated device yet: ${why(off.out)}`)
    // Not told that all is done where it isn't, so that it has another try
    child.stdin.end(!off || off.ok ? 'done\n' : '')
  }
}

/**
 * Switches on the first of them that is still off, does the work and switches it off again. One that somebody else
 * has switched on since they were listed is left to them.
 */
export async function borrow<T>(devices: Device[], work: (device: Device) => Promise<T>): Promise<T | null> {
  for (const device of devices) {
    const release = guarded(device.udid)
    let ours = true // until it is known not to be: a start that was cut short may still go on to finish
    try {
      // `simctl boot` ends well for a device that is on already. This one says whether it was the one to start it.
      const up = await simctl(BOOT, 'bootstatus', device.udid, '-b')
      if (up.ok && !up.out.includes('Booting device')) {
        ours = false
        continue
      }
      if (!up.ok) throw new Error(`The simulated ${device.name} didn’t start: ${why(up.out)}`)
      return await work(device)
    } finally {
      await release(ours)
    }
  }
  return null
}

/** What came of opening the page there: its answer, or whether it got as far as being opened. */
async function inSimulator(device: Device, page: string): Promise<Said | 'silent' | 'unopened'> {
  const asked = `?post=${randomUUID()}`
  let opened = false, hear: (said: Said) => void
  const answer = new Promise<Said>((heard) => { hear = heard })
  const web = await serve(page, (body) => {
    const said = body as Said
    if (said?.asked !== asked) return
    if (said.opened) opened = true
    else hear(said)
  })
  let clock: NodeJS.Timeout | undefined
  try {
    const sent = await simctl(ASK, 'openurl', device.udid, web.at + asked)
    if (!sent.ok) throw new Error(`The simulated ${device.name} couldn’t be given the page: ${why(sent.out)}`)
    const late = new Promise<null>((up) => { clock = setTimeout(() => up(null), ANSWER * 1000) })
    return (await Promise.race([answer, late])) ?? (opened ? 'silent' : 'unopened')
  } finally {
    clearTimeout(clock)
    web.stop()
  }
}

async function inChrome(page: string): Promise<{ failed: string } | Drawing> {
  const code = `return await window.photo.draw(${JSON.stringify(SET)}, ${JSON.stringify(HOW)})`
  const [answer] = await visit('chrome', [{ folder: page, steps: [{ w: 800, h: 800, code }] }], { drawing: true, limit: DRAW })
  return 'failed' in answer ? { failed: answer.failed } : (answer.ok[0] as Drawing)
}

function judged(name: string, chrome: Drawing, said: Said | 'silent' | 'unopened'): Finding {
  if (said === 'unopened') return found('not checked', `The simulated ${name} never opened the page that draws the photo, so nothing was seen there. Trying again may be enough`)
  if (said === 'silent') return found('fault', `In the simulated ${name}, the photo never appeared: the page opened, and gave no answer in ${ANSWER} s`)
  if (said.failed) {
    return onlySlow(said.failed)
      ? found('not checked', `In the simulated ${name}, the photo wasn’t finished in time: ${said.failed}`)
      : found('fault', `In the simulated ${name}, the photo didn’t draw: ${said.failed}`)
  }
  const images = `It kept the images ${said.layers}, and this Mac ${chrome.layers}`
  if (roomy(said.layers)) return found('not checked', `The simulated ${name} had room for more than an older iPad has, so it wasn’t tried as one. ${images}`)
  const finding = judgeIpad(chrome.shown, said.shown)
  return { ...finding, says: `${finding.says} (${name}). ${images}` }
}

async function check(after: Version): Promise<Finding> {
  const page = await buildDrawing(after)
  const chrome = await inChrome(page)
  // What Chrome can't draw is for the photo's own check to judge
  if (chrome.failed) return found('not checked', `The simulated iPad’s photo couldn’t be compared, as Chrome didn’t draw it: ${chrome.failed}`)
  const off = await switchedOff()
  if (typeof off === 'string') return found('not checked', off)
  const got = await borrow(off, async (device) => ({ name: device.name, said: await inSimulator(device, page) }))
  return got ? judged(got.name, chrome as Drawing, got.said) : found('not checked', 'Every simulated device that was switched off was switched on by somebody else first')
}

/** Holds the turn at the graphics chip throughout, as the simulator draws with the same one. */
export const ipad = (after: Version): Promise<Finding> => alone(() => check(after), (words) => console.log(words))
