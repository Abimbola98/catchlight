/**
 * Photometry for stills photography.
 *
 * SI units throughout. Continuous light is measured in lux; flash in lux-seconds,
 * the total light one pop delivers. A camera only cares about lux-seconds, so
 * continuous light is multiplied by the shutter time and the two can be added.
 */

/** Incident-meter calibration for a flat receptor, in lux-seconds (ISO 2720; 250 is the usual setting). */
export const METER_C = 250

export interface Exposure {
  iso: number
  /** f-number */
  aperture: number
  /** seconds */
  shutter: number
  /** neutral density on the lens, in stops */
  nd: number
}

/** Guide number (metres, ISO 100) to on-axis intensity in candela-seconds. */
export const gnToIntensity = (gn: number) => (METER_C * gn * gn) / 100

/** On-axis intensity in candela-seconds to guide number (metres, ISO 100). */
export const intensityToGn = (i: number) => Math.sqrt((i * 100) / METER_C)

/** The aperture an incident meter would give for this much light. */
export const apertureFor = (luxSeconds: number, iso: number) => Math.sqrt((luxSeconds * iso) / METER_C)

/** The light needed for a normal exposure at this aperture. */
export const luxSecondsFor = (aperture: number, iso: number) => (METER_C * aperture * aperture) / iso

/**
 * Multiplier from (lux-seconds x reflectance) to linear image value, so that an
 * 18% grey card metered normally comes out at 0.18.
 */
export const exposureScale = (e: Exposure) => e.iso / (METER_C * e.aperture * e.aperture * 2 ** e.nd)

/** Stops above (+) or below (-) a normal exposure. */
export const stopsFromNormal = (luxSeconds: number, e: Exposure) => Math.log2(luxSeconds * exposureScale(e))

/** EV at ISO 100 for a continuous light level in lux. */
export const luxToEv100 = (lux: number) => Math.log2(lux / 2.5)

/* ---- Camera scales, in thirds of a stop ---- */

const F_LABELS =
  '1 1.1 1.2 1.4 1.6 1.8 2 2.2 2.5 2.8 3.2 3.5 4 4.5 5 5.6 6.3 7.1 8 9 10 11 13 14 16 18 20 22 25 29 32'.split(' ')
const T_LABELS = (
  '1" 0.8" 0.6" 1/2 0.4" 0.3" 1/4 1/5 1/6 1/8 1/10 1/13 1/15 1/20 1/25 1/30 1/40 1/50 1/60 1/80 1/100 1/125 1/160 ' +
  '1/200 1/250 1/320 1/400 1/500 1/640 1/800 1/1000 1/1250 1/1600 1/2000 1/2500 1/3200 1/4000 1/5000 1/6400 1/8000'
).split(' ')
const ISO_LABELS =
  '50 64 80 100 125 160 200 250 320 400 500 640 800 1000 1250 1600 2000 2500 3200 4000 5000 6400'.split(' ')

export interface Mark {
  label: string
  value: number
  /** true on whole stops, for the longer tick */
  full: boolean
}

export const APERTURES: Mark[] = F_LABELS.map((label, k) => ({ label, value: 2 ** (k / 6), full: k % 3 === 0 }))
export const SHUTTERS: Mark[] = T_LABELS.map((label, k) => ({ label, value: 2 ** (-k / 3), full: k % 3 === 0 }))
export const ISOS: Mark[] = ISO_LABELS.map((label, k) => ({ label, value: 100 * 2 ** ((k - 3) / 3), full: k % 3 === 0 }))

export function nearestMark(marks: Mark[], value: number): number {
  let best = 0
  let err = Infinity
  marks.forEach((m, i) => {
    const e = Math.abs(Math.log2(m.value / value))
    if (e < err) {
      err = e
      best = i
    }
  })
  return best
}

/** "f/8", to the nearest third of a stop. Below f/1 and above f/32 the plain number is shown. */
export function formatAperture(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return 'no light'
  if (n < 0.95) return `f/${n.toFixed(n < 0.1 ? 2 : 1)}`
  if (n > 34) return `f/${Math.round(n)}`
  return `f/${APERTURES[nearestMark(APERTURES, n)].label}`
}

export const formatShutter = (s: number) => SHUTTERS[nearestMark(SHUTTERS, s)].label

export const formatIso = (iso: number) => ISOS[nearestMark(ISOS, iso)].label

/** "+1.3" / "-0.7" / "0.0" with a real minus sign. */
export function formatStops(s: number, digits = 1): string {
  if (!Number.isFinite(s)) return s < 0 ? '−∞' : '+∞'
  const r = Number(s.toFixed(digits))
  if (r === 0) return (0).toFixed(digits)
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(digits)}`
}

/** Flash power the way Godox shows it: "1/4", "1/4 +0.3". `stops` is 0 at full power, negative below. */
export function formatPower(stops: number): string {
  const s = Math.max(-12, Math.min(0, Math.round(stops * 10) / 10))
  const whole = Math.floor(s + 1e-6)
  const rest = Math.round((s - whole) * 10) / 10
  return `1/${2 ** -whole}${rest > 0 ? ` +${rest.toFixed(1)}` : ''}`
}

/**
 * How much of the flash the sensor sees at this shutter speed. Up to the sync speed
 * the whole pop is recorded. Beyond it the flash has to pulse for the whole curtain
 * travel (high-speed sync): it takes a fixed hit on entry, then loses a stop for every
 * stop of shutter, just as daylight does.
 */
export function flashShutterFactor(shutter: number, sync: number, hssLoss: number): number {
  if (shutter >= sync * 0.985) return 1
  return 2 ** -hssLoss * (shutter / sync)
}
