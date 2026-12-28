/**
 * Draws a standard set with one version's own renderer, and hands back the photo's light and picture, and how
 * they stand against that version's own meter. It is built against the version's `src`, and never goes on the site.
 */

import { luminance } from '@app/engine/color.ts'
import { buildEmitter } from '@app/engine/emitter.ts'
import { readSet, standing } from '@app/engine/meter.ts'
import { outdoorLight, type OutdoorPlan } from '@app/engine/outdoors.ts'
import { people, type SetScene } from '@app/engine/scene.ts'
import { reopen } from '@app/state.ts'
import { assemble, buildProps, photoScale, photoView } from '@app/render/assemble.ts'
import { loadFigure, poseFigure } from '@app/render/figure.ts'
import { PathTracer } from '@app/render/pathtracer.ts'
import type { Drawing } from '../sums/compare.ts'
import { spots, type Kept } from './spots.ts'

interface Saved { scene: SetScene; plan: OutdoorPlan | null }
interface How { passes?: number; rims?: boolean; pace?: number; limit?: number; cold?: boolean }

const W = 464, H = 694
const SQUARE = 16 // pixels, for comparing one photo with another
const SETTLE = 300 // milliseconds. For 180 after a change the app draws a quicker, rougher picture, which would spoil an exact match.
const DAY = Date.UTC(2027, 0, 1) // “now” for the app: before the plan’s day, so that the day, and with it the sun, stays put

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The mean of each square, row by row from the top left. `at` is given a pixel counted from the top. */
function squares(at: (x: number, y: number) => number): number[] {
  const out: number[] = []
  for (let y = 0; y < Math.floor(H / SQUARE); y++) for (let x = 0; x < Math.floor(W / SQUARE); x++) {
    let sum = 0
    for (let j = 0; j < SQUARE; j++) for (let i = 0; i < SQUARE; i++) sum += at(x * SQUARE + i, y * SQUARE + j)
    out.push(sum / SQUARE ** 2)
  }
  return out
}

/**
 * A compiler keeps what it has built, so only the first start of a version is slow. Until the function handed back is
 * called, each of the photo's shaders gets a `main` that no compiler has seen: it does the same work, and then
 * throws away any pixel left of a place that no pixel is left of. It answers whether every one of them got it.
 */
function unseen(): () => boolean {
  const proto = WebGL2RenderingContext.prototype, real = proto.shaderSource
  // Not from `Math.random`, which a check may have fixed
  const nowhere = -1 - crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
  let shaders = 0, made = 0
  proto.shaderSource = function (shader, source) {
    if (this.getShaderParameter(shader, this.SHADER_TYPE) === this.FRAGMENT_SHADER) {
      shaders++
      const renamed = source.replace(/\bvoid\s+main\s*\(/, 'void seenMain(')
      if (renamed !== source) {
        made++
        source = `${renamed}\nvoid main(){ seenMain(); if (gl_FragCoord.x < ${nowhere}.) discard; }\n`
      }
    }
    real.call(this, shader, source)
  }
  return () => {
    proto.shaderSource = real
    return made > 0 && made === shaders
  }
}

/**
 * Asks for a slice once per screen refresh, as `src/studio/tracer.ts` does, until there are enough passes. Never more
 * often: the renderer times itself by them. `pace` holds how much each slice traces, in pictures, or 0 leaves it to the renderer.
 */
function run(pt: PathTracer, pace: number, limit: number, stopped: () => boolean): Promise<{ ready: number; first: number }> {
  const start = performance.now()
  let ready = 0, first = 0, frame = 0, timer = 0
  return new Promise((done) => {
    const beat = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      const now = performance.now()
      if (pace) pt['budget'] = pace * W * H
      PathTracer.beat(now)
      if (pt.ready) ready ||= now
      if (pt.count) first ||= now
      if (stopped() || pt.count >= pt.target || now - start > limit * 1000) return done({ ready, first })
      frame = requestAnimationFrame(beat)
      timer = window.setTimeout(beat, 30) // where animation frames don't come
    }
    beat()
  })
}

/** The photo as a picture, and out of 255 in the same squares, how bright it is and how strong its red, green and blue are. */
async function taken(pt: PathTracer): Promise<{ picture: string; shown: number[]; colours: number[][] }> {
  const blob = (await pt.snapshot('photo'))!
  const picture = await new Promise<string>((done) => {
    const file = new FileReader()
    file.onload = () => done(file.result as string)
    file.readAsDataURL(blob)
  })
  const flat = document.createElement('canvas').getContext('2d')!
  flat.canvas.width = W
  flat.canvas.height = H
  flat.drawImage(await createImageBitmap(blob), 0, 0)
  const { data } = flat.getImageData(0, 0, W, H)
  const shown = squares((x, y) => luminance([data[(y * W + x) * 4], data[(y * W + x) * 4 + 1], data[(y * W + x) * 4 + 2]]))
  return { picture, shown, colours: [0, 1, 2].map((c) => squares((x, y) => data[(y * W + x) * 4 + c])) }
}

