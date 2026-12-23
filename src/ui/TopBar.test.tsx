import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const LIVE = 'https://catchlight-studio.vercel.app'
const COPIES = {
  live: ['production', LIVE],
  'live, at another address': ['production', 'https://a-name-they-bought.com'],
  test: ['preview', 'https://catchlight-studio-git-fix-somebody.vercel.app'],
  here: [undefined, 'http://localhost:5178'],
} as const

/** What the live site says under the name box, word for word. */
const SAID = {
  asking: 'Checking your other devices…',
  sending: 'Sharing with your other devices…',
  same: 'Your set-ups are shared with your other devices.',
  offline: 'No connection. Your set-ups are kept here, and shared with your other devices when it is back.',
  'signed-out': 'You are signed out. Your set-ups are kept here, and shared with your other devices once you sign in.',
  failing: 'The online copy is not answering. Your set-ups are kept here, and shared with your other devices when it does.',
  off: 'Your set-ups are kept in this browser only.',
}
type State = keyof typeof SAID

/** One copy of the app, opened: its top bar and the lines under the name box, for everything sharing can be doing. */
async function open(copy: keyof typeof COPIES) {
  const [word, address] = COPIES[copy]
  let state: State
  vi.stubEnv('VERCEL_ENV', word)
  vi.stubGlobal('location', new URL(address))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.resetModules()
  vi.doMock('../sync/client.ts', () => ({ useSync: (pick: (s: { state: State }) => unknown) => pick({ state }) }))
  const { Sharing, TopBar } = await import('./TopBar.tsx')
  return (Object.keys(SAID) as State[]).map((now) => {
    state = now
    return { state, bar: renderToStaticMarkup(<TopBar onCard={() => {}} />), menu: renderToStaticMarkup(<Sharing />) }
  })
}

afterEach(() => {
  vi.doUnmock('../sync/client.ts')
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('telling the live site from the other copies', () => {
  it.each(['live', 'live, at another address'] as const)('never marks it, whatever sharing is doing (%s)', async (copy) => {
    for (const { state, bar, menu } of await open(copy)) {
      expect(bar).toContain('</svg>Catchlight</h1>')
      expect(bar).not.toMatch(/top-mark|test link|this computer/i)
      const button = state === 'signed-out' ? '<button type="button" class="btn small">Sign in</button>' : ''
      expect(menu).toBe(`<div class="sharing"><p class="hint" role="status">${SAID[state]}</p>${button}</div>`)
    }
  })

  it('marks a test link, and says what is saved there stays with the test links', async () => {
    for (const { state, bar, menu } of await open('test')) {
      expect(bar).toContain('</svg>Catchlight <span class="top-mark">Test link</span></h1>')
      expect(menu).toContain('This is a test link. Set-ups saved here do not reach the live site.')
      expect(menu).toContain(`<a href="${LIVE}">Open the live site</a>`)
      expect(menu).toContain(`>${SAID[state].replace('your other devices', 'the other test links')}<`)
      expect(menu.includes('Sign in</button>')).toBe(state === 'signed-out')
    }
  })

  it('marks a copy on this computer, and promises no sharing there', async () => {
    for (const { bar, menu } of await open('here')) {
      expect(bar).toContain('</svg>Catchlight <span class="top-mark">On this computer</span></h1>')
      expect(menu).toContain('Set-ups saved here stay on it and do not reach the live site.')
      expect(menu).toContain(`<a href="${LIVE}">Open the live site</a>`)
      expect(menu).not.toMatch(/shar|device|sign in/i)
    }
  })
})
