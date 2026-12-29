/**
 * Drives the light tracer on the graphics card. Work is cut into slices so the page
 * never stalls, resolution drops while things are being moved, and the picture then
 * sharpens on its own once they stop.
 */

import type { RGB } from '../engine/color.ts'
import { type Vec3, cross, dot, norm, sub } from '../engine/vec.ts'
import { MAX_LIGHTS, MAX_PANELS, MAX_PEOPLE, DISPLAY, FILTER, TRACE, VERT } from './shaders.ts'
import { type RenderScene, SHAPE_ID, type View } from './assemble.ts'
import { type Bvh, type Soup, TEX_WIDTH, buildBvh, packForGpu, rayHit, rowsNeeded } from './bvh.ts'
import type { PosedFigure } from './figure.ts'

export type Look = 'photo' | 'stops' | 'mono'
const LOOKS: Look[] = ['photo', 'stops', 'mono']

interface Program {
  prog: WebGLProgram
  at: (name: string) => WebGLUniformLocation | null
}
interface Target {
  fbo: WebGLFramebuffer
  tex: WebGLTexture[]
}

/**
 * What each pass draws into at once: the light, then which way things face and how far off they are, then their
 * colours. Chips up to the A10, which older iPads have and Apple's iPhone simulator imitates, only have room for 256
 * bits a pixel. The last two just steer the smoothing, so there they are kept at half precision. The light never is.
 */
const LAYERS = [
  ['RGBA32F', 'RGBA32F', 'RGBA32F'],
  ['RGBA32F', 'RGBA16F', 'RGBA16F'],
] as const
type Layer = (typeof LAYERS)[number][number]

const CANNOT = 'The graphics chip in this device cannot draw it. The readings and the plan still work.'
const STOPPED = 'The browser stopped drawing it. If it does not come back by itself, reload the page.'

/** How long after the last change to keep the quick, coarse picture. */
const SETTLE_MS = 180
const STEPS = [1, 0.8, 0.64, 0.5, 0.4, 0.32, 0.25]

/**
 * How many times the photo is smoothed before it is shown, each time reaching twice as far. The filter keeps to what the
 * noise allows, so it does less by itself as passes add up. It goes on to the last one: stopping it brought the grain back.
 */
const smoothings = (samples: number) => (samples < 4 ? 5 : samples < 32 ? 4 : samples < 128 ? 3 : 2)

/** The faintest skylight on white ground, as a picture of a place holds it, that still leaves the colours of the ground right to within a few parts in a hundred. */
const DARKEST = 1e-5

/** A graphics context that three.js already draws with, and what puts its state back to how WebGL starts. */
export interface Borrowed {
  gl: WebGL2RenderingContext
  tidy: () => void
}

/**
 * Pictures of a real place, for people and lights to be drawn over in place of the photo's own ground and sky. They hold
 * how bright things come out at the camera's settings, where 0.18 is middle grey.
 */
export interface Place {
  /** sunlight as it falls there, with the place's own shadows */
  sun: WebGLTexture
  /** everything else: skylight, the sky and haze */
  rest: WebGLTexture
  /** lines drawn over it. How much of what is behind they cover is in the alpha, and has not been multiplied in. */
  marks: WebGLTexture
  /** three.js's own depth picture, 1 where there is only sky */
  depth: WebGLTexture
  near: number
  far: number
  /**
   * What skylight alone makes of white level ground, as bright as it would be in `rest`. The ground's own colours are found by it.
   * With noughts they are not looked for, and light from the set falls on ground of the colour chosen in the plan.
   */
  flat: RGB
  /**
   * How many times too bright `sun`, `rest` and `flat` are, 1 if left out. A picture in half-size numbers holds nothing darker
   * than about 0.00001 properly, and at night a whole street is, though a flash still shows its colours.
   */
  gain?: number
}

/** Someone in the textures: their first row in each, and the top of their tree. */
interface Placed {
  figure: PosedFigure
  node: number
  tri: number
  root: number
}

/** Work handed to the graphics card. */
interface Slice {
  by: PathTracer
  sync: WebGLSync
  at: number
  pixels: number
}

export class PathTracer {
  /** every picture on the page, and the slices the graphics card has not finished yet, oldest first */
  private static readonly all = new Set<PathTracer>()
  private static waiting: Slice[] = []
  private static lastDone = 0
  private static lastBeat = 0
  private static frameMs = 16.7

  readonly canvas: HTMLCanvasElement
  /** stop refining after this many samples per pixel */
  target = 600
  onProgress: ((samples: number, target: number) => void) | null = null
  onError: ((message: string) => void) | null = null

