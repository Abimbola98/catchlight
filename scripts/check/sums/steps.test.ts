import { expect, it } from 'vitest'
import scene from '../../../src/engine/scene.ts?raw'
import inPage from '../inPage.js?raw'
import oldSets from '../oldSets.ts?raw'
import screens from '../screens.ts?raw'

// A screen or a saved set would be called shut when only a name in it had changed. So whoever changes one hears of it here, from the tests that they run anyway.
const app = Object.values(import.meta.glob('../../../src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).join('\n')
const LIBRARY = ['maplibregl-canvas'] // a name that the map brings with it

/** Everything the steps find by a name: the names it may have, and how they are written there. */
function asked(steps: string): { names: string[]; written: string }[] {
  const found = [...steps.matchAll(/(?:querySelector(?:All)?|find)\('([^']+)'\)/g)].map(([, written]) => ({ names: written.split(', '), written }))
  const pressed = [...steps.matchAll(/M\.(?:press|button)\(((?:'[^']+'(?:, )?)+)\)/g)].map(([, written]) => ({ names: [...written.matchAll(/'([^']+)'/g)].map(([, words]) => `“${words}”`), written }))
  return [...found, ...pressed]
}

/** What the steps find by a name that the app doesn't have, and what to do about it. Of several names for one thing, one is enough. */
function gone(steps: string, code: string, file: string, check = 'The screens’ check'): string[] {
  const classes = new Set([...code.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)].flatMap(([, plain, made]) => (plain ?? made).split(/\s+/)).concat(LIBRARY))
  const has = (name: string) => (name.startsWith('“')
    ? [`name: '${name.slice(1, -1)}'`, `>${name.slice(1, -1)}</button>`].some((button) => code.includes(button))
    : [...name.matchAll(/\.([\w-]+)/g)].every(([, one]) => classes.has(one)) && [...name.matchAll(/\[([\w-]+)=(\w+)\]/g)].every(([, what, is]) => code.includes(`${what}="${is}"`) || code.includes(`${what}={`)))
  return asked(steps).filter(({ names }) => !names.some(has)).map(({ names, written }) => {
    const [last, more] = [names.at(-1)!, names.at(-1)!.startsWith('“') ? `${written}, 'its new name'` : `${written}, .its-new-name`]
    return `The app has nothing called ${last} any more. ${check} finds something by that name, so add the new one beside it in ${file}: ${more}`
  })
}

it('goes by names that the app has', () => {
  expect(gone(screens, app, 'scripts/check/screens.ts')).toEqual([])
  expect(gone(inPage, app, 'scripts/check/inPage.js')).toEqual([])
  // Or this would find nothing because it had stopped looking
  const names = asked(screens).flatMap((one) => one.names)
  expect(['.gear-row', '.gear-add .pop > button', '.setups-btn', '.card-sheet img', '“Location”', '“3D”', '“Shot card”', '“Look round”', '“Through the lens”'].filter((name) => !names.includes(name))).toEqual([])
})

it('goes by names that the app has, to read the gear list of a saved set', () => {
  // Only what reads it. `keepSet` presses buttons in past releases, whose names never change.
  const read = ['GEAR', 'MENU'].map((name) => new RegExp(`const ${name} = \`([^\`]*)\``).exec(oldSets)![1]).join('\n')
  expect(gone(read, app, 'scripts/check/oldSets.ts', 'The check of older saved sets')).toEqual([])
  const names = asked(read).flatMap((one) => one.names)
  expect(['.gear-row .gear-name', '.gear-row', '.letter', '.meter > *', '.setups-btn', '.pop-panel .setup'].filter((name) => !names.includes(name))).toEqual([])
})

it('goes by names that the app has, to tell one person from two', () => {
  const written = /const PEOPLE = (.*)/.exec(oldSets)?.[1] ?? ''
  const people = [...written.matchAll(/\[([^[\]]+)\]/g)].map(([, names]) => [...names.matchAll(/'([^']+)'/g)].map(([, name]) => name))
  expect(people).toHaveLength(3)
  // Of several names for one of them, one is enough
  expect(people.filter((names) => !names.some((name) => (app + scene).includes(`'${name}'`))), 'Add the app’s new name beside the old one in PEOPLE, in scripts/check/oldSets.ts').toEqual([])
})

it('says which name has gone, and what to do about it', () => {
  const steps = `document.querySelectorAll('.gear-row'); await M.press('Shot card'); document.querySelector('.kit-row, .gear-row > b'); M.button('Shot card', 'Card')`
  const code = `<li className="kit-row on"><button type="button">Card</button></li>`
  expect(gone(steps, code, 'steps.ts')).toEqual([
    'The app has nothing called .gear-row any more. The screens’ check finds something by that name, so add the new one beside it in steps.ts: .gear-row, .its-new-name',
    'The app has nothing called “Shot card” any more. The screens’ check finds something by that name, so add the new one beside it in steps.ts: \'Shot card\', \'its new name\'',
  ])
})
