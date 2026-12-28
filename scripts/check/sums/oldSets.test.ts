import { expect, it } from 'vitest'

interface Scene { lights: unknown[]; panels: { kind: string }[]; second?: unknown }
interface Kept { scene: Scene; saved: { name: string; scene: Scene }[] }

const files = import.meta.glob('../old-sets/*.json', { import: 'default', eager: true }) as Record<string, Kept>

// Which releases could put a second person on the set
const SECOND: Record<string, boolean> = { '425af59': false, '782df8e': false, '8d014d7': true, ecd8491: true, f618ada: false }

it('holds in each kept set all that was put on it, on the set and under a name', () => {
  expect(Object.keys(files).map((path) => path.slice('../old-sets/'.length, -'.json'.length))).toEqual(expect.arrayContaining(Object.keys(SECOND)))
  for (const [commit, second] of Object.entries(SECOND)) {
    const { scene, saved } = files[`../old-sets/${commit}.json`]
    expect({ commit, lights: scene.lights.length, boards: scene.panels.map((p) => p.kind), second: !!scene.second }).toEqual({ commit, lights: 3, boards: ['vflat-white'], second })
    expect(saved.map((one) => one.scene), commit).toEqual([scene])
    expect(saved[0].name, commit).toBeTruthy()
  }
})
