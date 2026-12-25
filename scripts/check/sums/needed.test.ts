import { expect, it } from 'vitest'
import { ALWAYS, CALLED, needed, unseen } from './needed.ts'

it.each([
  [['README.md', 'src/engine/meter.test.ts'], []],
  [['src/studio/Gear.tsx'], ['screens', 'sets', 'size']],
  [['src/render/shaders.ts'], ['photo', 'time', 'size', 'ipad']],
  [['src/engine/gear.ts'], ['screens', 'sets', 'photo', 'time', 'size']],
  [['src/studio/tracer.ts'], ['screens', 'sets', 'photo', 'time', 'size']],
  [['public/apple-touch-icon.png'], ['screens', 'sets', 'size']],
  [['package-lock.json'], ['screens', 'sets', 'photo', 'time', 'size', 'ipad']],
])('%j needs %j', (files, checks) => expect(needed(files)).toEqual(checks))

// These only draw the photo
it.each(['src/render/pathtracer.ts', 'src/render/shaders.ts', 'src/render/shaders/lights.ts'])('%s leaves the screens alone', (file) =>
  expect(needed([file])).toEqual(['photo', 'time', 'size', 'ipad']),
)

// The plan, the settings panel and the 3D place use these too: `bvh` says what is in the picture
it.each(['inShot.ts', 'gearMesh.ts', 'figure.ts', 'figure.bin', 'assemble.ts', 'bvh.ts'])('src/render/%s can alter a screen', (name) =>
  expect(needed([`src/render/${name}`])).toEqual(['screens', 'photo', 'time', 'size', 'ipad']),
)

it('names each check once and in order, however the files come', () => {
  expect(needed(['src/render/shaders.ts', 'src/studio/Gear.tsx', 'src/engine/gear.ts'])).toEqual(['screens', 'sets', 'photo', 'time', 'size', 'ipad'])
  expect(needed([])).toEqual([])
})

it('goes by the folder, not by how a name starts', () => expect(needed(['src/renderer.ts'])).toEqual(['screens', 'sets', 'size']))

it('always runs three, and has words for every check', () => {
  expect(ALWAYS).toEqual(['tests', 'rules', 'names'])
  expect(Object.values(CALLED)).toEqual([
    'the tests and the build',
    'the working rules',
    'the names in the guides',
    'the screens',
    'older saved sets',
    'the photo',
    'how long the photo takes',
    'the download size',
    'the simulated iPad',
  ])
})

it('owns up to what no check opens', () => {
  expect(unseen(['src/sync/client.ts', 'api/sync.ts'])).toEqual(['syncing between devices'])
  expect(unseen(['src/offline/sw.js', 'src/location/google.ts'])).toEqual(['opening with no signal', "Google's city"])
  expect(unseen(['src/studio/Gear.tsx', 'src/sync/client.test.ts', 'README.md'])).toEqual([])
  expect(unseen(['src/location/GoogleKey.tsx', 'scripts/offline.ts'])).toEqual(['opening with no signal', "Google's city"])
  // The screens open Set with its plan, and nothing presses these two
  expect(unseen(['src/studio/SideView.tsx', 'src/studio/SetView.tsx'])).toEqual(['the Side view', 'the 3D set'])
})
