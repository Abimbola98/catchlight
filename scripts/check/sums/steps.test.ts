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

/** What the steps read of the app that no name stands for: how they ask, whether the app still writes it that way, and what to say. */
const HELD = [
  {
    asks: `getAttribute('aria-pressed')`,
    has: (code: string) => (code.match(/<button\b.*className="gear-row".*/g) ?? []).every((row) => row.includes('aria-pressed={')),
    says: (check: string, file: string) => `A row of the gear list no longer says with aria-pressed whether it is chosen. ${check} waits for that, so change how ${file} tells that a row is chosen`,
  },
  {
    asks: 'document.body.textContent.includes(',
    has: (code: string) => />\{scene\.name\b[^{}]*\}</.test(code),
    says: (check: string, file: string) => `The set’s name no longer stands as plain words on the page. ${check} looks for it to see that the saved set is there, so change how ${file} finds it`,
  },
]

/** What the steps find by a name that the app doesn't have, and what to do about it. Of several names for one thing, one is enough. */
function gone(steps: string, code: string, file: string, check = 'The screens’ check'): string[] {
  const classes = new Set([...code.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)].flatMap(([, plain, made]) => (plain ?? made).split(/\s+/)).concat(LIBRARY))
  const has = (name: string) => (name.startsWith('“')
    ? [`name: '${name.slice(1, -1)}'`, `>${name.slice(1, -1)}</button>`].some((button) => code.includes(button))
    : [...name.matchAll(/\.([\w-]+)/g)].every(([, one]) => classes.has(one)) && [...name.matchAll(/\[([\w-]+)=(\w+)\]/g)].every(([, what, is]) => code.includes(`${what}="${is}"`) || code.includes(`${what}={`)))
  const otherwise = HELD.filter(({ asks, has }) => steps.includes(asks) && !has(code)).map(({ says }) => says(check, file))
  return [...otherwise, ...asked(steps).filter(({ names }) => !names.some(has)).map(({ names, written }) => {
    const [last, more] = [names.at(-1)!, names.at(-1)!.startsWith('“') ? `${written}, 'its new name'` : `${written}, .its-new-name`]
    return `The app has nothing called ${last} any more. ${check} finds something by that name, so add the new one beside it in ${file}: ${more}`
  })]
}

it('goes by names that the app has', () => {
  expect(gone(screens, app, 'scripts/check/screens.ts')).toEqual([])
  expect(gone(inPage, app, 'scripts/check/inPage.js')).toEqual([])
  // Or this would find nothing because it had stopped looking
  const names = asked(screens).flatMap((one) => one.names)
  expect(HELD.filter(({ asks }) => !screens.includes(asks))).toEqual([])
  expect(['.gear-row', '.gear-add .pop > button', '.setups-btn', '.card-sheet img', '“Location”', '“3D”', '“Shot card”', '“Look round”', '“Through the lens”'].filter((name) => !names.includes(name))).toEqual([])
})

it('goes by names that the app has, to read the gear list of a saved set', () => {
  // Only what reads it. `keepSet` presses buttons in past releases, whose names never change.
  const read = ['GEAR', 'MENU'].map((name) => new RegExp(`const ${name} = \`([^\`]*)\``).exec(oldSets)![1]).join('\n')
  expect(gone(read, app, 'scripts/check/oldSets.ts', 'The check of older saved sets')).toEqual([])
  const names = asked(read).flatMap((one) => one.names)
  expect(['.gear-row .gear-name', '.gear-row', '.letter', '.meter > *', '.ring-top', '.setups-btn', '.pop-panel .setup'].filter((name) => !names.includes(name))).toEqual([])
})

it('goes by names that the app has, to tell one person from two', () => {
  const written = /const PEOPLE = (.*)/.exec(oldSets)?.[1] ?? ''
  const people = [...written.matchAll(/\[([^[\]]+)\]/g)].map(([, names]) => [...names.matchAll(/'([^']+)'/g)].map(([, name]) => name))
  expect(people).toHaveLength(3)
  // Of several names for one of them, one is enough
  const ground = [...(/const GROUND = (.*)/.exec(oldSets)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, name]) => name)
  expect(ground).toHaveLength(2)
  expect(ground.filter((name) => !app.includes(`'${name}'`)), 'Add the app’s new name beside the old one in GROUND, in scripts/check/oldSets.ts').toEqual([])
  expect(people.filter((names) => !names.some((name) => (app + scene).includes(`'${name}'`))), 'Add the app’s new name beside the old one in PEOPLE, in scripts/check/oldSets.ts').toEqual([])
})

// Not by a name that `gone` looks for: without the label, every page would draw the photo, and outside the turn at the chip
it('knows the photo by a label that the app gives it', () => {
  const labels = [...(/const photo = (.*)/.exec(inPage)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, label]) => label)
  expect(labels.length).toBeGreaterThan(0)
  expect(labels.some((label) => app.includes(`aria-label="${label}"`)), 'The app has no label by which scripts/check/inPage.js knows the photo, so every page would draw it, outside the turn at the chip. Have it know the new label as well as the old one').toBe(true)
})

it('says when what they read of the app, and not by a name, is written another way', () => {
  const steps = `row.getAttribute('aria-pressed') === 'true'; document.body.textContent.includes("Two")`
  const pressed = `<button type="button" className="gear-row" aria-pressed={on} onClick={() => select()}>`
  const named = `<span className="setup-name">{scene.name || 'Untitled'}</span>`
  expect(gone(steps, `${pressed}\n${named}`, 'steps.ts')).toEqual([])
  // One row without it is enough, and a name in a box or a file's name is not on the page as words
  expect(gone(steps, `${pressed}\n<button className="gear-row" data-on={on}>\n<input value={scene.name} />\nconst file = \`\${scene.name}.json\``, 'steps.ts')).toEqual([
    'A row of the gear list no longer says with aria-pressed whether it is chosen. The screens’ check waits for that, so change how steps.ts tells that a row is chosen',
    'The set’s name no longer stands as plain words on the page. The screens’ check looks for it to see that the saved set is there, so change how steps.ts finds it',
  ])
})

it('says which name has gone, and what to do about it', () => {
  const steps = `document.querySelectorAll('.gear-row'); await M.press('Shot card'); document.querySelector('.kit-row, .gear-row > b'); M.button('Shot card', 'Card')`
  const code = `<li className="kit-row on"><button type="button">Card</button></li>`
  expect(gone(steps, code, 'steps.ts')).toEqual([
    'The app has nothing called .gear-row any more. The screens’ check finds something by that name, so add the new one beside it in steps.ts: .gear-row, .its-new-name',
    'The app has nothing called “Shot card” any more. The screens’ check finds something by that name, so add the new one beside it in steps.ts: \'Shot card\', \'its new name\'',
  ])
})
