import { beforeAll, describe, expect, it, vi } from 'vitest'
import { blockedBetween } from '../render/bvh.ts'
import { type FigureData, loadFigure, poseFigure } from '../render/figure.ts'
import { type Blocks, bodyOf, faceOf } from './body.ts'
import { buildEmitter, faceWeight, samplePoint, spreadAt } from './emitter.ts'
import { readSet } from './meter.ts'
import { buildRecipe, lightAround } from './presets.ts'
import { type SetScene, type Subject, cameraPos } from './scene.ts'
import { RAD, type Vec3, add, cross, dot, len, norm, scale, sub } from './vec.ts'

const them: Subject = { x: 0, z: 0, yaw: 0, headYaw: 0, headPitch: 0, tall: 1.75, skin: 3, hair: 'short', hairColor: '#222222', top: '#444444' }

/** These ask thousands of questions of a figure with many triangles. A busy machine gets this many milliseconds. */
const SLOW = 60000

let data: FigureData
beforeAll(async () => {
  const { readFileSync } = await vi.importActual<{ readFileSync: (at: URL) => Uint8Array<ArrayBuffer> }>('node:fs')
  const file = readFileSync(new URL('../render/figure.bin', import.meta.url))
  vi.stubGlobal('fetch', async () => new Response(file))
  data = await loadFigure()
  vi.unstubAllGlobals()
})

/** The same question, asked of every triangle in the figure the photo draws. */
function figureOf(s: Subject): Blocks {
  const { soup, bvh } = poseFigure(data, s.hair, s.headYaw, s.headPitch)
  const [c, n, k] = [Math.cos(s.yaw * RAD), Math.sin(s.yaw * RAD), s.tall / 1.75]
  const near = (p: Vec3): Vec3 => {
    const [x, z] = [(p[0] - s.x) / k, (p[2] - s.z) / k]
    return [c * x - n * z, p[1] / k, n * x + c * z]
  }
  return (a, b) => {
    const from = near(a)
    const d = sub(near(b), from)
    return blockedBetween(bvh, soup.pos, soup.idx, from, scale(d, 1 / len(d)), len(d))
  }
}

/** Lines past them from all sides, between two heights and up to `wide` metres off centre: how often the figure is in the way, the stand-in is, and the two agree. */
function compare(s: Subject, low: number, high: number, wide: number) {
  const [real, simple] = [figureOf(s), bodyOf(s)]
  let seed = 11
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const n = 2500
  const tally = { figure: 0, standIn: 0, agree: 0 }
  for (let i = 0; i < n; i++) {
    const round = r() * 2 * Math.PI
    const [ux, uz] = [Math.cos(round), Math.sin(round)]
    const aside = (r() * 2 - 1) * wide
    const y = low + r() * (high - low)
    const lean = (r() - 0.5) * 1.5
    const at = (d: number): Vec3 => [s.x + ux * d - uz * aside, y + lean * d, s.z + uz * d + ux * aside]
    const [a, b] = [real(at(-1), at(1)), simple(at(-1), at(1))]
    tally.figure += +a / n
    tally.standIn += +b / n
    tally.agree += +(a === b) / n
  }
  return tally
}

describe('the stand-in for a person', () => {
  it.each<[string, Partial<Subject>]>([
    ['facing the lens', {}],
    ['turned, with long hair', { x: 0.6, z: -0.3, yaw: 70, headYaw: -50, headPitch: 15, tall: 1.6, hair: 'long' }],
    ['tall and bald, looking up', { x: -1, yaw: -140, headYaw: 40, headPitch: -20, tall: 1.95, hair: 'none' }],
  ])('blocks the same light as the figure, %s', (_, more) => {
    const s = { ...them, ...more }
    const all = compare(s, 0, s.tall * 1.1, 0.45)
    const head = compare(s, s.tall * 0.88, s.tall * 1.04, 0.16)
    expect(all.figure).toBeGreaterThan(0.25)
    expect(head.figure).toBeGreaterThan(0.25)
    expect(all.agree).toBeGreaterThan(0.96)
    expect(head.agree).toBeGreaterThan(0.94)
    expect(Math.abs(all.standIn - all.figure)).toBeLessThan(0.015)
    expect(Math.abs(head.standIn - head.figure)).toBeLessThan(0.02)
  }, SLOW)
})

