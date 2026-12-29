import { describe, expect, it, vi } from 'vitest'
import { buildRecipe } from '../engine/presets.ts'
import type { PanelItem } from '../engine/scene.ts'
import { type View, assemble, buildProps, photoScale, photoView } from './assemble.ts'
import { buildBvh } from './bvh.ts'
import type { PosedFigure } from './figure.ts'
import { PathTracer } from './pathtracer.ts'

const BITS: Record<string, number> = { RGBA32F: 128, RGBA16F: 64 }
type Images = { formats: string[] }

/** A stand-in graphics card with room for so many bits a pixel. Like a real one, it only says a drawing was refused when asked. */
function card(room: number, faulty = false) {
  let bound: Images | null = null
  let texture: { format?: string } | null = null
  let error = ''
  let lost = false
  let chip = 1
  const drawn: string[] = []
  const uniforms: Record<string, number | number[]> = {}
  const known: Record<string, unknown> = {
    isContextLost: () => lost,
    getExtension: () => ({}),
    getProgramParameter: () => true,
    getUniformLocation: (_: unknown, name: string) => name,
    uniform1f: (loc: string | null, v: number) => { if (loc) uniforms[loc] = v },
    uniform4f: (loc: string | null, a: number, b: number, c: number, d: number) => { if (loc) uniforms[loc] = [a, b, c, d] },
    getError: () => [error || 'NO_ERROR', (error = '')][0],
    clientWaitSync: () => 'ALREADY_SIGNALED',
    createTexture: () => ({ chip }),
    deleteTexture: (t: { chip: number } | null) => { if (t && t.chip !== chip) error = 'INVALID_OPERATION' }, // it went with the lost chip
    bindTexture: (_: string, t: typeof texture) => { texture = t },
    texStorage2D: (_: string, __: number, format: string) => { texture!.format = format },
    createFramebuffer: (): Images => ({ formats: [] }),
    bindFramebuffer: (_: string, f: Images | null) => { bound = f },
    framebufferTexture2D: (_: string, __: string, ___: string, t: { format: string }) => { bound!.formats.push(t.format) },
    checkFramebufferStatus: () => (fits() ? 'FRAMEBUFFER_COMPLETE' : 'FRAMEBUFFER_UNSUPPORTED'),
    drawArrays: () => {
      if (faulty || !fits()) error = 'INVALID_OPERATION'
      else drawn.push(bound ? bound.formats.join(' ') : 'screen')
    },
  }
  const fits = () => !bound || bound.formats.reduce((sum, f) => sum + BITS[f], 0) <= room
  // Every constant is its own name, and any other call does nothing
  const gl = new Proxy(known, { get: (o, k: string) => o[k] ?? (/^[A-Z\d_]+$/.test(k) ? k : () => ({})) })
  const events: Record<string, (e: { preventDefault(): void }) => void> = {}
  const canvas = {
    width: 0, height: 0, getContext: () => gl, toBlob: (done: (b: string) => void) => done('a picture'),
    addEventListener: (name: string, f: (typeof events)[string]) => { events[name] = f }, removeEventListener: () => {},
  }
  const say = (name: string) => events[name]({ preventDefault() {} })
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    drawn,
    uniforms,
    break: () => { faulty = true },
    lose: () => { lost = true; say('webglcontextlost') },
    restore: () => { lost = false; chip++; say('webglcontextrestored') },
  }
}

/** Starts a small picture of a real set-up, and gives a way to let time pass. */
function start(on: ReturnType<typeof card>, viewOverride?: (v: View) => View) {
  const tracer = new PathTracer(on.canvas)
  const failed = vi.fn()
  const progress = vi.fn()
  tracer.onError = failed
  tracer.onProgress = progress
  tracer.resize(40, 60)
  const set = buildRecipe('rembrandt')
  const scene = assemble(set, null)
  const view = photoView(set)
  tracer.setProps(buildProps(set, scene, false))
  tracer.setScene(scene, viewOverride ? viewOverride(view) : view, photoScale(set.camera))
  let now = performance.now() + 1000
  const run = (beats = 10) => { for (let i = 0; i < beats; i++) PathTracer.beat((now += 17)) }
  return { tracer, failed, progress, run, set, view }
}

