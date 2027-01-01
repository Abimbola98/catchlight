/**
 * Builds `src/match/spots.json` by rendering Catchlight's neutral front-facing head in headless
 * Chrome, running `findFaces` on the drawn photo, ray-casting each of the 478 landmarks onto
 * `figure.bin` with `rayHit`, and keeping ~150 bare-skin spots in head space.
 *
 * Run with `--verify` to test `findFaces` across all 8 skin tones, head turns, two people,
 * and an empty set in every available browser engine.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { FaceLandmarker } from '@mediapipe/tasks-vision'
import { powerFor } from '../../src/engine/meter.ts'
import { BASE_CAMERA, MY_LIGHT, buildRecipe, lightAround } from '../../src/engine/presets.ts'
import { type SetScene, type Subject, frameSubject, withSecond } from '../../src/engine/scene.ts'
import { type Vec3, add, dot, norm, scale, sub } from '../../src/engine/vec.ts'
import type { Spot } from '../../src/match/face.ts'
import { SKIN, photoView } from '../../src/render/assemble.ts'
import { buildBvh, rayHit } from '../../src/render/bvh.ts'
import type { FigureData, Hair, PosedFigure } from '../../src/render/figure.ts'
import { availableEngines, buildHarness, runVisits } from './browser.ts'

const REPO = fileURLToPath(new URL('../../', import.meta.url))
const FIGURE_BIN = join(REPO, 'src/render/figure.bin')
const SPOTS_OUT = join(REPO, 'src/match/spots.json')

const W = 360
const H = 540
const VERIFY_W = 288
const VERIFY_H = 432

interface SerializedFace {
  points: number[]
  yaw: number
  pitch: number
  box: [number, number, number, number]
}

interface DrawResult {
  failed: string
  width: number
  height: number
  faces: SerializedFace[]
  measured: {
    used: number
    black: number
    leftOut: number
    leftCheekStops: number | null
    rightCheekStops: number | null
  } | null
  ms: number
}

/** Loads `src/render/figure.bin` directly in Node without needing fetch or Vite's `?url` loader. */
function loadFigureNode(): FigureData {
  const raw = gunzipSync(readFileSync(FIGURE_BIN))
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
  const len = new DataView(ab).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, len))) as FigureData['header']
  let o = 4 + len
  const pos = new Float32Array(ab, o, header.verts * 3)
  o += pos.byteLength
  const idx = new Uint32Array(ab, o, header.tris * 3)
  o += idx.byteLength
  const n16 = new Int16Array(ab, o, header.verts * 3)
  o += n16.byteLength
  const extra = new Uint8Array(ab, o, header.verts * 2)
  return { header, pos, idx, nrm: Float32Array.from(n16, (v) => v / 32767), extra }
}

/** Neutral (headYaw = 0, headPitch = 0) posed figure built directly from `FigureData`, matching `poseFigure`. */
function poseNeutral(data: FigureData, hair: Hair): PosedFigure {
  const { header } = data
  const parts = header.parts.filter((p) => p.group === 'body' || p.group === `hair-${hair}`)
  const total = parts.reduce((s, p) => s + p.tri[1] - p.tri[0], 0)
  const idx = new Uint32Array(total * 3)
  const mat = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    idx.set(data.idx.subarray(p.tri[0] * 3, p.tri[1] * 3), at * 3)
    mat.fill(p.mat, at, at + p.tri[1] - p.tri[0])
    at += p.tri[1] - p.tri[0]
  }
  const tint = new Uint8Array(header.verts)
  for (let i = 0; i < header.verts; i++) tint[i] = data.extra[i * 2]
  const soup = { pos: data.pos, nrm: data.nrm, idx, mat, tint }
  const bvh = buildBvh(soup.pos, idx)
  const n = bvh.nodes
  const lo = [0, 1, 2].map((a) => Math.min(n[a], n[6 + a]) - 0.002) as Vec3
  const hi = [0, 1, 2].map((a) => Math.max(n[3 + a], n[9 + a]) + 0.012) as Vec3
  const e = header.eyes
  return {
    soup,
    bvh,
    lo,
    hi,
    eyeR: e.r,
    eyes: [
      [e.x, e.y, e.z],
      [-e.x, e.y, e.z],
    ],
    head: { o: [0, e.y, header.ears], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] },
    gaze: [0, 0, 1],
    version: 1,
  }
}

