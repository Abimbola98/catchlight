import { describe, expect, it } from 'vitest'
import { type Ambient, crosses, headPoint, metered, paper, powerFor, readSet, throughBody } from './meter.ts'
import { RECIPES, buildRecipe, lightAround, panelAround } from './presets.ts'
import type { LightItem, PanelItem, SetScene } from './scene.ts'
import { direction } from './vec.ts'

describe('starting set-ups', () => {
  it.each(RECIPES.map((r) => [r.name, r.id]))('%s puts the lit side of the face at the camera aperture', (_n, id) => {
    const s = buildRecipe(id)
    const r = readSet(s)
    if (!r.key || r.key.role === 'rim') return
    // Side-lit set-ups are deliberately about half a stop hotter
    const off = 2 * Math.log2(metered(r.key.lux, s.camera) / s.camera.aperture)
    expect(off).toBeGreaterThan(-0.12)
    expect(off).toBeLessThan(Math.abs(r.key.fromNose) > 60 ? 0.75 : 0.12)
  })
})

describe('meter', () => {
  const s = buildRecipe('rembrandt')
  it('names the pattern from where the key stands', () => {
    const named = (angle: number, height: number) => readSet({ ...s, lights: [lightAround('ad200proii', 'octa-85', angle, 1.2, height)] }).pattern?.name
    expect(named(-48, 2.2)).toBe('Rembrandt')
    expect(named(30, 2.1)).toBe('Loop')
    expect(named(0, 2.3)).toBe('Butterfly')
    expect(named(92, 1.7)).toBe('Split')
    expect(named(150, 1.7)).toBe('Rim light')
  })
  it('says so when the shadows a pattern is named after are filled', () => {
    const lit = (...lights: [angle: number, power: number][]) =>
      readSet({ ...s, panels: [], lights: lights.map(([angle, power]) => ({ ...lightAround('ad200proii', 'octa-85', angle, 1.3, 2.1), power })) })
    expect(lit([-48, -2]).pattern?.detail).not.toMatch(/filled/)
    const filled = lit([-48, -2], [48, -2.3])
    expect(filled.ratio).toBeLessThan(0.5)
    expect(filled.pattern).toEqual({ name: 'Rembrandt', detail: expect.stringMatching(/triangle .* filled/) })
    // Both sides always match under a light straight in front, so there it says nothing about the shadows
    const central = lit([0, -2])
    expect(central.ratio).toBeLessThan(0.5)
    expect(central.pattern?.detail).not.toMatch(/filled/)
  })
  it('still meters the backdrop when a wide lens leaves the paper as a strip in the middle', () => {
    const wide = { ...s, camera: { ...s.camera, focal: 16, portrait: false } }
    expect(paper(wide)).toEqual([])
    expect(readSet(wide).background! / readSet(s).background!).toBeGreaterThan(0.7)
  })
  it('halving the power takes one stop off', () => {
    const at = (power: number) => readSet({ ...s, lights: [{ ...s.lights[0], power }] }).lights[0].lux
    expect(at(-3) / at(-2)).toBeCloseTo(0.5, 5)
  })
  it('says how far short full power falls', () => {
    const far = { ...s, lights: [lightAround('ad200proii', 'octa-85', 0, 5, 2.5)] }
    const p = powerFor(far, far.lights[0].id, 16)!
    expect(p.power).toBe(0)
    expect(p.short).toBeGreaterThan(1)
  })
  it('a flag in the way kills the light', () => {
    const lit = { ...s, lights: [lightAround('ad200proii', 'reflector', -90, 2, 1.6)] }
    const flag = panelAround('vflat-black', -90, 0.8)
    expect(readSet(lit).lights[0].lux).toBeGreaterThan(0)
    expect(readSet({ ...lit, panels: [flag] }).lights[0].lux).toBe(0)
  })
  it('a white board fills more than a black one, and a silver one aimed well fills most', () => {
    const lights = [lightAround('ad200proii', 'octa-85', -60, 1.2, 1.9)]
    const fill = (kind: string) => readSet({ ...s, lights, panels: [panelAround(kind, 60, 0.8, 1.5, { aim: 'light' })] }).panels[0].lux
    expect(fill('round-white')).toBeGreaterThan(fill('vflat-black') * 8)
    expect(fill('round-silver')).toBeGreaterThan(fill('round-white'))
  })
  it('knows the body is in the way', () => {
    expect(throughBody(s.subject, [0, 1.6, 2], [0, 1.6, -2])).toBe(true)
    expect(throughBody(s.subject, [0.5, 1.6, 2], [0.5, 1.6, -2])).toBe(false)
    expect(throughBody(s.subject, [0, 1, 2], [0.3, 1, -2])).toBe(true)
  })
  it('board crossing respects the board edges', () => {
    const c = { pos: [0, 1, 0] as [number, number, number], n: [0, 0, 1] as [number, number, number], right: [1, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number], hw: 0.5, hh: 0.5, round: false }
    expect(crosses(c, [0, 1, 1], [0, 1, -1])).toBe(true)
    expect(crosses(c, [0.6, 1, 1], [0.6, 1, -1])).toBe(false)
    expect(crosses(c, [0, 1, 1], [0, 1, 0.2])).toBe(false)
  })
})