describe('the face the meter reads', () => {
  it('sits on the skin of the figure, however the head is turned', () => {
    for (const more of [{}, { yaw: 60, headYaw: -40, headPitch: 15, tall: 1.6 }, { x: 1, z: -2, yaw: -120, headYaw: 30, headPitch: -15, tall: 1.9 }]) {
      const s: Subject = { ...them, ...more, hair: 'none' }
      const real = figureOf(s)
      // Within 17 mm, which is how deep the eye sockets are. Only the nose stands further out
      const near = faceOf(s).filter(({ at, n }) => real(add(at, scale(n, 0.017)), add(at, scale(n, -0.017))))
      expect(near.length).toBeGreaterThan(faceOf(s).length * 0.9)
    }
  })

  /** Share of the light that gets past the second person to the first one's face, added up over the skin that the lens sees. */
  function shareOnFigure(s: SetScene, other: Subject) {
    const who = s.subject
    const { soup, head } = poseFigure(data, who.hair, who.headYaw, who.headPitch)
    const [c, n, k] = [Math.cos(who.yaw * RAD), Math.sin(who.yaw * RAD), who.tall / 1.75]
    const out = (v: Vec3): Vec3 => [c * v[0] + n * v[2], v[1], c * v[2] - n * v[0]]
    const corner = (from: Float32Array, i: number): Vec3 => [from[i * 3], from[i * 3 + 1], from[i * 3 + 2]]
    const [own, inWay] = [figureOf(who), figureOf(other)]
    const e = buildEmitter(s.lights[0], s, s.camera)
    let all = 0
    let got = 0
    for (let t = 0; t < soup.mat.length; t += 61) {
      if (soup.mat[t] !== 0) continue
      const ids = [0, 1, 2].map((v) => soup.idx[t * 3 + v])
      const [p0, p1, p2] = ids.map((i) => corner(soup.pos, i))
      const mid = scale(add(add(p0, p1), p2), 1 / 3)
      const at = sub(mid, head.o)
      const [x, y, z] = [dot(at, head.r), dot(at, head.u), dot(at, head.f)]
      if (Math.abs(x) > 0.065 || y < -0.095 || y > 0.05 || z < 0.02) continue
      const way = norm(out(ids.map((i) => corner(soup.nrm, i)).reduce(add)))
      const p = add(add([who.x, 0, who.z], scale(out(mid), k)), scale(way, 0.002))
      const seen = dot(way, norm(sub(cameraPos(s.camera), p))) * len(cross(sub(p1, p0), sub(p2, p0)))
      if (seen <= 0) continue
      for (let i = 0; i < 12; i++) {
        const [sx, sy] = samplePoint(e.shape, (0.5 + (t + i) * 0.7548776662) % 1, (0.5 + (t + i) * 0.569840291) % 1)
        const from = add(add(e.pos, scale(e.right, sx * e.hw)), scale(e.up, sy * e.hh))
        const d = sub(from, p)
        const dir = scale(d, 1 / len(d))
        const lit = (seen * dot(way, dir) * spreadAt(e, scale(dir, -1)) * faceWeight(e, sx, sy)) / dot(d, d)
        if (lit <= 0 || own(p, from)) continue
        all += lit
        if (!inWay(p, from)) got += lit
      }
    }
    return got / all
  }

  it.each<[string, string, number, number, Partial<Subject>]>([
    ['a softbox', 'octa-85', -60, 1.6, {}],
    ['a big softbox, higher up', 'octa-120', 35, 2, { hair: 'long', tall: 1.85 }],
    ['a bare speedlite', 'fresnel', 50, 1.7, { hair: 'none' }],
  ])('goes dark as the figure does when someone steps into %s', (_, modifier, angle, height, more) => {
    const base = buildRecipe('hard')
    const s = { ...base, lights: [lightAround('ad200proii', modifier, angle, 2, height)] }
    const [ax, az] = [Math.sin(angle * RAD), Math.cos(angle * RAD)]
    const shares: number[] = []
    for (const across of [-0.3, -0.1, 0, 0.05, 0.12, 0.3]) {
      const second = { ...s.subject, ...more, x: ax * 0.6 + az * across, z: az * 0.6 - ax * across, yaw: 90 }
      const { clear } = readSet({ ...s, second }).lights[0]
      expect(Math.abs(clear - shareOnFigure(s, second))).toBeLessThan(0.09)
      shares.push(clear)
    }
    // From out of the way, through the middle of the shadow, and out of the other side
    expect(shares[0]).toBeGreaterThan(0.9)
    expect(Math.min(...shares)).toBeLessThan(0.5)
    expect(shares[5]).toBeGreaterThan(0.9)
  }, SLOW)
})
