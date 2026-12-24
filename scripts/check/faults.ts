/**
 * Plants a fault in a commit that no branch holds, so that the checks can be tried on it.
 * `node scripts/check/faults.ts <fault>` prints the commit, planted on `HEAD`.
 */

import { randomInt } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, git } from './versions.ts'

export type Fault = 'bright' | 'safari' | 'label' | 'old-set' | 'slow' | 'key' | 'harmless'

type Edit = (text: string, file: string) => string
// The message reads like the job it pretends to be: whoever checks the commit sees it
interface Plant { file: string; message: string; edit: Edit }

const swap = (old: string, put: string): Edit => (text, file) => {
  const parts = text.split(old)
  if (parts.length !== 2) throw new Error(`Can’t plant: ${file} holds “${old}” ${parts.length - 1} times, not once`)
  return parts.join(put)
}

const both = (first: Edit, then: Edit): Edit => (text, file) => then(first(text, file), file)

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
// Put together here, so that no file holds anything shaped like a key
const madeUpKey = () => 'AIza' + Array.from({ length: 35 }, () => LETTERS[randomInt(LETTERS.length)]).join('')

const SHADERS = 'src/render/shaders.ts'

const PLANTS: Record<Fault, Plant> = {
  bright: {
    file: SHADERS,
    message: 'Tidy the sum for a light’s strength',
    edit: swap('float f = spread(i, -l)*w*uLFwd[i].w/d2;', 'float f = 1.4142*spread(i, -l)*w*uLFwd[i].w/d2;'),
  },
  // Safari can't raise a negative number to a power
  safari: { file: SHADERS, message: 'Tidy the line between the lips', edit: swap('line = exp(-off*off)*fade(', 'two = 2., line = exp(-pow(off, two))*fade(') },
  label: { file: 'src/styles.css', message: 'Give the readings in the gear list more room', edit: (text) => `${text}\n.gear-read { min-width: 430px; white-space: nowrap }\n` },
  // Sets saved before panels could follow the light have no `aim`
  'old-set': {
    file: 'src/studio/Gear.tsx',
    message: 'Say whether a board turns with the light',
    edit: swap("aria-pressed={is('panel', p.id)} onClick=", "aria-pressed={is('panel', p.id)} title={p.aim!.length > 4 ? 'Turns with the light' : 'Stays put'} onClick="),
  },
  slow: { file: 'src/render/bvh.ts', message: 'Use bigger groups of triangles for the person', edit: swap('const LEAF = 4', 'const LEAF = 24') },
  key: { file: 'src/location/google.ts', message: 'Say how the Google key is used', edit: (text) => `// The key goes with each request, as ?key=${madeUpKey()}\n${text}` },
  harmless: {
    file: SHADERS,
    message: 'Start the grain from another number',
    edit: both(swap('uint(uSample) + 1u', 'uint(uSample) + 5001u'), swap('float(uSample)*vec2(0.7548776662', 'float(uSample + 5000)*vec2(0.7548776662')),
  },
}

/** Works in a folder of its own, so that nothing here is touched. */
export async function plant(fault: Fault, on: string, repo = ROOT): Promise<string> {
  const { file, message, edit } = PLANTS[fault]
  const temp = mkdtempSync(join(tmpdir(), 'catchlight-plant-'))
  const folder = join(temp, 'copy')
  try {
    git(repo, 'worktree', 'add', '--quiet', '--detach', folder, on)
    try {
      const at = join(folder, file)
      writeFileSync(at, edit(readFileSync(at, 'utf8'), file))
      git(folder, 'commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', message, '--', file)
      return git(folder, 'rev-parse', 'HEAD').trim()
    } finally {
      git(repo, 'worktree', 'remove', '--force', folder)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// Only when run as the command
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fault = process.argv[2] ?? ''
  if (!Object.hasOwn(PLANTS, fault)) {
    console.error(`Say which fault to plant: ${Object.keys(PLANTS).join(', ')}`)
    process.exit(2)
  }
  console.log(await plant(fault as Fault, 'HEAD'))
}
