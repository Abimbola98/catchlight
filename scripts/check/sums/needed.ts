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

const UNSEEN: [RegExp, string][] = [
  [/^(src\/sync|api)\//, 'syncing between devices'],
  [/^(src\/offline\/|scripts\/offline\.ts$)/, 'opening with no signal'],
  [/^src\/location\/(google\.ts|GoogleKey\.tsx)$/, "Google's city"],
  [/^src\/studio\/SideView\.tsx$/, 'the Side view'],
  [/^src\/studio\/SetView\.tsx$/, 'the 3D set'],
]

export function unseen(files: string[]): string[] {
  const changed = files.filter((file) => !isTest(file))
  return UNSEEN.filter(([part]) => changed.some((file) => part.test(file))).map(([, words]) => words)
}
