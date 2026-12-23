/**
 * Drives the light tracer on the graphics card. Work is cut into slices so the page
 * never stalls, resolution drops while things are being moved, and the picture then
 * sharpens on its own once they stop.
 */

import { MAX_LIGHTS, MAX_PANELS, MAX_PEOPLE, DISPLAY, FILTER, TRACE, VERT } from './shaders.ts'
import { type RenderScene, SHAPE_ID, type View } from './assemble.ts'
import { type Soup, TEX_WIDTH, buildBvh, packForGpu, rowsNeeded } from './bvh.ts'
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
  /** a picture this size has reached the screen with no complaint from the graphics card */
  private proven = false

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('This browser has WebGL 2 turned off, which the photo preview needs.')
    this.gl = gl
    canvas.addEventListener('webglcontextlost', this.lost)
    canvas.addEventListener('webglcontextrestored', this.restored)
    this.init()
    PathTracer.all.add(this)
  }

  private lost = (e: Event) => {
    e.preventDefault()
    this.programs = null
    this.samples = 0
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
    this.init()
    this.upload()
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
      gl.shaderSource(frag, { trace: TRACE, filter: FILTER, display: DISPLAY }[name])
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
    this.changedAt = performance.now()
  }

  /** Everyone in the picture, in the order of `RenderScene.people`. */
  setFigures(list: PosedFigure[]) {
    if (list.length === this.figures.length && list.every((f, i) => f === this.figures[i])) return
    this.figures = list.slice(0, MAX_PEOPLE)
    this.upload()
    this.change()
  }

  setProps(p: Soup) {
    this.props = p
    this.uploadProps()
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
      this.uniformsStale = true
      return
    }
    const p = packForGpu(s, buildBvh(s.pos, s.idx), this.used.nodes, this.used.tris)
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
    next.slice(now)
  }

  private busy(now: number) {
    return now - this.changedAt < SETTLE_MS
  }

  /** Width and height once nothing is moving. */
  private get full(): [number, number] {
    return [Math.max(8, Math.round(this.canvas.width * this.quality)), Math.max(8, Math.round(this.canvas.height * this.quality))]
  }

  private unfinished(now: number): boolean {
    if (this.dead || !this.scene || !this.view || !this.built()) return false
    const [w, h] = this.full
    if (this.stale || this.samples < this.target || (!this.busy(now) && (w !== this.w || h !== this.h))) return true
    if (this.lookStale) this.present()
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
    if ((done && enough && due) || this.lookStale) this.present()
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
    const passes = n < 4 ? 5 : n < 32 ? 4 : n < 128 ? 3 : n < 400 ? 2 : 0
    gl.bindVertexArray(this.vao)
    if (passes) {
      gl.useProgram(filter.prog)
      gl.viewport(0, 0, this.w, this.h)
      this.bind(filter, 'uGeom', 1, now.tex[1])
      this.bind(filter, 'uAlb', 2, now.tex[2])
      gl.uniform1f(filter.at('uCount'), n)
      for (let i = 0; i < passes; i++) {
        const to = this.blur[i % 2]
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo)
        this.bind(filter, 'uSrc', 0, src)
        gl.uniform1i(filter.at('uStep'), 1 << i)
        gl.uniform1i(filter.at('uFirst'), i === 0 ? 1 : 0)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        src = to.tex[0]
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(display.prog)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    this.bind(display, 'uSrc', 0, src)
    this.bind(display, 'uAlb', 1, now.tex[2])
    gl.uniform1f(display.at('uScale'), this.scale)
    gl.uniform1f(display.at('uDemod'), passes ? 1 : 0)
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping[this.cur].fbo)
    gl.readBuffer(gl.COLOR_ATTACHMENT0)
    gl.readPixels(x, y, n, n, gl.RGBA, gl.FLOAT, buf)
    const sum: [number, number, number] = [0, 0, 0]
    for (let i = 0; i < n * n; i++) for (let a = 0; a < 3; a++) sum[a] += buf[i * 4 + a]
    return sum.map((s) => (s / (n * n)) * this.scale) as [number, number, number]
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
    this.present()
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
    const gl = this.gl
    this.discard(...this.ping, ...this.blur)
    gl.deleteTexture(this.nodeTex)
    gl.deleteTexture(this.triTex)
    if (this.programs) for (const p of Object.values(this.programs)) gl.deleteProgram(p.prog)
    this.programs = null
    this.ping = []
    this.blur = []
  }
}
