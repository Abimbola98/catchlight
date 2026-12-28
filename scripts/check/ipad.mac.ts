import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as rest } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { borrow, inSimulator, simulated, type Device } from './ipad.ts'
import { alone } from './turn.ts'
import { unpack } from './versions.ts'

// The real turn at the graphics chip, and not one of its own: whatever starts a simulator has to wait for other chats
const turn = <T>(work: () => Promise<T>) => alone(work, (words) => console.log(words))
const simctl = (...args: string[]) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const booted = () => Object.values(JSON.parse(simctl('list', 'devices', 'booted', '-j')).devices as Record<string, Device[]>).flat().map((d) => d.udid).sort()
const all = () => Object.values(JSON.parse(simctl('list', 'devices', '-j')).devices as Record<string, (Device & { state: string })[]>).flat()
const spare = () => all().find((d) => d.name === 'iPad (A16)' && d.state === 'Shutdown')
/** The one to try things with, once it has finished switching off. */
async function free() {
  expect(await until(() => !!spare(), 60)).toBe(true)
  return spare()!
}

/**
 * A make-believe `xcrun`, for what a real one can't be made to do on cue. It writes down what it was asked, then
 * does `script`. Nothing is switched on, so these need no turn.
 */
async function pretending(script: string, work: (bin: string, asked: () => string) => Promise<void>) {
  const bin = mkdtempSync(join(tmpdir(), 'catchlight-xcrun-')), log = join(bin, 'log')
  writeFileSync(join(bin, 'xcrun'), `#!/bin/sh\necho "$2" >> "${log}"\n${script}\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'index.html'), '')
  const path = process.env.PATH
  process.env.PATH = `${bin}${delimiter}${path}`
  try {
    await work(bin, () => (existsSync(log) ? readFileSync(log, 'utf8') : ''))
  } finally {
    process.env.PATH = path
    rmSync(bin, { recursive: true, force: true })
  }
}

/** A check of its own that borrows this device and never finishes with it. */
const borrower = (device: Device) => spawn(process.execPath, ['--input-type=module', '-e', `
  const { borrow } = await import(${JSON.stringify(fileURLToPath(new URL('./ipad.ts', import.meta.url)))})
  await borrow([${JSON.stringify(device)}], () => new Promise((r) => setTimeout(r, 120000)))`], { stdio: ['ignore', 'inherit', 'inherit'] })

const NOBODY = { udid: 'none', name: 'iPad' }

/** Where switching off failed, the guard has another go. It must reach the make-believe `xcrun` before that is gone. */
const lastTry = async (asked: () => string) => expect(await until(() => asked().split('shutdown').length > 2, 10)).toBe(true)

describe('whose a device is', () => {
  it('is not this check’s while somebody else is starting it, even if the check is killed then', () =>
    pretending('[ "$2" = bootstatus ] && exec sleep 4', async (_, asked) => {
      const check = borrower(NOBODY)
      expect(await until(() => asked().includes('bootstatus'), 20)).toBe(true)
      check.kill('SIGKILL')
      await rest(2000)
      expect(asked()).not.toContain('shutdown')
    }), 60_000)

  it('is, from the moment it says it is booting it, however the check ends', () =>
    pretending('[ "$2" = bootstatus ] && echo "Booting device..." && exec sleep 4', async (_, asked) => {
      const check = borrower(NOBODY)
      expect(await until(() => asked().includes('bootstatus'), 20)).toBe(true)
      await rest(1000)
      check.kill('SIGKILL')
      expect(await until(() => asked().includes('shutdown'), 10)).toBe(true)
    }), 60_000)

  it('is said to have been left on when it can’t be switched off', () =>
    pretending('case "$2" in bootstatus) echo "Booting device...";; shutdown) exit 1;; esac', async (_, asked) => {
      const left: string[] = []
      expect(await borrow([NOBODY], async () => 'done', (name) => left.push(name))).toBe('done')
      expect(left).toEqual(['iPad'])
      await lastTry(asked)
    }), 60_000)

  it.each([
    ['the work goes wrong', 'true', /^it broke\. The simulated iPad couldn’t be switched off, and may still be on$/],
    ['the start fails after it has begun', 'exit 1', /didn’t start.*The simulated iPad couldn’t be switched off, and may still be on$/s],
  ])('is said to have been left on when %s as well', (_, then, says) =>
    pretending(`case "$2" in bootstatus) echo "Booting device..."; ${then};; shutdown) exit 1;; esac`, async (_, asked) => {
      await expect(borrow([NOBODY], async () => { throw new Error('it broke') })).rejects.toThrow(says)
      await lastTry(asked)
    }), 60_000)
})

describe('waiting for the page', () => {
  // What Safari would do with the address: `$4`. Behind the scenes, as `openurl` doesn't wait for the page.
  const page = (opens: number, answers: number) => `
    [ "$2" = openurl ] || exit 0
    set -m # a group of its own, or it would be stopped when openurl ends
    at="\${4%%\\?*}answer" asked="?\${4#*\\?}"
    post() { curl -s -d "$1" "$at" > /dev/null; }
    ( sleep ${opens}; post "{\\"asked\\":\\"$asked\\",\\"opened\\":true}"; sleep ${answers}; post "{\\"asked\\":\\"$asked\\",\\"failed\\":\\"\\",\\"layers\\":\\"\\",\\"shown\\":[]}" ) > /dev/null 2>&1 &`
  const LIMITS = { open: 8, answer: 4 }

  it('gives the page its whole time from when it says it was opened', () =>
    pretending(page(3, 3), async (bin) => expect(await inSimulator(NOBODY, bin, LIMITS)).toMatchObject({ shown: [] })), 60_000)
  it('doesn’t count the time that the Mac was asleep', () =>
    pretending(page(0, 2), async (bin) => {
      const came = inSimulator(NOBODY, bin, LIMITS)
      await rest(1000)
      // As in a sleep, time goes by and nothing here runs
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000)
      expect(await came).toMatchObject({ shown: [] })
    }), 60_000)
  it('tells a page that said no more from one that was never opened', async () => {
    await pretending(page(0, 30), async (bin) => expect(await inSimulator(NOBODY, bin, LIMITS)).toBe('silent'))
    await pretending(page(30, 0), async (bin) => expect(await inSimulator(NOBODY, bin, LIMITS)).toBe('unopened'))
  }, 60_000)
})

// Waiting for another check to finish drawing counts against a test’s time
const WAIT = 600_000

async function until(what: () => boolean, seconds: number) {
  for (let i = 0; i < seconds * 2; i++) {
    if (what()) return true
    await rest(500)
  }
  return false
}

describe('the simulated iPad', () => {
  it('draws today’s version, and leaves the simulators as they were', () => turn(async () => {
    const before = booted(), devices = all().map((d) => d.udid)
    const finding = await simulated(await unpack('HEAD'))
    console.log(finding.says)
    expect(finding).toMatchObject({ check: 'ipad', verdict: 'passed', says: expect.stringContaining('RGBA32F RGBA16F RGBA16F') })
    expect(booted()).toEqual(before)
    expect(all().map((d) => d.udid)).toEqual(devices)
  }), 180_000)

  it('leaves alone a device that somebody else has switched on since it was listed', () => turn(async () => {
    const theirs = await free()
    simctl('boot', theirs.udid)
    try {
      expect(await borrow([theirs], async () => 'used')).toBeNull()
      expect(booted()).toContain(theirs.udid)
    } finally {
      simctl('shutdown', theirs.udid)
    }
  }), WAIT)

  it.each(['SIGTERM', 'SIGKILL'] as const)('switches its device off when the check is stopped by %s', (signal) => turn(async () => {
    const mine = await free(), before = booted()
    const check = borrower(mine)
    try {
      expect(await until(() => booted().includes(mine.udid), 60)).toBe(true)
      check.kill(signal)
      expect(await until(() => booted().join() === before.join(), 60)).toBe(true)
    } finally {
      check.kill('SIGKILL')
    }
  }), WAIT)
})
