/**
 * Precomputes `src/match/headLight.bin` from `figure.bin` and `src/match/spots.json`.
 * Run with `npm run head-light`.
 *
 * Run with `--verify` to render 12 diverse single-key sets via `scripts/check/drawing` in
 * headless Chrome and check that the cheek-to-cheek stops agree with `lightOnHead` within 0.2 stops.
 */

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { buildEmitter } from '../src/engine/emitter.ts'
import { powerFor, readSet } from '../src/engine/meter.ts'
import { BASE_CAMERA, MY_LIGHT, buildRecipe, lightAround } from '../src/engine/presets.ts'
import { type SetScene, type Subject, frameSubject } from '../src/engine/scene.ts'
import { DEG, type Vec3, add, clamp, norm, scale } from '../src/engine/vec.ts'
import type { Spot } from '../src/match/face.ts'
import { type Place, lightOnHead } from '../src/match/headLight.ts'
import { photoView } from '../src/render/assemble.ts'
import { buildBvh, rayHit } from '../src/render/bvh.ts'
import type { FigureData, Hair, PosedFigure } from '../src/render/figure.ts'
import type { Drawing } from './check/sums/compare.ts'
import { availableEngines, buildHarness, runVisits } from './match/browser.ts'

const REPO = fileURLToPath(new URL('../', import.meta.url))
const FIGURE_BIN = join(REPO, 'src/render/figure.bin')
const SPOTS_JSON = join(REPO, 'src/match/spots.json')
const OUT_BIN = join(REPO, 'src/match/headLight.bin')

const SIDES = Array.from({ length: 36 }, (_, i) => -170 + i * 10) // -170..180 by 10
const RISES = Array.from({ length: 11 }, (_, i) => -30 + i * 10) // -30..70 by 10
const SIZES = [5, 20, 45, 80] as const

/** Image dimensions used by `scripts/check/drawing/main.ts`. */
const DRAW_W = 464
const DRAW_H = 694

/** Loads `src/render/figure.bin` directly in Node without needing Vite's `?url` loader. */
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

function allPlaces(): Place[] {
  const places: Place[] = []
  for (const side of SIDES) {
    for (const rise of RISES) {
      for (const size of SIZES) {
        places.push({ side, rise, size })
      }
    }
  }
  return places
}

/** Builds `src/match/headLight.bin` (gzipped header + quantized uint8 light shares). */
function buildTable(): void {
  const t0 = performance.now()
  const spots = JSON.parse(readFileSync(SPOTS_JSON, 'utf8')) as Spot[]
  const figData = loadFigureNode()
  const head = poseNeutral(figData, 'none')
  const places = allPlaces()
  const share = new Uint8Array(places.length * spots.length)

  for (let p = 0; p < places.length; p++) {
    const lit = lightOnHead(spots, places[p], head)
    const base = p * spots.length
    for (let i = 0; i < spots.length; i++) {
      share[base + i] = Math.round(clamp(lit[i], 0, 1) * 255)
    }
  }

  const headerJson = JSON.stringify({ spots: spots.length, places })
  const headerBuf = Buffer.from(headerJson.padEnd(Math.ceil(headerJson.length / 4) * 4))
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32LE(headerBuf.length, 0)
  const raw = Buffer.concat([lenBuf, headerBuf, Buffer.from(share.buffer, share.byteOffset, share.byteLength)])
  const packed = gzipSync(raw, { level: 9 })
  writeFileSync(OUT_BIN, packed)

  const sec = ((performance.now() - t0) / 1000).toFixed(2)
  console.log(
    `src/match/headLight.bin: ${places.length} places × ${spots.length} spots, raw ${(raw.length / 1024).toFixed(1)} KB, gzipped ${(packed.length / 1024).toFixed(1)} KB (${sec} s)`,
  )
}