  private gl: WebGL2RenderingContext
  private programs: { trace: Program; filter: Program; display: Program } | null = null
  private pending: { frag: WebGLShader; prog: WebGLProgram; name: 'trace' | 'filter' | 'display' }[] = []
  private parallel: { COMPLETION_STATUS_KHR: number } | null = null
  private vao: WebGLVertexArrayObject | null = null
  private nodeTex: WebGLTexture | null = null
  private triTex: WebGLTexture | null = null
  private cap = { nodes: 0, tris: 0 }
  /** rows taken up by people; the gear comes after them */
  private used = { nodes: 0, tris: 0 }
  private placed: Placed[] = []
  private propRoot = -1
  private propBvh: Bvh | null = null
  private figures: PosedFigure[] = []
  private props: Soup | null = null
  private scene: RenderScene | null = null
  private view: View | null = null
  private scale = 1
  private work = 0
  private look: Look = 'photo'
  private layers: readonly Layer[] = LAYERS[0]
  private ping: Target[] = []
  private blur: Target[] = []
  private cur = 0
  private w = 0
  private h = 0
  private row = 0
  private samples = 0
  private shown = 0
  private stale = true
  private uniformsStale = true
  private lookStale = false
  private changedAt = -1e9
  /** pixels that can be traced between two screen refreshes, tuned to the graphics card as it runs */
  private budget = 90_000
  /** the most it has managed lately */
  private best = 0
  /** turns owed, see `beat` */
  private credit = 0
  private quality = 1
  private dead = false
  /** stopped until something changes */
  private resting = false
  private readonly borrowed: Borrowed | null
  private place: Place | null = null
  /** a picture this size has reached the screen with no complaint from the graphics card */
  private proven = false

  constructor(canvas: HTMLCanvasElement, borrowed?: Borrowed) {
    this.canvas = canvas
    this.borrowed = borrowed ?? null
    const gl = borrowed?.gl ?? canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('This browser has WebGL 2 turned off, which the photo preview needs.')
    this.gl = gl
    this.tidily(() => this.init())
    canvas.addEventListener('webglcontextlost', this.lost)
    canvas.addEventListener('webglcontextrestored', this.restored)
    PathTracer.all.add(this)
  }

  /** Whatever touches the graphics chip goes through here. A borrowed one starts from how WebGL begins, and is left like that. */
  private tidily<T>(work: () => T): T {
    if (!this.borrowed) return work()
    this.borrowed.tidy()
    try {
      return work()
    } finally {
      // Three.js puts back everything but this, if it was not drawing with one itself
      this.gl.bindVertexArray(null)
      this.borrowed.tidy()
    }
  }

  private lost = (e: Event) => {
    e.preventDefault()
    this.programs = null
    this.samples = 0
    this.place = null // its pictures went with the chip
    this.forget()
    if (!this.dead) this.onError?.(STOPPED)
  }

  private forget() {
    PathTracer.waiting = PathTracer.waiting.filter((q) => q.by !== this)
  }

  private restored = () => {
    this.ping = []
    this.blur = []
    this.w = this.h = 0
    this.cap = { nodes: 0, tris: 0 }
    this.tidily(() => {
      this.init()
      this.upload()
    })
    this.uniformsStale = true
    this.change()
  }

  private init() {
    const gl = this.gl
    const layers = gl.getExtension('EXT_color_buffer_float') && LAYERS.find((l) => this.takes(l))
    if (!layers) throw new Error(CANNOT)
    this.layers = layers
    this.parallel = gl.getExtension('KHR_parallel_shader_compile')
    this.vao = gl.createVertexArray()
    const vert = gl.createShader(gl.VERTEX_SHADER)!
    gl.shaderSource(vert, VERT)
    gl.compileShader(vert)
    this.pending = (['trace', 'filter', 'display'] as const).map((name) => {
      const frag = gl.createShader(gl.FRAGMENT_SHADER)!
      const code = { trace: TRACE, filter: FILTER, display: DISPLAY }[name]
      gl.shaderSource(frag, this.borrowed ? code.replace('\n', '\n#define PLACE\n') : code)
      gl.compileShader(frag)
      const prog = gl.createProgram()!
      gl.attachShader(prog, vert)
      gl.attachShader(prog, frag)
      gl.linkProgram(prog)
      return { frag, prog, name }
    })
  }

  /** True once the shaders have been built; checks without making the page wait. */
  private built(): boolean {
    if (this.programs) return true
    const gl = this.gl
    if (!this.pending.length || gl.isContextLost()) return false
    if (this.parallel && this.pending.some((p) => !gl.getProgramParameter(p.prog, this.parallel!.COMPLETION_STATUS_KHR))) return false
    const out = {} as Record<'trace' | 'filter' | 'display', Program>
    for (const p of this.pending) {
      if (!gl.getProgramParameter(p.prog, gl.LINK_STATUS)) {
        const log = gl.getShaderInfoLog(p.frag) || gl.getProgramInfoLog(p.prog) || 'no details'
        console.error(`${p.name} shader:\n${log}`)
        this.pending = []
        this.fail()
        return false
      }
      const seen = new Map<string, WebGLUniformLocation | null>()
      out[p.name] = {
        prog: p.prog,
        at: (n) => {
          if (!seen.has(n)) seen.set(n, gl.getUniformLocation(p.prog, n))
          return seen.get(n)!
        },
      }
    }
    this.pending = []
    this.programs = out
    return true
  }

  /** Gives up on the picture and says so, as a drawing that is refused only leaves black. */
  private fail() {
    this.dead = true
    this.onError?.(CANNOT)
  }