/** Evenly lit neutral studio headshot for calibrating landmark-to-head correspondence. */
function neutralScene(more: Partial<Subject> = {}, opts: { framing?: 'head' | 'chest' | 'half'; camera?: Partial<SetScene['camera']> } = {}): SetScene {
  const base = buildRecipe('clamshell')
  const subject: Subject = {
    x: 0,
    z: 0,
    yaw: 0,
    headYaw: 0,
    headPitch: 0,
    tall: 1.75,
    skin: 3,
    hair: 'none',
    hairColor: '#2a1d16',
    top: '#4a5560',
    ...more,
  }
  const camera = frameSubject(
    { ...BASE_CAMERA, focal: 85, aperture: 16, ...opts.camera },
    { subject },
    opts.framing ?? 'head',
  )
  const key = lightAround(MY_LIGHT, 'octa-95', -32, 1.45, 1.95, { tag: 'A' })
  const fill = lightAround(MY_LIGHT, 'octa-95', 32, 1.45, 1.95, { tag: 'B' })
  const scene: SetScene = {
    ...base,
    name: 'Calibration neutral',
    subject,
    camera,
    lights: [key, fill],
    panels: [],
    backdrop: { on: true, color: '#9a9a9c', width: 2.72, distance: 1.9 },
    room: { on: true, w: 6, d: 7, h: 3, color: '#8f8f90' },
  }
  // Auto-meter symmetric even lighting so every facial feature is clearly visible
  const want = camera.aperture * 2 ** (-0.5 / 2)
  scene.lights = [
    { ...key, power: powerFor(scene, key.id, want)?.power ?? -3 },
    { ...fill, power: powerFor(scene, fill.id, want)?.power ?? -3 },
  ]
  return scene
}

/** Temporary Vite harness page that renders a SetScene with PathTracer and runs `findFaces`. */
async function withHarness<T>(work: (builtDir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'catchlight-match-harness-'))
  const out = join(dir, 'dist')
  try {
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html><html><head><meta charset="utf-8"><title>Match harness</title></head><body><script type="module" src="./main.ts"></script></body></html>\n`,
    )
    const mainTs = `
import { buildEmitter } from '@app/engine/emitter.ts'
import { readSet } from '@app/engine/meter.ts'
import { people, type SetScene } from '@app/engine/scene.ts'
import { findFaces } from '@app/match/face.ts'
import { SPOTS, measure } from '@app/match/measure.ts'
import { assemble, buildProps, photoScale, photoView } from '@app/render/assemble.ts'
import { type FigureData, type Hair, type PosedFigure, loadFigure, poseFigure } from '@app/render/figure.ts'
import { PathTracer } from '@app/render/pathtracer.ts'

const SETTLE_MS = 220
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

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

function stepToTarget(pt: PathTracer, width: number, height: number, limitSec: number, stopped: () => boolean): Promise<void> {
  const start = performance.now()
  let raf = 0
  let timer = 0
  return new Promise((done) => {
    const tick = () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      const now = performance.now()
      ;(pt as unknown as { budget: number }).budget = 2 * width * height
      PathTracer.beat(now)
      if (stopped() || pt.count >= pt.target || now - start > limitSec * 1000) return done()
      raf = requestAnimationFrame(tick)
      timer = window.setTimeout(tick, 15)
    }
    tick()
  })
}

