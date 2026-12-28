export type Check = 'tests' | 'rules' | 'names' | 'screens' | 'sets' | 'photo' | 'time' | 'size' | 'ipad'

export const ALWAYS: Check[] = ['tests', 'rules', 'names']

export const CALLED: Record<Check, string> = {
  tests: 'the tests and the build',
  rules: 'the working rules',
  names: 'the names in the guides',
  screens: 'the screens',
  sets: 'older saved sets',
  photo: 'the photo',
  time: 'how long the photo takes',
  size: 'the download size',
  ipad: 'the simulated iPad',
}

// The order they run and are named in
const BY_CHANGE: Check[] = ['screens', 'sets', 'photo', 'time', 'size', 'ipad']
const DRAWING: Check[] = ['photo', 'time', 'size', 'ipad']

const isTest = (file: string) => /\.test\.tsx?$/.test(file)

function neededBy(file: string): Check[] {
  if (isTest(file)) return []
  if (['package-lock.json', 'vite.config.ts', 'vercel.json'].includes(file)) return BY_CHANGE
  // These only draw the photo. The screens use the rest of `src/render` too.
  if (/^src\/render\/(shaders|pathtracer)[./]/.test(file)) return DRAWING
  if (file.startsWith('src/render/')) return ['screens', ...DRAWING]
  if (/^src\/(engine\/|studio\/(tracer|reading|field)\.)/.test(file)) return ['screens', 'sets', 'photo', 'time', 'size']
  if (/^(src|public)\//.test(file) || file === 'index.html') return ['screens', 'sets', 'size']
  return []
}

export function needed(files: string[]): Check[] {
  const found = new Set(files.flatMap(neededBy))
  return BY_CHANGE.filter((check) => found.has(check))
}

// What the screens and sets checks never open. The photo is refused there, and the photo check draws it on a page of its own.
const UNSEEN: [RegExp, string][] = [
  [/^(src\/sync|api)\//, 'syncing between devices'],
  [/^(src\/offline\/|scripts\/offline\.ts$)/, 'opening with no signal'],
  [/^src\/location\/(google\.ts|GoogleKey\.tsx)$/, "Google's city"],
  [/^src\/studio\/SideView\.tsx$/, 'the Side view'],
  [/^src\/studio\/SetView\.tsx$/, 'the 3D set'],
  [/^src\/studio\/(PhotoView\.tsx|tracer\.ts)$/, 'the photo on the app’s own page'],
  [/^src\/card\/(draw\.ts|ShotCard\.tsx)$/, 'the photo on the shot card'],
  [/^src\/location\/PlacePanel\.tsx$/, 'the forecast and the place search'],
  [/^src\/ui\/Boundary\.tsx$/, 'what shows when a part of the app fails'],
]

const CHECKS_TOO = 'This job changes the checks themselves, and their own tests in real browsers don’t run here. Run them with `CHECK_MAC=1 npx vitest run scripts/check --no-file-parallelism`.'
// Documents have nothing to try, and the report tells of the commands in package.json on a line of their own
const NEITHER = /\.md$|^docs\/|^package\.json$|^\.gitignore$/
const NAMED = 5 // files named by their path, at most

const tried = (part: string) => `This job changes ${part}, which no check here tries.`

function paths(files: string[]): string {
  if (files.length > NAMED) return `${files.slice(0, NAMED).join(', ')} and ${files.length - NAMED} more`
  return [files.slice(0, -1).join(', '), files.at(-1)].filter(Boolean).join(' and ')
}

/** What there is to say of the changed files that no check opens. A file that nothing here knows of is named too. */
export function unseen(files: string[]): string[] {
  const changed = files.filter((file) => !isTest(file))
  const parts = UNSEEN.filter(([part]) => changed.some((file) => part.test(file))).map(([, words]) => tried(words))
  const checks = changed.filter((file) => file.startsWith('scripts/check/'))
  const others = changed.filter((file) => !checks.includes(file) && !NEITHER.test(file) && !neededBy(file).length && !UNSEEN.some(([part]) => part.test(file)))
  return [...parts, ...(checks.length ? [CHECKS_TOO] : []), ...(others.length ? [tried(paths(others))] : [])]
}
