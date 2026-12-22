/**
 * How bright and what colour daylight is.
 *
 * Sunlight is a 5778 K spectrum dimmed wavelength by wavelength on its way through the air
 * (Rayleigh scattering, ozone, haze), which is what turns it orange when it is low.
 * Sky brightness uses the IES daylight formulas; its shape uses the CIE standard skies.
 */

import { type RGB, cctToXy, xyToCct, xyToRgb } from './color.ts'
import { RAD } from './vec.ts'

export type SkyKind = 'clear' | 'hazy' | 'overcast'

const SOLAR_LUX = 128000

const gauss = (l: number, m: number, a: number, b: number) => Math.exp(-0.5 * ((l - m) / (l < m ? a : b)) ** 2)
// CIE 1931 observer, analytic fit (Wyman, Sloan and Shirley, 2013).
const cmf = (l: number) => [
  1.056 * gauss(l, 599.8, 37.9, 31) + 0.362 * gauss(l, 442, 16, 26.7) - 0.065 * gauss(l, 501.1, 20.4, 26.2),
  0.821 * gauss(l, 568.8, 46.9, 40.5) + 0.286 * gauss(l, 530.9, 16.3, 31.1),
  1.217 * gauss(l, 437, 11.8, 36) + 0.681 * gauss(l, 459, 26, 13.8),
]

const BANDS = Array.from({ length: 41 }, (_, i) => {
  const nm = 380 + i * 10
  const um = nm / 1000
  return {
    cmf: cmf(nm),
    sun: 1 / (nm ** 5 * (Math.exp(1.4388e7 / (nm * 5778)) - 1)),
    rayleigh: 0.008735 * um ** -4.08,
    ozone: 0.042 * Math.exp(-(((um - 0.6) / 0.075) ** 2)),
    haze: um ** -1.3,
  }
})
const Y0 = BANDS.reduce((s, b) => s + b.sun * b.cmf[1], 0)

/** Air the light passes through, relative to straight up (Kasten and Young). */
export const airMass = (alt: number) => 1 / (Math.sin(alt * RAD) + 0.50572 * (alt + 6.07995) ** -1.6364)

const HAZE: Record<SkyKind, number> = { clear: 0.045, hazy: 0.3, overcast: 3 }

export interface Daylight {
  /** direct sun on a surface facing it, lux */
  sunLux: number
  sunXy: [number, number]
  sunCct: number
  /** light from the whole sky on flat ground, lux */
  skyLux: number
  skyCct: number
  /** sun and sky together on flat ground, lux */
  groundLux: number
}

/** Skylight on flat ground with the sun at or below the horizon, log10 lux by altitude. */
const TWILIGHT: [number, number][] = [[-18, -3.19], [-12, -2.1], [-9, -0.75], [-6, 0.53], [-4, 1.55], [-2, 2.3], [0, 2.9]]

export function daylight(alt: number, sky: SkyKind): Daylight {
  let sunLux = 0
  let sunXy: [number, number] = cctToXy(2000)
  if (alt > -0.8 && sky !== 'overcast') {
    const m = airMass(Math.max(alt, -0.5))
    const xyz = [0, 0, 0]
    for (const b of BANDS) {
      const t = b.sun * Math.exp(-m * (b.rayleigh + b.ozone + HAZE[sky] * b.haze))
      for (let i = 0; i < 3; i++) xyz[i] += t * b.cmf[i]
    }
    const s = xyz[0] + xyz[1] + xyz[2]
    // The disc slides below the horizon over the last degree.
    const disc = Math.min(1, Math.max(0, (alt + 0.27) / 0.53))
    sunLux = (SOLAR_LUX * xyz[1] * disc) / Y0
    if (s > 0) sunXy = [xyz[0] / s, xyz[1] / s]
  }

  const formula = (h: number) => {
    const s = Math.sin(h * RAD)
    return sky === 'clear' ? 800 + 15500 * Math.sqrt(s) : sky === 'hazy' ? 800 + 45000 * s : 500 + 21000 * s
  }
  // The formula is too steep right at the horizon, so ease into it over the first 5 degrees.
  const day = alt >= 5 ? formula(alt) : formula(0) * (formula(5) / formula(0)) ** (Math.max(0, alt) / 5)
  let skyLux = day
  if (alt < 0) {
    const a = Math.max(-18, alt)
    const i = Math.max(1, TWILIGHT.findIndex((p) => p[0] >= a))
    const [a0, v0] = TWILIGHT[i - 1]
    const [a1, v1] = TWILIGHT[i]
    skyLux = 10 ** (v0 + ((v1 - v0) * (a - a0)) / (a1 - a0)) * (day / 794)
  }

  const blueHour = Math.min(1, Math.max(0, (2 - alt) / 7))
  const skyCct = sky === 'overcast' ? 6500 + 3000 * blueHour : sky === 'hazy' ? 7000 + 4000 * blueHour : 11000 + 5000 * blueHour
  return { sunLux, sunXy, sunCct: Math.max(1700, xyToCct(sunXy)), skyLux, skyCct, groundLux: sunLux * Math.max(0, Math.sin(alt * RAD)) + skyLux }
}