async function drawAndFind(scene: SetScene, opts: { w?: number; h?: number; passes?: number; empty?: boolean } = {}) {
  const t0 = performance.now()
  const w = opts.w ?? ${W}
  const h = opts.h ?? ${H}
  const passes = opts.passes ?? 16
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  const s: SetScene = { ...scene, panels: readSet(scene, null, emitters).boards }
  const r = assemble(s, null)
  const view = photoView(s)
  const data = await getFigure()
  const posed = opts.empty ? [] : people(s).map((p) => getPosed(data, p.hair, p.headYaw, p.headPitch))
  const pt = getTracer()
  let failed = ''
  pt.onError = (msg) => { failed = msg }
  pt.target = passes
  pt.resize(w, h)
  pt.setFigures(posed)
  pt.setProps(buildProps(s, r, false))
  pt.setScene(opts.empty ? { ...r, people: [] } : r, view, photoScale(s.camera))
  await wait(SETTLE_MS)
  await stepToTarget(pt, w, h, 90, () => !!failed)
  if (!failed && pt.count < passes) failed = \`only \${pt.count} of \${passes} passes\`
  if (failed) {
    resetTracer()
    return { failed, width: w, height: h, faces: [], measured: null, ms: Math.round(performance.now() - t0) }
  }
  const blob = await pt.snapshot('photo')
  if (!blob) return { failed: 'snapshot returned null', width: w, height: h, faces: [], measured: null, ms: Math.round(performance.now() - t0) }
  const bitmap = await createImageBitmap(blob)
  try {
    const faces = await findFaces(bitmap)
    let measured = null
    if (faces.length > 0) {
      const c2d = document.createElement('canvas')
      c2d.width = w
      c2d.height = h
      const ctx = c2d.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const img = ctx.getImageData(0, 0, w, h)
      const falls = measure(img, faces[0])
      let used = 0, black = 0, leftOut = 0
      let leftSum = 0, leftN = 0, rightSum = 0, rightN = 0
      for (let i = 0; i < falls.use.length; i++) {
        const u = falls.use[i]
        if (u === 1) {
          used++
          if (SPOTS[i].at[0] < -0.02) { leftSum += falls.stops[i]; leftN++ }
          else if (SPOTS[i].at[0] > 0.02) { rightSum += falls.stops[i]; rightN++ }
        } else if (u === 2) black++
        else leftOut++
      }
      measured = {
        used,
        black,
        leftOut,
        leftCheekStops: leftN ? leftSum / leftN : null,
        rightCheekStops: rightN ? rightSum / rightN : null,
      }
    }
    return {
      failed: '',
      width: w,
      height: h,
      faces: faces.map((f) => ({
        points: Array.from(f.points),
        yaw: f.yaw,
        pitch: f.pitch,
        box: f.box,
      })),
      measured,
      ms: Math.round(performance.now() - t0),
    }
  } finally {
    bitmap.close()
  }
}

;(window as unknown as { matchHarness: { drawAndFind: typeof drawAndFind } }).matchHarness = { drawAndFind }
`
    writeFileSync(join(dir, 'main.ts'), mainTs)
    await buildHarness(dir, out, { csp: true })
    return await work(out)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Casts a ray through the figure BVH using `rayHit` first, then recovers the exact hit triangle,
 * barycentric coordinates, smooth interpolated normal, material, tint, and head-follow weight.
 */
interface MeshHit {
  t: number
  tri: number
  point: Vec3
  normal: Vec3
  mat: number
  tint: number
  headFollow: number
}

function hitFigure(posed: PosedFigure, data: FigureData, o: Vec3, d: Vec3): MeshHit | null {
  const { bvh, soup } = posed
  const t = rayHit(bvh, soup.pos, soup.idx, o, d, 10)
  if (t < 0) return null

  // Reject hits where the ray hits an eyeball or cornea in front of the skin mesh
  const dd = dot(d, d)
  for (let e = 0; e < 2; e++) {
    const eye = posed.eyes[e]
    for (let c = 0; c < 2; c++) {
      const cx = c === 1 ? eye[0] + posed.gaze[0] * 0.0047 : eye[0]
      const cy = c === 1 ? eye[1] + posed.gaze[1] * 0.0047 : eye[1]
      const cz = c === 1 ? eye[2] + posed.gaze[2] * 0.0047 : eye[2]
      const r = c === 1 ? 0.0079 : posed.eyeR
      const ocx = o[0] - cx
      const ocy = o[1] - cy
      const ocz = o[2] - cz
      const b = ocx * d[0] + ocy * d[1] + ocz * d[2]
      const q = b * b - dd * (ocx * ocx + ocy * ocy + ocz * ocz - r * r)
      if (q >= 0) {
        const k = (-b - Math.sqrt(q)) / dd
        if (k > 1e-4 && k <= t + 1e-4) return null
      }
    }
  }

  // Locate the hit triangle matching `t` from `rayHit` to extract smooth normal & vertex attributes.
  const { pos, idx, nrm, mat } = soup
  let bestTri = -1
  let bestErr = 1e-4
  let bestU = 0
  let bestV = 0
  const triCount = idx.length / 3
  for (let i = 0; i < triCount; i++) {
    const a = idx[i * 3] * 3
    const b = idx[i * 3 + 1] * 3
    const c = idx[i * 3 + 2] * 3
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2]
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2]
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x
    const det = e1x * px + e1y * py + e1z * pz
    if (Math.abs(det) < 1e-16) continue
    const sx = o[0] - pos[a], sy = o[1] - pos[a + 1], sz = o[2] - pos[a + 2]
    const u = (sx * px + sy * py + sz * pz) / det
    if (u < -1e-6 || u > 1 + 1e-6) continue
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
    if (v < -1e-6 || u + v > 1 + 1e-6) continue
    const h = (e2x * qx + e2y * qy + e2z * qz) / det
    const err = Math.abs(h - t)
    if (err < bestErr) {
      bestErr = err
      bestTri = i
      bestU = u
      bestV = v
    }
  }
  if (bestTri < 0) return null

  const v0 = idx[bestTri * 3]
  const v1 = idx[bestTri * 3 + 1]
  const v2 = idx[bestTri * 3 + 2]
  const w0 = 1 - bestU - bestV
  const nx = nrm[v0 * 3] * w0 + nrm[v1 * 3] * bestU + nrm[v2 * 3] * bestV
  const ny = nrm[v0 * 3 + 1] * w0 + nrm[v1 * 3 + 1] * bestU + nrm[v2 * 3 + 1] * bestV
  const nz = nrm[v0 * 3 + 2] * w0 + nrm[v1 * 3 + 2] * bestU + nrm[v2 * 3 + 2] * bestV
  const tint = (data.extra[v0 * 2] * w0 + data.extra[v1 * 2] * bestU + data.extra[v2 * 2] * bestV) / 255
  const headFollow = (data.extra[v0 * 2 + 1] * w0 + data.extra[v1 * 2 + 1] * bestU + data.extra[v2 * 2 + 1] * bestV) / 255
  return {
    t,
    tri: bestTri,
    point: add(o, scale(d, t)),
    normal: norm([nx, ny, nz]),
    mat: mat[bestTri],
    tint,
    headFollow,
  }
}

