/** Tells whether two pictures are the same, and lays several side by side with words above them. */

import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { visit, type Engine, type Visit } from './browsers.ts'
import { differs, redrawn, type Drawing, type Picture } from './sums/layout.ts'
import { temporary } from './versions.ts'

export type { Picture }

const EACH: Record<number, number> = { 2: 3, 6: 4 } // by the number that a PNG has for its kind of colour

/** What PNG calls Paeth: whichever of the three is nearest to where they point together. */
function nearest(left: number, up: number, corner: number): number {
  const a = Math.abs(up - corner), b = Math.abs(left - corner), c = Math.abs(left + up - 2 * corner)
  return a <= b && a <= c ? left : b <= c ? up : corner
}

/** Reads the kinds of PNG that the two browsers write. */
export function read(file: string): Picture {
  const bytes = readFileSync(file), parts: Buffer[] = []
  const odd = () => new Error(`${basename(file)} isn’t a kind of picture this can read`)
  if (bytes.toString('latin1', 1, 4) !== 'PNG') throw odd()
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20), [depth, colour, , , woven] = bytes.subarray(24, 29), each = EACH[colour]
  if (depth !== 8 || !each || woven) throw odd()
  for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12) {
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)))
  }
  // Every row begins with a number for what has been taken off its bytes: nothing, or something about the ones before them
  const raw = inflateSync(Buffer.concat(parts)), row = w * each, pixels = new Uint8Array(row * h)
  for (let y = 0, from = 0, to = 0; y < h; y++) {
    const how = raw[from++]
    for (let x = 0; x < row; x++) {
      const left = x < each ? 0 : pixels[to - each], up = y ? pixels[to - row] : 0
      const off = how === 0 ? 0 : how === 1 ? left : how === 2 ? up : how === 3 ? (left + up) >> 1 : nearest(left, up, x < each || !y ? 0 : pixels[to - row - each])
      pixels[to++] = raw[from++] + off
    }
  }
  return { w, h, each, pixels }
}

/** Whether two pictures are the same, and if they aren't, which of the drawings in them are others. */
export function against(a: string, b: string, drawings: Drawing[] = []): { alike: boolean; drawn: string[] } {
  // Most pairs are the very same file, and needn't be looked into
  if (readFileSync(a).equals(readFileSync(b))) return { alike: true, drawn: [] }
  const [x, y] = [read(a), read(b)]
  const alike = x.w === y.w && x.h === y.h && x.each === y.each && !differs(x.pixels, y.pixels, x.each)
  return { alike, drawn: alike ? [] : drawings.filter((drawing) => redrawn(x, y, drawing)).map(({ path }) => path) }
}
export const alike = (a: string, b: string) => against(a, b).alike

export interface Sheet { to: string; pictures: { words: string; file: string }[] }

const GAP = 16, BAND = 32 // round the pictures, and for the words above them
const PAGE = `<!doctype html><meta charset="utf-8"><title>Side by side</title><style>
  body { margin: 0; padding: ${GAP}px; display: flex; align-items: flex-start; gap: ${GAP}px; background: #ccc; color: #111; font: 600 18px/1.2 system-ui }
  figure { margin: 0 }
  figcaption { height: ${BAND}px; overflow: hidden; white-space: nowrap }
  img { display: block }
</style>`

/** Lays out each sheet's pictures at their own size, any number of them, and writes it as one picture. One that can't be read keeps only its own sheet from it. */
export async function sideBySide(sheets: Sheet[], engine: Engine = 'chrome'): Promise<void> {
  const failed: string[] = [], fails = ({ to }: Sheet, why: string) => failed.push(`${basename(to)} (${why})`)
  await temporary('pictures', async (folder) => {
    writeFileSync(join(folder, 'index.html'), PAGE)
    const page = ({ to, pictures }: Sheet, n: number): Visit => {
      const shown = pictures.map(({ words, file }, i) => {
        const { w, h } = read(file), src = `${n}-${i}.png`
        copyFileSync(file, join(folder, src))
        return { words, src, w, h }
      })
      const code = `
        document.body.append(...${JSON.stringify(shown)}.map(({ words, src, w }) => {
          const figure = document.createElement('figure'), caption = document.createElement('figcaption'), picture = new Image()
          figure.style.width = w + 'px'
          caption.textContent = words
          picture.src = src
          figure.append(caption, picture)
          return figure
        }))
        await Promise.all([...document.images].map((picture) => picture.decode()))
        await M.settle(0)`
      const w = shown.reduce((sum, picture) => sum + picture.w + GAP, GAP), h = Math.max(...shown.map((picture) => picture.h)) + BAND + 2 * GAP
      return { folder, steps: [{ w, h, code, shot: to }] }
    }
    const all = sheets.flatMap((sheet, n) => {
      try {
        return [{ sheet, visit: page(sheet, n) }]
      } catch (e) {
        fails(sheet, (e as Error).message)
        return []
      }
    })
    const answers = await visit(engine, all.map((one) => one.visit))
    answers.forEach((answer, i) => { if ('failed' in answer) fails(all[i].sheet, answer.failed) })
  })
  if (failed.length) throw new Error(`${failed[0]}${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}`)
}
