import { type ChildProcessByStdio, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as rest } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it } from 'vitest'

// Before the module loads: it must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-turn-')))
const home = join(temp, 'home')
process.env.CATCHLIGHT_CHECKS = home
const { alone } = await import('./turn.ts')

type Child = ChildProcessByStdio<null, Readable, null>
const children: Child[] = []
/** Another check: takes the turn, says so, and holds it for so many milliseconds. */
function other(ms: number) {
  const code = `
    const { alone } = await import(${JSON.stringify(fileURLToPath(new URL('./turn.ts', import.meta.url)))})
    await alone(async () => {
      console.log('got ' + Date.now())
      await new Promise((r) => setTimeout(r, ${ms}))
      console.log('left ' + Date.now())
    }, (words) => console.log(words))`
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, CATCHLIGHT_CHECKS: home }, stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(child)
  let out = ''
  child.stdout.on('data', (words) => (out += words))
  return {
    child,
    done: new Promise<string>((done) => child.on('close', () => done(out))),
    async said(words: string) { while (!out.includes(words)) await rest(10) },
  }
}
const when = (out: string, word: string) => Number(new RegExp(`${word} (\\d+)`).exec(out)![1])

afterEach(() => children.splice(0).forEach((child) => child.kill('SIGKILL')))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

describe('the turn at the graphics chip', () => {
  it('one at a time', async () => {
    const order: string[] = [], waited: string[] = []
    const work = (name: string) => alone(async () => {
      order.push(`${name} starts`)
      await rest(300)
      order.push(`${name} ends`)
    }, (words) => waited.push(`${name}: ${words}`))
    await Promise.all([work('first'), work('second')])
    expect(order).toEqual(['first starts', 'first ends', 'second starts', 'second ends'])
    expect(waited).toEqual(['second: Waiting for another check to finish drawing'])
  })

  it('takes over from a check that has gone', async () => {
    const holder = other(60_000)
    await holder.said('got')
    const waited: string[] = []
    const mine = alone(async () => Date.now(), (words) => waited.push(words))
    await rest(300)
    expect(waited).toHaveLength(1)
    const killed = Date.now()
    holder.child.kill('SIGKILL')
    expect((await mine) - killed).toBeLessThan(2000)
  })

  it('has two processes wait for each other', async () => {
    const first = other(500)
    await first.said('got')
    const second = other(10)
    const [a, b] = await Promise.all([first.done, second.done])
    expect(b).toContain('Waiting for another check to finish drawing')
    expect(when(b, 'got')).toBeGreaterThanOrEqual(when(a, 'left'))
  })

  it('lets go when the work throws', async () => {
    await expect(alone(() => Promise.reject(new Error('no')), () => {})).rejects.toThrow('no')
    await expect(alone(async () => 'mine', () => { throw new Error('waited') })).resolves.toBe('mine')
  })
})
