import { describe, expect, it } from 'vitest'
import { SKIN } from '../render/assemble.ts'
import type { Found } from './face.ts'
import { detectContentRect, readEdges } from './edges.ts'
import { SPOTS } from './measure.ts'

const W = 280
const H = 360

function toSrgbByte(linear: number): number {
  const c = Math.max(0, Math.min(1, linear))
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(s * 255)
}

function makePortraitFace(opts: { cx?: number; cy?: number; scale?: number; yaw?: number; pitch?: number } = {}): Found {
  const cx = opts.cx ?? W / 2
  const cy = opts.cy ?? H * 0.45
  const scale = opts.scale ?? 700
  const points = new Float32Array(478 * 3)
  points.fill(Number.NaN)

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const s of SPOTS) {
    const px = cx + s.at[0] * scale
    const py = cy - s.at[1] * scale
    points[s.point * 3] = px
    points[s.point * 3 + 1] = py
    points[s.point * 3 + 2] = -s.at[2] * scale
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }
  // Chin anchor (landmark 152) matching Catchlight head dimensions
  const chinY = cy + 0.1155 * scale
  points[152 * 3] = cx
  points[152 * 3 + 1] = chinY
  points[152 * 3 + 2] = -0.0779 * scale
  if (chinY > maxY) maxY = chinY

  return {
    points,
    yaw: opts.yaw ?? 0,
    pitch: opts.pitch ?? 0,
    box: [minX, minY, maxX - minX, maxY - minY],
  }
}

interface PaintOpts {
  bg: [number, number, number] | ((x: number, y: number) => [number, number, number])
  /** Main key direction on the synthetic head sphere (-1 left .. +1 right). */
  keyX?: number
  /** Shadow fill level relative to lit skin. */
  fill?: number
  /** Peak lit skin RGB in linear light. */
  skin?: [number, number, number]
  /** Optional hair/head edge rim stripe on left (-1) or right (+1) side. */
  rim?: {
    side: -1 | 1
    band: 'cheek' | 'crown' | 'full'
    /** Linear brightness of the rim stripe. */
    lin: number
    /** Radial center in half-widths (default 1.04). */
    rCenter?: number
    /** Radial half-thickness in half-widths (default 0.08). */
    rHalf?: number
  }
}

