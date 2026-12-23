import { describe, expect, it } from 'vitest'
import { standNew } from '../engine/boards.ts'
import { buildEmitter, lightAt } from '../engine/emitter.ts'
import { bounceAt, bounces, panelCard, standing } from '../engine/meter.ts'
import { buildRecipe, lightAround, panelAround } from '../engine/presets.ts'
import { headPoint } from '../engine/scene.ts'
import { quickest } from '../quickest.ts'
import { contour, lightField } from './field.ts'

const base = buildRecipe('rembrandt')
const grid = { x0: -2, z0: -2, step: 0.25, nx: 17, nz: 17 }

describe('light map', () => {
  it.each(['octa-85', 'box-30x120', 'dish-55', 'fresnel', 'reflector', 'bare', 'shoot-105', 'snoot'])('matches the meter for %s', (mod) => {
    const l = lightAround('ad200proii', mod, -50, 1.6, 2, { grid: true })
    const e = buildEmitter(l, base, base.camera)
    const f = lightField([e], [], [{ ...base.subject, x: 50 }], 1.6, grid, 6)
    const pairs = [[8, 8], [12, 6], [6, 4], [10, 10], [7, 9], [9, 7]].map(([i, j]) => ({
      want: lightAt(e, [-2 + i * 0.25, 1.6, -2 + j * 0.25], 32).direct,
      got: f.lux[j * 17 + i],
    }))
    // Leave out the last sliver of a honeycomb's beam, where a degree is worth several stops
    const usable = pairs.filter((p) => p.want > Math.max(...pairs.map((q) => q.want)) / 16)
    expect(usable.length).toBeGreaterThan(1)
    for (const p of usable) expect(Math.abs(Math.log2(p.got / p.want))).toBeLessThan(0.25)
  })
  it('puts a shadow behind the person and behind a board', () => {
    const l = lightAround('ad200proii', 'fresnel', 0, 1.8, 1.61)
    const e = buildEmitter(l, base, base.camera)
    const fine = { x0: -1, z0: -1.5, step: 0.05, nx: 41, nz: 61 }
    const at = (f: { lux: Float32Array }, x: number, z: number) => f.lux[Math.round((z + 1.5) / 0.05) * 41 + Math.round((x + 1) / 0.05)]
    const open = lightField([e], [], [base.subject], headPoint(base.subject)[1], fine)
    expect(at(open, 0, -0.5)).toBe(0)
    expect(at(open, 0, 0.5)).toBeGreaterThan(0)
    // And behind each of two people
    const two = lightField([e], [], [base.subject, { ...base.subject, x: 0.5, z: 0.2 }], headPoint(base.subject)[1], fine)
    expect([at(two, 0, -0.5), at(two, 0.7, -0.45), at(two, 0.25, -0.5) > 0]).toEqual([0, 0, true])
    const flag = panelCard(panelAround('flag', 0, 1, 1.6))
    expect(at(lightField([e], [flag], [base.subject], 1.6, fine), 0, 0.5)).toBe(0)
  })
  it.each(['round-white', 'round-silver', 'round-gold', 'vflat-white'])('spreads what a %s throws back as the meter reads it', (kind) => {
    const lamps = base.lights.map((l) => buildEmitter(l, base, base.camera))
    const set = standing({ ...base, panels: [standNew(panelAround(kind, 70, 1), base, null, lamps)] }, null, lamps)
    const y = headPoint(base.subject)[1]
    const f = lightField([], set.walls.map((w) => w.card), [base.subject], y, { x0: -1.5, z0: -1.5, step: 0.05, nx: 61, nz: 61 }, 5, bounces(set))
    // Round the face and across from the board. Right up against it neither is exact.
    for (const [x, z] of [[0, 0.1], [0.1, 0.1], [0, 0.3], [-0.4, 0.3], [-1, 0.5]]) {
      const want = bounceAt(set, set.boards[0], [x, y, z], null)
      const got = f.lux[Math.round((z + 1.5) / 0.05) * 61 + Math.round((x + 1.5) / 0.05)]
      expect(want, `${x}, ${z}`).toBeGreaterThan(1)
      expect(Math.abs(Math.log2(got / want)), `${x}, ${z}`).toBeLessThan(0.4)
    }
  })
  it('leaves out what a reflector throws at the far side of a second person', () => {
    const lamps = base.lights.map((l) => buildEmitter(l, base, base.camera))
    const set = standing({ ...base, panels: [standNew(panelAround('round-white', 70, 1), base, null, lamps)] }, null, lamps)
    const { x, z } = set.boards[0]
    const y = headPoint(base.subject)[1]
    const by = (who: (typeof base.subject)[]) => lightField([], set.walls.map((w) => w.card), who, y, { x0: -1.5, z0: -1.5, step: 0.05, nx: 61, nz: 61 }, 5, bounces(set)).lux
    // Halfway from the board to the first person, and just past them on the same line
    const spot = Math.round((-0.3 * z + 1.5) / 0.05) * 61 + Math.round((-0.3 * x + 1.5) / 0.05)
    expect(by([{ ...base.subject, x: 50 }, { ...base.subject, x: x / 2, z: z / 2 }])[spot] / by([{ ...base.subject, x: 50 }])[spot]).toBeLessThan(0.75)
  })
  it('draws the contour where the level is', () => {
    const l = lightAround('ad200proii', 'bare', 0, 0, 1.6)
    const e = buildEmitter(l, base, base.camera)
    const f = lightField([e], [], [{ ...base.subject, x: 50 }], 1.6, { x0: -2, z0: -2, step: 0.05, nx: 81, nz: 81 })
    const lines = contour(f, e.i0) // one metre from the bulb
    const r = lines.flat().map(([x, z]) => Math.hypot(x, z))
    expect(r.length).toBeGreaterThan(50)
    expect(Math.min(...r)).toBeGreaterThan(0.97)
    expect(Math.max(...r)).toBeLessThan(1.03)
  })
  it('is quick enough to follow a drag', () => {
    const es = base.lights.map((x) => buildEmitter(x, base, base.camera))
    const draw = () => { lightField(es, [], [base.subject], 1.6, { x0: -3, z0: -3, step: 0.04, nx: 150, nz: 170 }) }
    expect(quickest(draw, 120)).toBeLessThan(120)
  })
})