/** Build sets of MediaPipe landmarks belonging to non-skin features (eyes + 1-ring eyelids, irises, brows, lips). */
function excludedMediaPipeIndices(): Set<number> {
  const excluded = new Set<number>()
  const addConnections = (conns: { start: number; end: number }[]) => {
    for (const { start, end } of conns) {
      excluded.add(start)
      excluded.add(end)
    }
  }
  addConnections(FaceLandmarker.FACE_LANDMARKS_LIPS)
  addConnections(FaceLandmarker.FACE_LANDMARKS_LEFT_EYE)
  addConnections(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE)
  addConnections(FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW)
  addConnections(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW)
  addConnections(FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS)
  addConnections(FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS)
  // Always exclude iris landmarks 468..477
  for (let i = 468; i < 478; i++) excluded.add(i)

  // Pad 1 ring around eyes only (eyelids/lashes); brows, lips, and hairline are excluded precisely on the 3D head
  // so forehead and philtrum (just under the nose, needed for nose-shadow height reading) are preserved.
  const adj = new Map<number, Set<number>>()
  for (const { start, end } of FaceLandmarker.FACE_LANDMARKS_TESSELATION) {
    if (!adj.has(start)) adj.set(start, new Set())
    if (!adj.has(end)) adj.set(end, new Set())
    adj.get(start)!.add(end)
    adj.get(end)!.add(start)
  }
  const eyeSeeds = new Set<number>()
  for (const conns of [FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE]) {
    for (const { start, end } of conns) {
      eyeSeeds.add(start)
      eyeSeeds.add(end)
    }
  }
  for (const idx of eyeSeeds) {
    for (const nb of adj.get(idx) ?? []) excluded.add(nb)
  }
  return excluded
}

/**
 * Checks whether a head-space point `at` (metres) and normal `n` sit cleanly on Catchlight's bare skin,
 * clear of Catchlight's painted eyebrows, hairline, lip line, eye sockets, nostrils, ears, and neck.
 * Formulas match `surface()` in `src/render/shaders.ts`.
 */
