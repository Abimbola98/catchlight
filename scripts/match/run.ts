/**
 * Runs Catchlight's photo-reader benchmark on known-light synthetic portraits:
 *   npm run match -- --known 40
 *   npm run match -- --known 200
 *
 * Renders scenes in batches of up to 40 via headless Chrome (`scripts/match/browser.ts`,
 * never two GPU jobs at once), applies each case's editing contrast in linear stops around 0.18,
 * calls `readPhoto`, scores against `readSet` meter truth, and writes the report and ten worst
 * side-by-side comparisons into `~/Library/Caches/catchlight-match` (never inside the repository).
 */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join, parse, relative, resolve } from 'node:path'
import { powerFor } from '../../src/engine/meter.ts'
import { MY_LIGHT, lightAround } from '../../src/engine/presets.ts'
import { type SetScene, headPoint } from '../../src/engine/scene.ts'
import { RAD, clamp, wrap180 } from '../../src/engine/vec.ts'
import type { BackdropTone, GelReading } from '../../src/match/edges.ts'
import type { Match, Sure } from '../../src/match/fit.ts'
import type { ReadSource } from '../../src/match/runPhoto.ts'
import { SKIN } from '../../src/render/assemble.ts'
import { missing } from '../check/browsers.ts'
import { type Sheet, read as readPng, sideBySide } from '../check/pictures.ts'
import { ROOT } from '../check/versions.ts'
import { availableEngines, buildHarness, runVisits } from './browser.ts'
import { type KnownCase, knownSets } from './known.ts'
import { type RowCheck, type ScoreSummary, type Truth, checkRow, score, sizeBand, sizeLabel } from './score.ts'

const IS_MAC = process.platform === 'darwin'
const DEFAULT_W = IS_MAC ? 360 : 240
const DEFAULT_H = IS_MAC ? 540 : 360
const DEFAULT_PASSES = IS_MAC ? 20 : 12
const DEFAULT_BATCH = 40
const DEFAULT_SEED = 1
const DEFAULT_OUT = join(homedir(), 'Library/Caches/catchlight-match')
const RENDER_SUBCHUNK = 8
const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif'])

interface CliArgs {
  mode: 'known' | 'photos'
  known: number
  photos: string
  kit: Record<string, number>
  seed: number
  passes: number
  batch: number
  width: number
  height: number
  out: string
  noCache: boolean
  noPictures: boolean
}

interface SpotStats {
  used: number
  black: number
  leftOut: number
}

interface CaseEval {
  failed: string
  ms: number
  renderMs: number
  readMs: number
  rawPng?: string
  face: { yaw: number; pitch: number; box: [number, number, number, number] } | null
  match: Match | null
  stats: SpotStats | null
  falls?: { stops: number[]; use: number[] } | null
}

interface PhotoEval {
  failed: string
  ms: number
  origW: number
  origH: number
  source: ReadSource | null
  face: { yaw: number; pitch: number; box: [number, number, number, number] } | null
  match: Match | null
  backdrop: { tone: BackdropTone; color: string | null; sure: Sure } | null
  gel: GelReading | null
  rim: { found: boolean; side: number | null; sure: Sure } | null
  pattern: string | null
  ratio: number | null
  lights: number
  panels: number
  leftPng: string
  rightPng: string
}

interface RowResult {
  index: number
  tone: number
  headYaw: number
  headPitch: number
  hair: string
  modifier: string
  lights: number
  panels: number
  contrast: number
  truth: Truth
  got: Match | null
  face: CaseEval['face']
  stats: SpotStats | null
  falls?: { stops: number[]; use: number[] } | null
  ms: number
  renderMs: number
  readMs: number
  failed: string
  check: RowCheck
}

function parseKit(raw: string | undefined): Record<string, number> {
  if (!raw) return { [MY_LIGHT]: 2 }
  const out: Record<string, number> = {}
  for (const part of raw.split(',')) {
    const [id, countRaw] = part.trim().split(':')
    if (!id) continue
    const count = countRaw === undefined ? 1 : Number(countRaw)
    if (Number.isInteger(count) && count > 0) out[id.trim()] = count
  }
  return out
}

function parseArgs(argv: string[]): CliArgs {
  const get = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag)
    return idx >= 0 ? argv[idx + 1] : undefined
  }

  const knownRaw = get('--known')
  const photosRaw = get('--photos')
  const hasKnown = knownRaw !== undefined
  const hasPhotos = photosRaw !== undefined

  if (hasKnown === hasPhotos) {
    console.error(
      'Usage:\n' +
        '  npm run match -- --known <N> [--seed <S>] [--passes <P>] [--batch <B>] [--width <W>] [--height <H>] [--out <dir>] [--no-cache] [--no-pictures]\n' +
        '  npm run match -- --photos <folder> [--kit <spec:n,...>] [--passes <P>] [--out <dir>]',
    )
    process.exit(1)
  }

  const known = hasKnown ? Number(knownRaw) : 0
  if (hasKnown && (!Number.isInteger(known) || known <= 0)) {
    throw new Error('--known must be a positive integer')
  }

  let photos = ''
  if (hasPhotos) {
    photos = resolve(photosRaw!)
    if (!existsSync(photos) || !statSync(photos).isDirectory()) {
      throw new Error(`Photo folder not found: ${photos}`)
    }
    const rel = relative(resolve(ROOT), photos)
    if (!rel.startsWith('..') && rel !== '..') {
      throw new Error('The --photos folder must be outside the Catchlight project so real photos never enter the repository.')
    }
  }

  const seed = Number(get('--seed') ?? DEFAULT_SEED)
  const passes = Number(get('--passes') ?? DEFAULT_PASSES)
  const batch = Number(get('--batch') ?? DEFAULT_BATCH)
  const width = Number(get('--width') ?? DEFAULT_W)
  const height = Number(get('--height') ?? DEFAULT_H)
  const out = get('--out') ?? DEFAULT_OUT
  const kit = parseKit(get('--kit'))
  const noCache = argv.includes('--no-cache')
  const noPictures = argv.includes('--no-pictures')

  if (!Number.isFinite(seed) || !Number.isInteger(passes) || passes < 1 || !Number.isInteger(batch) || batch < 1) {
    throw new Error('Invalid numeric flag for --seed, --passes, or --batch')
  }
  return { mode: hasPhotos ? 'photos' : 'known', known, photos, kit, seed, passes, batch, width, height, out, noCache, noPictures }
}

