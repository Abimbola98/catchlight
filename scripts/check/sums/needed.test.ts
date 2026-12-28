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

const tried = (part: string) => `This job changes ${part}, which no check here tries.`
const CHECKS_TOO = 'This job changes the checks themselves, and their own tests in real browsers don’t run here. Run them with `CHECK_MAC=1 npx vitest run scripts/check --no-file-parallelism`.'

it.each([
  [['src/sync/client.ts', 'api/sync.ts'], ['syncing between devices']],
  [['src/offline/sw.js', 'src/location/google.ts'], ['opening with no signal', "Google's city"]],
  [['src/location/GoogleKey.tsx', 'scripts/offline.ts'], ['opening with no signal', "Google's city"]],
  // The screens open Set with its plan, and nothing presses these two
  [['src/studio/SideView.tsx', 'src/studio/SetView.tsx'], ['the Side view', 'the 3D set']],
  // The screens and the sets are opened with the photo refused, and the photo check draws it on a page of its own
  [['src/studio/PhotoView.tsx'], ['the photo on the app’s own page']],
  [['src/studio/tracer.ts'], ['the photo on the app’s own page']],
  [['src/card/draw.ts'], ['the photo on the shot card']],
  [['src/card/ShotCard.tsx'], ['the photo on the shot card']],
  [['src/location/PlacePanel.tsx'], ['the forecast and the place search']],
  [['src/ui/Boundary.tsx'], ['what shows when a part of the app fails']],
])('owns up to %j, which no check opens', (files, parts) => expect(unseen(files)).toEqual(parts.map(tried)))

// “Through the lens” is pressed, so what it opens is seen
it('says nothing of what a check does open, of tests, or of documents', () =>
  expect(unseen(['src/studio/Gear.tsx', 'src/location/stance.ts', 'src/sync/client.test.ts', 'README.md', 'docs/a/b.txt', 'package.json', '.gitignore', 'vite.config.ts'])).toEqual([]))

it('names by its path any other file that no check tries', () => {
  expect(unseen(['tsconfig.json'])).toEqual([tried('tsconfig.json')])
  expect(unseen(['scripts/sdf.ts', 'README.md', 'scripts/person.ts'])).toEqual([tried('scripts/sdf.ts and scripts/person.ts')])
  const many = (n: number) => unseen(Array.from({ length: n }, (_, i) => `tools/${i + 1}.py`))
  expect(many(5)).toEqual([tried('tools/1.py, tools/2.py, tools/3.py, tools/4.py and tools/5.py')])
  expect(many(8)).toEqual([tried('tools/1.py, tools/2.py, tools/3.py, tools/4.py, tools/5.py and 3 more')])
})

it('says that the checks’ own tests in real browsers don’t run here', () => {
  expect(unseen(['scripts/check/photo.ts', 'scripts/check/sums/report.ts'])).toEqual([CHECKS_TOO])
  expect(unseen(['scripts/check/run.mac.ts', 'scripts/sdf.ts'])).toEqual([CHECKS_TOO, tried('scripts/sdf.ts')])
  expect(unseen(['scripts/check/sums/report.test.ts'])).toEqual([])
})

// All that git tracks, and at worst a stray file or two: what `.gitignore` names is left out
const EVERY = Object.keys(import.meta.glob([
  '/**/*', '!/.git/**', '!/**/node_modules/**', '!/dist/**', '!/.claude/worktrees/**', '!/.claude/settings.local.json',
  '!/.superpowers/**', '!/.vercel/**', '!/**/.env*', '!/**/.DS_Store', '!/**/__pycache__/**',
], { exhaustive: true })).map((path) => path.slice(1))

it('lets no file of the project pass unnamed, unless a check covers it or it needs none', () => {
  expect(EVERY).toEqual(expect.arrayContaining(['CLAUDE.md', '.gitignore', '.claude/agents/checker.md', 'api/sync.ts', 'scripts/sdf.ts', 'src/App.tsx']))
  const silent = EVERY.filter((file) => !needed([file]).length && !unseen([file]).length)
  expect(silent.filter((file) => !/\.test\.tsx?$|\.md$|^docs\/|^package\.json$|^\.gitignore$/.test(file))).toEqual([])
})