/** What the renderer keeps for each pixel. A chip with little room holds it in another form, which this can't read. */
function kept(pt: PathTracer): Kept {
  const gl = pt['gl'], { fbo } = pt['ping'][pt['cur']]
  const [light, facing, colour] = [0, 1, 2].map((n) => {
    const all = new Float32Array(W * H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + n)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, all)
    return all
  })
  return { w: W, h: H, light, facing, colour }
}

/** `whole` leaves out what needs the renderer's own images. */
async function drawing({ scene, plan }: Saved, { passes = 120, rims = true, pace = 4, limit = 20, cold = false }: How, whole: boolean): Promise<Drawing & { cold: boolean }> {
  // As the app opens a kept plan, so that a setting a job adds to it is filled in
  const opened = plan && reopen(plan, DAY)
  if (plan && !opened) throw new Error('the app can’t open the outdoor plan that the standard sets are drawn with')
  const out = opened ? outdoorLight(opened, scene.camera) : null, ambient = out?.ambient ?? null
  if (!rims) {
    const { lights } = readSet(scene, ambient)
    scene = { ...scene, lights: scene.lights.map((l, i) => (lights[i].role === 'rim' ? { ...l, on: false } : l)) }
  }
  const emitters = scene.lights.map((l) => buildEmitter(l, scene, scene.camera))
  // The boards as they stand, turned to the light and moved out of the picture, not as saved
  const s: SetScene = { ...scene, panels: readSet(scene, ambient, emitters).boards }
  const r = assemble(s, out), view = photoView(s), data = await loadFigure()
  const posed = people(s).map((p) => poseFigure(data, p.hair, p.headYaw, p.headPitch))
  const canvas = document.body.appendChild(document.createElement('canvas'))
  const made = cold ? unseen() : null
  // From here, as the renderer starts on its shaders the moment it is made
  const born = performance.now()
  let pt: PathTracer, started = false
  try {
    pt = new PathTracer(canvas)
  } finally {
    started = !!made?.()
  }
  const empty = { failed: '', passes, ready: 0, ms: 0, layers: '', spots: [], blocks: [], shown: [], colours: [], across: Math.floor(W / SQUARE), picture: '', cold: started }
  try {
    let failed = ''
    pt.onError = (words) => { failed = words }
    pt.target = passes
    pt.resize(W, H)
    pt.setFigures(posed)
    pt.setProps(buildProps(s, r, false))
    pt.setScene(r, view, photoScale(s.camera))
    await wait(SETTLE)
    const { ready, first } = await run(pt, pace, limit, () => !!failed)
    if (!failed && pt.count < passes) failed = `only ${pt.count} of ${passes} passes in ${limit} s`
    // Of the passes it did get done, where it didn't finish
    const ms = (performance.now() - first) / Math.max(1, failed ? pt.count : passes - 1)
    const known = { ...empty, failed, ready: Math.round(ready && ready - born), ms, layers: pt['layers'].join(' ') }
    if (failed) return known
    if (!whole) return { ...known, ...(await taken(pt)) }
    const light = kept(pt), bright = photoScale(s.camera)
    const blocks = squares((x, y) => {
      const at = ((H - 1 - y) * W + x) * 4
      return luminance([light.light[at], light.light[at + 1], light.light[at + 2]]) * bright
    })
    // After the light has been read, as taking the picture draws with the same chip
    return { ...known, blocks, spots: spots(light, s, view, posed, standing(s, ambient, emitters)), ...(await taken(pt)) }
  } finally {
    pt.dispose()
    canvas.remove()
  }
}

const draw = (set: Saved, how: How = {}) => drawing(set, how, true)
declare global { interface Window { photo: { draw: typeof draw } } }
window.photo = { draw }

/**
 * For a browser that no script can steer, such as the simulator's: opened with `?post`, it posts what it drew. It
 * sends back what it was opened with, so that a page left open from an earlier check isn't taken for this one.
 */
async function post() {
  let answer
  try {
    const [first] = (await (await fetch('sets.json')).json()) as Saved[]
    const { failed, layers, shown, picture } = await drawing(first, { passes: 40, pace: 0 }, false)
    answer = { failed, layers, shown, picture }
  } catch (e) {
    answer = { failed: (e as Error).message, layers: '', shown: [], picture: '' }
  }
  await fetch('/answer', { method: 'POST', body: JSON.stringify({ asked: location.search, ...answer }) })
}
if (location.search.startsWith('?post')) void post()
