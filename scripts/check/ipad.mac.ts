import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as rest } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { borrow, ipad, type Device } from './ipad.ts'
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
  it('draws today’s version, and leaves the simulators as they were', async () => {
    const before = booted(), devices = all().map((d) => d.udid)
    const finding = await ipad(await unpack('HEAD'))
    console.log(finding.says)
    expect(finding).toMatchObject({ check: 'ipad', verdict: 'passed', says: expect.stringContaining('RGBA32F RGBA16F RGBA16F') })
    expect(booted()).toEqual(before)
    expect(all().map((d) => d.udid)).toEqual(devices)
  }, 180_000)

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
    const code = `
      const { borrow } = await import(${JSON.stringify(fileURLToPath(new URL('./ipad.ts', import.meta.url)))})
      await borrow([${JSON.stringify(mine)}], () => new Promise((r) => setTimeout(r, 120000)))`
    const check = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'inherit', 'inherit'] })
    try {
      expect(await until(() => booted().includes(mine.udid), 60)).toBe(true)
      check.kill(signal)
      expect(await until(() => booted().join() === before.join(), 60)).toBe(true)
    } finally {
      check.kill('SIGKILL')
    }
  }), WAIT)
})
