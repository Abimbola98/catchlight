/** Where the sun is, and when it rises and sets. NOAA's solar equations (Meeus), good to about 0.01°. */

import { DEG, RAD } from './vec.ts'

export interface SunPosition {
  /** compass bearing, degrees clockwise from true north */
  azimuth: number
  /** degrees above the horizon, corrected for refraction */
  altitude: number
}

export interface Place {
  lat: number
  lon: number
}

function solar(ms: number) {
  const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360
  const M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * RAD
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
  const C =
    Math.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * M) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * M) * 0.000289
  const omega = (125.04 - 1934.136 * T) * RAD
  const lambda = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) * RAD
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * RAD
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const y = Math.tan(eps / 2) ** 2
  const l0 = L0 * RAD
  const eot =
    4 *
    DEG *
    (y * Math.sin(2 * l0) -
      2 * e * Math.sin(M) +
      4 * e * y * Math.sin(M) * Math.cos(2 * l0) -
      0.5 * y * y * Math.sin(4 * l0) -
      1.25 * e * e * Math.sin(2 * M))
  return { decl, eot }
}

function refraction(alt: number): number {
  if (alt > 85) return 0
  const t = Math.tan(alt * RAD)
  let arcsec: number
  if (alt > 5) arcsec = 58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5
  else if (alt > -0.575) arcsec = 1735 + alt * (-518.2 + alt * (103.4 + alt * (-12.79 + alt * 0.711)))
  else arcsec = -20.772 / t
  return arcsec / 3600
}

export function sunPosition(ms: number, { lat, lon }: Place): SunPosition {
  const { decl, eot } = solar(ms)
  const minutes = (ms / 60000) % 1440
  const tst = (((minutes + eot + 4 * lon) % 1440) + 1440) % 1440
  const ha = (tst / 4 - 180) * RAD
  const phi = lat * RAD
  const cosZ = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha)
  const alt = 90 - Math.acos(Math.min(1, Math.max(-1, cosZ))) * DEG
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) * DEG + 180
  return { azimuth: (az + 360) % 360, altitude: alt + refraction(alt) }
}

/* Altitudes used by photographers. Rise and set use the sun's upper edge on the horizon. */
export const RISE = -0.267
export const GOLDEN_TOP = 6
export const BLUE_TOP = -4
export const CIVIL = -6

export interface SunDay {
  /** local midnight to midnight, epoch ms */
  start: number
  end: number
  noon: number
  noonAltitude: number
  sunrise: number | null
  sunset: number | null
  /** [start, end] pairs, in time order */
  golden: [number, number][]
  blue: [number, number][]
}

/** Times when the sun crosses `level` between two instants. */
export function crossings(place: Place, start: number, end: number, level: number): { t: number; rising: boolean }[] {
  const out: { t: number; rising: boolean }[] = []
  const step = 5 * 60000
  let a = sunPosition(start, place).altitude - level
  for (let t = start + step; t <= end + 1; t += step) {
    const b = sunPosition(t, place).altitude - level
    if (a < 0 !== b < 0) {
      let lo = t - step
      let hi = t
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2
        if (sunPosition(mid, place).altitude - level < 0 === a < 0) lo = mid
        else hi = mid
      }
      out.push({ t: (lo + hi) / 2, rising: b > a })
    }
    a = b
  }
  return out
}

/** Stretches of the day when the sun is between two altitudes. */
export function bands(place: Place, start: number, end: number, lo: number, hi: number): [number, number][] {
  const inside = (t: number) => {
    const a = sunPosition(t, place).altitude
    return a >= lo && a <= hi
  }
  const cuts = [...crossings(place, start, end, lo), ...crossings(place, start, end, hi)].map((c) => c.t).sort((a, b) => a - b)
  const edges = [start, ...cuts, end]
  const out: [number, number][] = []
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i + 1] - edges[i] > 1000 && inside((edges[i] + edges[i + 1]) / 2)) out.push([edges[i], edges[i + 1]])
  }
  return out
}

export function sunDay(place: Place, start: number, end: number): SunDay {
  const rs = crossings(place, start, end, RISE)
  let noon = start
  let best = -Infinity
  for (let t = start; t <= end; t += 10 * 60000) {
    const a = sunPosition(t, place).altitude
    if (a > best) {
      best = a
      noon = t
    }
  }
  for (let step = 5 * 60000; step > 500; step /= 2) {
    for (const t of [noon - step, noon + step]) {
      const a = sunPosition(t, place).altitude
      if (a > best) {
        best = a
        noon = t
      }
    }
  }
  return {
    start, end, noon, noonAltitude: best,
    sunrise: rs.find((c) => c.rising)?.t ?? null,
    sunset: [...rs].reverse().find((c) => !c.rising)?.t ?? null,
    golden: bands(place, start, end, BLUE_TOP, GOLDEN_TOP),
    blue: bands(place, start, end, CIVIL, BLUE_TOP),
  }
}

/* ---- Time zones, using the browser's own database ---- */

/** Minutes that local time is ahead of UTC at this instant. */
export function zoneOffset(ms: number, zone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  )
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 60000)
}

/** The instant when clocks in `zone` read this date and time ("2026-12-22", minutes after midnight). */
export function zonedTime(date: string, minutes: number, zone: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const wall = Date.UTC(y, m - 1, d) + minutes * 60000
  let t = wall - zoneOffset(wall, zone) * 60000
  t = wall - zoneOffset(t, zone) * 60000
  return t
}

export const formatClock = (ms: number, zone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(ms)

export const localDate = (ms: number, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)

const COMPASS = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ')
export const compass = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 22.5) % 16]
