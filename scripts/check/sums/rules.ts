/** The working rules that a computer can check, and whether the guides still name things that are there. */

import type { Finding } from './report.ts'
import { lets, literal } from './site.ts'

export interface Changed { path: string; before: string; after: string } // '' where a version hasn't got it
export interface Added { commit: string; path: string; lines: string[] } // what one commit added to one file
export interface Made { commit: string; path: string } // a file that one commit added

const KEY = /AIza[0-9A-Za-z_-]{35}/
const PHOTO = /\.(jpe?g|heic|heif|avif|webp|tiff?|cr2|cr3|nef|arw|dng|raf|orf|rw2)$/i
const PICTURE = /\.(png|gif|svg|ico|bmp)$/i
// What the site is made of
const SHIPPED = /^((src|api|public)\/|index\.html$|scripts\/offline\.ts$)/
const TEST = /\.test\.[cm]?[jt]sx?$/
export const GUIDE = /^((CLAUDE|AGENTS)\.md|\.claude\/(agents|skills)\/.+\.md|\.agents\/skills\/[^/]+\/SKILL\.md)$/
// A dot alone doesn't make a file name: `scene.subject` is code
const FILE = String.raw`\.(?:ts|tsx|js|mjs|cjs|jsx|json|md|css|html|svg|png|jpg|jpeg|gif|ico|webp|bin|swift|plist|txt|yml|yaml|toml|sh|py|sql|wasm|gz)`
const ENDING = new RegExp(`${FILE}$`)
// A kind of file with no name before it, as in “save it as `.blend`”. `.env` and `.gitignore` are the names of files.
const KINDS = String.raw`\.(?:blend1?|exr|hdr|glb|gltf|obj|mtl|fbx|usdz?|stl|ply|ktx2|glsl|wgsl|mp4|mov|psd|pdf|csv|map|snap|lock|log|zip|jpe?g|heic|heif|avif|webp|tiff?|cr2|cr3|nef|arw|dng|raf|orf|rw2)`
const BARE = new RegExp(String.raw`^(?:\.(?:test|mac|d|min))?(?:${FILE}|${KINDS})$`, 'i')

const rule = (verdict: Finding['verdict'], says: string): Finding => ({ check: 'rules', verdict, says })

export function keys(files: Changed[]): Finding[] {
  return files.flatMap(({ path, after }) => {
    const text = !after.includes('\0')
    const at = after.split('\n').flatMap((line, n) => (KEY.test(line) ? [text ? `, line ${n + 1}` : ''] : []))
    return (text ? at : at.slice(0, 1)).map((where) => rule('fault', `Something shaped like a Google key is in ${path}${where}.`))
  })
}

export function pictures(changed: string[]): Finding[] {
  return changed.flatMap((path) => {
    if (PHOTO.test(path)) return [rule('fault', `${path} is a photo, and no photos go in the app.`)]
    if (PICTURE.test(path)) return [rule('look', `${path} is a new or changed picture. Look that it isn’t a photo of anyone.`)]
    return []
  })
}

/** Reads `git log -p` with each commit on a line that starts with \x01. */
export function additions(log: string): Added[] {
  const found: Added[] = []
  let commit = '', file: Added | undefined, inHunk = false
  for (const line of log.split('\n')) {
    if (line.startsWith('\x01')) commit = line.slice(1)
    if (line.startsWith('\x01') || line.startsWith('diff --git ')) {
      file = undefined
      inHunk = false
    } else if (line.startsWith('@@')) inHunk = true
    // git ends a name that has a space in it with a tab
    else if (!inHunk && line.startsWith('+++ b/')) found.push((file = { commit, path: line.slice(6).replace(/\t$/, ''), lines: [] }))
    else if (inHunk && line.startsWith('+')) file?.lines.push(line.slice(1))
  }
  return found
}

/** Reads `git log --name-only -z` with each commit starting with \x01. */
export function newFiles(log: string): Made[] {
  return log.split('\x01').flatMap((part) => {
    const [commit, ...paths] = part.split('\0')
    return paths.map((path) => ({ commit, path: path.replace(/^\n/, '') })).filter((made) => made.path)
  })
}

