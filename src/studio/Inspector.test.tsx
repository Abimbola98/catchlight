import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRecipe, personBeside } from '../engine/presets.ts'
import { type LightItem, type SetScene, withSecond } from '../engine/scene.ts'

/** The app opened on this set: what is under the photo, what each light's settings look like, and the set as the app then has it. */
async function open(scene: SetScene) {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ scene }), setItem: () => {} })
  vi.resetModules()
  const [{ Caption }, { LightPanel }, { useApp }] = await Promise.all([import('./Camera.tsx'), import('./Inspector.tsx'), import('../state.ts')])
  return {
    caption: renderToStaticMarkup(<Caption />),
    light: (tag: string) => renderToStaticMarkup(<LightPanel l={scene.lights.find((l) => l.tag === tag)!} />),
    now: () => useApp.getState().scene,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('a light in the picture', () => {
  const one = buildRecipe('rembrandt')
  const two = withSecond(one, personBeside(one))
  const having = (p: Partial<LightItem>): SetScene => ({ ...two, lights: two.lights.map((l) => (l.tag === 'B' ? { ...l, ...p } : l)) })
  const OUT = '>Move it out</button>'

  it('is named under the photo, and offers the way out in its own settings', async () => {
    const { caption, light } = await open(two)
    expect(caption).toContain('Light B is in the picture.')
    expect(light('B')).toContain('Part of it is in the picture.')
    expect(light('B')).toContain(OUT)
    expect(light('A')).not.toMatch(/in the picture|Move it out/)
  })
  it('stays where they put it unless they ask', async () => {
    const { light, now } = await open(two)
    light('B')
    expect(now()).toEqual(JSON.parse(JSON.stringify(two)))
  })
  it('is not mentioned when there is none', async () => {
    const { caption, light } = await open(one)
    expect(caption).not.toContain('in the picture')
    for (const { tag } of one.lights) expect(light(tag)).not.toMatch(/in the picture|Move it out/)
  })
  it('still counts when it is off', async () => {
    const { caption, light } = await open(having({ on: false }))
    expect(caption).toContain('Light B is in the picture.')
    expect(light('B')).toContain('Part of it is in the picture, even though it is off.')
    expect(light('B')).toContain(OUT)
  })
})