  get ready() {
    return !!this.programs
  }
  get count() {
    return this.samples
  }
  get size(): [number, number] {
    return [this.w, this.h]
  }

  /** Something on set moved: start the picture again. */
  private change() {
    this.stale = true
    this.resting = false
    this.changedAt = performance.now()
  }

  /** Everyone in the picture, in the order of `RenderScene.people`. */
  setFigures(list: PosedFigure[]) {
    if (list.length === this.figures.length && list.every((f, i) => f === this.figures[i])) return
    this.figures = list.slice(0, MAX_PEOPLE)
    this.tidily(() => this.upload())
    this.change()
  }

  setProps(p: Soup) {
    this.props = p
    this.tidily(() => this.uploadProps())
    this.change()
  }

  setScene(r: RenderScene, v: View, scale: number, work = 0) {
    this.scene = r
    this.view = v
    this.scale = scale
    this.work = work
    this.uniformsStale = true
    this.change()
  }

  /** Draws over this place, on a borrowed canvas. Nothing is drawn there without one. */
  setPlace(p: Place) {
    this.place = p
    this.uniformsStale = true
    this.change()
  }

  /** Stops, and gives back the room that its pictures take, until something changes. Over a place, that is until the next `setPlace`. */
  rest() {
    if (this.resting) return
    this.resting = true
    this.place = null
    this.forget()
    this.samples = this.shown = 0
    this.tidily(() => this.discard(...this.ping, ...this.blur))
    this.ping = []
    this.blur = []
    this.w = this.h = 0
  }

  setLook(l: Look) {
    if (l === this.look) return
    this.look = l
    this.lookStale = true
  }

  /** 1 renders at the size shown; lower is softer but quicker. */
  setQuality(q: number) {
    if (q === this.quality) return
    this.quality = q
    this.stale = true
  }

  resize(width: number, height: number) {
    if (this.borrowed) return // three.js sees to the size of its own canvas
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    if (this.canvas.width === w && this.canvas.height === h) return
    this.canvas.width = w
    this.canvas.height = h
    this.change()
  }