/** Renders a clean synthetic portrait (head/hair silhouette + Lambertian face + optional rim) into ImageData. */
function paintPortrait(face: Found, opts: PaintOpts, w = W, h = H): ImageData {
  const data = new Uint8ClampedArray(w * h * 4)
  const [bx, by, bw, bh] = face.box
  const cx = bx + bw / 2
  const cy = by + bh / 2
  const hw = bw / 2
  const hh = bh / 2
  const keyX = opts.keyX ?? -0.65
  const keyZ = Math.sqrt(Math.max(0.05, 1 - keyX * keyX))
  const fill = opts.fill ?? 0.14
  const skin = opts.skin ?? [0.28, 0.19, 0.14]
  const hairRgb: [number, number, number] = [0.03, 0.025, 0.02]

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rgb = typeof opts.bg === 'function' ? opts.bg(x, y) : opts.bg

      // Head + hair ellipse extending slightly above forehead and slightly wider than face box
      const hx = (x - cx) / (hw * 1.18)
      const hy = (y - (by + 0.35 * bh)) / (bh * 0.72)
      const inHead = hx * hx + hy * hy <= 1

      // Face ellipse inside head
      const fx = (x - cx) / hw
      const fy = (y - cy) / hh
      const f2 = fx * fx + fy * fy
      const inFace = f2 <= 1

      if (inFace) {
        const nz = Math.sqrt(Math.max(0, 1 - f2))
        const ndl = Math.max(0, fx * keyX + nz * keyZ)
        const shade = fill + (1 - fill) * ndl
        rgb = [toSrgbByte(skin[0] * shade), toSrgbByte(skin[1] * shade), toSrgbByte(skin[2] * shade)]
      } else if (inHead) {
        const nz = Math.sqrt(Math.max(0, 1 - hx * hx - hy * hy))
        const ndl = Math.max(0, hx * keyX + nz * keyZ)
        const shade = 0.25 + 0.75 * ndl
        rgb = [toSrgbByte(hairRgb[0] * shade), toSrgbByte(hairRgb[1] * shade), toSrgbByte(hairRgb[2] * shade)]
      }

      // Optional narrow rim stripe along head/cheek silhouette
      if (opts.rim) {
        const r = ((x - cx) * opts.rim.side) / hw
        const rC = opts.rim.rCenter ?? 1.04
        const rH = opts.rim.rHalf ?? 0.08
        const yMin =
          opts.rim.band === 'crown'
            ? by - 0.32 * bh
            : opts.rim.band === 'cheek'
              ? by + 0.2 * bh
              : by - 0.28 * bh
        const yMax =
          opts.rim.band === 'crown'
            ? by + 0.1 * bh
            : opts.rim.band === 'cheek'
              ? by + 0.85 * bh
              : by + 0.82 * bh
        if (y >= yMin && y <= yMax && Math.abs(r - rC) <= rH) {
          const b = toSrgbByte(opts.rim.lin)
          rgb = [b, b, b]
        }
      }

      const o = (y * w + x) * 4
      data[o] = rgb[0]
      data[o + 1] = rgb[1]
      data[o + 2] = rgb[2]
      data[o + 3] = 255
    }
  }

  return { width: w, height: h, data, colorSpace: 'srgb' } as ImageData
}

