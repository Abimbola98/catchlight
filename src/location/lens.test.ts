import { BufferGeometry, Color, CustomToneMapping, DirectionalLight, Fog, Group, HemisphereLight, Line, LineBasicMaterial, Mesh, NoToneMapping, type Object3D, PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry, type Texture, type WebGLRenderer } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutdoorPlan } from '../engine/outdoors.ts'
import { buildRecipe } from '../engine/presets.ts'
import type { FigureData } from '../render/figure.ts'
import type { Place } from '../render/pathtracer.ts'
import { workOut } from '../studio/reading.ts'
import type { CityShot, CityState } from './city.ts'
import { throughLens } from './evenSun.ts'
import { Lens } from './lens.ts'
import { photoSky, skylight } from './photoLook.ts'
import { type PlaceLight, placeLight, tone } from './placeLight.ts'
import { PATH, type Stage, plateSize, takePlates } from './plates.ts'

/** A stand-in for the photo's tracer, which has tests of its own. */
const photo = vi.hoisted(() => {
  const now = { refuses: '', beating: 0, made: [] as InstanceType<typeof Tracer>[] }
  class Tracer {
    onProgress = (_n: number, _of: number) => {}
    onError = (_message: string) => {}
    calls: string[] = []
    place: Place | null = null
    constructor(_: unknown, borrowed: { tidy: () => void }) {
      if (now.refuses) throw new Error(now.refuses)
      borrowed.tidy()
      now.made.push(this)
    }
    setQuality(q: number) { this.calls.push(`quality ${q}`) }
    setFigures(list: unknown[]) { this.calls.push(`people ${list.length}`) }
    setProps() { this.calls.push('gear') }
    setScene() { this.calls.push('set') }
    setPlace(p: Place) { this.place = p }
    rest() { this.calls.push('rest') }
    dispose() { this.calls.push('gone') }
  }
  return { now, Tracer }
})
vi.mock('../render/pathtracer.ts', () => ({ PathTracer: photo.Tracer }))
vi.mock('../studio/tracer.ts', () => ({
  posed: () => ({}),
  watch: () => {
    photo.now.beating++
    return () => { photo.now.beating-- }
  },
}))

