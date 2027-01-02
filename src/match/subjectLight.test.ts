import { describe, expect, it } from 'vitest'
import type { Found } from './face.ts'
import { readSubjectLight } from './subjectLight.ts'

function toSrgbByte(linear: number): number {
  const c = Math.max(0, Math.min(1, linear))
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}

function makeImage(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): ImageData {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y)
      const o = (y * w + x) * 4
      data[o] = r
      data[o + 1] = g
      data[o + 2] = b
      data[o + 3] = 255
    }
  }
  return { width: w, height: h, data, colorSpace: 'srgb' } as ImageData
}

describe('readSubjectLight', () => {
  it('returns null on blank frames and smooth horizontal/radial gradient backdrops (no subject)', () => {
    const blank = makeImage(320, 400, () => [120, 120, 120])
    expect(readSubjectLight(blank)).toBeNull()

    const darkBlank = makeImage(320, 400, () => [14, 14, 16])
    expect(readSubjectLight(darkBlank)).toBeNull()

    // Smooth horizontal studio gradient (`no_face_backdrop` style)
    const horizGrad = makeImage(320, 400, (x) => {
      const t = x / 319
      const v = toSrgbByte(0.03 * 2 ** (t * 4.2))
      return [v, v, v]
    })
    expect(readSubjectLight(horizGrad)).toBeNull()

    // Smooth radial vignette with no subject
    const radial = makeImage(320, 400, (x, y) => {
      const nx = (x - 160) / 160
      const ny = (y - 200) / 200
      const r2 = nx * nx + ny * ny
      const v = toSrgbByte(0.06 + 0.42 * Math.exp(-r2 * 1.4))
      return [v, v, v]
    })
    expect(readSubjectLight(radial)).toBeNull()
  })

  it('reads a backlit dark figure silhouette on a glowing amber/orange backdrop with rim and profile yaw', () => {
    const w = 320
    const h = 440
    // Full-body dark silhouette facing right (+70 yaw profile) against glowing orange/amber seamless + white Instagram frame
    const img = makeImage(w, h, (x, y) => {
      // 8% white screenshot border on top and bottom
      if (y < 28 || y >= h - 28) return [252, 252, 252]

      // Tiny carousel chevron & bottom-right corner icon that must be ignored
      if (Math.abs(x - 10) <= 2 && Math.abs(y - h / 2) <= 4) return [245, 245, 245]
      if (x >= w - 18 && y >= h - 44) return [240, 240, 240]

      // Glowing amber/orange backdrop
      let rgb: [number, number, number] = [245, 128, 16]

      // Head ellipse with nose/chin protruding to camera right (facing +70° right)
      const headCx = 160
      const headCy = 105
      const inSkull = ((x - headCx) / 24) ** 2 + ((y - headCy) / 30) ** 2 <= 1
      const inNoseChin = x >= headCx && x <= headCx + 36 && y >= headCy - 4 && y <= headCy + 24 && ((x - (headCx + 14)) / 22) ** 2 + ((y - (headCy + 10)) / 15) ** 2 <= 1
      const inNeck = Math.abs(x - (headCx - 3)) <= 11 && y >= 130 && y <= 156
      const inTorso = ((x - 156) / 38) ** 2 + ((y - 235) / 86) ** 2 <= 1
      const inLegs = Math.abs(x - 156) <= 24 && y >= 300 && y <= 400

      if (inSkull || inNoseChin || inNeck || inTorso || inLegs) {
        // Dark silhouette interior
        rgb = [14, 10, 8]
        // Glowing amber rim tracing the right-facing silhouette profile
        const rightRim =
          (inNoseChin && x >= headCx + 31) ||
          (inTorso && x >= 188 && y >= 170 && y <= 295)
        if (rightRim) rgb = [250, 145, 28]
      }
      return rgb
    })

    const res = readSubjectLight(img)
    expect(res).not.toBeNull()
    expect(res!.mode).toBe('silhouette')
    expect(res!.edges.backdrop.color).not.toBeNull()
    const bgHex = res!.edges.backdrop.color!
    const br = parseInt(bgHex.slice(1, 3), 16)
    const bg = parseInt(bgHex.slice(3, 5), 16)
    const bb = parseInt(bgHex.slice(5, 7), 16)
    expect(br).toBeGreaterThan(190)
    expect(bg).toBeGreaterThan(80)
    expect(bg).toBeLessThan(160)
    expect(bb).toBeLessThan(40)

    expect(res!.edges.gel?.id).toBe('amber')
    expect(res!.edges.rim.found).toBe(true)
    expect(res!.edges.rim.side).toBe(140)
    expect(res!.match.depth).toBeGreaterThanOrEqual(5)
    expect(res!.match.lights[0].side).toBe(140)
    expect(res!.framing.yaw).toBe(70)
    expect(res!.framing.box[2]).toBeGreaterThan(20)
    expect(res!.framing.box[3]).toBeGreaterThan(30)

    // Never claims 'sure' on body-only silhouette guesses
    expect(Object.values(res!.match.sure)).not.toContain('sure')
  })

  it('detects left-facing profile silhouettes (-70 yaw, -140 rim) and rejects flat evenly-lit shapes', () => {
    const w = 320
    const h = 440
    const leftProfile = makeImage(w, h, (x, y) => {
      let rgb: [number, number, number] = [235, 235, 235]
      const headCx = 160
      const headCy = 105
      const inSkull = ((x - headCx) / 24) ** 2 + ((y - headCy) / 30) ** 2 <= 1
      const inNoseChin =
        x <= headCx &&
        x >= headCx - 36 &&
        y >= headCy - 4 &&
        y <= headCy + 24 &&
        ((x - (headCx - 14)) / 22) ** 2 + ((y - (headCy + 10)) / 15) ** 2 <= 1
      const inNeck = Math.abs(x - (headCx + 3)) <= 11 && y >= 130 && y <= 156
      const inTorso = ((x - 164) / 38) ** 2 + ((y - 235) / 86) ** 2 <= 1
      if (inSkull || inNoseChin || inNeck || inTorso) {
        rgb = [14, 14, 16]
        // Mid-bright interior rim wrap along the left silhouette edge
        if (inTorso && x <= 134 && y >= 175 && y <= 290) rgb = [165, 165, 165]
      }
      return rgb
    })

    const res = readSubjectLight(leftProfile)
    expect(res).not.toBeNull()
    expect(res!.mode).toBe('silhouette')
    expect(res!.edges.gel).toBeNull()
    expect(res!.edges.rim.found).toBe(true)
    expect(res!.edges.rim.side).toBe(-140)
    expect(res!.framing.yaw).toBe(-70)

    // Flat evenly-lit mid-grey silhouette on dark backdrop (zero directional contrast) -> returns null
    const flatBlob = makeImage(240, 320, (x, y) => {
      const fx = (x - 120) / 55
      const fy = (y - 160) / 95
      return fx * fx + fy * fy <= 1 ? [130, 130, 130] : [20, 20, 22]
    })
    expect(readSubjectLight(flatBlob)).toBeNull()
  })

  it('reads directional top-left shading on a dark-backdrop figure with black shadows bottom-right', () => {
    const w = 300
    const h = 400
    const img = makeImage(w, h, (x, y) => {
      // Near-black studio backdrop
      const bg: [number, number, number] = [10, 10, 12]
      // Figure centered at (150, 220), cap/head + torso
      const fx = (x - 150) / 68
      const fy = (y - 220) / 130
      const f2 = fx * fx + fy * fy
      if (f2 > 1) return bg

      // Hard overhead-left light: bright highlight on top-left cap/shoulder, deep shadow bottom-right
      const nz = Math.sqrt(Math.max(0, 1 - f2))
      const ndl = Math.max(0, -0.62 * fx - 0.62 * fy + 0.48 * nz)
      const lit = Math.max(0.014, 0.48 * ndl ** 2.1)
      // Neutral white studio light on warm-grey/skin surface
      return [toSrgbByte(lit * 1.05), toSrgbByte(lit * 0.96), toSrgbByte(lit * 0.9)]
    })

    const res = readSubjectLight(img)
    expect(res).not.toBeNull()
    expect(res!.mode).toBe('shading')
    expect(res!.match.lights[0].side).toBeLessThan(-20)
    expect(res!.match.lights[0].rise).toBeGreaterThan(25)
    expect(res!.match.depth).toBeGreaterThanOrEqual(3)
    expect(res!.edges.backdrop.tone).toBe('dark')
    expect(res!.edges.gel).toBeNull()
    expect(Object.values(res!.match.sure)).not.toContain('sure')
  })

  it('reads an occluded close-up using faceHint lit from camera-left under warm orange light', () => {
    const w = 320
    const h = 400
    const faceHint: Found = {
      points: new Float32Array(0),
      yaw: 0,
      pitch: 0,
      box: [95, 110, 130, 165],
    }

    const img = makeImage(w, h, (x, y) => {
      const bg: [number, number, number] = [20, 16, 14]
      const cx = 160
      const cy = 192
      const fx = (x - cx) / 80
      const fy = (y - cy) / 105
      const f2 = fx * fx + fy * fy
      if (f2 > 1) return bg

      // Large dark sunglasses covering the eyes/upper cheeks
      const inGlasses = y >= 150 && y <= 190 && Math.abs(x - cx) <= 55
      if (inGlasses) return [12, 10, 10]

      // Camera-left warm orange/amber studio key
      const nz = Math.sqrt(Math.max(0, 1 - f2))
      const ndl = Math.max(0, -0.78 * fx - 0.15 * fy + 0.61 * nz)
      const shade = 0.04 + 0.96 * ndl ** 1.4
      return [
        toSrgbByte(0.72 * shade),
        toSrgbByte(0.24 * shade),
        toSrgbByte(0.018 * shade),
      ]
    })

    const res = readSubjectLight(img, faceHint)
    expect(res).not.toBeNull()
    expect(res!.mode).toBe('shading')
    expect(res!.match.lights[0].side).toBeLessThan(-15)
    expect(res!.edges.gel?.id).toBe('amber')
    expect(res!.framing.box).toEqual(faceHint.box)
    expect(Object.values(res!.match.sure)).not.toContain('sure')
  })
})