/** CIE general sky, as the renderer needs it: L(dir) = scale x gradation(up) x indicatrix(angle to sun). */
export interface SkyModel {
  a: number
  b: number
  c: number
  d: number
  e: number
  /** multiplies the relative pattern to give luminance, cd/m² */
  scale: number
  zenith: RGB
  horizon: RGB
}

const CIE_SKY: Record<SkyKind, [number, number, number, number, number]> = {
  clear: [-1, -0.32, 10, -3, 0.45],
  hazy: [-0.4, -0.7, 5, -2.5, 0.3],
  overcast: [4, -0.7, 0, -1, 0],
}

export const skyPattern = (m: Pick<SkyModel, 'a' | 'b' | 'c' | 'd' | 'e'>, up: number, chi: number) =>
  (1 + m.a * Math.exp(m.b / Math.max(up, 0.02))) *
  (1 + m.c * (Math.exp(m.d * chi) - Math.exp((m.d * Math.PI) / 2)) + m.e * Math.cos(chi) ** 2)

export function skyModel(alt: number, sky: SkyKind, d: Daylight, wb: number): SkyModel {
  const [a, b, c, dd, e] = CIE_SKY[sky]
  const base = { a, b, c, d: dd, e }
  // Scale so the whole dome adds up to the known light on flat ground.
  const sunUp = Math.sin(Math.max(alt, 1) * RAD)
  const sunFlat = Math.cos(Math.max(alt, 1) * RAD)
  let sum = 0
  const nT = 24
  const nP = 36
  for (let i = 0; i < nT; i++) {
    const up = Math.sqrt((i + 0.5) / nT)
    const flat = Math.sqrt(1 - up * up)
    for (let j = 0; j < nP; j++) {
      const ph = ((j + 0.5) / nP) * 2 * Math.PI
      const cosChi = up * sunUp + flat * Math.cos(ph) * sunFlat
      sum += skyPattern(base, up, Math.acos(Math.min(1, Math.max(-1, cosChi))))
    }
  }
  const mean = (sum / (nT * nP)) * Math.PI
  const low = Math.min(1, Math.max(0, (12 - alt) / 14))
  const horizonCct = sky === 'overcast' ? d.skyCct : 7500 - 4300 * low
  return {
    ...base,
    scale: d.skyLux / mean,
    zenith: xyToRgb(cctToXy(d.skyCct * (sky === 'clear' ? 1.25 : 1)), wb),
    horizon: xyToRgb(cctToXy(horizonCct), wb),
  }
}

/** Plain words for what the light will feel like. */
export function describeLight(alt: number, sky: SkyKind, d: Daylight): { name: string; detail: string } {
  if (alt < -6) return { name: 'Night', detail: 'You are lighting the scene yourself.' }
  if (alt < -4) return { name: 'Blue hour', detail: 'Cold, even skylight and no shadows.' }
  if (alt < -0.27) return { name: 'Dusk glow', detail: 'The sun is down. Soft light from one side of the sky.' }
  if (sky === 'overcast') return { name: 'Overcast', detail: 'One huge softbox overhead. Watch for dark eye sockets.' }
  if (alt < 6) return { name: 'Golden hour', detail: 'Low, warm and gentle, with long shadows.' }
  if (sky === 'hazy') return { name: 'Hazy sun', detail: 'Direct light with softened shadows.' }
  const ratio = d.sunLux / Math.max(1, d.skyLux)
  if (alt < 25) return { name: 'Low sun', detail: 'Hard but flattering side light.' }
  return { name: 'Hard sun', detail: ratio > 5 ? 'Deep, sharp shadows. Fill, shade or a scrim will help.' : 'Sharp shadows from above.' }
}
