/** How much a build downloads, going by its folder alone. */

import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { type Sizes, beforeOpen } from './sums/speed.ts'

// Counted as gzip sends it. Fonts and `figure.bin` are squeezed already, and `.wasm` is counted whole.
const TEXT = /\.(html|m?js|css|json|svg|webmanifest|txt)$/
// Not part of the website: the build's list of its own files, and the rules the site is served by
const NOT_SENT = /^(\.vite\/|vercel\.json$)/

export function sizes(built: string): Sizes {
  const manifest = JSON.parse(readFileSync(join(built, '.vite/manifest.json'), 'utf8'))
  const sent = (file: string) => {
    const body = readFileSync(join(built, file))
    return TEXT.test(file) ? gzipSync(body).length : body.length
  }
  const sum = (files: string[]) => files.reduce((total, file) => total + sent(file), 0)
  // Every file there is, as the list leaves out what is copied from `public` as it stands
  const all = readdirSync(built, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(built, join(entry.parentPath, entry.name)))
    .filter((file) => !NOT_SENT.test(file))
  return { first: sum(beforeOpen(manifest)), all: sum(all) }
}
