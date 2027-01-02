import { describe, expect, it } from 'vitest'
import { RAD } from '../engine/vec.ts'
import { SKIN } from '../render/assemble.ts'
import { readEyes } from './eyes.ts'
import { type ManualTaps, foundFromTaps } from './manual.ts'
import { SPOTS, measure } from './measure.ts'

const W = 280
const H = 360

function toSrgbByte(linear: number): number {
  const c = Math.max(0, Math.min(1, linear))
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}

/** Projects canonical Catchlight head landmarks for a given (yaw, pitch, roll) into synthetic taps. */
function syntheticTaps(opts: {
  cx?: number
  cy?: number
  scale?: number
  yaw?: number
  pitch?: number
  roll?: number
} = {}): ManualTaps {
  const cx = opts.cx ?? W / 2
  const cy = opts.cy ?? H * 0.42
  const scale = opts.scale ?? 900
  const yaw = (opts.yaw ?? 0) * RAD
  const pitch = (opts.pitch ?? 0) * RAD
  const roll = (opts.roll ?? 0) * RAD
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const cyaw = Math.cos(yaw)
  const syaw = Math.sin(yaw)
  const cr = Math.cos(roll)
  const sr = Math.sin(roll)
  const eyeZ = 0.0795

  const proj = (at: [number, number, number]): [number, number] => {
    const dx = at[0]
    const dy = at[1]
    const dz = at[2] - eyeZ
    const y1 = dy * cp + dz * sp
    const z1 = -dy * sp + dz * cp
    const x2 = dx * cyaw + z1 * syaw
    const u = x2 * scale
    const v = -y1 * scale
    return [cx + u * cr - v * sr, cy + u * sr + v * cr]
  }

  return {
    leftEye: proj([-0.032, 0, eyeZ]),
    rightEye: proj([0.032, 0, eyeZ]),
    noseTip: proj([0, -0.03434, 0.11504]),
    chin: proj([0, -0.1155, 0.0779]),
  }
}

