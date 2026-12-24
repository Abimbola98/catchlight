/** The working rules that a computer can check, and whether the guides still name things that are there. */

import type { Finding } from './report.ts'

export interface Changed { path: string; before: string; after: string } // '' where a version hasn't got it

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

export function pictures(added: string[]): Finding[] {
  return added.flatMap((path) => {
    if (PHOTO.test(path)) return [rule('fault', `${path} is a photo, and no photos go in the app.`)]
    if (PICTURE.test(path)) return [rule('look', `${path} is a new picture. Look that it isn’t a photo of anyone.`)]
    return []
  })
}

// XML names its own kinds with addresses that nothing fetches, and 127.… is this computer
const OUTSIDE = (host: string) => !/(^|\.)w3\.org$|^127\./.test(host)
const hosts = (text: string) => new Set([...text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1].toLowerCase()).filter(OUTSIDE))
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

export function addresses(files: Changed[], vercel: string, readme: string): Finding[] {
  return files
    .filter(({ path }) => SHIPPED.test(path) && !TEST.test(path))
    .flatMap(({ path, before, after }) => {
      const old = hosts(before)
      return [...hosts(after)].filter((host) => !old.has(host)).flatMap((host) => address(path, host, vercel, readme))
    })
}

/** Every file and folder, under each way of writing its end: `src/engine/meter.ts`, `meter.ts`, `engine/meter`. */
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

export function names(doc: { path: string; text: string }, tracked: string[], code: string, scripts: string[]): Finding[] {
  const files = endings(tracked), said = new Set(words(code))
  const there = (name: string) => {
    if (files.has(name.replace(/^\.?\/|\/$/g, ''))) return true
    return !name.includes('/') && !ENDING.test(name) && words(name).every((word) => said.has(word))
  }
  const gone = [...doc.text.matchAll(/`([^`\n]+)`/g)].flatMap(([, span]) => {
    const run = [...span.matchAll(/npm run ([\w:.-]+)/g)].filter((m) => !scripts.includes(m[1])).map((m) => m[0])
    // Anything else with a space in it is a command, and `~` and `http` point outside the app
    return /\s|^~|^http/.test(span) || there(span) ? run : [...run, span]
  })
  return [...new Set(gone)].map((name) => ({ check: 'names', verdict: 'fault', says: `${doc.path} names ${name.replace(new RegExp(KEY, 'g'), '(a key)')}, which isn’t in the app.` }))
}