const plan: OutdoorPlan = { name: 'Here', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2026-06-21', minutes: 1150, heading: 200, sky: 'clear', ground: 'grass', shade: 'auto', mapShade: null }
const now = workOut({ ...buildRecipe('hard'), where: 'outdoor' }, plan)
const shot = { plan, now, hill: false, heading: plan.heading, mode: 'lens' } as CityShot
const light = placeLight(plan, now.scene.camera, false)
const figure = {} as FigureData

/** A place to stand in, and a stand-in for three.js's renderer that notes how things are each time it draws. */
function stage() {
  const scene = new Scene()
  const fog = new Fog(0x8899aa, 350, 4200)
  scene.fog = fog
  const [sun, air, sky] = [new DirectionalLight(0xffffff, 2), new HemisphereLight(), skylight()]
  const dome = new Mesh(new SphereGeometry(1, 8, 4), new ShaderMaterial())
  const wears = photoSky()
  const [set, people, path] = [new Group(), new Group(), new Group()]
  set.add(people.add(new Group()))
  path.add(new Line(new BufferGeometry(), new LineBasicMaterial({ color: PATH, transparent: true })), new Line(new BufferGeometry(), new LineBasicMaterial({ color: PATH, transparent: true, opacity: 0.3 })))
  scene.add(dome, sun, air, sky, set, path)
  const drawn: { what: Object3D; sun: number; sky: number; dome: boolean; glow: number; anyone: boolean; path: boolean; haze: number[]; shadows: boolean; cleared: number[]; share: unknown[] }[] = []
  const gone: Texture[] = []
  let cleared: number[] = []
  const share = vi.spyOn(throughLens, 'on')
  const renderer = {
    domElement: { clientWidth: 400, clientHeight: 300 },
    autoClear: true,
    toneMapping: NoToneMapping as number,
    shadowMap: { needsUpdate: false },
    state: { buffers: { color: { setClear: (...c: number[]) => { cleared = c.slice(0, 4) } } } },
    properties: { get: (t: Texture) => ({ __webglTexture: t }) },
    getContext: () => ({}),
    resetState: () => {},
    setRenderTarget: () => {},
    clear: () => {},
    compileAsync: () => Promise.resolve(),
    copyTextureToTexture: (_: Texture, to: Texture) => { to.addEventListener('dispose', () => gone.push(to)) },
    render: (what: Object3D) => {
      drawn.push({
        what, sun: sun.intensity, sky: sky.intensity, dome: dome.visible, glow: wears.uniforms.uSkyB.value.y, anyone: set.visible, path: path.visible, haze: fog.color.toArray(),
        shadows: renderer.shadowMap.needsUpdate, cleared: renderer.autoClear ? [] : cleared, share: share.mock.lastCall?.slice(1) ?? [],
      })
      renderer.shadowMap.needsUpdate = false
    },
  }
  const on: Stage = { renderer: renderer as unknown as WebGLRenderer, scene, eye: new PerspectiveCamera(30, 4 / 3, 0.2, 20000), sun, air, skylight: sky, dome, set, people, path }
  /** everything that the quick view goes by */
  const quick = () => ({
    sun: sun.intensity, colour: sun.color.toArray(), throws: sun.castShadow, sky: sky.intensity, dome: dome.visible, anyone: set.visible, path: path.visible, haze: fog.color.toArray(),
    air: air.visible, skylight: sky.visible, look: dome.material, curve: renderer.toneMapping, clears: renderer.autoClear, share: share.mock.lastCall?.slice(1),
  })
  return { on, renderer, wears, drawn, gone, quick, fog }
}

/** The two ends of a picture value's trip through the tone curve. */
const shown = (c: Color) => [tone(c.r), tone(c.g), tone(c.b)]

beforeEach(() => {
  vi.stubGlobal('devicePixelRatio', 2)
  Object.assign(photo.now, { refuses: '', beating: 0, made: [] })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pictures of the place', () => {
  it('have two pixels for each one of the page, until that is more than a phone has room for', () => {
    expect(plateSize(390, 420)).toEqual([780, 840])
    const [w, h] = plateSize(1600, 900)
    expect(w * h).toBeLessThanOrEqual(2.5e6)
    expect(w * h).toBeGreaterThan(2.49e6)
    expect(w / h).toBeCloseTo(16 / 9, 2)
    expect(plateSize(1, 1)).toEqual([2, 2])
  })

  it('take sunlight, all other light and the sun’s path apart, with nobody in them', () => {
    const { on, wears, drawn, quick } = stage()
    throughLens.on([{ x: 0, z: 0 }], 0, light.share)
    const before = quick()
    const who = [{ x: 1, z: 2 }]
    const plates = takePlates(on, wears, light, who)
    expect(drawn).toHaveLength(3)
    const [marks, sunlit, rest] = drawn
    // The path is drawn whole, in what the photo's curve turns back into its own colour, on that colour with no cover
    const lines = marks.what.children as Line<BufferGeometry, LineBasicMaterial>[]
    expect(marks.what).not.toBe(on.path)
    expect(lines).toHaveLength(2)
    for (const { material } of lines) {
      shown(material.color).forEach((v, i) => expect(v).toBeCloseTo(PATH.toArray()[i], 2))
      expect(material).toMatchObject({ opacity: 1, transparent: false, fog: false })
      expect(marks.cleared).toEqual([...material.color.toArray(), 0])
    }
    const alone = { what: on.scene, anyone: false, path: false, cleared: [], share: [light.share, light.share] }
    expect(sunlit).toMatchObject({ ...alone, sun: 2, sky: 0, dome: false, haze: [0, 0, 0], shadows: true })
    expect(rest).toMatchObject({ ...alone, sun: 0, sky: 1, dome: true, glow: light.glow, haze: light.haze, shadows: false })
    expect(plates).toMatchObject({ near: 0.2, far: 20000, flat: light.flat, gain: 1 })
    expect(new Set([plates.sun, plates.rest, plates.marks, plates.depth]).size).toBe(4)
    // And everything is as it was, with their shadow to be drawn again
    expect(quick()).toEqual(before)
    expect(on.renderer.shadowMap.needsUpdate).toBe(true)
  })

  it('take a night brighter than it is and say by how much, as they cannot hold anything so dark', () => {
    const { on, wears, drawn, quick } = stage()
    const night = placeLight({ ...plan, date: '2026-12-29', minutes: 1200 }, now.scene.camera, false)
    throughLens.on([{ x: 0, z: 0 }], 0, night.share)
    const before = quick()
    const plates = takePlates(on, wears, night, [{ x: 0, z: 0 }])
    const gain = plates.gain
    expect(Math.min(...night.flat)).toBeLessThan(1e-5)
    expect(Math.min(...plates.flat)).toBeCloseTo(0.1, 6)
    expect(plates.flat[2]).toBeCloseTo(night.flat[2] * gain, 6)
    const rest = drawn[2]
    expect(rest).toMatchObject({ sky: gain, glow: night.glow * gain })
    rest.haze.forEach((v, i) => expect(v).toBeCloseTo(night.haze[i] * gain, 6))
    expect(quick()).toEqual(before)
    expect(wears.uniforms.uSkyB.value.y).toBe(night.glow)
  })

  it('are kept until they are let go of', () => {
    const { on, wears, gone } = stage()
    const plates = takePlates(on, wears, light, [{ x: 0, z: 0 }])
    let depth = false
    ;(plates.depth as unknown as Texture).addEventListener('dispose', () => { depth = true })
    expect(gone).toEqual([])
    plates.letGo()
    expect(new Set(gone)).toEqual(new Set([plates.sun, plates.rest, plates.marks]))
    expect(depth).toBe(true)
  })
})

describe('the 3D place through the lens', () => {
  const open = () => {
    const s = stage()
    const said: Partial<CityState>[] = []
    const again = vi.fn()
    const lens = new Lens(s.on, (p) => said.push(p), again)
    /** Holds still for long enough. */
    const wait = async () => {
      lens.photograph(shot, figure)
      await Promise.resolve()
      lens.photograph(shot, figure)
    }
    return { ...s, lens, said, again, wait }
  }

  it('has the photo’s light while they look through it, and its own again when they look round', () => {
    const { lens, quick, on, fog } = open()
    // The sun and the haze are set afresh by whoever draws next
    const own = ({ sun: _, colour: __, throws: ___, haze: ____, share: _____, ...rest }: ReturnType<typeof quick>) => rest
    const before = own(quick())
    lens.show(shot)
    const { look, ...q } = quick()
    expect(q).toMatchObject({ sun: Math.PI, colour: light.sun, throws: true, sky: 1, air: false, skylight: true, curve: CustomToneMapping, share: [0, light.share] })
    expect(look).not.toBe(before.look)
    shown(new Color(...light.haze)).forEach((v, i) => expect(fog.color.toArray()[i]).toBeCloseTo(v, 6))
    const night = { ...shot, plan: { ...plan, minutes: 60 } }
    lens.show(night)
    expect(on.sun.castShadow).toBe(false)
    const off = vi.spyOn(throughLens, 'off')
    lens.hide()
    expect(own(quick())).toEqual(before)
    expect(off).toHaveBeenCalled()
  })

  it('hands the canvas to the photo, and takes it back', async () => {
    const { lens, said, gone, drawn, wait } = open()
    lens.show(shot)
    lens.photograph(shot, figure)
    // Something moves before the graphics card is ready, so what was being got ready is out of date
    lens.rest()
    await Promise.resolve()
    lens.photograph(shot, figure)
    expect([drawn.length, photo.now.beating]).toEqual([0, 0])
    await wait()
    const [tracer] = photo.now.made
    expect(tracer.calls).toEqual(['quality 0.72', 'people 1', 'gear', 'set'])
    expect(tracer.place).toMatchObject({ near: 0.2, flat: light.flat } satisfies Partial<PlaceLight & Place>)
    expect(photo.now.beating).toBe(1)
    // Asked again while it is there, it does nothing
    lens.photograph(shot, figure)
    expect([photo.now.made.length, photo.now.beating, drawn.length]).toEqual([1, 1, 3])
    for (const n of [3, 12, 300, 600]) tracer.onProgress(n, 600)
    expect(said.map((p) => p.photo)).toEqual([0, 0.02, 0.5, 1])
    lens.rest()
    expect([tracer.calls.at(-1), photo.now.beating, gone.length, said.at(-1)]).toEqual(['rest', 0, 3, { photo: null }])
    lens.rest()
    expect(tracer.calls.filter((c) => c === 'rest')).toHaveLength(1)
    // The same one draws the next
    await wait()
    expect([photo.now.made.length, photo.now.beating]).toEqual([1, 1])
  })

  it('reads no colours from pictures that may only be looked at', async () => {
    const { lens } = open()
    lens.show(shot)
    lens.photograph(shot, figure, true)
    await Promise.resolve()
    lens.photograph(shot, figure, true)
    expect(photo.now.made[0].place).toMatchObject({ near: 0.2, flat: [0, 0, 0] })
  })
  it('stays with the quick view and says why when the photo cannot be drawn', () => {
    const { lens, said, drawn, again } = open()
    photo.now.refuses = 'No.'
    lens.show(shot)
    lens.photograph(shot, figure)
    lens.photograph(shot, figure)
    expect(said.at(-1)).toEqual({ why: 'No.' })
    expect([drawn.length, photo.now.beating]).toEqual([0, 0])
    // It is not tried again until the graphics card has come back
    photo.now.refuses = ''
    lens.photograph(shot, figure)
    expect(photo.now.made).toHaveLength(0)
    lens.restored()
    expect(said.at(-1)).toEqual({ why: null })
    expect(again).toHaveBeenCalled()
    lens.photograph(shot, figure)
    expect(photo.now.made).toHaveLength(1)
  })

  it('goes back to the quick view when the photo fails half way', async () => {
    const { lens, said, again, wait } = open()
    lens.show(shot)
    await wait()
    const [tracer] = photo.now.made
    tracer.onProgress(30, 600)
    tracer.onError('Stopped.')
    expect(tracer.calls.slice(-2)).toEqual(['rest', 'gone'])
    expect([photo.now.beating, said.at(-1)]).toEqual([0, { photo: null }])
    expect(again).toHaveBeenCalled()
    lens.photograph(shot, figure)
    expect(said.at(-1)).toEqual({ why: 'Stopped.' })
  })
})