/** Reads `git log --format=%x01%h%x00%B`: a message is pushed with its commit. */
export function inMessages(log: string): Finding[] {
  return log.split('\x01').flatMap((part) => {
    const [commit, message = ''] = part.split('\0')
    return KEY.test(message) ? [rule('fault', `A key is in the message of commit ${commit}, and a push would send it.`)] : []
  })
}

/** Keys and pictures that a commit added and a later one took out. A push sends every commit. */
export function goneAgain(added: Added[], files: Made[], changed: Changed[], end: { has(path: string): boolean; read(path: string): string }): Finding[] {
  const still = (key: string, path: string) => end.read(path).includes(key) || changed.some((file) => file.after.includes(key))
  const keys = new Map<string, string>(), photos = new Map<string, string>(), others = new Map<string, string>()
  for (const { commit, path, lines } of added) {
    for (const [key] of lines.join('\n').matchAll(new RegExp(KEY, 'g'))) {
      const which = `${path}\0${key}`
      if (!keys.has(which) && !still(key, path)) keys.set(which, `A key was in ${path} in commit ${commit}`)
    }
  }
  for (const { commit, path } of files) {
    if (end.has(path)) continue
    if (PHOTO.test(path) && !photos.has(path)) photos.set(path, `A photo, ${path}, was added in commit ${commit}`)
    if (PICTURE.test(path) && !others.has(path)) others.set(path, `A picture, ${path}, was added in commit ${commit}`)
  }
  const sent = (was: string) => `${was} and has gone since, but a push would still send it.`
  return [
    ...[...keys.values(), ...photos.values()].map((was) => rule('fault', sent(was))),
    ...[...others.values()].map((was) => rule('look', `${sent(was)} Look that it isn’t a photo of anyone.`)),
  ]
}