/** Deterministic content hash for caching a raw pre-contrast PathTracer render outside the repo. */
function renderKey(scene: SetScene, w: number, h: number, passes: number): string {
  return createHash('sha256')
    .update(JSON.stringify({ scene, w, h, passes }))
    .digest('hex')
    .slice(0, 20)
}

/** Builds a visual comparison SetScene using the reader's fitted lighting so the 10 worst can be compared side by side. */
function comparisonScene(truthCase: KnownCase, got: Match): SetScene {
  const { scene } = truthCase
  const main = got.lights[0]
  const subject = scene.subject
  const head = headPoint(subject)
  const worldAngle = wrap180(subject.yaw + subject.headYaw + main.side)

  const modId = main.size <= 12 ? 'fresnel' : main.size <= 32 ? 'dish-55' : main.size <= 62 ? 'octa-120' : 'octa-150'
  let dist = main.size <= 12 ? 2.1 : main.size <= 32 ? 1.5 : main.size <= 62 ? 1.5 : 1.05
  const sinR = Math.sin(main.rise * RAD)
  const cosR = Math.cos(main.rise * RAD)
  if (sinR > 0 && head[1] + dist * sinR > 3.5) dist = Math.min(dist, (3.5 - head[1]) / sinR)
  if (sinR < 0 && head[1] + dist * sinR < 0.45) dist = Math.min(dist, (head[1] - 0.45) / -sinR)
  const away = Math.max(0.3, dist * cosR)
  const height = clamp(head[1] + dist * sinR, 0.45, 3.5)

  const key = lightAround(MY_LIGHT, modId, worldAngle, away, height, { id: 'cmp-key', tag: 'A' })
  const lights = [key]

  const depth = got.depth
  const roomOn = depth < 4.5
  const roomGrey = depth < 1.5 ? '#c8c8c6' : depth < 3.0 ? '#8c8c8e' : '#3a3a3d'
  if (depth < 1.6) {
    const shadowSign = main.side >= 0 ? -1 : 1
    const fillAngle = wrap180(subject.yaw + subject.headYaw + shadowSign * 45)
    lights.push(lightAround(MY_LIGHT, 'octa-150', fillAngle, 1.8, 1.7, { id: 'cmp-fill', tag: 'B' }))
  }

  const cmp: SetScene = {
    ...scene,
    name: `${scene.name} (got)`,
    lights,
    panels: [],
    room: { on: roomOn, w: 8, d: 9, h: 4, color: roomGrey },
    backdrop: { ...scene.backdrop, distance: Math.max(scene.backdrop.distance, -key.z + 0.65) },
  }

  const kp = powerFor(cmp, key.id, cmp.camera.aperture)
  if (kp) cmp.lights[0] = { ...cmp.lights[0], power: kp.power }
  if (cmp.lights.length > 1) {
    const fillStops = clamp(depth + 0.4, 0.7, 2.5)
    const fp = powerFor(cmp, cmp.lights[1].id, cmp.camera.aperture * 2 ** (-fillStops / 2))
    if (fp) cmp.lights[1] = { ...cmp.lights[1], power: fp.power }
  }
  return cmp
}

/** Builds a temporary Vite harness page that renders SetScenes (or reads cached PNGs), applies contrast, and runs `readPhoto`. */
async function withBenchHarness<T>(work: (builtDir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'catchlight-match-bench-'))
  const out = join(dir, 'dist')
  try {
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html><html><head><meta charset="utf-8"><title>Catchlight Match Benchmark</title></head><body><script type="module" src="./main.ts"></script></body></html>\n`,
    )
    const mainTs = `
import { buildEmitter } from '@app/engine/emitter.ts'
import { readSet } from '@app/engine/meter.ts'
import { people, type SetScene } from '@app/engine/scene.ts'
import type { EdgeReading } from '@app/match/edges.ts'
import type { Match } from '@app/match/fit.ts'
import { measure } from '@app/match/measure.ts'
import { inspectPhoto, readPhoto } from '@app/match/read.ts'
import type { ReadSource } from '@app/match/runPhoto.ts'
import { setFrom, setFromSubject } from '@app/match/set.ts'
import { readSubjectLight } from '@app/match/subjectLight.ts'
import { assemble, buildProps, photoScale, photoView } from '@app/render/assemble.ts'
import { type FigureData, type Hair, type PosedFigure, loadFigure, poseFigure } from '@app/render/figure.ts'
import { PathTracer } from '@app/render/pathtracer.ts'

const SETTLE_MS = 200
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

function linToSrgbByte(v: number): number {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(s * 255)))
}

function contrastLut(contrast: number): Uint8Array {
  const lut = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    const v = SRGB_TO_LIN[i]
    const adj = v > 0 ? Math.min(1, 0.18 * (v / 0.18) ** contrast) : 0
    lut[i] = linToSrgbByte(adj)
  }
  return lut
}

let figData: FigureData | null = null
const poseCache = new Map<string, PosedFigure>()
let sharedCanvas: HTMLCanvasElement | null = null
let sharedTracer: PathTracer | null = null

async function getFigure(): Promise<FigureData> {
  figData ??= await loadFigure()
  return figData
}