function isBareSkinOnHead(at: Vec3, n: Vec3, hit: MeshHit): boolean {
  // Must be skin material, rigidly attached to the head, with no lip tint (`tint > 0.5` is lip in shaders.ts)
  if (hit.mat !== 0) return false
  if (hit.headFollow < 0.98) return false
  if (hit.tint > 0.505) return false

  // Convert to centimetres in head space, matching `f` in `src/render/shaders.ts`
  const fx = at[0] * 100
  const fy = at[1] * 100
  const fz = at[2] * 100
  const ax = Math.abs(fx)

  // Keep front and sides of the face, clear of ears and back of jaw/neck
  if (fz < 1.5) return false
  if (fy < -10.5 || fy > 6.8) return false
  if (ax > 7.8) return false

  // Clear of Catchlight's painted eyebrows (`shaders.ts` lines 457-462) with 3.5 mm safety margin
  if (ax >= 0.7 && ax <= 5.6 && fz > 3.5) {
    const t = Math.max(0, Math.min(1, (ax - 1.2) / 3.9))
    const mid = 2.1 + 0.6 * Math.sin(t * 2.35) - 0.5 * t * t
    const wide = 0.42 + (0.13 - 0.42) * t ** 1.3
    if (Math.abs(fy - mid) < wide * 1.45 + 0.35) return false
  }

  // Clear of eye sockets and upper eyelid crease (`eyes` at x = ±3.15 cm, y = 0 cm, z = 6.75 cm)
  const dxEye = ax - 3.15
  const dyEye = fy - 0.0
  const ryEye = dyEye > 0 ? 1.55 : 1.35
  if ((dxEye / 2.2) ** 2 + (dyEye / ryEye) ** 2 < 1) return false

  // Clear of painted short-hair hairline (`shaders.ts` lines 464-468) with 1 cm margin
  const temple = Math.max(0, ax - 3.0)
  const hairlineY = 7.4 + 0.93 * (fz - 7.4) - 0.05 * temple * temple * Math.min(1, Math.max(0, fz / 6))
  if (fy > hairlineY - 1.0) return false

  // Clear of lips and mouth crease (`shaders.ts` line 470, lip mesh spans y ∈ [-7.46, -5.76], |x| ≤ 2.54)
  // Leaves philtrum bare skin (y ∈ [-5.4, -3.7] cm) intact so nose shadow reads light height.
  if (ax < 2.85 && fy > -7.75 && fy < -5.45 && fz > 4.5) return false

  // Clear of nostrils / downward-facing underside of nose (and underside of chin)
  if (ax < 1.95 && fy > -4.85 && fy < -2.7 && n[1] < -0.32) return false
  if (n[1] < -0.62) return false

  // Keep side cheeks for turned heads (measure.ts filters >70° from lens per photo), only drop behind-silhouette hits
  if (n[2] < 0.15) return false

  return true
}