// XML names its own kinds with addresses that nothing fetches, and 127.… is this computer
const OUTSIDE = (host: string) => !/(^|\.)w3\.org$|^127\./.test(host)
// A source named beside a figure is never loaded. A comment opens after a space or at the start of a line, so `'/assets/*'` doesn't.
// In the page's own markup a `{` stands before it.
const uncommented = (text: string) => text.replace(/(?<=^|\s)\/\/.*|(?<=^|[\s{])\/\*[\s\S]*?\*\//gm, '')
const hosts = (text: string) => new Set([...uncommented(text).matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1].toLowerCase()).filter(OUTSIDE))
// The whole address, not the end of a longer one or the start of one
const listed = (host: string, text: string) => new RegExp(`(^|[^\\w.-])${literal(host)}(?![\\w-]|\\.\\w)`, 'i').test(text)

function address(path: string, host: string, vercel: string, readme: string): Finding[] {
  const says = `${path} now has the address ${host}`, allowed = listed(host, vercel), told = listed(host, readme)
  if (allowed && told) return []
  if (told) return [rule('look', `${says}, which the README names but vercel.json doesn’t. That’s fine for a link, but the site blocks loading from it.`)]
  // The README's table names services rather than addresses, so this alone isn't a fault
  if (allowed) return [rule('look', `${says}, which the site allows but the README doesn’t spell out. See that the README says what it’s for.`)]
  return [rule('fault', `${says}, which isn’t listed in the README or in vercel.json.`)]
}

/** Whether a file is part of what the site is made of. */
export const shipped = (path: string) => SHIPPED.test(path) && !TEST.test(path)

/** `old` is the text of what the old version was made of: an address is only new if none of it has it, wherever it has moved to. */
export function addresses(files: Changed[], vercel: string, readme: string, old = files.filter((f) => shipped(f.path)).map((f) => f.before)): Finding[] {
  const had = new Set(old.flatMap((text) => [...hosts(text)]))
  return files
    .filter(({ path }) => shipped(path))
    .flatMap(({ path, after }) => [...hosts(after)].filter((host) => !had.has(host)).flatMap((host) => address(path, host, vercel, readme)))
}

/** Addresses that the old version's site let a page ask and the new one's doesn't, though the code it is made of still has them. */
export function blocked(code: { path: string; text: string }[], before: string, after: string): Finding[] {
  const could = lets(before), can = lets(after), still = new Map<string, string[]>()
  // What is under `api/` runs on the server, where a page's policy doesn't count
  const asking = code.filter(({ path }) => !path.startsWith('api/'))
  for (const { path, text } of asking) for (const host of hosts(text)) if (could(host) && !can(host)) still.set(host, [...(still.get(host) ?? []), path])
  return [...still].map(([host, [first, ...more]]) => {
    const have = more.length ? ` and ${more.length} more ${more.length === 1 ? 'file' : 'files'} still have` : ' still has'
    return rule('fault', `vercel.json no longer allows ${host}, which ${first}${have}, so the live site would block it.`)
  })
}

const COMMANDS = ['test', 'build', 'check']

/** The lines of package.json that the tests, the build and the check are run by. With one changed, tests can be switched off and nothing else would say. */
export function commands(before: string, after: string): Finding[] {
  let old: Record<string, string>, now: Record<string, string>
  try {
    [old, now] = [before, after].map((text) => JSON.parse(text || '{}').scripts ?? {})
  } catch {
    return [rule('not checked', 'package.json can’t be read, so its “test”, “build” and “check” commands weren’t compared')]
  }
  return COMMANDS.filter((name) => old[name] !== now[name]).map((name) => {
    const what = now[name] === undefined ? 'has gone. See that nothing still needs it' : old[name] === undefined ? 'is new. See that it does its whole job' : 'has changed. See that it still does all it did'
    return rule('look', `The “${name}” command in package.json ${what}. Before: ${old[name] ?? 'nothing'}. Now: ${now[name] ?? 'nothing'}`)
  })
}

/** Every file and folder, under each way of writing its end: `a/b.ts` is also `b.ts`, `a/b`, `b` and `a`. */
function endings(tracked: string[]): Set<string> {
  const found = new Set<string>()
  for (const file of tracked) {
    const parts = file.split('/')
    for (let to = 1; to <= parts.length; to++) {
      for (let from = 0; from < to; from++) {
        const name = parts.slice(from, to).join('/')
        found.add(name).add(name.replace(/(?<=[^/])\.[^./]+$/, ''))
      }
    }
  }
  return found
}

const words = (text: string) => (text.match(/[A-Za-z_]\w*/g) ?? []).filter((word) => word.length >= 3)

// What stands for anything in a name: `*`, `…`, `<name>`, `{a,b}`, `$name`, `${name}`, and `[name]` after a slash
const BLANK = /(\*\*\/|\*+|…|\.{3,}|<[^<>]*>|\$?\{[^{}]*\}|\$\w+|(?<=\/.*)\[[^[\]]*\])/
// Blanks in a row count as one, or it would take for ever to share a name out among them
const pattern = (name: string) => new RegExp(`^${name.split(BLANK).map((part, n) => (n % 2 === 0 ? literal(part) : part === '**/' ? '(.*/)?' : '.*')).join('').replace(/(?:\.\*|\(\.\*\/\)\?){2,}/g, '.*')}$`)

const unnumbered = (name: string) => name.replace(/(:\d+([:-]\d+)*|#L\d\S*)$/, '')
// `./`, `../` and `$ROOT/` only say where the app is
const LEADING = new RegExp(`^((\\.{0,2}|${BLANK.source})/)+|/$`, 'g')
const trimmed = (name: string) => name.replace(LEADING, '')
const OUTSIDE_APP = /^(~|\$HOME|https?:\/)\//

/**
 * Finds every path to a file in one of the app's folders: from the folder's name to the file ending, or to where another path starts.
 * The text is never cut into words, so nothing beside a path can hide it. What stands before one only tells whether the folder is someone else's.
 */
function finder(folders: string[]): (text: string) => string[] {
  // `<name>`, `{a,b}` and `[name]` stand for a name, or for part of one. A `<br>` or a closing tag doesn't.
  const blank = String.raw`<(?!br\b)[^<>/]*>|\{[^{}]*\}|\[[^[\]]*\]`
  // The `n` of a `\n` is no letter
  const letter = String.raw`(?<!\\)[A-Za-z0-9]`
  // Someone else's: `lib/src/`, `lib/*/src/`, `~/src/` and `https://example.com/src/`, but not `$ROOT/src/`
  const within = String.raw`(?:${letter}(?<!\$\w+)|(?<!~)~|\$\{?HOME\}?|https?:/)/(?:(?:[\w.@$+*…-]|${blank})*/)*?`
  // And so are `my-src/`, `.src/` and `$src/`
  const start = String.raw`(?<!${letter}[_-]?|(?<![\w.])\.|\$|${within})(?:${folders.map(literal).join('|')})/`
  // A name can go on after a file ending: `three.js-notes.md`
  const end = String.raw`(?:${FILE}(?:[\w.-]*${FILE})?|\.\$?\{[^{}]*\})(?![a-z0-9])|\{[^{}/]*${FILE}[^{}/]*\}`
  // Whatever can be in a name is read as part of it, so that an odd one isn't passed over. So is a backslash that only guards a mark: `my\_file.ts`.
  const part = String.raw`[^\s\\"'‘’“”\`()=[\]{}<>|;,—–]|\\(?=[^A-Za-z0-9\s])|${blank}`
  const path = new RegExp(`${start}(?:(?!${start})(?:${part}))*?(?:${end})`)
  return (text) => {
    const found: string[] = []
    // Each path leaves a `_`, so that what follows is looked at afresh and one can't hide the next
    for (let m = path.exec(text); m; m = path.exec(text)) {
      found.push(m[0].replace(/\\/g, ''))
      text = `_${text.slice(m.index + m[0].length)}`
    }
    return found
  }
}

interface Guide { path: string; text: string }

const foldersOf = (tracked: string[]) => new Set(tracked.flatMap((file) => file.split('/').slice(0, -1)))

/** Whether a name stands for something among these files and words. */
function holds(tracked: string[], code: string, folders: Set<string>): (name: string) => boolean {
  const files = endings(tracked), said = new Set(words(code))
  const inFolder = (path: string) => path.includes('/') && folders.has(path.split('/')[0])
  const written = (name: string) => new RegExp(`(?<!\\w)${literal(name)}(?!\\w)`).test(code)
  return (name) => {
    const path = trimmed(unnumbered(name))
    if (files.has(path) || written(unnumbered(name))) return true
    // Only a file, or something inside a folder of the app, has to be there as a path: `f/1.4` is neither
    if (ENDING.test(path) || inFolder(path)) return BLANK.test(path) && [...files].some((file) => pattern(path).test(file))
    return words(path.split(BLANK).filter((_, n) => n % 2 === 0).join(' ')).every((word) => said.has(word))
  }
}

/**
 * What a guide names: whatever stands between two backticks with no space in it, and wherever they stand, the commands and the paths to a file.
 * Nothing here has to be opened or closed, so a mark that has gone astray can't hide what comes after it.
 */
function missing(doc: Guide, folders: Set<string>, there: (name: string) => boolean, scripts: string[]): string[] {
  const paths = finder([...folders])
  // Every part of a line with a backtick on both sides, not every second one, so that a stray mark can't shift the rest.
  // One with `${` in it is a sample of code, and one with a path in it is judged by the path.
  const named = doc.text.split('\n').flatMap((line) => line.split('`').slice(1, -1)).filter((part) => /^\S+$/.test(part) && !part.includes('${') && !paths(part).length)
  const text = doc.text.replace(/\n[\s>]*/g, ' ')
  const run = [...text.matchAll(/npm\s+(?:-[^\s`]+\s+)*run\s+(?:-[^\s`]+\s+)*["'*_]*(\w(?:[\w:.-]*[A-Za-z0-9])?)/g)].map((m) => m[1])
  const gone = [
    ...named.filter((name) => !OUTSIDE_APP.test(name) && !BARE.test(name) && !there(name)),
    ...run.filter((script) => !scripts.includes(script)).map((script) => `npm run ${script}`),
    ...paths(text).filter((path) => !there(path)),
  ]
  return [...new Set(gone)]
}

// The greater part of one is hidden too, as the test library cuts long words short
export const unkeyed = (text: string) => text.replace(/AIza[0-9A-Za-z_-]{10,}/g, '(a key)')
/** Whether a file is one of the checks’ own, which keep a name that the app has lost. */
export const inChecks = (path: string) => path.startsWith('scripts/check/')
const named = (verdict: Finding['verdict'], says: string): Finding => ({ check: 'names', verdict, says })
const wrong = (path: string, name: string) => named('fault', `${path} names ${unkeyed(name)}, which isn’t in the app.`)

export function names(doc: Guide, tracked: string[], code: string, scripts: string[]): Finding[] {
  const folders = foldersOf(tracked)
  return missing(doc, folders, holds(tracked, code, folders), scripts).map((name) => wrong(doc.path, name))
}

/** What one version has of guides, and of all that their names can stand for: `code` is the app’s words, and `checks` those of the checks’ own files. */
export interface Tree { tracked: string[]; code: string; checks: string; scripts: string[]; guides: Guide[] }

function presence({ tracked, code, checks }: Tree) {
  const folders = foldersOf(tracked)
  return {
    folders,
    app: holds(tracked.filter((path) => !inChecks(path)), code, folders),
    anywhere: holds(tracked, `${code}\n${checks}`, folders),
  }
}

// A file or folder that is there under its whole path is there, whosever it is
const wholePaths = (tracked: string[]) => new Set(tracked.flatMap((file) => file.split('/').map((_, n, parts) => parts.slice(0, n + 1).join('/'))))

/** The file a name stands for, where there was just one, so that `meter.ts` and `engine/meter.ts` are one thing. */
function meant(name: string, tracked: string[]): string {
  const path = trimmed(unnumbered(name))
  if (!ENDING.test(path)) return name
  const found = tracked.filter((file) => !inChecks(file) && (file === path || file.endsWith(`/${path}`)))
  return found.length === 1 ? found[0] : path
}

/** One thing that has gone, with each way the guides name it and each guide that does. */
interface Gone { names: string[]; guides: Set<string> }

function lost({ names, guides }: Gone): Finding {
  const [fullest] = names.map((name) => trimmed(unnumbered(name))).sort((a, b) => b.length - a.length)
  const still = guides.size === 1 ? '1 guide still names it' : `${guides.size} guides still name it`
  return named('fault', `\`${unkeyed(fullest)}\` isn’t in the app any more, and ${still}: ${[...guides].join(', ')}`)
}

/** Whether a name is a file or a folder of the checks and none of the app’s. */
function theirs(tracked: string[]): (name: string) => boolean {
  const checks = endings(tracked.filter(inChecks)), app = endings(tracked.filter((path) => !inChecks(path)))
  return (name) => {
    const path = trimmed(unnumbered(name))
    return checks.has(path) && !app.has(path)
  }
}

/** A job is only blamed for a name that the same guide didn't already have wrong. What it did have wrong is still said. */
export function guides(before: Tree, after: Tree): Finding[] {
  const then = presence(before), now = presence(after), whole = wholePaths(after.tracked), checksOwn = theirs(before.tracked)
  // What the app had must still be in the app. What it never had, or names a file of the checks, may be the checks’ own.
  const there = (name: string) => whole.has(trimmed(unnumbered(name))) || (then.app(name) && !checksOwn(name) ? now.app(name) : now.anywhere(name))
  const had = (name: string) => (name.startsWith('npm run ') ? before.scripts.includes(name.slice(8)) : then.anywhere(name))
  const gone = new Map<string, Gone>(), astray: Finding[] = [], old = new Set<string>()
  for (const doc of after.guides) {
    const was = before.guides.find(({ path }) => path === doc.path)
    const wrongBefore = new Set(was && missing(was, then.folders, then.anywhere, before.scripts))
    for (const name of missing(doc, now.folders, there, after.scripts)) {
      if (wrongBefore.has(name)) old.add(unkeyed(name))
      else if (!had(name)) astray.push(wrong(doc.path, name))
      else {
        const thing = meant(name, before.tracked)
        const found = gone.get(thing) ?? { names: [], guides: new Set<string>() }
        found.names.push(name)
        found.guides.add(doc.path)
        gone.set(thing, found)
      }
    }
  }
  const faults = [...[...gone.values()].map(lost), ...astray]
  if (!after.tracked.includes('CLAUDE.md')) faults.push(named('not checked', 'CLAUDE.md isn’t there, so its names weren’t checked'))
  const excused = [...old].join(', ')
  if (faults.length) return old.size ? [...faults, named('passed', `Missing before this job as well, so not counted against it: ${excused}`)] : faults
  if (old.size) return [named('passed', `Every name in the guides that was in the app before is still there. Missing before this job as well: ${excused}`)]
  const others = after.guides.length - 1
  const read = others ? `CLAUDE.md and ${others} other ${others === 1 ? 'guide' : 'guides'}` : 'CLAUDE.md'
  return [named('passed', `Every name in ${read} is still in the app`)]
}
