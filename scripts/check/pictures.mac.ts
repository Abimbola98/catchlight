import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Engine } from './browsers.ts'
import type { Drawing } from './sums/layout.ts'

// Before the module loads: it must never touch the real folder in the owner's Library
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'catchlight-pictures-')))
process.env.CATCHLIGHT_CHECKS = join(temp, 'home')
const { against, alike, read, sideBySide } = await import('./pictures.ts')
const { visit } = await import('./browsers.ts')
afterAll(() => rmSync(temp, { recursive: true, force: true }))
vi.setConfig({ testTimeout: 120_000 })

type Colour = number[]
const RED = [200, 30, 30], BLUE = [30, 30, 200]
const speckled = (x: number, y: number): Colour => [(x * 7 + y * 3) % 256, (x * y) % 256, (x + y * 11) % 256]

/** Writes a picture. Each row of a PNG says which of five ways it was written in, and `how` picks it. */
function png(name: string, w: number, h: number, colour: (x: number, y: number) => Colour, { how = (_y: number): number => 0, clear = false } = {}): string {
  const each = clear ? 4 : 3, row = w * each
  const pixels = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => [...colour(x, y), ...(clear ? [255] : [])]).flat())
  const rows = pixels.map((bytes, y) => [how(y), ...bytes.map((byte, i) => {
    const left = bytes[i - each] ?? 0, up = pixels[y - 1]?.[i] ?? 0, corner = pixels[y - 1]?.[i - each] ?? 0
    const near = [left, up, corner].reduce((a, b) => (Math.abs(left + up - corner - b) < Math.abs(left + up - corner - a) ? b : a))
    return (byte - [0, left, up, (left + up) >> 1, near][how(y)]) & 255
  })])
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, clear ? 6 : 2], 8)
  const file = join(temp, `${name}.png`)
  writeFileSync(file, Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0))]))
  expect(rows.every((r) => r.length === row + 1)).toBe(true)
  return file
}

describe('alike', () => {
  it.each([false, true])('goes by what is in the picture, not by how it was written (see-through: %s)', (clear) => {
    const [plain, mixed] = [() => 0, (y: number) => y % 5].map((how, i) => png(`written-${clear}-${i}`, 40, 25, speckled, { how, clear }))
    expect([...read(mixed).pixels]).toEqual([...read(plain).pixels])
    expect(alike(plain, mixed)).toBe(true)
  })
  it('sees what a person would, and lets a few pixels go', () => {
    const with_ = (n: number) => png(`off-${n}`, 200, 100, (x, y) => (y === 50 && x < n ? BLUE : RED))
    expect([alike(with_(0), with_(10)), alike(with_(0), with_(11))]).toEqual([true, false])
  })
  it('takes another size for another picture', () => {
    expect(alike(png('low', 20, 10, () => RED), png('high', 20, 11, () => RED))).toBe(false)
  })
  it('owns up to a kind it can’t read', () => {
    const file = png('odd', 4, 4, () => RED), bytes = Buffer.from(read(file).pixels)
    writeFileSync(file, Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 16, 2, 0, 0, 0]), bytes]))
    expect(() => read(file)).toThrow('odd.png isn’t a kind of picture this can read')
  })
})

it('names the drawings that are others, where the whole pictures differ', () => {
  const page = (name: string, bar: Colour, city: Colour) => png(name, 300, 400, (_, y) => (y < 40 ? bar : y < 250 ? RED : city))
  const drawings = [['plan', 100], ['city', 250]].map(([path, y]) => ({ path, was: [0, y, 300, 150], is: [0, y, 300, 150] }) as Drawing)
  const [first, bar, both] = [page('first', RED, BLUE), page('bar', BLUE, BLUE), page('both', BLUE, [0, 0, 0])]
  expect([bar, both, first].map((file) => against(first, file, drawings))).toEqual([{ alike: false, drawn: [] }, { alike: false, drawn: ['city'] }, { alike: true, drawn: [] }])
})

describe.each<Engine>(['chrome', 'safari'])('%s', (engine) => {
  it('writes pictures that can be compared', async () => {
    const folder = join(temp, `page-${engine}`), shot = (n: number) => join(temp, `${engine}-${n}.png`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'index.html'), '<!doctype html><title>Page</title><body style="margin:0;background:#c81e1e">')
    const square = (n: number, side: number) => ({ w: 390, h: 300, shot: shot(n), code: `document.body.innerHTML = '<div style="width:${side}px;height:${side}px;background:#1e1ec8"></div>'` })
    await visit(engine, [{ folder, steps: [square(0, 0), square(1, 0), square(2, 3), square(3, 4)] }])
    expect([1, 2, 3].map((n) => alike(shot(0), shot(n)))).toEqual([true, true, false])
  })

  it('lays any number side by side, with words above them', async () => {
    const files = [png('one', 30, 60, () => RED), png('two', 50, 40, () => BLUE), png('three', 20, 20, () => RED)]
    const [to, other] = ['sheet', 'other'].map((name) => join(temp, `${name}-${engine}.png`))
    const pictures = ['Before', 'After', 'Where they differ'].map((words, i) => ({ words, file: files[i] }))
    await sideBySide([{ to, pictures }, { to: other, pictures: pictures.slice(0, 2).map((p) => ({ ...p, words: '' })) }], engine)
    const sheet = read(to), at = (x: number, y: number) => [...sheet.pixels.subarray((y * sheet.w + x) * sheet.each).subarray(0, 3)]
    const near = (x: number, y: number, colour: Colour) => at(x, y).every((byte, i) => Math.abs(byte - colour[i]) < 40)
    // Whole and at their own size, from the left, with their tops in line
    expect([sheet.w, sheet.h]).toEqual([16 + 30 + 16 + 50 + 16 + 20 + 16, 16 + 32 + 60 + 16])
    expect([near(16, 48, RED), near(45, 107, RED), near(62, 48, BLUE), near(111, 87, BLUE), near(128, 48, RED), near(147, 67, RED)]).toEqual(Array(6).fill(true))
    expect([near(46, 48, RED), near(112, 48, BLUE), near(62, 88, BLUE)]).toEqual([false, false, false])
    const inked = (file: string) => {
      const { w, each, pixels } = read(file)
      return new Set(pixels.subarray(0, w * 40 * each)).size > 4
    }
    expect([inked(to), inked(other)]).toEqual([true, false])
  })
})

it('says which pictures it couldn’t lay out, and lays out the others', async () => {
  const [bad, half, good] = [join(temp, 'bad.png'), join(temp, 'half.png'), png('good', 200, 100, () => RED)]
  writeFileSync(bad, 'no picture')
  writeFileSync(half, readFileSync(good).subarray(0, 40)) // it begins well enough
  const sheets = [bad, half, good].map((file, i) => ({ to: join(temp, `never-${i}.png`), pictures: [{ words: 'Before', file }] }))
  await expect(sideBySide(sheets)).rejects.toThrow(/^never-0\.png \(bad\.png isn’t a kind of picture this can read\) and 1 more$/)
  expect(sheets.map(({ to }) => existsSync(to))).toEqual([false, false, true])
})