const r5 = (v: number) => Math.round(v * 1e5) / 1e5

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** Generates `src/match/spots.json` from Catchlight's neutral head. */
async function generateSpots(): Promise<void> {
  const scene = neutralScene()
  const figData = loadFigureNode()
  const posedNone = poseNeutral(figData, 'none')
  const posedShort = poseNeutral(figData, 'short')
  const posedLong = poseNeutral(figData, 'long')
  const view = photoView(scene)

  const res = await withHarness(async (folder) => {
    const [ans] = await runVisits(
      'chrome',
      [
        {
          folder,
          steps: [
            {
              w: 600,
              h: 800,
              code: `return await window.matchHarness.drawAndFind(${JSON.stringify(scene)}, { w: ${W}, h: ${H}, passes: 16 })`,
            },
          ],
        },
      ],
      { drawing: true, limit: 120 },
    )
    if ('failed' in ans) throw new Error(`Chrome harness failed: ${ans.failed}`)
    return ans.ok[0] as DrawResult
  })

  if (res.failed) throw new Error(`Calibration render failed: ${res.failed}`)
  if (res.faces.length !== 1) throw new Error(`Expected 1 face in calibration render, got ${res.faces.length}`)
  const face = res.faces[0]
  console.log(
    `Calibration face found in ${res.ms} ms: yaw=${face.yaw.toFixed(2)}° pitch=${face.pitch.toFixed(2)}° box=[${face.box.map((v) => v.toFixed(1)).join(', ')}]`,
  )

  const excluded = excludedMediaPipeIndices()
  const { head } = posedNone
  const onHead = (v: Vec3): Vec3 => [dot(v, head.r), dot(v, head.u), dot(v, head.f)]

  const candidates: Spot[] = []
  let missedRay = 0
  let mpExcluded = 0
  let skinRejected = 0
  let hairCovered = 0

  for (let i = 0; i < 478; i++) {
    if (excluded.has(i)) {
      mpExcluded++
      continue
    }
    const px = face.points[i * 3]
    const py = face.points[i * 3 + 1]
    const u = px / W
    const v = py / H
    const nx = (u * 2 - 1) * view.tan[0]
    const ny = (1 - v * 2) * view.tan[1]
    const d = norm(add(add(view.fwd, scale(view.right, nx)), scale(view.up, ny)))

    const hit = hitFigure(posedNone, figData, view.pos, d)
    if (!hit) {
      missedRay++
      continue
    }
    const at = onHead(sub(hit.point, head.o))
    const n = norm(onHead(hit.normal))
    if (!isBareSkinOnHead(at, n, hit)) {
      skinRejected++
      continue
    }

    // Check whether short or long hair covers this landmark ray
    const hitShort = rayHit(posedShort.bvh, posedShort.soup.pos, posedShort.soup.idx, view.pos, d, 10)
    const hitLong = rayHit(posedLong.bvh, posedLong.soup.pos, posedLong.soup.idx, view.pos, d, 10)
    const coveredByShort = hitShort > 0 && hitShort < hit.t - 0.002
    const coveredByLong = hitLong > 0 && hitLong < hit.t - 0.002
    if (coveredByShort || coveredByLong) {
      hairCovered++
      continue
    }

    candidates.push({
      point: i,
      at: [r5(at[0]), r5(at[1]), r5(at[2])],
      n: [r5(n[0]), r5(n[1]), r5(n[2])],
    })
  }

  console.log(
    `Landmarks: total=478, mpExcluded=${mpExcluded}, missedRay=${missedRay}, skinRejected=${skinRejected}, hairCovered=${hairCovered}, candidates=${candidates.length}`,
  )

  // Match symmetric left/right pairs across x = 0 plus centerline points so cheeks/forehead/jaw stay balanced.
  const MID_X = 0.0045
  const center: Spot[] = []
  const leftAll: Spot[] = []
  const rightAll: Spot[] = []
  for (const c of candidates) {
    if (Math.abs(c.at[0]) <= MID_X) center.push(c)
    else if (c.at[0] < 0) leftAll.push(c)
    else rightAll.push(c)
  }

  const usedRight = new Set<number>()
  type Group = { spots: Spot[]; rep: Vec3 }
  const groups: Group[] = center.map((s) => ({ spots: [s], rep: s.at }))

  // Greedy best mirror matching within 1.2 cm
  const pairs: { li: number; ri: number; d: number }[] = []
  for (let li = 0; li < leftAll.length; li++) {
    const mir: Vec3 = [-leftAll[li].at[0], leftAll[li].at[1], leftAll[li].at[2]]
    for (let ri = 0; ri < rightAll.length; ri++) {
      const d = dist3(mir, rightAll[ri].at)
      if (d <= 0.012) pairs.push({ li, ri, d })
    }
  }
  pairs.sort((a, b) => a.d - b.d)
  const usedLeft = new Set<number>()
  for (const { li, ri } of pairs) {
    if (usedLeft.has(li) || usedRight.has(ri)) continue
    usedLeft.add(li)
    usedRight.add(ri)
    const l = leftAll[li]
    const r = rightAll[ri]
    groups.push({ spots: [l, r], rep: [Math.abs(l.at[0]) * 0.5 + Math.abs(r.at[0]) * 0.5, (l.at[1] + r.at[1]) * 0.5, (l.at[2] + r.at[2]) * 0.5] })
  }

  // Thin symmetrically by pruning the tightest spatial clusters in half-face space until ~150 spots remain.
  const TARGET = 150
  const totalCount = () => groups.reduce((s, g) => s + g.spots.length, 0)
  while (totalCount() > TARGET) {
    let bestI = 0
    let bestJ = 1
    let minD = Infinity
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        // Don't drop sparse forehead or philtrum spots while denser cheek clusters exist
        const d = dist3(groups[i].rep, groups[j].rep)
        if (d < minD) {
          minD = d
          bestI = i
          bestJ = j
        }
      }
    }
    const nearestOther = (idx: number, skip: number) => {
      let m = Infinity
      for (let k = 0; k < groups.length; k++) {
        if (k === idx || k === skip) continue
        const d = dist3(groups[idx].rep, groups[k].rep)
        if (d < m) m = d
      }
      return m
    }
    const drop = nearestOther(bestI, bestJ) < nearestOther(bestJ, bestI) ? bestI : bestJ
    groups.splice(drop, 1)
  }

  const spots: Spot[] = groups.flatMap((g) => g.spots).sort((a, b) => a.point - b.point)

  // Print region breakdown for inspection
  const left = spots.filter((s) => s.at[0] < -MID_X).length
  const mid = spots.filter((s) => Math.abs(s.at[0]) <= MID_X).length
  const right = spots.filter((s) => s.at[0] > MID_X).length
  const forehead = spots.filter((s) => s.at[1] > 0.025).length
  const underNose = spots.filter((s) => Math.abs(s.at[0]) < 0.022 && s.at[1] > -0.055 && s.at[1] < -0.035).length
  const cheeks = spots.filter((s) => Math.abs(s.at[0]) >= 0.022 && s.at[1] <= 0.025 && s.at[1] >= -0.055).length
  const chinJaw = spots.filter((s) => s.at[1] < -0.055).length
  console.log(
    `Selected ${spots.length} bare-skin spots: left=${left}, mid=${mid}, right=${right} | forehead=${forehead}, cheeks=${cheeks}, underNose=${underNose}, chin/jaw=${chinJaw}`,
  )

  writeFileSync(SPOTS_OUT, `${JSON.stringify(spots, null, 2)}\n`)
  console.log(`Wrote ${SPOTS_OUT}`)
}

