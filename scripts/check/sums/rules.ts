/** The working rules that a computer can check, and whether the guides still name things that are there. */

import type { Finding } from './report.ts'

export interface Changed { path: string; before: string; after: string } // '' where a version hasn't got it
export interface Added { commit: string; path: string; lines: string[] } // what one commit added to one file
export interface Made { commit: string; path: string } // a file that one commit added

const KEY = /AIza[0-9A-Za-z_-]{35}/
const PHOTO = /\.(jpe?g|heic|heif|avif|webp|tiff?|cr2|cr3|nef|arw|dng|raf|orf|rw2)$/i
const PICTURE = /\.(png|gif|svg|ico|bmp)$/i
// What the site is made of
const SHIPPED = /^((src|api|public)\/|index\.html$|scripts\/offline\.ts$)/
const TEST = /\.test\.[cm]?[jt]sx?$/
// A dot alone doesn't make a file name: `scene.subject` is code
const ENDING = /\.(ts|tsx|js|mjs|cjs|jsx|json|md|css|html|svg|png|jpg|jpeg|gif|ico|webp|bin|swift|plist|txt|yml|yaml|toml|sh|py|sql|wasm|gz)$/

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

/** Keys and photos that a commit added and a later one took out. A push sends every commit. */
export function goneAgain(added: Added[], files: Made[], changed: Changed[], end: { has(path: string): boolean; read(path: string): string }): Finding[] {
  const still = (key: string, path: string) => end.read(path).includes(key) || changed.some((file) => file.after.includes(key))
  const keys = new Map<string, string>(), photos = new Map<string, string>()
  for (const { commit, path, lines } of added) {
    for (const [key] of lines.join('\n').matchAll(new RegExp(KEY, 'g'))) {
      const which = `${path}\0${key}`
      if (!keys.has(which) && !still(key, path)) keys.set(which, `A key was in ${path} in commit ${commit}`)
    }
  }
  for (const { commit, path } of files) {
    if (PHOTO.test(path) && !photos.has(path) && !end.has(path)) photos.set(path, `A photo, ${path}, was added in commit ${commit}`)
  }
  return [...keys.values(), ...photos.values()].map((was) => rule('fault', `${was} and has gone since, but a push would still send it.`))
}

// XML names its own kinds with addresses that nothing fetches, and 127.… is this computer
const OUTSIDE = (host: string) => !/(^|\.)w3\.org$|^127\./.test(host)
// A source named beside a figure is never loaded. A comment opens after a space or at the start of a line, so `'/assets/*'` doesn't.
const uncommented = (text: string) => text.replace(/(?<=^|\s)(\/\/.*|\/\*[\s\S]*?\*\/)/gm, '')
const hosts = (text: string) => new Set([...uncommented(text).matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1].toLowerCase()).filter(OUTSIDE))
const literal = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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

// What stands for anything in a name: `*`, `<name>`, `{a,b}`
const BLANK = /(\*\*\/|\*+|<[^<>]*>|\{[^{}]*\})/
const pattern = (name: string) => new RegExp(`^${name.split(BLANK).map((part, n) => (n % 2 === 0 ? literal(part) : part === '**/' ? '(.*/)?' : '.*')).join('')}$`)

const unnumbered = (name: string) => name.replace(/:\d+(-\d+)?$/, '')
const trimmed = (name: string) => name.replace(/^\.?\/|\/$/g, '')

interface Piece { text: string; command: boolean }

/** What a guide writes as code: its spans, which may run over a line, and each line of its fenced blocks. */
function pieces(doc: string): Piece[] {
  const found: Piece[] = []
  let fence = '', paragraph: string[] = []
  const spans = () => {
    for (const [, , span] of paragraph.join('\n').matchAll(/(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g)) {
      const text = span.replace(/\n[\s>]*/g, ' ').trim()
      found.push({ text, command: /\s/.test(text) })
    }
    paragraph = []
  }
  for (const line of doc.split('\n')) {
    const [, mark = '', rest = ''] = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (fence) {
      if (mark.startsWith(fence) && !rest.trim()) fence = ''
      else found.push({ text: line, command: true })
    } else if (mark && !(mark[0] === '`' && rest.includes('`'))) {
      spans()
      fence = mark
    } else if (/^[\s>]*$/.test(line)) spans()
    else paragraph.push(line)
  }
  spans()
  return found
}

export function names(doc: { path: string; text: string }, tracked: string[], code: string, scripts: string[]): Finding[] {
  const files = endings(tracked), said = new Set(words(code))
  const folders = new Set(tracked.flatMap((file) => file.split('/').slice(0, -1)))
  const inFolder = (path: string) => path.includes('/') && folders.has(path.split('/')[0])
  const written = (name: string) => new RegExp(`(?<!\\w)${literal(name)}(?!\\w)`).test(code)
  const there = (name: string) => {
    const path = trimmed(unnumbered(name))
    if (files.has(path) || written(unnumbered(name))) return true
    // Only a file, or something inside a folder of the app, has to be there as a path: `f/1.4` is neither
    if (ENDING.test(path) || inFolder(path)) return BLANK.test(path) && [...files].some((file) => pattern(path).test(file))
    return words(path.split(BLANK).filter((_, n) => n % 2 === 0).join(' ')).every((word) => said.has(word))
  }
  const scriptless = (command: string) => [...command.matchAll(/npm run ([\w:.-]+)/g)].filter((m) => !scripts.includes(m[1])).map((m) => m[0])
  // In a command, only a path to a file in the app is a name. The rest is the command's own business.
  const paths = (command: string) =>
    command.split(/[\s"'=();]+/).map((word) => unnumbered(word.replace(/[.,:]+$/, ''))).filter((path) => ENDING.test(path) && inFolder(trimmed(path)) && !there(path))
  const gone = pieces(doc.text).flatMap(({ text, command }) => {
    if (command) return [...scriptless(text), ...paths(text)]
    // `~` and `http` point outside the app
    return !text || /^~|^http/.test(text) || there(text) ? [] : [text]
  })
  return [...new Set(gone)].map((name) => ({ check: 'names', verdict: 'fault', says: `${doc.path} names ${name.replace(new RegExp(KEY, 'g'), '(a key)')}, which isn’t in the app.` }))
}