  private texture(w: number, h: number, format: Layer = 'RGBA32F') {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl[format], w, h)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    }
    return t
  }

  private upload() {
    const gl = this.gl
    if (gl.isContextLost()) return
    let nodes = 0
    let tris = 0
    const rows = this.figures.map((figure) => {
      const at = { figure, node: nodes, tri: tris }
      const { nodeRows, triRows } = rowsNeeded(figure.soup, figure.bvh)
      nodes += nodeRows
      tris += triRows
      return at
    })
    if (rows.length) this.reserve(nodes + 6, tris + 30)
    this.placed = rows.map((r, i): Placed => {
      // When one of two turns their head, the other is still there from last time
      const last = this.placed[i]
      if (last && last.figure === r.figure && last.node === r.node && last.tri === r.tri) return last
      const p = packForGpu(r.figure.soup, r.figure.bvh, r.node, r.tri)
      this.write(this.nodeTex!, r.node, p.nodeRows, p.nodes)
      this.write(this.triTex!, r.tri, p.triRows, p.tris)
      return { ...r, root: p.root }
    })
    this.used = { nodes, tris }
    this.uploadProps()
  }

  private uploadProps() {
    const gl = this.gl
    if (gl.isContextLost()) return
    const s = this.props
    if (!s || !s.mat.length) {
      this.propRoot = -1
      this.propBvh = null
      this.uniformsStale = true
      return
    }
    const bvh = buildBvh(s.pos, s.idx)
    this.propBvh = bvh
    const p = packForGpu(s, bvh, this.used.nodes, this.used.tris)
    const nodes = this.used.nodes + p.nodeRows
    const tris = this.used.tris + p.triRows
    if (nodes > this.cap.nodes || tris > this.cap.tris) {
      // Growing throws the old contents away, so put the people back as well
      this.reserve(nodes + 6, tris + 30)
      if (this.figures.length) return this.upload()
    }
    this.write(this.nodeTex!, this.used.nodes, p.nodeRows, p.nodes)
    this.write(this.triTex!, this.used.tris, p.triRows, p.tris)
    this.propRoot = p.root
    this.uniformsStale = true
  }

  private reserve(nodes: number, tris: number) {
    const gl = this.gl
    if (nodes > this.cap.nodes) {
      gl.deleteTexture(this.nodeTex)
      this.nodeTex = this.texture(TEX_WIDTH, nodes)
      this.cap.nodes = nodes
      this.placed = []
    }
    if (tris > this.cap.tris) {
      gl.deleteTexture(this.triTex)
      this.triTex = this.texture(TEX_WIDTH, tris)
      this.cap.tris = tris
      this.placed = []
    }
  }

  private write(tex: WebGLTexture, row: number, rows: number, data: Float32Array) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, TEX_WIDTH, rows, gl.RGBA, gl.FLOAT, data)
  }

  /** Images to draw into, all in one go. */
  private images(layers: readonly Layer[], w: number, h: number): Target {
    const gl = this.gl
    const tex = layers.map((l) => this.texture(w, h, l))
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0))
    gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
    return { fbo, tex }
  }

  private discard(...targets: Target[]) {
    const gl = this.gl
    for (const t of targets) {
      gl.deleteFramebuffer(t.fbo)
      for (const x of t.tex) gl.deleteTexture(x)
    }
  }

  /** Whether the graphics card will draw into all of these at once, tried on a tiny set. */
  private takes(layers: readonly Layer[]): boolean {
    const gl = this.gl
    const t = this.images(layers, 4, 4)
    const yes = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    this.discard(t)
    return yes
  }

  private allocate(w: number, h: number) {
    if (w === this.w && h === this.h) return
    this.discard(...this.ping, ...this.blur)
    this.ping = [this.images(this.layers, w, h), this.images(this.layers, w, h)]
    this.blur = [this.images(['RGBA32F'], w, h), this.images(['RGBA32F'], w, h)]
    this.w = w
    this.h = h
    this.proven = false
  }

  private bind(p: Program, name: string, unit: number, tex: WebGLTexture | null) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(p.at(name), unit)
  }

  private sendUniforms(p: Program) {
    const gl = this.gl
    const r = this.scene!
    const v = this.view!
    gl.uniform3fv(p.at('uCamPos'), v.pos)
    gl.uniform3fv(p.at('uCamR'), v.right)
    gl.uniform3fv(p.at('uCamU'), v.up)
    gl.uniform3fv(p.at('uCamF'), v.fwd)
    gl.uniform2fv(p.at('uCamTan'), v.tan)
    gl.uniform1f(p.at('uLens'), v.lens)
    gl.uniform1f(p.at('uFocus'), v.focus)
    const ap = v.aperture
    gl.uniform4f(p.at('uAperture'), ap?.blades ?? 0, ap?.roundness ?? 1, ap?.rot ?? 0, ap?.catEye ?? 0)
    gl.uniform1f(p.at('uClamp'), this.scale)
    gl.uniform1f(p.at('uWork'), this.work / this.scale)

    gl.uniform1i(p.at('uPropRoot'), this.propRoot)
    // Someone just added is on set a moment before their figure is ready
    const cast = this.placed.slice(0, r.people.length).map(({ figure, root }, i) => ({ f: figure, root, ...r.people[i] }))
    gl.uniform1i(p.at('uFigs'), cast.length)
    if (cast.length) {
      gl.uniform1iv(p.at('uFigRoot'), cast.map((c) => c.root))
      gl.uniform3fv(p.at('uFigPos'), cast.flatMap((c) => c.pos))
      gl.uniform3fv(p.at('uFigLo'), cast.flatMap((c) => c.f.lo))
      gl.uniform3fv(p.at('uFigHi'), cast.flatMap((c) => c.f.hi))
      gl.uniform2fv(p.at('uFigRot'), cast.flatMap((c) => [Math.cos((c.yaw * Math.PI) / 180), Math.sin((c.yaw * Math.PI) / 180)]))
      gl.uniform1fv(p.at('uFigScale'), cast.map((c) => c.scale))
      gl.uniform4fv(p.at('uEye'), cast.flatMap(({ f }) => [...f.eyes[0], f.eyeR, ...f.eyes[1], f.eyeR]))
      gl.uniform3fv(p.at('uGaze'), cast.flatMap((c) => c.f.gaze))
      gl.uniform3fv(p.at('uHead'), cast.flatMap(({ f }) => [...f.head.o, ...f.head.r, ...f.head.u, ...f.head.f]))
      gl.uniform1iv(p.at('uHair'), cast.map((c) => c.hair))
    }

    const L = MAX_LIGHTS * 4
    const pos = new Float32Array(L), right = new Float32Array(L), up = new Float32Array(L), fwd = new Float32Array(L)
    const rgb = new Float32Array(L), spread = new Float32Array(L), grid = new Float32Array(L)
    r.emitters.forEach((e, i) => {
      const o = i * 4
      pos.set([...e.pos, SHAPE_ID[e.shape]], o)
      right.set([...e.right, e.hw], o)
      up.set([...e.up, e.hh], o)
      fwd.set([...e.fwd, e.i0], o)
      rgb.set([...e.rgb, e.edge], o)
      const s = e.spread
      spread.set(s.type === 'lobe' ? [0, s.p, 0, 0] : s.type === 'beam' ? [1, s.hx, s.hy, s.s] : [2, 0, 0, 0], o)
      grid.set([e.gridTan, e.gridRound ? 1 : 0, e.back, r.chance[i]], o)
    })
    gl.uniform1i(p.at('uLights'), r.emitters.length)
    gl.uniform4fv(p.at('uLPos'), pos)
    gl.uniform4fv(p.at('uLRight'), right)
    gl.uniform4fv(p.at('uLUp'), up)
    gl.uniform4fv(p.at('uLFwd'), fwd)
    gl.uniform4fv(p.at('uLRgb'), rgb)
    gl.uniform4fv(p.at('uLSpread'), spread)
    gl.uniform4fv(p.at('uLGrid'), grid)

    const P = MAX_PANELS * 4
    const pp = new Float32Array(P), pr = new Float32Array(P), pu = new Float32Array(P), round = new Float32Array(MAX_PANELS)
    r.panels.forEach((q, i) => {
      pp.set([...q.pos, q.mat], i * 4)
      pr.set([...q.right, q.hw], i * 4)
      pu.set([...q.up, q.hh], i * 4)
      round[i] = q.round ? 1 : 0
    })
    gl.uniform1i(p.at('uPanels'), r.panels.length)
    gl.uniform4fv(p.at('uPPos'), pp)
    gl.uniform4fv(p.at('uPRight'), pr)
    gl.uniform4fv(p.at('uPUp'), pu)
    gl.uniform1fv(p.at('uPRound'), round)

    gl.uniform4fv(p.at('uBack'), r.back)
    gl.uniform1f(p.at('uBackRun'), r.backRun)
    gl.uniform4fv(p.at('uRoom'), r.room)
    gl.uniform4fv(p.at('uCol'), r.colors)

    const o = r.outdoor
    gl.uniform1f(p.at('uOutdoor'), o ? 1 : 0)
    gl.uniform4fv(p.at('uSun'), o ? [...o.dir, o.blur] : [0, 1, 0, 0])
    gl.uniform3fv(p.at('uSunE'), o ? o.sun : [0, 0, 0])
    gl.uniform4fv(p.at('uSkyA'), o ? [o.sky.a, o.sky.b, o.sky.c, o.sky.d] : [0, -1, 0, -1])
    gl.uniform2fv(p.at('uSkyB'), o ? [o.sky.e, o.skyScale] : [0, 0])
    gl.uniform3fv(p.at('uZenith'), o ? o.sky.zenith : [0, 0, 0])
    gl.uniform3fv(p.at('uHorizon'), o ? o.sky.horizon : [0, 0, 0])

    if (this.place) {
      const { near, far, flat, gain = 1 } = this.place
      gl.uniform2f(p.at('uPlaceRange'), near, far)
      // In too dark a picture the ground's colours can't be found, and the shader takes the one chosen in the plan
      gl.uniform3fv(p.at('uPlaceFlat'), Math.min(...flat) < DARKEST ? [0, 0, 0] : flat)
      gl.uniform1f(p.at('uPlaceUnit'), 1 / (this.scale * gain))
    }
    this.uniformsStale = false
  }

  /**
   * Shares out the graphics card. Call once per screen refresh.
   *
   * Pictures take turns. Side by side, each would see the other's work as its own slowness, and the
   * quick one would crowd out the slow one, which is often the one being looked at.
   */
  static beat(now: number) {
    const gap = now - this.lastBeat
    this.lastBeat = now
    if (gap > 4 && gap < 40) this.frameMs += (gap - this.frameMs) * 0.05
    while (this.waiting.length) {
      const q = this.waiting[0]
      const { gl } = q.by
      if (gl.clientWaitSync(q.sync, 0, 0) === gl.TIMEOUT_EXPIRED) break
      gl.deleteSync(q.sync)
      this.waiting.shift()
      // Time can only be seen in whole screen refreshes, so judge by how many went by
      q.by.learn(Math.round((now - Math.max(q.at, this.lastDone)) / this.frameMs), q.pixels)
      this.lastDone = now
    }

    const keen = [...this.all].filter((p) => p.unfinished(now))
    // Two at a time keeps the card fed; one while things move, so the picture follows the hand
    if (!keen.length || this.waiting.length >= (keen.some((p) => p.busy(now)) ? 1 : 2)) return
    // The grainier a picture, the more turns it gets
    let next = keen[0]
    let sum = 0
    for (const p of keen) {
      const share = 1 / (1 + p.samples / 30)
      p.credit += share
      sum += share
      if (p.credit > next.credit) next = p
    }
    next.credit -= sum
    next.tidily(() => next.slice(now))
  }

  private busy(now: number) {
    return !this.borrowed && now - this.changedAt < SETTLE_MS // over a place, three.js draws the quick view
  }

  /** Width and height once nothing is moving. */
  private get full(): [number, number] {
    return [Math.max(8, Math.round(this.canvas.width * this.quality)), Math.max(8, Math.round(this.canvas.height * this.quality))]
  }

  private unfinished(now: number): boolean {
    if (this.dead || this.resting || (this.borrowed && !this.place) || !this.scene || !this.view || !this.built()) return false
    const [w, h] = this.full
    if (this.stale || this.samples < this.target || (!this.busy(now) && (w !== this.w || h !== this.h))) return true
    if (this.lookStale) this.tidily(() => this.present())
    return false
  }

  /** Finds how much fits between two refreshes, from how many a slice took. */
  private learn(frames: number, pixels: number) {
    // When another program keeps the card busy even tiny slices come back late, so shrinking further would only stall
    this.best = Math.max(this.best * 0.998, this.budget)
    const least = Math.max(10_000, this.best / 8)
    if (frames <= 1) {
      if (pixels / this.budget > 0.8) this.budget = Math.min(8e6, this.budget * 1.15)
    } else if (frames >= 3) this.budget = Math.max(least, Math.min(this.budget * 0.9, pixels / (frames - 0.6)))
    else this.budget = Math.max(least, this.budget * 0.95)
  }

  private slice(now: number) {
    const gl = this.gl
    const busy = this.busy(now)
    const [fullW, fullH] = this.full
    let k = 1
    if (busy) k = STEPS.find((s) => fullW * s * fullH * s <= this.budget * 1.1) ?? STEPS[STEPS.length - 1]
    const w = Math.round(fullW * k)
    const h = Math.round(fullH * k)
    if (this.stale || (!busy && (w !== this.w || h !== this.h))) {
      this.allocate(w, h)
      this.samples = 0
      this.shown = 0
      this.row = 0
      this.stale = false
    }

    const p = this.programs!.trace
    gl.useProgram(p.prog)
    gl.bindVertexArray(this.vao)
    if (this.uniformsStale) this.sendUniforms(p)
    gl.uniform2f(p.at('uRes'), this.w, this.h)
    gl.uniform1i(p.at('uBounces'), busy ? 2 : 4)
    gl.viewport(0, 0, this.w, this.h)
    this.bind(p, 'uNodes', 0, this.nodeTex)
    this.bind(p, 'uTris', 1, this.triTex)
    if (this.place) {
      this.bind(p, 'uPlaceSun', 5, this.place.sun)
      this.bind(p, 'uPlaceRest', 6, this.place.rest)
      this.bind(p, 'uPlaceDepth', 7, this.place.depth)
    }
    // Older complaints, such as one about images that went with a lost chip, say nothing about this drawing
    while (!this.proven && gl.getError() !== gl.NO_ERROR);

    let left = this.budget
    let traced = 0
    let done = false
    while (left > 0 && this.samples < this.target) {
      const rows = Math.min(this.h - this.row, Math.max(8, Math.ceil(left / this.w)))
      const from = this.ping[this.cur]
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping[1 - this.cur].fbo)
      for (let i = 0; i < 3; i++) this.bind(p, `uPrev${i}`, 2 + i, from.tex[i])
      gl.uniform1i(p.at('uSample'), this.samples)
      if (rows < this.h) {
        gl.enable(gl.SCISSOR_TEST)
        gl.scissor(0, this.row, this.w, rows)
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.disable(gl.SCISSOR_TEST)
      left -= rows * this.w
      traced += rows * this.w
      this.row += rows
      if (this.row >= this.h) {
        this.row = 0
        this.samples++
        this.cur = 1 - this.cur
        done = true
        if (busy && this.samples >= 4) break
      }
    }

    // Leave the last picture up until the new, sharper one has something to show
    const enough = busy || this.shown > 0 || this.samples >= 3
    const due = this.samples <= 24 || this.samples - this.shown >= Math.min(24, this.samples / 8) || this.samples >= this.target
    if ((done && enough && due) || (this.lookStale && (enough || !this.borrowed))) this.present()
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (sync) PathTracer.waiting.push({ by: this, sync, at: now, pixels: traced })
    gl.flush()
    if (done && !this.proven) {
      if (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()) return this.fail()
      this.proven = this.shown > 0
    }
    if (done && this.shown) this.onProgress?.(this.samples, this.target)
  }

  private present() {
    const gl = this.gl
    const n = this.samples
    if (!n || !this.programs) return
    const { filter, display } = this.programs
    const now = this.ping[this.cur]
    let src = now.tex[0]
    const times = smoothings(n)
    const dof = (this.view?.lens ?? 0) > 0
    gl.bindVertexArray(this.vao)
    gl.useProgram(filter.prog)
    gl.viewport(0, 0, this.w, this.h)
    this.bind(filter, 'uGeom', 1, now.tex[1])
    this.bind(filter, 'uAlb', 2, now.tex[2])
    gl.uniform1f(filter.at('uCount'), n)
    gl.uniform1f(filter.at('uDof'), dof ? 1 : 0)
    for (let i = 0; i < times; i++) {
      const to = this.blur[i % 2]
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo)
      this.bind(filter, 'uSrc', 0, src)
      gl.uniform1i(filter.at('uStep'), 1 << i)
      gl.uniform1i(filter.at('uFirst'), i === 0 ? 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      src = to.tex[0]
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(display.prog)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    this.bind(display, 'uSrc', 0, src)
    this.bind(display, 'uAlb', 1, now.tex[2])
    if (this.place) this.bind(display, 'uPlaceMarks', 2, this.place.marks)
    gl.uniform1f(display.at('uScale'), this.scale)
    gl.uniform1f(display.at('uDemod'), dof ? 0 : 1)
    gl.uniform1i(display.at('uView'), LOOKS.indexOf(this.look))
    gl.uniform2f(display.at('uOut'), this.canvas.width, this.canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.shown = n
    this.lookStale = false
  }

  /** Average linear colour around a point of the picture (0..1 from the top left); 0.18 is middle grey. */
  spot(u: number, v: number, radius = 0.008): [number, number, number] | null {
    const gl = this.gl
    if (!this.samples || !this.programs) return null
    const r = Math.max(1, Math.round(this.w * radius))
    const x = Math.max(0, Math.min(this.w - 2 * r - 1, Math.round(u * this.w) - r))
    const y = Math.max(0, Math.min(this.h - 2 * r - 1, Math.round((1 - v) * this.h) - r))
    const n = 2 * r + 1
    const buf = new Float32Array(n * n * 4)
    this.tidily(() => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping[this.cur].fbo)
      gl.readBuffer(gl.COLOR_ATTACHMENT0)
      gl.readPixels(x, y, n, n, gl.RGBA, gl.FLOAT, buf)
    })
    const sum: [number, number, number] = [0, 0, 0]
    for (let i = 0; i < n * n; i++) for (let a = 0; a < 3; a++) sum[a] += buf[i * 4 + a]
    return sum.map((s) => (s / (n * n)) * this.scale) as [number, number, number]
  }

  /** Axial focus distance (metres) along the lens axis to the nearest visible surface at `(u, v)` from top-left, or null on sky. */
  pick(u: number, v: number): number | null {
    const r = this.scene
    const vw = this.view
    if (!r || !vw || !Number.isFinite(u) || !Number.isFinite(v)) return null
    const nx = (u * 2 - 1) * vw.tan[0]
    const ny = (1 - v * 2) * vw.tan[1]
    const o = vw.pos
    const d = norm([
      vw.fwd[0] + vw.right[0] * nx + vw.up[0] * ny,
      vw.fwd[1] + vw.right[1] * nx + vw.up[1] * ny,
      vw.fwd[2] + vw.right[2] * nx + vw.up[2] * ny,
    ])
    let best = 1e6
    let hit = false

    if (d[1] < -1e-6) {
      const t = -o[1] / d[1]
      if (t > 1e-4 && t < best) { best = t; hit = true }
    }
    const rm = r.room
    if (rm[3] > 0) {
      const lo: Vec3 = [-rm[0], 0, rm[1]]
      const hi: Vec3 = [rm[0], rm[3], rm[2]]
      const inside = o[0] > lo[0] - 0.001 && o[1] > lo[1] - 0.001 && o[2] > lo[2] - 0.001 &&
                     o[0] < hi[0] + 0.001 && o[1] < hi[1] + 0.001 && o[2] < hi[2] + 0.001
      if (inside) {
        for (let a = 0; a < 3; a++) {
          if (Math.abs(d[a]) < 1e-7 || (a === 1 && d[1] < 0)) continue
          const s = ((d[a] > 0 ? hi[a] : lo[a]) - o[a]) / d[a]
          if (s > 1e-4 && s < best) { best = s; hit = true }
        }
      }
    }
    const bk = r.back
    if (bk[3] > 0) {
      const rad = 0.55
      if (Math.abs(d[2]) > 1e-6) {
        const s = (bk[1] - o[2]) / d[2]
        const px = o[0] + d[0] * s
        const py = o[1] + d[1] * s
        if (s > 1e-4 && s < best && Math.abs(px - bk[0]) < bk[2] && py >= rad && py < bk[3]) { best = s; hit = true }
      }
      if (Math.abs(d[1]) > 1e-6) {
        const s = (0.004 - o[1]) / d[1]
        const px = o[0] + d[0] * s
        const pz = o[2] + d[2] * s
        if (s > 1e-4 && s < best && Math.abs(px - bk[0]) < bk[2] && pz >= bk[1] + rad && pz < bk[1] + r.backRun) { best = s; hit = true }
      }
      const ocy = o[1] - rad
      const ocz = o[2] - bk[1] - rad
      const a = d[1] * d[1] + d[2] * d[2]
      const b = ocy * d[1] + ocz * d[2]
      const c = ocy * ocy + ocz * ocz - rad * rad
      const q = b * b - a * c
      if (q > 0 && a > 1e-9) {
        const sq = Math.sqrt(q)
        for (const sign of [-1, 1]) {
          const s = (-b + sign * sq) / a
          const px = o[0] + d[0] * s
          const py = o[1] + d[1] * s
          const pz = o[2] + d[2] * s
          if (s > 1e-4 && s < best && Math.abs(px - bk[0]) < bk[2] && py < rad && pz < bk[1] + rad) { best = s; hit = true }
        }
      }
    }
    for (const p of r.panels) {
      const n = cross(p.right, p.up)
      const dn = dot(d, n)
      if (Math.abs(dn) < 1e-6) continue
      const s = dot(sub(p.pos, o), n) / dn
      if (s <= 1e-4 || s >= best) continue
      const hp: Vec3 = [o[0] + d[0] * s - p.pos[0], o[1] + d[1] * s - p.pos[1], o[2] + d[2] * s - p.pos[2]]
      const qx = dot(hp, p.right) / p.hw
      const qy = dot(hp, p.up) / p.hh
      if (p.round ? qx * qx + qy * qy <= 1 : Math.max(Math.abs(qx), Math.abs(qy)) <= 1) { best = s; hit = true }
    }
    for (const e of r.emitters) {
      const shape = SHAPE_ID[e.shape]
      if (shape === 4) {
        const oc = sub(o, e.pos)
        const b = dot(oc, d)
        const q = b * b - dot(oc, oc) + e.hw * e.hw
        if (q >= 0) {
          const s = -b - Math.sqrt(q)
          if (s > 1e-4 && s < best) { best = s; hit = true }
        }
      } else {
        const dn = dot(d, e.fwd)
        if (Math.abs(dn) < 1e-6) continue
        const s = dot(sub(e.pos, o), e.fwd) / dn
        if (s <= 1e-4 || s >= best) continue
        const hp: Vec3 = [o[0] + d[0] * s - e.pos[0], o[1] + d[1] * s - e.pos[1], o[2] + d[2] * s - e.pos[2]]
        const qx = dot(hp, e.right) / e.hw
        const qy = dot(hp, e.up) / e.hh
        const ax = Math.abs(qx)
        const ay = Math.abs(qy)
        const inside = shape === 0 ? Math.max(ax, ay) <= 1 : shape === 2 ? Math.max(ax, ay, (ax + ay) * 0.70710678) <= 1 : qx * qx + qy * qy <= 1
        if (inside) { best = s; hit = true }
      }
    }
    const castCount = Math.min(this.figures.length, r.people.length)
    for (let w = 0; w < castCount; w++) {
      const fig = this.figures[w]
      const who = r.people[w]
      const rad = (who.yaw * Math.PI) / 180
      const cs = Math.cos(rad)
      const sn = Math.sin(rad)
      const invS = 1 / who.scale
      const ox = o[0] - who.pos[0]
      const oy = o[1] - who.pos[1]
      const oz = o[2] - who.pos[2]
      const lo: Vec3 = [(cs * ox - sn * oz) * invS, oy * invS, (sn * ox + cs * oz) * invS]
      const ld: Vec3 = [(cs * d[0] - sn * d[2]) * invS, d[1] * invS, (sn * d[0] + cs * d[2]) * invS]
      let near = 0
      let far = best
      for (let a = 0; a < 3; a++) {
        const inv = 1 / (ld[a] || 1e-12)
        const p0 = (fig.lo[a] - lo[a]) * inv
        const p1 = (fig.hi[a] - lo[a]) * inv
        near = Math.max(near, Math.min(p0, p1))
        far = Math.min(far, Math.max(p0, p1))
      }
      if (near > far) continue
      const ft = rayHit(fig.bvh, fig.soup.pos, fig.soup.idx, lo, ld, best)
      if (ft > 0 && ft < best) { best = ft; hit = true }
      const dd = ld[0] * ld[0] + ld[1] * ld[1] + ld[2] * ld[2]
      for (let e = 0; e < 2; e++) {
        const eye = fig.eyes[e]
        for (let c = 0; c < 2; c++) {
          const cx = c === 1 ? eye[0] + fig.gaze[0] * 0.0047 : eye[0]
          const cy = c === 1 ? eye[1] + fig.gaze[1] * 0.0047 : eye[1]
          const cz = c === 1 ? eye[2] + fig.gaze[2] * 0.0047 : eye[2]
          const radE = c === 1 ? 0.0079 : fig.eyeR
          const ocx = lo[0] - cx
          const ocy = lo[1] - cy
          const ocz = lo[2] - cz
          const b = ocx * ld[0] + ocy * ld[1] + ocz * ld[2]
          const q = b * b - dd * (ocx * ocx + ocy * ocy + ocz * ocz - radE * radE)
          if (q >= 0) {
            const k = (-b - Math.sqrt(q)) / dd
            if (k > 1e-4 && k < best) { best = k; hit = true }
          }
        }
      }
    }
    if (this.props && this.propBvh) {
      const pt = rayHit(this.propBvh, this.props.pos, this.props.idx, o, d, best)
      if (pt > 0 && pt < best) { best = pt; hit = true }
    }
    return hit ? best * dot(d, vw.fwd) : null
  }

  /** True once the grain has gone, some way before the last sample. */
  get settled() {
    return !this.stale && this.samples >= Math.min(200, this.target)
  }

  /** The current picture as an image file, in the look on screen or another. Null while there is none. */
  snapshot(look = this.look): Promise<Blob | null> {
    if (this.dead || !this.samples) return Promise.resolve(null)
    const shown = this.look
    this.look = look
    this.tidily(() => this.present())
    this.look = shown
    this.lookStale = look !== shown
    return new Promise((done) => this.canvas.toBlob(done, 'image/png'))
  }

  dispose() {
    this.dead = true
    PathTracer.all.delete(this)
    this.forget()
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    this.canvas.removeEventListener('webglcontextrestored', this.restored)
    this.tidily(() => {
      const gl = this.gl
      this.discard(...this.ping, ...this.blur)
      gl.deleteTexture(this.nodeTex)
      gl.deleteTexture(this.triTex)
      gl.deleteVertexArray(this.vao)
      if (this.programs) for (const p of Object.values(this.programs)) gl.deleteProgram(p.prog)
    })
    this.programs = null
    this.place = null
    this.propBvh = null
    this.ping = []
    this.blur = []
  }
}