describe('sun and gear together', () => {
  const sun = (yaw: number, altitude: number): Ambient => ({ sunDir: direction(yaw, altitude), sun: 400, sky: 60 })
  const outside = (lights: LightItem[], panels: PanelItem[] = []): SetScene => ({ ...buildRecipe('rembrandt'), where: 'outdoor', lights, panels })
  const octa = (away: number, angle = -45) => lightAround('ad200proii', 'octa-85', angle, away, 1.95, { tag: 'A' })

  it('counts the full sun when nothing is in the way', () => {
    expect(readSet(outside([]), sun(-45, 14)).sun).toBe(1)
    // The same box on the other side of the face changes nothing
    expect(readSet(outside([octa(1.2, 60)]), sun(-45, 14)).sun).toBe(1)
  })
  it('loses the sun behind a softbox that stands in front of it', () => {
    const open = readSet(outside([{ ...octa(1.2), height: 5 }]), sun(-45, 14))
    const shut = readSet(outside([octa(1.2)]), sun(-45, 14))
    expect(open.sun).toBe(1)
    expect(shut.sun).toBe(0)
    expect(shut.ambient).toBeLessThan(open.ambient * 0.35)
  })
  it('loses the sun behind a flag', () => {
    const at = headPoint(outside([]).subject)
    const d = direction(-45, 14)
    const flag: PanelItem = { ...panelAround('flag', 0, 1), x: at[0] + d[0], height: at[1] + d[1], z: at[2] + d[2], yaw: 135, pitch: -14, w: 0.9, h: 0.9 }
    expect(readSet(outside([], [flag]), sun(-45, 14)).sun).toBe(0)
  })
  it('counts the sun that the ground sends back, and not a sun hidden by their own head', () => {
    const lux = (yaw: number, ground: number) => readSet(outside([]), { ...sun(yaw, 28), ground }).ambient
    // Half of what a face sees is ground. Pale paving in full sun is worth more to it than the whole sky.
    expect(lux(180, 0)).toBeCloseTo(60 / 2, -1)
    expect(lux(180, 0.4) - lux(180, 0)).toBeGreaterThan(30)
    expect(lux(0, 0) - lux(180, 0)).toBeGreaterThan(300)
  })
  it('sees less sky past a board, and a brighter sky where it is brighter', () => {
    const grey: Ambient = { sunDir: [0, 1, 0], sun: 0, sky: 60 }
    const open = readSet(outside([]), grey).ambient
    const board: PanelItem = { ...panelAround('vflat-black', 30, 0.6) }
    expect(readSet(outside([], [board]), grey).ambient).toBeLessThan(open * 0.9)
    // All of it low in front of them, as after sunset
    expect(readSet(outside([]), { ...grey, glow: (d) => (d[2] > 0 ? 2 : 0) }).ambient).toBeGreaterThan(open * 1.5)
  })
  it('names the sun as the main light when it is the strongest', () => {
    const r = readSet(outside([]), sun(-48, 30))
    expect(r.key?.id).toBe('sun')
    expect(r.pattern?.name).toBe('Rembrandt')
    expect(readSet(outside([{ ...octa(1), power: 0 }]), { ...sun(100, 30), sun: 4 }).key?.id).not.toBe('sun')
  })
  it('leaves the pattern alone when the sun is behind them', () => {
    expect(readSet(outside([]), sun(170, 20)).key).toBeNull()
  })
})
