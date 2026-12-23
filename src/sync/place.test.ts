import { build } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'

const LIVE = 'https://catchlight-studio.vercel.app'
const TEST = 'https://catchlight-studio-git-fix-somebody.vercel.app'
const OWN = 'https://a-name-they-bought.com'
const HERE = 'http://localhost:5178'

/** Which copy the page takes itself for, if Vercel had this word for it and it is opened at this address. */
async function place(word: string | undefined, address: string) {
  vi.stubEnv('VERCEL_ENV', word)
  vi.stubGlobal('location', new URL(address))
  vi.resetModules()
  return (await import('./place.ts')).PLACE
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('which copy of the app this is', () => {
  it.each([LIVE, OWN, HERE])('is the live site when Vercel says so, at %s', async (address) => {
    expect(await place('production', address)).toBe('live')
  })

  it.each([TEST, OWN, HERE])('is a test link when Vercel says so, at %s', async (address) => {
    expect(await place('preview', address)).toBe('test')
  })

  it('is a copy on this computer when Vercel had no part in it', async () => {
    for (const word of [undefined, '', 'development']) expect(await place(word, HERE)).toBe('here')
  })

  it('passes for the live site when Vercel is not allowed to say, so that the live site is never marked', async () => {
    for (const address of [LIVE, OWN, TEST]) expect(await place(undefined, address)).toBe('live')
  })

  it.each([['production', 'live'], ['preview', 'test']])('is told by the build itself (%s)', async (word, expected) => {
    vi.stubEnv('VERCEL_ENV', word)
    const made = [await build({ logLevel: 'error', build: { write: false, lib: { entry: 'src/sync/place.ts', formats: ['es'] } } })].flat()
    vi.stubEnv('VERCEL_ENV', undefined)
    vi.stubGlobal('location', new URL(HERE))
    const code = made.flatMap((m) => ('output' in m ? m.output : [])).map((f) => ('code' in f ? f.code : '')).join('')
    expect((await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)).PLACE).toBe(expected)
  })
})
