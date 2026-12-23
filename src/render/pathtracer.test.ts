import { describe, expect, it, vi } from 'vitest'
import { buildRecipe } from '../engine/presets.ts'
import { assemble, buildProps, photoScale, photoView } from './assemble.ts'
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
  const fits = () => !bound || bound.formats.reduce((sum, f) => sum + BITS[f], 0) <= room
  const known: Record<string, unknown> = {
    isContextLost: () => lost,
    getExtension: () => ({}),
    getProgramParameter: () => true,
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
    break: () => { faulty = true },
    lose: () => { lost = true; say('webglcontextlost') },
    restore: () => { lost = false; chip++; say('webglcontextrestored') },
  }
}

/** Starts a small picture of a real set-up, and gives a way to let time pass. */
function start(on: ReturnType<typeof card>) {
  const tracer = new PathTracer(on.canvas)
  const failed = vi.fn()
  const progress = vi.fn()
  tracer.onError = failed
  tracer.onProgress = progress
  tracer.resize(40, 60)
  const set = buildRecipe('rembrandt')
  const scene = assemble(set, null)
  tracer.setProps(buildProps(set, scene, false))
  tracer.setScene(scene, photoView(set), photoScale(set.camera))
  let now = performance.now() + 1000
  const run = (beats = 10) => { for (let i = 0; i < beats; i++) PathTracer.beat((now += 17)) }
  return { tracer, failed, progress, run }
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
