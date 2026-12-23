import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEG, RAD } from '../engine/vec.ts'
import { type Spot, metreAt, toMercator } from './buildings.ts'
import { paintShade } from './shade.ts'
import { type Tree, along, standRound, through } from './trees.ts'

const LAT = 51.5
const HERE = toMercator(-0.16, LAT)
const M = metreAt(LAT)
/** One unit of the painting is a metre, and the spot is at 0, 0. */
const LOOK = { view: { x: HERE[0], y: HERE[1], scale: 1 / M }, w: 100, h: 100 }
const NOTHING = { buildings: [], woods: [], land: null, pin: HERE }

type Ellipse = [x: number, y: number, a: number, b: number, turn: number]
/** What gets painted for some trees: each ellipse, and how dark it is. */
function painted(trees: Tree[], sun: { azimuth: number; altitude: number }, bare = false) {
  vi.stubGlobal('Path2D', class {})
  const out: { shape: Ellipse; dark: number }[] = []
  const g = { globalAlpha: 1, beginPath() {}, fill() {}, fillRect() {}, ellipse(...shape: Ellipse) { out.push({ shape, dark: g.globalAlpha }) } }
  paintShade(g as unknown as CanvasRenderingContext2D, { ...NOTHING, trees }, sun, LAT, LOOK, bare, 0.5)
  return out
}
afterEach(() => vi.unstubAllGlobals())

describe('the shadow of a tree on the map', () => {
  const tree = (e: number, n: number, drops = true): Tree => ({ x: HERE[0] + e * M, y: HERE[1] - n * M, top: 11, base: 3, reach: 3, drops, guessed: true })

  it('covers exactly the ground from which the sums lose the sun behind it', () => {
    let covered = 0
    const wrong: string[] = []
    for (const sun of [{ azimuth: 150, altitude: 25 }, { azimuth: 238, altitude: 9 }, { azimuth: 61, altitude: 58 }]) {
      const t = tree(4, -6)
      const [x, y, a, b, turn] = painted([t], sun)[0].shape
      for (let e = -70; e <= 70; e += 1.7) {
        for (let n = -70; n <= 70; n += 1.7) {
          const [dx, dy] = [e - x, -n - y]
          const inside = Math.hypot((dx * Math.cos(turn) + dy * Math.sin(turn)) / a, (dy * Math.cos(turn) - dx * Math.sin(turn)) / b)
          if (Math.abs(inside - 1) < 0.02) continue
          const from: Spot = [HERE[0] + e * M, HERE[1] - n * M]
          const lost = through(along(standRound(from, LAT, [t], [], undefined, 0), sun.azimuth), sun.altitude, false) < 1
          if (lost !== inside < 1) wrong.push(`${e} m east, ${n} m north, sun ${sun.altitude}° up`)
          if (lost) covered++
        }
      }
    }
    expect(wrong).toEqual([])
    expect(covered).toBeGreaterThan(60)
  })
  it('is as dark as the tree is thick', () => {
    const sun = { azimuth: 180, altitude: 20 }
    expect(painted([tree(0, 0)], sun)[0].dark).toBeCloseTo(0.97)
    expect(painted([tree(0, 0)], sun, true)[0].dark).toBeCloseTo(0.55)
    expect(painted([tree(0, 0, false)], sun, true)[0].dark).toBeCloseTo(0.97)
  })
  it('is not there at night', () => expect(painted([tree(0, 0)], { azimuth: 300, altitude: -3 })).toEqual([]))
  it('falls away from the sun', () => {
    const [x, y] = painted([tree(0, 0)], { azimuth: 90, altitude: 45 })[0].shape
    expect(x).toBeCloseTo(-7 / Math.tan(45 * RAD))
    expect(y).toBeCloseTo(0)
    expect(Math.atan2(7, -x) * DEG).toBeCloseTo(45)
  })
})