/** Builds a clean single-key studio set (room & backdrop off, dark shirt, bare head, plus rim switched off by rims:false). */
function verifyScene(name: string, modifierId: string, angle: number, away: number, height: number): SetScene {
  const base = buildRecipe('hard')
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
    top: '#0a0a0a',
  }
  const camera = frameSubject({ ...BASE_CAMERA, focal: 85, aperture: 8 }, { subject }, 'chest')
  const key = lightAround(MY_LIGHT, modifierId, angle, away, height, { tag: 'A' })
  // Include a rim light so `rims: false` in `scripts/check/drawing` is explicitly exercised
  const rim = lightAround(MY_LIGHT, 'box-30x120', angle >= 0 ? -140 : 140, 1.5, 1.8, { tag: 'B', grid: true })
  const scene: SetScene = {
    ...base,
    name,
    subject,
    camera,
    lights: [key, rim],
    panels: [],
    backdrop: { on: false, color: '#050505', width: 2.72, distance: 1.9 },
    room: { on: false, w: 6, d: 7, h: 3, color: '#050505' },
  }
  scene.lights = [
    { ...key, power: powerFor(scene, key.id, camera.aperture)?.power ?? -2 },
    { ...rim, power: powerFor(scene, rim.id, camera.aperture)?.power ?? -2 },
  ]
  return scene
}

/**
 * Ray-casts camera pixels on the `464 × 694` drawing grid onto `head` to collect the exact
 * screen-projected skin spots measured by `scripts/check/drawing/spots.ts`, split into
 * camera-right and camera-left sides.
 */
function cameraRegionSpots(head: PosedFigure, scene: SetScene): { right: Spot[]; left: Spot[] } {
  const { bvh, soup, head: frame } = head
  const { pos, nrm, idx, mat } = soup
  const view = photoView(scene)
  const right: Spot[] = []
  const left: Spot[] = []

  for (let py = 300; py < 620; py += 4) {
    for (let px = 120; px < 344; px += 4) {
      const way = add(
        add(view.fwd, scale(view.right, (((px + 0.5) / DRAW_W) * 2 - 1) * view.tan[0])),
        scale(view.up, (((py + 0.5) / DRAW_H) * 2 - 1) * view.tan[1]),
      )
      const d = norm(way)
      const t = rayHit(bvh, pos, idx, view.pos, d, 10)
      if (t < 0) continue

      const hit = add(view.pos, scale(d, t))
      const mx = hit[0] - frame.o[0]
      const my = hit[1] - frame.o[1]
      const mz = hit[2] - frame.o[2]
      const x = mx * 100
      const y = my * 100
      const z = mz * 100
      const skin = (y > -4.5 && y < -1.2) || (y > 3.8 && y < 6)
      if (!skin || z <= 2 || Math.abs(x) <= 2.2 || Math.abs(x) >= 9) continue

      // Recover the hit triangle to interpolate smooth vertex normals matching shaders.ts
      let bestTri = -1
      let bestErr = 1e-4
      let bestU = 0
      let bestV = 0
      for (let ti = 0; ti < mat.length; ti++) {
        if (mat[ti] !== 0) continue
        const a = idx[ti * 3] * 3
        const b = idx[ti * 3 + 1] * 3
        const c = idx[ti * 3 + 2] * 3
        const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2]
        const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2]
        const pvx = d[1] * e2z - d[2] * e2y, pvy = d[2] * e2x - d[0] * e2z, pvz = d[0] * e2y - d[1] * e2x
        const det = e1x * pvx + e1y * pvy + e1z * pvz
        if (Math.abs(det) < 1e-16) continue
        const sx = view.pos[0] - pos[a], sy = view.pos[1] - pos[a + 1], sz = view.pos[2] - pos[a + 2]
        const u = (sx * pvx + sy * pvy + sz * pvz) / det
        if (u < -1e-6 || u > 1 + 1e-6) continue
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
        if (v < -1e-6 || u + v > 1 + 1e-6) continue
        const h = (e2x * qx + e2y * qy + e2z * qz) / det
        const err = Math.abs(h - t)
        if (err < bestErr) {
          bestErr = err
          bestTri = ti
          bestU = u
          bestV = v
        }
      }
      if (bestTri < 0) continue

      const v0 = idx[bestTri * 3]
      const v1 = idx[bestTri * 3 + 1]
      const v2 = idx[bestTri * 3 + 2]
      const w0 = 1 - bestU - bestV
      const n = norm([
        nrm[v0 * 3] * w0 + nrm[v1 * 3] * bestU + nrm[v2 * 3] * bestV,
        nrm[v0 * 3 + 1] * w0 + nrm[v1 * 3 + 1] * bestU + nrm[v2 * 3 + 1] * bestV,
        nrm[v0 * 3 + 2] * w0 + nrm[v1 * 3 + 2] * bestU + nrm[v2 * 3 + 2] * bestV,
      ])
      const round = Math.atan2(n[0], n[2]) * DEG
      const rise = Math.asin(clamp(n[1], -1, 1)) * DEG
      if (Math.abs(rise) >= 30 || Math.abs(round) <= 15 || Math.abs(round) >= 70) continue

      const spot: Spot = { point: bestTri, at: [mx, my, mz], n }
      if (round > 0) right.push(spot)
      else left.push(spot)
    }
  }
  return { right, left }
}