function getPosed(data: FigureData, hair: Hair, yaw: number, pitch: number): PosedFigure {
  const key = \`\${hair}:\${yaw}:\${pitch}\`
  let p = poseCache.get(key)
  if (!p) {
    if (poseCache.size >= 48) poseCache.clear()
    p = poseFigure(data, hair, yaw, pitch)
    poseCache.set(key, p)
  }
  return p
}

function getTracer(): PathTracer {
  if (!sharedTracer) {
    sharedCanvas = document.body.appendChild(document.createElement('canvas'))
    sharedTracer = new PathTracer(sharedCanvas)
  }
  return sharedTracer
}

function resetTracer() {
  sharedTracer?.dispose()
  sharedCanvas?.remove()
  sharedTracer = null
  sharedCanvas = null
}

function stepToTarget(pt: PathTracer, width: number, height: number, passes: number, limitSec: number, stopped: () => boolean): Promise<void> {
  const start = performance.now()
  let raf = 0
  let timer = 0
  return new Promise((done) => {
    const tick = () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      const now = performance.now()
      ;(pt as unknown as { budget: number }).budget = passes * width * height
      PathTracer.beat(now)
      if (stopped() || pt.count >= pt.target || now - start > limitSec * 1000) return done()
      raf = requestAnimationFrame(tick)
      timer = window.setTimeout(tick, 10)
    }
    tick()
  })
}

async function renderRawCanvas(scene: SetScene, w: number, h: number, passes: number): Promise<{ canvas: HTMLCanvasElement } | { failed: string }> {
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  const s: SetScene = { ...scene, panels: readSet(scene, null, emitters).boards }
  const r = assemble(s, null)
  const view = photoView(s)
  const data = await getFigure()
  const posed = people(s).map((p) => getPosed(data, p.hair, p.headYaw, p.headPitch))
  const pt = getTracer()
  let failed = ''
  pt.onError = (msg) => { failed = msg }
  pt.target = passes
  pt.resize(w, h)
  pt.setFigures(posed)
  pt.setProps(buildProps(s, r, false))
  pt.setScene(r, view, photoScale(s.camera))
  await wait(SETTLE_MS)
  await stepToTarget(pt, w, h, passes, 90, () => !!failed)
  if (!failed && pt.count < passes) failed = \`only \${pt.count} of \${passes} passes\`
  if (failed) {
    resetTracer()
    return { failed }
  }
  const blob = await pt.snapshot('photo')
  if (!blob) return { failed: 'snapshot returned null' }
  const raw = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(raw, 0, 0, w, h)
  raw.close()
  return { canvas }
}

async function canvasFromPngUrl(url: string, w: number, h: number): Promise<HTMLCanvasElement> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(\`Could not load cached render \${url}\`)
  const blob = await res.blob()
  const raw = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(raw, 0, 0, w, h)
  raw.close()
  return canvas
}

function applyContrast(canvas: HTMLCanvasElement, contrast: number): ImageData {
  const ctx = canvas.getContext('2d')!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  if (Math.abs(contrast - 1) > 1e-4) {
    const lut = contrastLut(contrast)
    const d = img.data
    for (let i = 0; i < d.length; i += 4) {
      d[i] = lut[d[i]]
      d[i + 1] = lut[d[i + 1]]
      d[i + 2] = lut[d[i + 2]]
    }
    ctx.putImageData(img, 0, 0)
  }
  return img
}

async function runCase(
  scene: SetScene,
  contrast: number,
  opts: { w: number; h: number; passes: number; cachedUrl?: string; returnRawPng?: boolean },
) {
  const t0 = performance.now()
  let canvas: HTMLCanvasElement
  let rawPng: string | undefined
  if (opts.cachedUrl) {
    canvas = await canvasFromPngUrl(opts.cachedUrl, opts.w, opts.h)
  } else {
    const rendered = await renderRawCanvas(scene, opts.w, opts.h, opts.passes)
    if ('failed' in rendered) {
      return { failed: rendered.failed, ms: Math.round(performance.now() - t0), renderMs: Math.round(performance.now() - t0), readMs: 0, face: null, match: null, stats: null, falls: null }
    }
    canvas = rendered.canvas
    if (opts.returnRawPng) {
      rawPng = canvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')
    }
  }
  const renderMs = Math.round(performance.now() - t0)

  const tRead = performance.now()
  const img = applyContrast(canvas, contrast)
  const bitmap = await createImageBitmap(canvas)
  try {
    const res = await readPhoto(bitmap)
    let stats = null
    let fallsOut = null
    if (res?.face) {
      const falls = measure(img, res.face)
      let used = 0, black = 0, leftOut = 0
      for (let i = 0; i < falls.use.length; i++) {
        if (falls.use[i] === 1) used++
        else if (falls.use[i] === 2) black++
        else leftOut++
      }
      stats = { used, black, leftOut }
      fallsOut = {
        stops: Array.from(falls.stops, (v) => Math.round(v * 1000) / 1000),
        use: Array.from(falls.use),
      }
    }
    const readMs = Math.round(performance.now() - tRead)
    return {
      failed: '',
      ms: Math.round(performance.now() - t0),
      renderMs,
      readMs,
      rawPng,
      face: res ? { yaw: res.face.yaw, pitch: res.face.pitch, box: res.face.box } : null,
      match: res?.match ?? null,
      stats,
      falls: fallsOut,
    }
  } finally {
    bitmap.close()
  }
}

async function renderPng(
  scene: SetScene,
  contrast: number,
  opts: { w: number; h: number; passes: number; cachedUrl?: string; note?: string; box?: [number, number, number, number] },
) {
  let canvas: HTMLCanvasElement
  if (opts.cachedUrl) {
    canvas = await canvasFromPngUrl(opts.cachedUrl, opts.w, opts.h)
  } else {
    const rendered = await renderRawCanvas(scene, opts.w, opts.h, opts.passes)
    if ('failed' in rendered) return { failed: rendered.failed, png: '' }
    canvas = rendered.canvas
  }
  applyContrast(canvas, contrast)
  if (opts.note || opts.box) {
    const ctx = canvas.getContext('2d')!
    if (opts.box) {
      ctx.strokeStyle = '#ff4444'
      ctx.lineWidth = 2
      ctx.strokeRect(opts.box[0], opts.box[1], opts.box[2], opts.box[3])
    }
    if (opts.note) {
      ctx.fillStyle = 'rgba(0,0,0,0.74)'
      ctx.fillRect(0, opts.h - 40, opts.w, 40)
      ctx.fillStyle = '#fff'
      ctx.font = '600 13px system-ui, sans-serif'
      ctx.fillText(opts.note, 8, opts.h - 15)
    }
  }
  const png = canvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')
  return { failed: '', png }
}

async function runPhoto(url: string, kit: Record<string, number>, opts: { maxSide: number; passes: number }) {
  const t0 = performance.now()
  const res = await fetch(url)
  if (!res.ok) {
    return { failed: \`Could not load \${url}\`, ms: Math.round(performance.now() - t0), origW: 0, origH: 0, source: null, face: null, match: null, backdrop: null, gel: null, rim: null, pattern: null, ratio: null, lights: 0, panels: 0, leftPng: '', rightPng: '' }
  }
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    const origW = bitmap.width
    const origH = bitmap.height
    const scale = Math.min(1, opts.maxSide / Math.max(origW, origH))
    const dispW = Math.max(64, Math.round(origW * scale))
    const dispH = Math.max(64, Math.round(origH * scale))

    const leftCanvas = document.createElement('canvas')
    leftCanvas.width = dispW
    leftCanvas.height = dispH
    leftCanvas.getContext('2d')!.drawImage(bitmap, 0, 0, dispW, dispH)
    const leftPng = leftCanvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')

    const { pixels, read } = await inspectPhoto(bitmap)
    const face = read ? { yaw: read.face.yaw, pitch: read.face.pitch, box: read.face.box } : null
    const dims = { w: origW, h: origH }

    let source: ReadSource | null = null
    let matchOut: Match | null = null
    let edgesOut: EdgeReading | null = read?.edges ?? null
    let scene: SetScene | null = null

    if (read && !read.tooTurned && read.match) {
      source = 'face'
      matchOut = read.match
      edgesOut = read.edges
      scene = setFrom(read.match, read.face, dims, kit, read.edges)
    } else {
      let sub = readSubjectLight(pixels, read?.face ?? null)
      if (!sub && read?.face) {
        const wholeFrame = readSubjectLight(pixels, null)
        if (wholeFrame?.mode === 'silhouette') sub = wholeFrame
      }
      if (sub) {
        source = sub.mode
        matchOut = sub.match
        edgesOut = sub.edges
        scene = setFromSubject(sub, dims, kit)
      }
    }

    const backdrop = edgesOut
      ? { tone: edgesOut.backdrop.tone, color: edgesOut.backdrop.color, sure: edgesOut.backdrop.sure }
      : null
    const gel = edgesOut?.gel ?? null
    const rim = edgesOut
      ? { found: edgesOut.rim.found, side: edgesOut.rim.side, sure: edgesOut.rim.sure }
      : null

    if (!scene || !matchOut || !source) {
      const note = !read
        ? 'No face found'
        : read.tooTurned
          ? \`Head turned \${read.face.yaw.toFixed(0)}° (past 70°)\`
          : 'No main light found'
      const noteCanvas = document.createElement('canvas')
      noteCanvas.width = dispW
      noteCanvas.height = dispH
      const ctx = noteCanvas.getContext('2d')!
      ctx.fillStyle = '#18181b'
      ctx.fillRect(0, 0, dispW, dispH)
      ctx.fillStyle = '#f4f4f5'
      ctx.font = '600 16px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(note, dispW / 2, dispH / 2)
      const rightPng = noteCanvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')
      return { failed: '', ms: Math.round(performance.now() - t0), origW, origH, source: null, face, match: null, backdrop, gel, rim, pattern: null, ratio: null, lights: 0, panels: 0, leftPng, rightPng }
    }

    const reading = readSet(scene)
    const rendered = await renderRawCanvas(scene, dispW, dispH, opts.passes)
    if ('failed' in rendered) {
      return { failed: rendered.failed, ms: Math.round(performance.now() - t0), origW, origH, source, face, match: matchOut, backdrop, gel, rim, pattern: reading.pattern?.name ?? null, ratio: reading.ratio, lights: scene.lights.length, panels: scene.panels.length, leftPng, rightPng: '' }
    }
    const rightPng = rendered.canvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')
    return {
      failed: '',
      ms: Math.round(performance.now() - t0),
      origW,
      origH,
      source,
      face,
      match: matchOut,
      backdrop,
      gel,
      rim,
      pattern: reading.pattern?.name ?? null,
      ratio: reading.ratio,
      lights: scene.lights.length,
      panels: scene.panels.length,
      leftPng,
      rightPng,
    }
  } finally {
    bitmap.close()
  }
}

;(window as unknown as { matchBench: { runCase: typeof runCase; renderPng: typeof renderPng; runPhoto: typeof runPhoto } }).matchBench = { runCase, renderPng, runPhoto }
`
    writeFileSync(join(dir, 'main.ts'), mainTs)
    await buildHarness(dir, out, { csp: true })
    return await work(out)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Lays out side-by-side PNG sheets. Uses `sideBySide` from `scripts/check/pictures.ts` on macOS,
 * and falls back to the exact same HTML layout via `scripts/match/browser.ts` on Linux.
 */
async function composeSideBySide(sheets: Sheet[]): Promise<void> {
  if (sheets.length === 0) return
  if ((await missing('chrome')) === null) {
    await sideBySide(sheets, 'chrome')
    return
  }

  const GAP = 16
  const BAND = 30
  const PAGE = `<!doctype html><meta charset="utf-8"><title>Side by side</title><style>
  body { margin: 0; padding: ${GAP}px; display: flex; align-items: flex-start; gap: ${GAP}px; background: #ccc; color: #111; font: 600 13px/1.25 system-ui, sans-serif }
  figure { margin: 0 }
  figcaption { height: ${BAND}px; overflow: hidden; white-space: nowrap }
  img { display: block }
</style>`

  const folder = mkdtempSync(join(tmpdir(), 'catchlight-match-sheets-'))
  try {
    writeFileSync(join(folder, 'index.html'), PAGE)
    const visits = sheets.map(({ to, pictures }, n) => {
      const shown = pictures.map(({ words, file }, i) => {
        const { w, h } = readPng(file)
        const src = `${n}-${i}.png`
        copyFileSync(file, join(folder, src))
        return { words, src, w, h }
      })
      const code = `
        document.body.innerHTML = ''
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
      const w = shown.reduce((sum, p) => sum + p.w + GAP, GAP)
      const h = Math.max(...shown.map((p) => p.h)) + BAND + 2 * GAP
      return { folder, steps: [{ w, h, code, shot: to }] }
    })
    const answers = await runVisits('chrome', visits, { drawing: false, together: 1, limit: 60 })
    const failed = answers.flatMap((a, i) => ('failed' in a ? [`${basename(sheets[i].to)} (${a.failed})`] : []))
    if (failed.length) throw new Error(`Side-by-side layout failed: ${failed[0]}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const deg = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}°`

function formatSummaryText(args: CliArgs, summary: ScoreSummary, rows: RowResult[], worst: RowResult[], reportDir: string, elapsedSec: number): string {
  const n = rows.length
  const lines: string[] = []
  lines.push(`# Catchlight Known-Lights Photo Reader Report`)
  lines.push('')
  lines.push(`- **Cases:** ${n} (seed ${args.seed}, ${args.width}×${args.height}, ${args.passes} passes, batch ${args.batch})`)
  lines.push(`- **Result:** ${summary.passed ? 'PASS' : 'FAIL'} (requires >= 80.0% overall and >= 70.0% on every skin tone)`)
  lines.push(`- **Elapsed:** ${elapsedSec.toFixed(1)} s (${(elapsedSec / n).toFixed(2)} s/photo)`)
  lines.push(`- **Folder:** \`${reportDir}\``)
  lines.push('')
  lines.push(`## Overall Marks`)
  lines.push('')
  lines.push(`| Metric | Pass Share | Hits / Total |`)
  lines.push(`| --- | ---: | ---: |`)
  lines.push(`| **All four** | **${pct(summary.all)}** | ${rows.filter((r) => r.check.hit).length} / ${n} |`)
  lines.push(`| Side (±15°) | ${pct(summary.side)} | ${rows.filter((r) => r.check.sideOk).length} / ${n} |`)
  lines.push(`| Rise (±15°) | ${pct(summary.rise)} | ${rows.filter((r) => r.check.riseOk).length} / ${n} |`)
  lines.push(`| Depth (±1.0 st) | ${pct(summary.depth)} | ${rows.filter((r) => r.check.depthOk).length} / ${n} |`)
  lines.push(`| Size band | ${pct(summary.size)} | ${rows.filter((r) => r.check.sizeOk).length} / ${n} |`)
  lines.push('')
  lines.push(`## By Skin Tone`)
  lines.push('')
  lines.push(`| Tone | Name | Pass Share | Hits / Total | Side | Rise | Depth | Size | Nulls |`)
  lines.push(`| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`)
  for (let t = 0; t < 8; t++) {
    const tr = rows.filter((r) => r.tone === t)
    const tot = tr.length
    const h = tr.filter((r) => r.check.hit).length
    const s = tot ? tr.filter((r) => r.check.sideOk).length / tot : 1
    const ri = tot ? tr.filter((r) => r.check.riseOk).length / tot : 1
    const d = tot ? tr.filter((r) => r.check.depthOk).length / tot : 1
    const z = tot ? tr.filter((r) => r.check.sizeOk).length / tot : 1
    const nl = tr.filter((r) => !r.got).length
    lines.push(
      `| ${t} | ${SKIN[t]?.name ?? t} | ${pct(summary.byTone[t])} | ${h} / ${tot} | ${pct(s)} | ${pct(ri)} | ${pct(d)} | ${pct(z)} | ${nl} |`,
    )
  }
  lines.push('')

  const conf = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]
  for (const r of rows) {
    const tb = sizeBand(r.truth.size)
    const gb = r.got && r.got.lights.length > 0 ? sizeBand(r.got.lights[0].size) : 3
    conf[tb][gb]++
  }
  const nullNoFace = rows.filter((r) => !r.face && !r.failed).length
  const nullYaw = rows.filter((r) => r.face && !r.got && Math.abs(r.face.yaw) > 70).length
  const nullFit = rows.filter((r) => r.face && !r.got && Math.abs(r.face.yaw) <= 70).length
  const renderErrs = rows.filter((r) => r.failed).length

  lines.push(`## Diagnostics`)
  lines.push('')
  lines.push(`- **Nulls:** ${rows.filter((r) => !r.got).length} total (no face: ${nullNoFace}, face.yaw > 70°: ${nullYaw}, match() null: ${nullFit}, render error: ${renderErrs})`)
  lines.push('')
  lines.push(`| Truth \\ Got | Hard | Medium | Soft | Null |`)
  lines.push(`| --- | ---: | ---: | ---: | ---: |`)
  const names = ['Hard', 'Medium', 'Soft']
  for (let b = 0; b < 3; b++) {
    lines.push(`| ${names[b]} | ${conf[b][0]} | ${conf[b][1]} | ${conf[b][2]} | ${conf[b][3]} |`)
  }
  lines.push('')
  lines.push(`## Ten Worst Cases`)
  lines.push('')
  lines.push(`| # | Case | Tone | Yaw/Pitch | Mod | Ctr | Truth (side/rise/size/depth) | Got (side/rise/size/depth) | Errors | File |`)
  lines.push(`| ---: | ---: | --- | --- | --- | ---: | --- | --- | --- | --- |`)
  worst.forEach((r, idx) => {
    const num = String(idx + 1).padStart(2, '0')
    const trStr = `${deg(r.truth.side)} / ${deg(r.truth.rise)} / ${sizeLabel(r.truth.size)}(${r.truth.size}°) / ${r.truth.depth.toFixed(1)}st`
    const g = r.got?.lights[0]
    const gotStr = g
      ? `${deg(g.side)} / ${deg(g.rise)} / ${sizeLabel(r.got!.lights[0].size)}(${g.size}°) / ${r.got!.depth.toFixed(1)}st`
      : r.failed
        ? `ERROR: ${r.failed}`
        : !r.face
          ? 'null (no face)'
          : Math.abs(r.face.yaw) > 70
            ? `null (yaw ${r.face.yaw.toFixed(1)}°)`
            : `null (match, used=${r.stats?.used ?? '?'})`
    const errStr = g
      ? `dS=${r.check.sideErr.toFixed(0)}° dR=${r.check.riseErr.toFixed(0)}° dD=${r.check.depthErr.toFixed(1)}st${r.check.sizeOk ? '' : ' SIZE'}`
      : 'MISS (null)'
    lines.push(
      `| ${idx + 1} | #${r.index + 1} | ${r.tone} | ${r.headYaw.toFixed(0)}°/${r.headPitch.toFixed(0)}° | ${r.modifier} | ${r.contrast.toFixed(2)} | ${trStr} | ${gotStr} | ${errStr} | worst-${num}.png |`,
    )
  })
  lines.push('')
  return lines.join('\n')
}

async function runKnown(args: CliArgs): Promise<void> {
  const engines = await availableEngines()
  if (!engines.includes('chrome')) throw new Error('Headless Chrome is required to run the known-lights benchmark')

  const cases = knownSets(args.seed, args.known)
  const cacheDir = join(args.out, 'renders')
  mkdirSync(cacheDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const reportDir = join(args.out, `known-${args.known}-seed${args.seed}-${stamp}`)
  mkdirSync(reportDir, { recursive: true })

  const keys = cases.map((c) => renderKey(c.scene, args.width, args.height, args.passes))
  const cachedCount = args.noCache ? 0 : keys.filter((k) => existsSync(join(cacheDir, `${k}.png`))).length
  console.log(
    `Running ${args.known} known-light portraits (seed=${args.seed}, ${args.width}×${args.height}, ${args.passes} passes, batches of ${args.batch}, ${cachedCount} cached renders)…`,
  )
  const tStart = performance.now()
  const rows: RowResult[] = []

  await withBenchHarness(async (builtDir) => {
    const servedCacheDir = join(builtDir, 'cached-renders')
    mkdirSync(servedCacheDir, { recursive: true })

    const totalBatches = Math.ceil(cases.length / args.batch)
    for (let start = 0; start < cases.length; start += args.batch) {
      const batchIndex = Math.floor(start / args.batch) + 1
      const batchEnd = Math.min(cases.length, start + args.batch)
      const bStart = performance.now()
      let batchHits = 0

      // Split into small sequential sub-chunks when rendering live so progress prints and cache saves incrementally
      const allBatchCached = !args.noCache && keys.slice(start, batchEnd).every((k) => existsSync(join(cacheDir, `${k}.png`)))
      const chunkSize = allBatchCached ? batchEnd - start : RENDER_SUBCHUNK

      for (let sub = start; sub < batchEnd; sub += chunkSize) {
        const subEnd = Math.min(batchEnd, sub + chunkSize)
        const steps = []
        for (let idx = sub; idx < subEnd; idx++) {
          const c = cases[idx]
          const key = keys[idx]
          const cachedFile = join(cacheDir, `${key}.png`)
          let cachedUrl: string | undefined
          if (!args.noCache && existsSync(cachedFile)) {
            copyFileSync(cachedFile, join(servedCacheDir, `${key}.png`))
            cachedUrl = `/cached-renders/${key}.png`
          }
          const opts = { w: args.width, h: args.height, passes: args.passes, cachedUrl, returnRawPng: !cachedUrl }
          steps.push({
            w: 600,
            h: 600,
            code: `return await window.matchBench.runCase(${JSON.stringify(c.scene)}, ${c.contrast}, ${JSON.stringify(opts)})`,
          })
        }

        const [ans] = await runVisits('chrome', [{ folder: builtDir, steps }], { drawing: true, together: 1, limit: 120 })
        if ('failed' in ans) {
          throw new Error(`Batch ${batchIndex}/${totalBatches} (#${sub + 1}..#${subEnd}) failed in headless Chrome: ${ans.failed}`)
        }

        let subHits = 0
        for (let j = 0; j < subEnd - sub; j++) {
          const idx = sub + j
          const c = cases[idx]
          const key = keys[idx]
          const ev = ans.ok[j] as CaseEval
          if (ev.rawPng && !ev.failed) {
            writeFileSync(join(cacheDir, `${key}.png`), Buffer.from(ev.rawPng, 'base64'))
          }
          const got = ev.failed ? null : ev.match
          const chk = checkRow(c.truth, got)
          if (chk.hit) {
            batchHits++
            subHits++
          }
          rows.push({
            index: idx,
            tone: c.scene.subject.skin,
            headYaw: c.scene.subject.headYaw,
            headPitch: c.scene.subject.headPitch,
            hair: c.scene.subject.hair,
            modifier: c.scene.lights[0].modifierId,
            lights: c.scene.lights.length,
            panels: c.scene.panels.length,
            contrast: c.contrast,
            truth: c.truth,
            got,
            face: ev.face,
            stats: ev.stats,
            falls: ev.falls,
            ms: ev.ms,
            renderMs: ev.renderMs,
            readMs: ev.readMs,
            failed: ev.failed,
            check: chk,
          })
        }

        if (!allBatchCached && chunkSize < batchEnd - start) {
          console.log(`    rendered #${sub + 1}..#${subEnd}: ${subHits}/${subEnd - sub} passed (${((performance.now() - bStart) / 1000).toFixed(0)} s elapsed in batch)`)
        }
      }

      const bSec = ((performance.now() - bStart) / 1000).toFixed(1)
      console.log(
        `  Batch ${batchIndex}/${totalBatches} (#${start + 1}..#${batchEnd}): ${batchHits}/${batchEnd - start} passed (${bSec} s)`,
      )
    }

    // Rank ten worst cases and compose side-by-side PNG comparisons into the cache folder
    const worst = [...rows].sort((a, b) => b.check.severity - a.check.severity).slice(0, Math.min(10, rows.length))
    if (!args.noPictures) {
      console.log(`Rendering side-by-side pictures for the ${worst.length} worst cases…`)
      const tmpImgs = mkdtempSync(join(tmpdir(), 'catchlight-match-worst-'))
      try {
        const renderSteps = worst.flatMap((r) => {
          const c = cases[r.index]
          const key = keys[r.index]
          const cachedFile = join(cacheDir, `${key}.png`)
          let leftCachedUrl: string | undefined
          if (existsSync(cachedFile)) {
            copyFileSync(cachedFile, join(servedCacheDir, `${key}.png`))
            leftCachedUrl = `/cached-renders/${key}.png`
          }
          const leftOpts = { w: args.width, h: args.height, passes: args.passes, cachedUrl: leftCachedUrl }
          const leftCode = `return await window.matchBench.renderPng(${JSON.stringify(c.scene)}, ${c.contrast}, ${JSON.stringify(leftOpts)})`

          let rightCode: string
          if (r.got && r.got.lights.length > 0) {
            const cmp = comparisonScene(c, r.got)
            const cmpKey = renderKey(cmp, args.width, args.height, args.passes)
            const cmpFile = join(cacheDir, `${cmpKey}.png`)
            let cmpUrl: string | undefined
            if (!args.noCache && existsSync(cmpFile)) {
              copyFileSync(cmpFile, join(servedCacheDir, `${cmpKey}.png`))
              cmpUrl = `/cached-renders/${cmpKey}.png`
            }
            const rightOpts = { w: args.width, h: args.height, passes: args.passes, cachedUrl: cmpUrl }
            rightCode = `return await window.matchBench.renderPng(${JSON.stringify(cmp)}, ${c.contrast}, ${JSON.stringify(rightOpts)})`
          } else {
            const note = r.failed
              ? `Error: ${r.failed}`
              : !r.face
                ? 'No face found'
                : Math.abs(r.face.yaw) > 70
                  ? `Skipped: yaw ${r.face.yaw.toFixed(1)}° > 70°`
                  : `No main light (used=${r.stats?.used ?? '?'})`
            const rightOpts = { w: args.width, h: args.height, passes: args.passes, cachedUrl: leftCachedUrl, note, box: r.face?.box }
            rightCode = `return await window.matchBench.renderPng(${JSON.stringify(c.scene)}, ${c.contrast}, ${JSON.stringify(rightOpts)})`
          }
          return [
            { w: 600, h: 600, code: leftCode },
            { w: 600, h: 600, code: rightCode },
          ]
        })

        const [imgAns] = await runVisits('chrome', [{ folder: builtDir, steps: renderSteps }], { drawing: true, together: 1, limit: 120 })
        if ('failed' in imgAns) {
          console.warn(`Warning: failed to render worst-case PNGs: ${imgAns.failed}`)
        } else {
          const sheets: Sheet[] = []
          for (let k = 0; k < worst.length; k++) {
            const r = worst[k]
            const left = imgAns.ok[k * 2] as { failed: string; png: string }
            const right = imgAns.ok[k * 2 + 1] as { failed: string; png: string }
            if (left.failed || right.failed || !left.png || !right.png) continue
            const leftPath = join(tmpImgs, `left-${k}.png`)
            const rightPath = join(tmpImgs, `right-${k}.png`)
            writeFileSync(leftPath, Buffer.from(left.png, 'base64'))
            writeFileSync(rightPath, Buffer.from(right.png, 'base64'))

            const g = r.got?.lights[0]
            const num = String(k + 1).padStart(2, '0')
            const leftWords = `#${r.index + 1} T${r.tone} ${deg(r.truth.side)} ${deg(r.truth.rise)} ${sizeLabel(r.truth.size)} ${r.truth.depth.toFixed(1)}st c${r.contrast.toFixed(1)}`
            const rightWords = g
              ? `Got ${deg(g.side)} ${deg(g.rise)} ${sizeLabel(g.size)} ${r.got!.depth.toFixed(1)}st`
              : `Got null (${!r.face ? 'no face' : Math.abs(r.face.yaw) > 70 ? `yaw ${r.face.yaw.toFixed(0)}°` : 'no match'})`
            sheets.push({
              to: join(reportDir, `worst-${num}.png`),
              pictures: [
                { words: leftWords, file: leftPath },
                { words: rightWords, file: rightPath },
              ],
            })
          }
          await composeSideBySide(sheets)
        }
      } finally {
        rmSync(tmpImgs, { recursive: true, force: true })
      }
    }

    const elapsedSec = (performance.now() - tStart) / 1000
    const summary = score(rows.map((r) => ({ truth: r.truth, got: r.got, tone: r.tone })))
    const reportMd = formatSummaryText(args, summary, rows, worst, reportDir, elapsedSec)

    writeFileSync(join(reportDir, 'report.md'), reportMd)
    writeFileSync(
      join(reportDir, 'summary.json'),
      JSON.stringify({ args, elapsedSec, summary, worst: worst.map((r) => r.index), rows }, null, 2),
    )

    console.log('\n' + reportMd)
    console.log(`Report saved to: ${reportDir}`)
  })
}

async function runPhotos(args: CliArgs): Promise<void> {
  const engines = await availableEngines()
  if (!engines.includes('chrome')) {
    throw new Error('Google Chrome is required to run `npm run match -- --photos`.')
  }

  const files = readdirSync(args.photos)
    .filter((name) => !name.startsWith('.') && PHOTO_EXTS.has(extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b))
  if (files.length === 0) {
    throw new Error(`No supported photos (${[...PHOTO_EXTS].join(', ')}) found in ${args.photos}`)
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const reportDir = join(args.out, `photos-${stamp}`)
  mkdirSync(reportDir, { recursive: true })

  const maxSide = Math.max(args.width, args.height, 420)
  console.log(`Reading ${files.length} photos from ${args.photos} (${args.passes} passes, kit=${JSON.stringify(args.kit)})…`)
  const tStart = performance.now()

  await withBenchHarness(async (builtDir) => {
    const servedDir = join(builtDir, 'input-photos')
    mkdirSync(servedDir, { recursive: true })
    const tmpImgs = mkdtempSync(join(tmpdir(), 'catchlight-match-photos-'))
    const results: { file: string; eval: PhotoEval; sheet?: string }[] = []
    const sheets: Sheet[] = []

    try {
      const steps = files.map((file, i) => {
        const safeName = `p-${String(i + 1).padStart(3, '0')}${extname(file).toLowerCase()}`
        copyFileSync(join(args.photos, file), join(servedDir, safeName))
        const opts = { maxSide, passes: args.passes }
        return {
          w: 700,
          h: 700,
          code: `return await window.matchBench.runPhoto(${JSON.stringify(`/input-photos/${safeName}`)}, ${JSON.stringify(args.kit)}, ${JSON.stringify(opts)})`,
        }
      })

      const [ans] = await runVisits('chrome', [{ folder: builtDir, steps }], { drawing: true, together: 1, limit: 180 })
      if ('failed' in ans) {
        throw new Error(`Photo run failed in headless Chrome: ${ans.failed}`)
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        const ev = ans.ok[i] as PhotoEval
        const num = String(i + 1).padStart(2, '0')
        const stem = parse(file).name.replace(/[^\w.-]+/g, '_')
        let sheetName: string | undefined

        if (!ev.failed && ev.leftPng && ev.rightPng) {
          const leftPath = join(tmpImgs, `left-${i}.png`)
          const rightPath = join(tmpImgs, `right-${i}.png`)
          writeFileSync(leftPath, Buffer.from(ev.leftPng, 'base64'))
          writeFileSync(rightPath, Buffer.from(ev.rightPng, 'base64'))

          const main = ev.match?.lights[0]
          const gelName = ev.gel && ev.gel.id !== 'none' ? ev.gel.name.toLowerCase() : null
          const bgWord =
            ev.backdrop && ev.backdrop.sure !== 'can’t tell'
              ? `${ev.backdrop.tone}${ev.backdrop.color ? ` ${ev.backdrop.color}` : ''}`
              : null
          const extras = [gelName ? `${gelName} gel` : null, bgWord ? `bg ${bgWord}` : null].filter(Boolean).join(', ')
          const suffix = extras ? ` (${extras})` : ''
          const leftWords = `${file} (${ev.origW}×${ev.origH})`
          let rightWords: string
          if (ev.source === 'silhouette') {
            const bgDesc = gelName ? `${gelName} backdrop` : bgWord ? `${bgWord} backdrop` : 'backlit backdrop'
            const rimDesc = ev.rim?.found && ev.rim.side !== null ? ` + rim ${ev.rim.side >= 0 ? 'R' : 'L'}` : ''
            rightWords = `Silhouette: ${bgDesc}${rimDesc}`
          } else if (ev.source === 'shading' && main) {
            rightWords = `Body shading: ${deg(main.side)} ${deg(main.rise)} ${sizeLabel(main.size)} ${ev.match!.depth.toFixed(1)}st${suffix}`
          } else if (main) {
            rightWords = `${ev.pattern ?? 'Read'}: ${deg(main.side)} ${deg(main.rise)} ${sizeLabel(main.size)} ${ev.match!.depth.toFixed(1)}st${suffix}`
          } else if (!ev.face) {
            rightWords = 'No face found'
          } else if (Math.abs(ev.face.yaw) > 70) {
            rightWords = `Head turned ${ev.face.yaw.toFixed(0)}°`
          } else {
            rightWords = 'No main light found'
          }

          sheetName = `${num}-${stem}.png`
          sheets.push({
            to: join(reportDir, sheetName),
            pictures: [
              { words: leftWords, file: leftPath },
              { words: rightWords, file: rightPath },
            ],
          })
        }

        results.push({ file, eval: ev, sheet: sheetName })
      }

      await composeSideBySide(sheets)
    } finally {
      rmSync(tmpImgs, { recursive: true, force: true })
    }

    const elapsedSec = (performance.now() - tStart) / 1000
    const lines: string[] = [
      '# Catchlight Real-Photos Reader Report',
      '',
      `- **Photos:** ${files.length} from \`${args.photos}\``,
      `- **Kit:** \`${JSON.stringify(args.kit)}\``,
      `- **Elapsed:** ${elapsedSec.toFixed(1)} s`,
      `- **Folder:** \`${reportDir}\``,
      '',
      '| # | Photo | Source | Face yaw/pitch | Main light (side / rise / size) | Depth | Pattern | Gel | Backdrop | Sure (side / rise / size / depth) | Comparison |',
      '| ---: | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- |',
    ]

    for (let i = 0; i < results.length; i++) {
      const { file, eval: ev, sheet } = results[i]
      const sourceTxt = ev.source ?? 'none'
      const faceTxt = ev.face ? `${ev.face.yaw.toFixed(0)}°/${ev.face.pitch.toFixed(0)}°` : 'none'
      const m = ev.match
      const main = m?.lights[0]
      const lightTxt =
        ev.source === 'silhouette'
          ? ev.rim?.found && ev.rim.side !== null
            ? `backdrop + rim ${deg(ev.rim.side)}`
            : 'backdrop'
          : main
            ? `${deg(main.side)} / ${deg(main.rise)} / ${sizeLabel(main.size)} (${main.size}°)`
            : ev.failed
              ? `error: ${ev.failed}`
              : 'null'
      const depthTxt = m ? `${m.depth.toFixed(1)}st` : '—'
      const patTxt = ev.source === 'silhouette' ? 'Silhouette' : (ev.pattern ?? '—')
      const gelTxt = ev.gel && ev.gel.id !== 'none' ? ev.gel.name : '—'
      const bgTxt =
        ev.backdrop && ev.backdrop.sure !== 'can’t tell'
          ? `${ev.backdrop.tone}${ev.backdrop.color ? ` (${ev.backdrop.color})` : ''}`
          : '—'
      const sureTxt = m ? `${m.sure.side} / ${m.sure.rise} / ${m.sure.size} / ${m.sure.depth}` : '—'
      lines.push(`| ${i + 1} | ${file} | ${sourceTxt} | ${faceTxt} | ${lightTxt} | ${depthTxt} | ${patTxt} | ${gelTxt} | ${bgTxt} | ${sureTxt} | ${sheet ?? '—'} |`)
    }

    const reportMd = lines.join('\n') + '\n'
    writeFileSync(join(reportDir, 'report.md'), reportMd)
    writeFileSync(
      join(reportDir, 'summary.json'),
      JSON.stringify(
        {
          photos: args.photos,
          kit: args.kit,
          elapsedSec,
          rows: results.map(({ file, eval: { leftPng: _, rightPng: __, ...rest }, sheet }) => ({ file, ...rest, sheet })),
        },
        null,
        2,
      ),
    )

    console.log('\n' + reportMd)
    console.log(`Report saved to: ${reportDir}`)
  })
}

const cli = parseArgs(process.argv.slice(2))
if (cli.mode === 'photos') await runPhotos(cli)
else await runKnown(cli)