/** Runs end-to-end verification of `findFaces` across skin tones, head turns, two people, and empty set. */
async function verify(): Promise<void> {
  const engines = await availableEngines()
  if (!engines.length) throw new Error('No supported browser engine available')
  console.log(`Verifying findFaces in: ${engines.join(', ')}`)

  interface Case {
    label: string
    scene: SetScene
    w?: number
    h?: number
    empty?: boolean
    expectCount: number
    expectYaw?: number
    expectPitch?: number
    expectFirstBigger?: boolean
  }

  const cases: Case[] = []

  // 1. All 8 skin tones, covering front-facing and turned/tilted heads with level camera
  const turns: [yaw: number, pitch: number][] = [
    [0, 0],
    [20, 0],
    [-20, 0],
    [25, 0],
    [-25, 0],
    [0, 10],
    [0, -10],
    [15, 0],
  ]
  for (let skin = 0; skin < SKIN.length; skin++) {
    const [headYaw, headPitch] = turns[skin]
    const sc = neutralScene(
      { skin, headYaw, headPitch, hair: skin % 3 === 0 ? 'short' : skin % 3 === 1 ? 'long' : 'none' },
      { framing: 'chest' },
    )
    // Level camera at eye level so scene pitch matches camera-space pitch cleanly
    sc.camera = { ...sc.camera, height: 1.62, aimHeight: 1.62 }
    cases.push({
      label: `skin ${skin} (${SKIN[skin].name}) yaw=${headYaw}° pitch=${headPitch}°`,
      scene: sc,
      expectCount: 1,
      expectYaw: headYaw,
      expectPitch: headPitch,
    })
  }

  // 2. Two people on set in landscape chest framing: Person 1 closer (larger face) on camera left, Person 2 further back
  const twoBase = neutralScene({ skin: 2, hair: 'short', x: -0.22, z: 0.35, tall: 1.76 }, { framing: 'chest', camera: { portrait: false } })
  const secondPerson: Subject = {
    x: 0.28,
    z: -0.35,
    yaw: 0,
    headYaw: -10,
    headPitch: 0,
    tall: 1.72,
    skin: 6,
    hair: 'long',
    hairColor: '#1d1512',
    top: '#6e5248',
  }
  const twoScene = withSecond(twoBase, secondPerson)
  // Place lights wide and aim at both people so neither modifier blocks the lens
  const lA = lightAround(MY_LIGHT, 'octa-95', -55, 2.1, 2.15, { tag: 'A', aim: 'both' })
  const lB = lightAround(MY_LIGHT, 'octa-95', 55, 2.1, 2.15, { tag: 'B', aim: 'both' })
  twoScene.lights = [lA, lB]
  const wantTwo = twoScene.camera.aperture * 2 ** (-0.5 / 2)
  twoScene.lights = [
    { ...lA, power: powerFor(twoScene, lA.id, wantTwo)?.power ?? -2 },
    { ...lB, power: powerFor(twoScene, lB.id, wantTwo)?.power ?? -2 },
  ]
  cases.push({
    label: 'two people (nearer larger, further smaller)',
    scene: twoScene,
    w: VERIFY_H,
    h: VERIFY_W,
    expectCount: 2,
    expectFirstBigger: true,
  })

  // 3. Side-lit Deep skin (skin 7) with hard Fresnel key from camera left (-50°) to verify measure() on real dark skin + specular shine
  const sideDeep = neutralScene({ skin: 7, hair: 'short' }, { framing: 'chest' })
  sideDeep.camera = { ...sideDeep.camera, height: 1.62, aimHeight: 1.62 }
  const hardKey = lightAround(MY_LIGHT, 'fresnel', -50, 1.5, 2.05, { tag: 'A' })
  sideDeep.lights = [hardKey]
  sideDeep.lights = [{ ...hardKey, power: powerFor(sideDeep, hardKey.id, sideDeep.camera.aperture)?.power ?? -2 }]
  cases.push({
    label: 'side-lit hard Fresnel on skin 7 (Deep, key camera-left -50°)',
    scene: sideDeep,
    expectCount: 1,
    expectYaw: 0,
    expectPitch: 0,
  })

  // 4. Empty set (nobody in frame)
  cases.push({
    label: 'empty set (no people)',
    scene: neutralScene({}, { framing: 'chest' }),
    empty: true,
    expectCount: 0,
  })

  let failures = 0

  await withHarness(async (folder) => {
    for (const engine of engines) {
      console.log(`\n=== Engine: ${engine} ===`)
      const steps = cases.map((c) => ({
        w: 600,
        h: 800,
        code: `return await window.matchHarness.drawAndFind(${JSON.stringify(c.scene)}, { w: ${c.w ?? VERIFY_W}, h: ${c.h ?? VERIFY_H}, passes: 10, empty: ${Boolean(c.empty)} })`,
      }))
      const [ans] = await runVisits(engine, [{ folder, steps }], { drawing: true, limit: 120 })
      if ('failed' in ans) {
        console.error(`  FAIL (${engine}): ${ans.failed}`)
        failures++
        continue
      }
      for (let i = 0; i < cases.length; i++) {
        const c = cases[i]
        const res = ans.ok[i] as DrawResult
        if (res.failed) {
          console.error(`  FAIL ${c.label}: ${res.failed}`)
          failures++
          continue
        }
        const okCount = res.faces.length === c.expectCount
        let okPose = true
        let poseNote = ''
        if (c.expectCount === 1 && res.faces.length === 1) {
          const f = res.faces[0]
          const dy = c.expectYaw !== undefined ? Math.abs(f.yaw - c.expectYaw) : 0
          const dp = c.expectPitch !== undefined ? Math.abs(f.pitch - c.expectPitch) : 0
          okPose = dy <= 6 && dp <= 6
          poseNote = ` yaw=${f.yaw.toFixed(1)}° (err ${dy.toFixed(1)}°), pitch=${f.pitch.toFixed(1)}° (err ${dp.toFixed(1)}°)`
        }
        let okOrder = true
        let orderNote = ''
        if (c.expectFirstBigger && res.faces.length >= 2) {
          const a0 = res.faces[0].box[2] * res.faces[0].box[3]
          const a1 = res.faces[1].box[2] * res.faces[1].box[3]
          okOrder = a0 > a1 && res.faces[0].box[0] < res.faces[1].box[0]
          orderNote = ` areas=[${Math.round(a0)}, ${Math.round(a1)}] x=[${res.faces[0].box[0].toFixed(0)}, ${res.faces[1].box[0].toFixed(0)}]`
        }
        let measNote = ''
        let okMeas = true
        if (res.measured) {
          const m = res.measured
          const lS = m.leftCheekStops !== null ? m.leftCheekStops.toFixed(2) : '-'
          const rS = m.rightCheekStops !== null ? m.rightCheekStops.toFixed(2) : '-'
          measNote = ` | spots used=${m.used} black=${m.black} out=${m.leftOut} cheeks(L=${lS},R=${rS})`
          if (c.expectCount === 1 && m.used < 60) okMeas = false
          if (c.label.includes('key camera-left') && (m.leftCheekStops === null || m.rightCheekStops === null || m.rightCheekStops <= m.leftCheekStops + 1.0)) {
            okMeas = false
          }
        }
        const pass = okCount && okPose && okOrder && okMeas
        console.log(`  ${pass ? 'PASS' : 'FAIL'} ${c.label}: found=${res.faces.length}${poseNote}${orderNote}${measNote} (${res.ms} ms)`)
        if (!pass) failures++
      }
    }
  })

  if (failures > 0) {
    process.exitCode = 1
    throw new Error(`${failures} verification case(s) failed`)
  }
}

const args = new Set(process.argv.slice(2))
if (args.has('--verify')) {
  await verify()
} else {
  await generateSpots()
}