/** Angular diameter (degrees) of a modifier's emitting area as seen from the head at `distance` metres. */
function angularSize(scene: SetScene, distance: number): number {
  const e = buildEmitter(scene.lights[0], scene, scene.camera)
  const area =
    e.shape === 'rect'
      ? 4 * e.hw * e.hh
      : e.shape === 'octa'
        ? 3.3137085 * e.hw * e.hh
        : Math.PI * e.hw * e.hh
  const effRadius = Math.sqrt(area / Math.PI)
  return 2 * Math.atan(effRadius / Math.max(distance, 0.05)) * DEG
}

/** Validates `lightOnHead` against `scripts/check/drawing` across 12 diverse single-key places. */
async function verify(): Promise<void> {
  const engines = await availableEngines()
  if (!engines.includes('chrome')) throw new Error('Headless Chrome is required for --verify')

  const figData = loadFigureNode()
  const head = poseNeutral(figData, 'none')

  const allCases: { label: string; scene: SetScene }[] = [
    { label: '01 frontal level dish', scene: verifyScene('Frontal level dish', 'dish-55', 0, 1.5, 1.64) },
    { label: '02 butterfly high dish', scene: verifyScene('Butterfly high dish', 'dish-55', 0, 1.2, 2.55) },
    { label: '03 slight right hard fresnel', scene: verifyScene('Slight right fresnel', 'fresnel', 20, 2.2, 1.75) },
    { label: '04 loop left hard fresnel', scene: verifyScene('Loop left fresnel', 'fresnel', -35, 2.2, 2.25) },
    { label: '05 loop right dish', scene: verifyScene('Loop right dish', 'dish-55', 30, 1.5, 2.1) },
    { label: '06 loop left octa-85', scene: verifyScene('Loop left octa-85', 'octa-85', -35, 1.4, 2.15) },
    { label: '07 low right octa-85', scene: verifyScene('Low right octa-85', 'octa-85', 35, 1.5, 1.35) },
    { label: '08 rembrandt left octa-85', scene: verifyScene('Rembrandt left octa-85', 'octa-85', -45, 1.3, 2.35) },
    { label: '09 rembrandt right dish', scene: verifyScene('Rembrandt right dish', 'dish-55', 45, 1.5, 2.4) },
    { label: '10 soft loop left octa-150', scene: verifyScene('Soft loop octa-150', 'octa-150', -35, 1.25, 1.95) },
    { label: '11 soft rembrandt right octa-150', scene: verifyScene('Soft rembrandt octa-150', 'octa-150', 55, 1.2, 2.15) },
    { label: '12 soft side left octa-150', scene: verifyScene('Soft side octa-150', 'octa-150', -70, 1.2, 1.75) },
  ]

  const countArg = process.argv.indexOf('--count')
  const maxCases = countArg >= 0 ? Number(process.argv[countArg + 1]) : allCases.length
  const passesArg = process.argv.indexOf('--passes')
  const passes = passesArg >= 0 ? Number(process.argv[passesArg + 1]) : 16
  const cases = allCases.slice(0, maxCases)

  // All 12 sets share the same neutral subject & camera framing, so ray-cast the drawing pixel region once.
  const region = cameraRegionSpots(head, cases[0].scene)

  const dir = mkdtempSync(join(tmpdir(), 'catchlight-headlight-verify-'))
  const out = join(dir, 'dist')
  try {
    for (const kind of ['drawing', 'sums']) {
      cpSync(join(REPO, 'scripts/check', kind), join(dir, kind), { recursive: true })
    }
    await buildHarness(join(dir, 'drawing'), out, { csp: false })

    const mean = (arr: Float32Array) => {
      let s = 0
      for (let i = 0; i < arr.length; i++) s += arr[i]
      return s / arr.length
    }

    console.log(
      `Rendering ${cases.length} sets (${passes} passes each) through scripts/check/drawing in headless Chrome (${region.right.length}R/${region.left.length}L pixel spots)…`,
    )
    console.log('\nCase                             | Side   Rise   Size | Photo  | Meter  | HeadLight |  Diff  | Status')
    console.log('---------------------------------+--------------------+--------+--------+-----------+--------+-------')

    let maxErr = 0
    let failures = 0
    const batchSize = 4

    for (let start = 0; start < cases.length; start += batchSize) {
      const batch = cases.slice(start, start + batchSize)
      const steps = batch.map(({ scene }) => ({
        w: 800,
        h: 800,
        code: `return await window.photo.draw(${JSON.stringify({ scene, plan: null })}, { passes: ${passes}, rims: false, pace: 4, limit: 75 })`,
      }))
      const [ans] = await runVisits('chrome', [{ folder: out, steps }], { drawing: true, limit: 90 })
      if ('failed' in ans) throw new Error(`Chrome drawing verification failed on batch ${start}: ${ans.failed}`)

      for (let j = 0; j < batch.length; j++) {
        const { label, scene } = batch[j]
        const drawn = ans.ok[j] as Drawing
        if (drawn.failed) throw new Error(`${label} failed to draw: ${drawn.failed}`)

        const rightSpot = drawn.spots.find((s) => s.where === 'Person 1, camera right')
        const leftSpot = drawn.spots.find((s) => s.where === 'Person 1, camera left')
        if (!rightSpot?.photo || !leftSpot?.photo || !rightSpot.meter || !leftSpot.meter) {
          throw new Error(`${label}: missing cheek spots from scripts/check/drawing`)
        }

        const photoStops = Math.log2(rightSpot.photo / leftSpot.photo)
        const meterStops = Math.log2(rightSpot.meter / leftSpot.meter)

        const reading = readSet({ ...scene, lights: [scene.lights[0]] })
        const key = reading.lights[0]
        const place: Place = {
          side: key.fromNose,
          rise: key.rise,
          size: angularSize(scene, key.distance),
        }

        const litR = mean(lightOnHead(region.right, place, head))
        const litL = mean(lightOnHead(region.left, place, head))
        const headStops = Math.log2(litR / litL)
        const diff = headStops - photoStops
        const ok = Math.abs(diff) <= 0.2

        maxErr = Math.max(maxErr, Math.abs(diff))
        if (!ok) failures++

        const fmt = (n: number) => (n >= 0 ? `+${n.toFixed(2)}` : n.toFixed(2))
        console.log(
          `${label.padEnd(32)} | ${place.side.toFixed(0).padStart(4)}° ${place.rise.toFixed(0).padStart(4)}° ${place.size.toFixed(0).padStart(4)}° | ${fmt(photoStops).padStart(6)} | ${fmt(meterStops).padStart(6)} | ${fmt(headStops).padStart(9)} | ${fmt(diff).padStart(6)} | ${ok ? 'PASS' : 'FAIL'}`,
        )
      }
    }

    console.log(`\nMax |HeadLight - Photo| across ${cases.length} places: ${maxErr.toFixed(3)} stops (limit: 0.200 stops)`)
    if (failures > 0) {
      process.exitCode = 1
      console.error(`FAIL: ${failures} of ${cases.length} places exceeded 0.2 stops`)
    } else {
      console.log(`PASS: all ${cases.length} places agree with scripts/check/drawing within 0.2 stops`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv.includes('--verify')) {
  await verify()
} else {
  buildTable()
}