/** A minimal posed figure (a vertical quad at z = 0, y = 0..1.75) for deterministic pick() tests. */
function dummyFigure(): PosedFigure {
  const pos = new Float32Array([
    -0.25, 0, 0, 0.25, 0, 0, 0.25, 1.75, 0,
    -0.25, 0, 0, 0.25, 1.75, 0, -0.25, 1.75, 0,
  ])
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  const idx = new Uint32Array([0, 1, 2, 3, 4, 5])
  const mat = new Uint8Array([0, 0])
  const bvh = buildBvh(pos, idx)
  return {
    soup: { pos, nrm, idx, mat },
    bvh,
    lo: [-0.26, -0.01, -0.02],
    hi: [0.26, 1.76, 0.02],
    eyes: [[-0.03, 1.6, 0.01], [0.03, 1.6, 0.01]],
    eyeR: 0.012,
    gaze: [0, 0, 1],
    head: { o: [0, 1.6, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] },
    version: 1,
  }
}

describe('drawing the photo on different graphics cards', () => {
  it('keeps everything at full precision where there is room', async () => {
    const on = card(512)
    const { tracer, failed, progress, run } = start(on)
    run()
    expect(on.drawn).toContain('RGBA32F RGBA32F RGBA32F')
    expect(on.drawn).toContain('screen')
    expect(on.drawn.join()).not.toContain('RGBA16F')
    expect(progress).toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    expect(await tracer.snapshot()).toBe('a picture')
    tracer.dispose()
  })

  it('makes room on older iPads and the iPhone simulator, but never at the cost of the light', () => {
    const on = card(256)
    const { tracer, failed, progress, run } = start(on)
    run()
    expect(on.drawn).toContain('RGBA32F RGBA16F RGBA16F')
    expect(on.drawn).toContain('screen')
    expect(progress).toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    tracer.dispose()
  })

  it.each([512, 256])('wires uDof, uDemod, and uAperture correctly on a %i-bit card for lens > 0 vs lens === 0', (room) => {
    // PhotoView (lens > 0) with custom diaphragm profile
    const onPhoto = card(room)
    const ap = { blades: 9, roundness: 0.35, rot: 0.17, catEye: 0.28 }
    const photo = start(onPhoto, (v) => ({ ...v, aperture: ap }))
    photo.tracer.target = 64
    photo.run()
    expect(photo.tracer.count).toBe(64)
    expect(onPhoto.uniforms.uDof).toBe(1)
    expect(onPhoto.uniforms.uDemod).toBe(0)
    expect(onPhoto.uniforms.uAperture).toEqual([ap.blades, ap.roundness, ap.rot, ap.catEye])
    expect(photo.failed).not.toHaveBeenCalled()
    photo.tracer.dispose()

    // SetView (lens === 0): keeps legacy demodulation for as long as it filters, which is to the last pass
    const onSet = card(room)
    const setView = start(onSet, (v) => ({ ...v, lens: 0, aperture: undefined }))
    setView.tracer.target = 64
    setView.run()
    expect(setView.tracer.count).toBe(64)
    expect(onSet.uniforms.uDof).toBe(0)
    expect(onSet.uniforms.uDemod).toBe(1)
    expect(onSet.uniforms.uAperture).toEqual([0, 1, 0, 0])
    setView.tracer.target = 500
    setView.run(20)
    expect(setView.tracer.count).toBe(500)
    expect(onSet.uniforms.uDemod).toBe(1)
    expect(setView.failed).not.toHaveBeenCalled()
    setView.tracer.dispose()
  })

  it.each([['the photo', 0.005], ['the 3D view', 0]])('goes on smoothing %s to the last pass, so that its grain never comes back', (_, lens) => {
    const on = card(512)
    const { tracer, run } = start(on, (v) => ({ ...v, lens }))
    const times = [1, 3, 4, 31, 32, 127, 128, 330, 399, 400, 420, tracer.target].map((passes) => {
      tracer.target = passes
      run(40)
      expect(tracer.count).toBe(passes)
      on.drawn.length = 0
      void tracer.snapshot()
      return on.drawn.filter((into) => into === 'RGBA32F').length
    })
    expect(times.at(-1)).toBeGreaterThan(0)
    // Never more than one time fewer than just before, or what that took off would come back all at once
    times.slice(1).forEach((now, i) => expect(times[i] - now).toBeLessThanOrEqual(1))
    tracer.dispose()
  })

  it('says so when there is not enough room even for that', () => {
    expect(() => new PathTracer(card(128).canvas)).toThrow(/cannot draw it/)
  })

  it('says so when a drawing is refused, and stops, rather than showing black', async () => {
    const on = card(512, true)
    const { tracer, failed, progress, run } = start(on)
    run()
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('cannot draw it'))
    expect(progress).not.toHaveBeenCalled()
    expect(await tracer.snapshot()).toBeNull()
    tracer.dispose()
  })

  it('still notices when only a bigger picture is refused', () => {
    const on = card(512)
    const { tracer, failed, run } = start(on)
    run()
    expect(failed).not.toHaveBeenCalled()
    on.break()
    tracer.resize(80, 120)
    run()
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('cannot draw it'))
    tracer.dispose()
  })

  it('waits until a picture is on the screen before calling it ready', () => {
    const on = card(512)
    const { tracer, progress, run } = start(on)
    tracer.resize(1200, 1800) // big enough for each pass to take several turns
    const early: number[] = []
    progress.mockImplementation((n: number) => { if (!on.drawn.includes('screen')) early.push(n) })
    run(80)
    expect(progress).toHaveBeenCalled()
    expect(early).toEqual([])
    tracer.dispose()
  })

  it('says so while the browser has taken the graphics card away, and carries on once it is back', async () => {
    const on = card(512)
    const { tracer, failed, progress, run } = start(on)
    run()
    on.lose()
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('stopped drawing it'))
    expect(await tracer.snapshot()).toBeNull()
    on.restore()
    progress.mockClear()
    run()
    expect(progress).toHaveBeenCalled()
    expect(failed).toHaveBeenCalledOnce()
    tracer.dispose()
  })
})