describe('foundFromTaps', () => {
  it('produces near-zero yaw/pitch on frontal taps and >= 100 usable spots in measure()', () => {
    const taps = syntheticTaps({ yaw: 0, pitch: 0 })
    const found = foundFromTaps(taps, W, H)
    expect(found).not.toBeNull()
    const f = found!

    expect(Math.abs(f.yaw)).toBeLessThan(0.5)
    expect(Math.abs(f.pitch)).toBeLessThan(0.5)
    expect(f.points.length).toBe(478 * 3)

    // Key contour anchors populated
    for (const id of [10, 152, 4, 468, 473]) {
      expect(Number.isFinite(f.points[id * 3])).toBe(true)
      expect(Number.isFinite(f.points[id * 3 + 1])).toBe(true)
    }
    expect(f.points[468 * 3]).toBeCloseTo(taps.leftEye[0], 3)
    expect(f.points[473 * 3]).toBeCloseTo(taps.rightEye[0], 3)
    expect(f.points[152 * 3 + 1]).toBeCloseTo(taps.chin[1], 3)

    // Tight box encloses all populated spots and anchors
    const [bx, by, bw, bh] = f.box
    expect(bw).toBeGreaterThan(80)
    expect(bh).toBeGreaterThan(120)
    expect(bx).toBeGreaterThan(0)
    expect(by).toBeGreaterThan(0)

    // Paint a realistically lit synthetic face and run measure()
    const data = new Uint8ClampedArray(W * H * 4)
    const skin = SKIN[3].rgb
    for (let i = 0; i < W * H; i++) {
      data[i * 4] = 30
      data[i * 4 + 1] = 30
      data[i * 4 + 2] = 32
      data[i * 4 + 3] = 255
    }
    const r = 5
    for (const s of SPOTS) {
      const cx = Math.round(f.points[s.point * 3])
      const cy = Math.round(f.points[s.point * 3 + 1])
      const shade = 0.25 + 0.75 * Math.max(0, 0.55 * s.n[0] + 0.35 * s.n[1] + 0.75 * s.n[2])
      const R = toSrgbByte(skin[0] * shade)
      const G = toSrgbByte(skin[1] * shade)
      const B = toSrgbByte(skin[2] * shade)
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = cx + dx
          const y = cy + dy
          if (x < 0 || y < 0 || x >= W || y >= H) continue
          const o = (y * W + x) * 4
          data[o] = R
          data[o + 1] = G
          data[o + 2] = B
        }
      }
    }
    const img = { width: W, height: H, data, colorSpace: 'srgb' } as ImageData
    const falls = measure(img, f)
    const usable = Array.from(falls.use).filter((u) => u === 1).length
    expect(usable).toBeGreaterThanOrEqual(100)

    // Manual taps leave iris perimeter unset so readEyes safely returns null
    expect(readEyes(img, f, { side: 40, rise: 20 })).toBeNull()
  })

  it('produces an identical Found when leftEye and rightEye tap order is swapped', () => {
    const aTaps = syntheticTaps({ yaw: 18, pitch: -6, roll: 7 })
    const bTaps: ManualTaps = {
      leftEye: aTaps.rightEye,
      rightEye: aTaps.leftEye,
      noseTip: aTaps.noseTip,
      chin: aTaps.chin,
    }

    const a = foundFromTaps(aTaps, W, H)!
    const b = foundFromTaps(bTaps, W, H)!
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(b.yaw).toBe(a.yaw)
    expect(b.pitch).toBe(a.pitch)
    expect(b.box).toEqual(a.box)
    for (let i = 0; i < a.points.length; i++) {
      if (Number.isNaN(a.points[i])) expect(Number.isNaN(b.points[i])).toBe(true)
      else expect(b.points[i]).toBe(a.points[i])
    }
  })

  it('recovers expected yaw and pitch sign and magnitude for turned and tilted heads', () => {
    const rightTurn = foundFromTaps(syntheticTaps({ yaw: 25, pitch: 0 }), W, H)!
    expect(rightTurn.yaw).toBeGreaterThan(20)
    expect(rightTurn.yaw).toBeLessThan(30)
    expect(Math.abs(rightTurn.pitch)).toBeLessThan(1.5)

    const leftTurn = foundFromTaps(syntheticTaps({ yaw: -25, pitch: 0 }), W, H)!
    expect(leftTurn.yaw).toBeLessThan(-20)
    expect(leftTurn.yaw).toBeGreaterThan(-30)
    expect(Math.abs(leftTurn.pitch)).toBeLessThan(1.5)

    const tiltUp = foundFromTaps(syntheticTaps({ yaw: 0, pitch: 14 }), W, H)!
    expect(tiltUp.pitch).toBeGreaterThan(11)
    expect(tiltUp.pitch).toBeLessThan(17)

    const tiltDown = foundFromTaps(syntheticTaps({ yaw: 0, pitch: -14 }), W, H)!
    expect(tiltDown.pitch).toBeLessThan(-11)
    expect(tiltDown.pitch).toBeGreaterThan(-17)

    // Head roll should not corrupt yaw or pitch recovery
    const rolled = foundFromTaps(syntheticTaps({ yaw: -20, pitch: 10, roll: 18 }), W, H)!
    expect(rolled.yaw).toBeCloseTo(-20, 1)
    expect(rolled.pitch).toBeCloseTo(10, 1)
  })

  it('returns null for degenerate, inverted, NaN, or out-of-bounds taps', () => {
    const ok = syntheticTaps()
    // Eyes too close (< 6 px apart)
    expect(foundFromTaps({ ...ok, leftEye: [140, 150], rightEye: [144, 150] }, W, H)).toBeNull()
    // Nose above eyes
    expect(foundFromTaps({ ...ok, noseTip: [140, 100] }, W, H)).toBeNull()
    // Chin above eyes
    expect(foundFromTaps({ ...ok, chin: [140, 120] }, W, H)).toBeNull()
    // Nose below chin
    expect(foundFromTaps({ ...ok, noseTip: [140, 280] }, W, H)).toBeNull()
    // NaN coordinate
    expect(foundFromTaps({ ...ok, noseTip: [Number.NaN, 180] }, W, H)).toBeNull()
    // Out of image bounds
    expect(foundFromTaps({ ...ok, chin: [140, H + 10] }, W, H)).toBeNull()
    expect(foundFromTaps({ ...ok, leftEye: [-5, 150] }, W, H)).toBeNull()
    // Invalid image dimensions
    expect(foundFromTaps(ok, 0, H)).toBeNull()
  })

  it('measures 3/4 heads (42°) cleanly and populates edges via readFace even when tooTurned (>70°)', async () => {
    const { readFace } = await import('./read.ts')
    // Head turned 42° measures cleanly within the 70° 3/4 portrait limit
    const threeQuarter = foundFromTaps(syntheticTaps({ yaw: 42, pitch: 0 }), W, H)!
    expect(threeQuarter.yaw).toBeGreaterThan(35)
    expect(threeQuarter.yaw).toBeLessThan(70)

    const data = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < W * H; i++) {
      data[i * 4] = 22
      data[i * 4 + 1] = 22
      data[i * 4 + 2] = 24
      data[i * 4 + 3] = 255
    }
    const [bx, by, bw, bh] = threeQuarter.box
    for (let y = Math.max(0, Math.floor(by)); y < Math.min(H, Math.ceil(by + bh)); y++) {
      for (let x = Math.max(0, Math.floor(bx)); x < Math.min(W, Math.ceil(bx + bw)); x++) {
        const o = (y * W + x) * 4
        data[o] = 160
        data[o + 1] = 125
        data[o + 2] = 100
      }
    }
    const img = { width: W, height: H, data, colorSpace: 'srgb' } as ImageData

    const falls34 = measure(img, threeQuarter)
    const usable34 = falls34.use.reduce((acc, u) => acc + (u > 0 ? 1 : 0), 0)
    expect(usable34).toBeGreaterThanOrEqual(40)

    // Past 70° -> tooTurned: true, match: null, edges still populated
    const extreme = { ...threeQuarter, yaw: 75 }
    const res = await readFace(img, extreme)
    expect(res.tooTurned).toBe(true)
    expect(res.match).toBeNull()
    expect(res.face).toBe(extreme)
    expect(res.edges.backdrop.tone).toBe('dark')
    expect(res.edges.backdrop.sure).toBe('sure')
  })
})
