/** Colour of light sources, as linear sRGB multipliers under a chosen white balance. */

export type RGB = [number, number, number]
export type Vec3 = [number, number, number]

type M3 = [number, number, number, number, number, number, number, number, number]

const mul = (m: M3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
]

const BRADFORD: M3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
const BRADFORD_INV: M3 = [0.9869929, -0.1470543, 0.1599627, 0.4323053, 0.5183603, 0.0492912, -0.0085287, 0.0400428, 0.9684867]
const XYZ_TO_SRGB: M3 = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252]
const D65: Vec3 = [0.95047, 1, 1.08883]

/** Chromaticity of a light at this colour temperature: black body when warm, CIE daylight when cool. */
export function cctToXy(t: number): [number, number] {
  const T = Math.min(25000, Math.max(1667, t))
  const planck = (): [number, number] => {
    const x =
      T < 4000
        ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991
        : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039
    const y =
      T < 2222
        ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
        : T < 4000
          ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
          : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483
    return [x, y]
  }
  const daylight = (): [number, number] => {
    const x =
      T <= 7000
        ? -4.607e9 / T ** 3 + 2.9678e6 / T ** 2 + 0.09911e3 / T + 0.244063
        : -2.0064e9 / T ** 3 + 1.9018e6 / T ** 2 + 0.24748e3 / T + 0.23704
    return [x, -3 * x * x + 2.87 * x - 0.275]
  }
  if (T <= 4000) return planck()
  if (T >= 5000) return daylight()
  const k = (T - 4000) / 1000
  const p = planck()
  const d = daylight()
  return [p[0] + (d[0] - p[0]) * k, p[1] + (d[1] - p[1]) * k]
}

const xyToXyz = ([x, y]: [number, number]): Vec3 => [x / y, 1, (1 - x - y) / y]

/** Colour temperature nearest to a chromaticity (McCamy). */
export function xyToCct([x, y]: [number, number]): number {
  const n = (x - 0.332) / (0.1858 - y)
  return 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33
}

/** Linear sRGB of a light of unit brightness, as a camera balanced for `wb` kelvin would record it. */
export function xyToRgb(xy: [number, number], wb: number): RGB {
  const src = mul(BRADFORD, xyToXyz(xy))
  const white = mul(BRADFORD, xyToXyz(cctToXy(wb)))
  const d65 = mul(BRADFORD, D65)
  const adapted = mul(BRADFORD_INV, [
    (src[0] * d65[0]) / white[0],
    (src[1] * d65[1]) / white[1],
    (src[2] * d65[2]) / white[2],
  ])
  const rgb = mul(XYZ_TO_SRGB, adapted).map((c) => Math.max(0, c)) as RGB
  const lum = luminance(rgb)
  return rgb.map((c) => c / lum) as RGB
}

export const cctToRgb = (cct: number, wb: number): RGB => xyToRgb(cctToXy(cct), wb)

export const luminance = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

/** Warming and cooling gels shift by a fixed number of mireds whatever they are put on. */
export const shiftMired = (cct: number, mired: number) => 1e6 / (1e6 / cct + mired)

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

export function hexToLinear(hex: string): RGB {
  const n = parseInt(hex.replace('#', ''), 16)
  return [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)]
}

/** For painting UI swatches: brightest channel at full, so colour is shown without brightness. */
export function rgbToCss(c: RGB, level = 1): string {
  const m = Math.max(...c, 1e-6)
  const v = c.map((k) => Math.round(255 * toSrgb(Math.min(1, (Math.max(0, k) / m) * level))))
  return `rgb(${v[0]} ${v[1]} ${v[2]})`
}