describe('readEdges — backdrop', () => {
  it('classifies dark, mid, and light uniform backdrops with expected stops and matte hex colour', () => {
    const face = makePortraitFace()

    const darkImg = paintPortrait(face, { bg: [22, 22, 24] })
    const dark = readEdges(darkImg, face, -45)
    expect(dark.backdrop.tone).toBe('dark')
    expect(dark.backdrop.sure).toBe('sure')
    expect(dark.backdrop.stopsFromFace).not.toBeNull()
    expect(dark.backdrop.stopsFromFace!).toBeLessThanOrEqual(-1.5)
    expect(dark.backdrop.color).toMatch(/^#[0-9a-f]{6}$/)
    expect(parseInt(dark.backdrop.color!.slice(1, 3), 16)).toBeLessThanOrEqual(36)

    const midImg = paintPortrait(face, { bg: [115, 115, 115] })
    const mid = readEdges(midImg, face, -45)
    expect(mid.backdrop.tone).toBe('mid')
    expect(mid.backdrop.sure).toBe('sure')
    expect(mid.backdrop.color).toBe('#737373')

    const lightImg = paintPortrait(face, { bg: [242, 242, 240] })
    const light = readEdges(lightImg, face, -45)
    expect(light.backdrop.tone).toBe('light')
    expect(light.backdrop.sure).toBe('sure')
    expect(light.backdrop.stopsFromFace!).toBeGreaterThanOrEqual(0.4)
    expect(light.backdrop.color).toBe('#e4e4e2')
  })

  it('keeps a gentle tint on clearly coloured backdrops while clamping within #141415..#e4e4e2', () => {
    const face = makePortraitFace()
    const warmImg = paintPortrait(face, { bg: [185, 145, 110] })
    const warm = readEdges(warmImg, face, -40)
    expect(warm.backdrop.sure).toBe('sure')
    expect(warm.backdrop.color).not.toBeNull()
    const r = parseInt(warm.backdrop.color!.slice(1, 3), 16)
    const g = parseInt(warm.backdrop.color!.slice(3, 5), 16)
    const b = parseInt(warm.backdrop.color!.slice(5, 7), 16)
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
    expect(r).toBeLessThanOrEqual(0xe4)
    expect(b).toBeGreaterThanOrEqual(0x14)

    const pitchBlack = paintPortrait(face, { bg: [0, 0, 0] })
    expect(readEdges(pitchBlack, face, -40).backdrop.color).toBe('#141415')
  })

  it('returns can’t tell with null color on tightly cropped photos (< 16 background samples)', () => {
    const face = makePortraitFace({ cx: 120, cy: 130, scale: 1700 })
    const img = paintPortrait(face, { bg: [30, 30, 30] }, 240, 260)
    const res = readEdges(img, face, -45)
    expect(res.backdrop).toEqual({
      tone: 'mid',
      color: null,
      stopsFromFace: null,
      sure: 'can’t tell',
    })
  })

  it('lowers backdrop confidence on busy high-contrast backgrounds', () => {
    const face = makePortraitFace()
    // Checkerboard of very dark and very bright regions (> 3 stops IQR)
    const busyImg = paintPortrait(face, {
      bg: (x, y) => (((Math.floor(x / 20) + Math.floor(y / 20)) & 1) === 0 ? [18, 18, 18] : [225, 225, 225]),
    })
    const busy = readEdges(busyImg, face, -45)
    expect(busy.backdrop.sure).toBe('can’t tell')
    expect(busy.backdrop.color).toBeNull()

    // Side-lit backdrop falloff (~1.3 stops IQR across background zones) -> fairly sure with hex color
    const gradImg = paintPortrait(face, {
      bg: (x) => {
        const t = x / W
        const lin = 0.05 * 2 ** (t * 2.2)
        const b = toSrgbByte(lin)
        return [b, b, b]
      },
    })
    const grad = readEdges(gradImg, face, -45)
    expect(grad.backdrop.sure).toBe('fairly sure')
    expect(grad.backdrop.color).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('readEdges — rim light', () => {
  it('detects a clear right-side cheek rim (+140, rise 20) and left-side crown rim (-140, rise 30) on a dark backdrop', () => {
    const face = makePortraitFace()

    const rightCheek = paintPortrait(face, {
      bg: [22, 22, 24],
      keyX: -0.7,
      fill: 0.1,
      rim: { side: 1, band: 'cheek', lin: 0.45 },
    })
    const r = readEdges(rightCheek, face, -45)
    expect(r.rim.found).toBe(true)
    expect(r.rim.side).toBe(140)
    expect(r.rim.rise).toBe(20)
    expect(r.rim.strength).toBeGreaterThan(0.4)
    expect(['sure', 'fairly sure']).toContain(r.rim.sure)

    const leftCrown = paintPortrait(face, {
      bg: [24, 24, 26],
      keyX: 0.7,
      fill: 0.1,
      rim: { side: -1, band: 'crown', lin: 0.45 },
    })
    const l = readEdges(leftCrown, face, 45)
    expect(l.rim.found).toBe(true)
    expect(l.rim.side).toBe(-140)
    expect(l.rim.rise).toBe(30)
    expect(l.rim.strength).toBeGreaterThan(0.4)
    expect(['sure', 'fairly sure']).toContain(l.rim.sure)
  })

  it('produces no false rim on key-only portraits, including hard side/split light wrapping onto the lit side', () => {
    const face = makePortraitFace()

    // 45° key light only
    const key45 = paintPortrait(face, { bg: [24, 24, 26], keyX: -0.7, fill: 0.12 })
    expect(readEdges(key45, face, -45).rim.found).toBe(false)
    expect(readEdges(key45, face).rim.found).toBe(false)

    // 85° split key light wrapping all the way to the right silhouette
    const splitRight = paintPortrait(face, { bg: [20, 20, 22], keyX: 0.99, fill: 0.05 })
    expect(readEdges(splitRight, face, 85).rim.found).toBe(false)
    expect(readEdges(splitRight, face).rim.found).toBe(false)

    // Even a bright edge streak on the same side as a 75° key light is suppressed as key wrap
    const wrapStreak = paintPortrait(face, {
      bg: [20, 20, 22],
      keyX: 0.96,
      fill: 0.06,
      rim: { side: 1, band: 'cheek', lin: 0.55 },
    })
    expect(readEdges(wrapStreak, face, 75).rim.found).toBe(false)
  })

  it('reports can’t tell for rim light against a bright/light backdrop', () => {
    const face = makePortraitFace()
    const brightBg = paintPortrait(face, {
      bg: [235, 235, 235],
      keyX: -0.65,
      fill: 0.12,
      rim: { side: 1, band: 'full', lin: 0.95 },
    })
    const res = readEdges(brightBg, face, -45)
    expect(res.backdrop.tone).toBe('light')
    expect(res.rim).toEqual({
      found: false,
      side: null,
      rise: null,
      strength: 0,
      sure: 'can’t tell',
    })
  })
})

function addBorder(
  img: ImageData,
  border: { top: number; bottom: number; left: number; right: number },
  color: [number, number, number],
): ImageData {
  const { width: w, height: h } = img
  const out = new Uint8ClampedArray(img.data)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < border.top || y >= h - border.bottom || x < border.left || x >= w - border.right) {
        const o = (y * w + x) * 4
        out[o] = color[0]
        out[o + 1] = color[1]
        out[o + 2] = color[2]
        out[o + 3] = 255
      }
    }
  }
  return { width: w, height: h, data: out, colorSpace: 'srgb' } as ImageData
}

describe('detectContentRect & border-aware vivid backdrops', () => {
  it('strips white screenshot frames and solid red magazine borders before reading backdrop', () => {
    const face = makePortraitFace()
    const darkStudio = paintPortrait(face, { bg: [26, 26, 28] })
    const whiteFramed = addBorder(darkStudio, { top: 28, bottom: 28, left: 22, right: 22 }, [252, 252, 252])

    const rectW = detectContentRect(whiteFramed)
    expect(rectW.x0).toBeGreaterThanOrEqual(20)
    expect(rectW.y0).toBeGreaterThanOrEqual(26)
    expect(rectW.x1).toBeLessThanOrEqual(W - 20)
    expect(rectW.y1).toBeLessThanOrEqual(H - 26)
    expect(rectW.x1 - rectW.x0).toBeGreaterThanOrEqual(Math.floor(W * 0.72))
    expect(rectW.y1 - rectW.y0).toBeGreaterThanOrEqual(Math.floor(H * 0.72))

    const whiteRes = readEdges(whiteFramed, face, -45)
    expect(whiteRes.backdrop.tone).toBe('dark')
    expect(whiteRes.backdrop.sure).toBe('sure')
    expect(parseInt(whiteRes.backdrop.color!.slice(1, 3), 16)).toBeLessThanOrEqual(40)

    const midStudio = paintPortrait(face, { bg: [118, 118, 118] })
    const timeBordered = addBorder(midStudio, { top: 20, bottom: 20, left: 16, right: 16 }, [212, 24, 24])
    const rectR = detectContentRect(timeBordered)
    expect(rectR.x0).toBeGreaterThanOrEqual(14)
    expect(rectR.y0).toBeGreaterThanOrEqual(18)

    const redBorderRes = readEdges(timeBordered, face, -45)
    expect(redBorderRes.backdrop.tone).toBe('mid')
    expect(redBorderRes.backdrop.color).toBe('#767676')
  })

  it('always keeps at least 72% of width and height and leaves real uniform backdrops intact', () => {
    const face = makePortraitFace()
    const studioRed = paintPortrait(face, { bg: [166, 44, 44] })
    const rectFull = detectContentRect(studioRed)
    expect(rectFull).toEqual({ x0: 0, y0: 0, x1: W, y1: H })

    const wideBars = addBorder(
      paintPortrait(face, { bg: [125, 125, 125] }),
      { top: 72, bottom: 72, left: 56, right: 56 },
      [4, 4, 4],
    )
    const rectClamped = detectContentRect(wideBars)
    expect(rectClamped.x1 - rectClamped.x0).toBeGreaterThanOrEqual(Math.ceil(W * 0.72))
    expect(rectClamped.y1 - rectClamped.y0).toBeGreaterThanOrEqual(Math.ceil(H * 0.72))
  })

  it('preserves vivid red, amber, cyan, and deep blue backdrops without washing them to grey', () => {
    const face = makePortraitFace()

    const red = readEdges(paintPortrait(face, { bg: [166, 44, 44] }), face, -40)
    expect(red.backdrop.sure).toBe('sure')
    expect(red.backdrop.color).toBe('#a62c2c')

    const amber = readEdges(paintPortrait(face, { bg: [217, 124, 43] }), face, -40)
    expect(amber.backdrop.sure).toBe('sure')
    expect(amber.backdrop.color).toBe('#d97c2b')

    const cyan = readEdges(paintPortrait(face, { bg: [152, 205, 214] }), face, -40)
    expect(cyan.backdrop.sure).toBe('sure')
    expect(cyan.backdrop.color).toBe('#98cdd6')

    const blue = readEdges(paintPortrait(face, { bg: [25, 45, 118] }), face, -40)
    expect(blue.backdrop.sure).toBe('sure')
    expect(blue.backdrop.color).not.toBeNull()
    const br = parseInt(blue.backdrop.color!.slice(1, 3), 16)
    const bg = parseInt(blue.backdrop.color!.slice(3, 5), 16)
    const bb = parseInt(blue.backdrop.color!.slice(5, 7), 16)
    expect(bb).toBeGreaterThan(bg * 2)
    expect(bb).toBeGreaterThan(br * 3)
  })
})

describe('readEdges — gel / coloured light cast detection', () => {
  it('returns gel: null for all 8 normal daylight skin tones and B&W portraits', () => {
    const face = makePortraitFace()
    for (const tone of SKIN) {
      const img = paintPortrait(face, { bg: [40, 40, 42], skin: tone.rgb })
      const res = readEdges(img, face, -45)
      expect(res.gel, `Expected null gel for ${tone.name} skin`).toBeNull()
    }

    const bwImg = paintPortrait(face, { bg: [30, 30, 30], skin: [0.32, 0.32, 0.32] })
    expect(readEdges(bwImg, face, -45).gel).toBeNull()
  })

  it('detects strong red, amber, blue, and magenta gels on lit skin', () => {
    const face = makePortraitFace()
    const baseSkin = SKIN[3].rgb // Medium

    const redImg = paintPortrait(face, {
      bg: [24, 24, 26],
      skin: [baseSkin[0] * 1.4, baseSkin[1] * 0.04, baseSkin[2] * 0.04],
    })
    expect(readEdges(redImg, face, -45).gel?.id).toBe('red')

    const amberImg = paintPortrait(face, {
      bg: [24, 24, 26],
      skin: [baseSkin[0] * 1.6, baseSkin[1] * 0.65, baseSkin[2] * 0.04],
    })
    expect(readEdges(amberImg, face, -45).gel?.id).toBe('amber')

    const blueImg = paintPortrait(face, {
      bg: [24, 24, 26],
      skin: [baseSkin[0] * 0.08, baseSkin[1] * 0.25, baseSkin[2] * 2.8],
    })
    expect(readEdges(blueImg, face, -45).gel?.id).toBe('blue')

    const magentaImg = paintPortrait(face, {
      bg: [24, 24, 26],
      skin: [baseSkin[0] * 1.5, baseSkin[1] * 0.08, baseSkin[2] * 1.4],
    })
    expect(readEdges(magentaImg, face, -45).gel?.id).toBe('magenta')
  })
})