describe('pinhole pick(u, v) depth queries', () => {
  it('hits a figure, a closer panel, and the floor, and returns null on sky', () => {
    const on = card(512)
    const tracer = new PathTracer(on.canvas)
    // Before a scene is set
    expect(tracer.pick(0.5, 0.5)).toBeNull()

    const base = buildRecipe('rembrandt')
    // Open outdoor-like view with no room walls or backdrop so upper rays reach sky cleanly
    const open = {
      ...base,
      where: 'outdoor' as const,
      lights: [],
      panels: [] as PanelItem[],
      backdrop: { ...base.backdrop, on: false },
      room: { ...base.room, on: false },
      subject: { ...base.subject, x: 0, z: 0, yaw: 0, tall: 1.75 },
      camera: { ...base.camera, x: 0, z: 3, height: 1.4, aimHeight: 1.4, focal: 50, sensor: 36, portrait: false },
    }
    const view: View = {
      pos: [0, 1.4, 3],
      fwd: [0, 0, -1],
      right: [1, 0, 0],
      up: [0, 1, 0],
      tan: [0.36, 0.24],
      lens: 0.01,
      focus: 3,
    }
    tracer.setFigures([dummyFigure()])
    tracer.setScene(assemble(open, null), view, photoScale(open.camera))

    // Center ray hits the dummy figure quad at z = 0 -> axial distance 3.0 m
    expect(tracer.pick(0.5, 0.5)).toBeCloseTo(3.0, 3)

    // Upper-corner ray misses figure (width 0.5 m at z = 0) and aims upward into open sky -> null
    expect(tracer.pick(0.1, 0.05)).toBeNull()

    // Lower-corner ray misses figure laterally and aims downward at floor y = 0:
    // At v = 0.95, ny = (1 - 1.9) * 0.24 = -0.216 -> axial z = 1.4 / 0.216 = 6.4815 m
    const floorZ = tracer.pick(0.1, 0.95)
    expect(floorZ).not.toBeNull()
    expect(floorZ!).toBeCloseTo(1.4 / ((1.9 - 1) * 0.24), 3)

    // Place a rectangular panel directly in front of the figure at z = 1.5 (1.5 m from camera)
    const withPanel = {
      ...open,
      panels: [
        {
          id: 'p1', kind: 'flag', name: 'Flag', surface: 'black' as const,
          round: false, w: 0.8, h: 0.8, x: 0, z: 1.5, height: 1.4, yaw: 0, pitch: 0, on: true,
        },
      ],
    }
    tracer.setScene(assemble(withPanel, null), view, photoScale(withPanel.camera))
    expect(tracer.pick(0.5, 0.5)).toBeCloseTo(1.5, 4)

    // A prop quad placed even closer at z = 2.0 (1.0 m from camera)
    tracer.setProps({
      pos: new Float32Array([-0.4, 1.0, 2.0, 0.4, 1.0, 2.0, 0.4, 1.8, 2.0, -0.4, 1.0, 2.0, 0.4, 1.8, 2.0, -0.4, 1.8, 2.0]),
      nrm: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      idx: new Uint32Array([0, 1, 2, 3, 4, 5]),
      mat: new Uint8Array([10, 10]),
    })
    expect(tracer.pick(0.5, 0.5)).toBeCloseTo(1.0, 4)

    // Clearing props falls back to the panel at z = 1.5
    tracer.setProps({ pos: new Float32Array(0), nrm: new Float32Array(0), idx: new Uint32Array(0), mat: new Uint8Array(0) })
    expect(tracer.pick(0.5, 0.5)).toBeCloseTo(1.5, 4)
    expect(tracer.pick(Number.NaN, 0.5)).toBeNull()

    tracer.dispose()
  })
})
