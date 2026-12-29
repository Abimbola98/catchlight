import { type Exposure, formatAperture, formatIso, formatShutter, formatStops } from '../engine/photometry.ts'
import type { Units } from '../state.ts'

/** 4′ 5″, or 4′ 5.2″ with one decimal. */
function feetAndInches(m: number, decimals = 0): string {
  const inches = Number((m * 39.3700787).toFixed(decimals))
  const feet = Math.floor(Math.abs(inches) / 12)
  const rest = (Math.abs(inches) % 12).toFixed(decimals)
  return `${inches < 0 ? '−' : ''}${feet}′${Number(rest) ? ` ${rest}″` : ''}`
}

/** Lengths as people say them on set: 1.35 m, or 4′ 5″. */
export const formatLength = (m: number, units: Units): string => (units === 'm' ? `${m.toFixed(2)} m` : feetAndInches(m))

/** A depth span as photographers say it: 15 cm, 4.5 cm, 1.45 m, or 6″, 4′ 9″. */
export function formatDepth(metres: number, units: Units): string {
  if (!Number.isFinite(metres)) return 'infinity'
  if (units === 'm') {
    if (metres < 0.01) return `${Math.max(1, Math.round(metres * 1000))} mm`
    if (metres < 0.1) return `${(metres * 100).toFixed(1)} cm`
    if (metres < 1) return `${Math.round(metres * 100)} cm`
    return `${metres.toFixed(metres < 10 ? 2 : 1)} m`
  }
  const inches = metres * 39.3700787
  if (inches < 11.5) return `${inches < 6 ? inches.toFixed(1) : Math.round(inches)}″`
  return formatLength(metres, 'ft')
}

/** Near to far sharp range in plain words: "1.94 to 2.09 m" or "1.85 m to infinity". */
export function formatSharpRange(near: number, far: number, units: Units): string {
  if (!Number.isFinite(far)) return `${formatLength(near, units)} to infinity`
  if (units === 'm') return `${near.toFixed(2)} to ${far.toFixed(far < 10 ? 2 : 1)} m`
  return `${formatLength(near, 'ft')} to ${formatLength(far, 'ft')}`
}

/** How many decimals tell two figures apart that differ by this much. */
const telling = (apart: number) => Math.min(6, Math.max(0, Math.ceil(-Math.log10(apart))))

/**
 * Compact sharp range for tight labels and shot cards: "1.9–2.1 m", "1.97–2.03 m", or "1.9 m–∞". The shallower it is, the
 * finer the figures, however far away, so that it never says the same distance twice.
 */
export function formatSharpCompact(near: number, far: number, units: Units): string {
  if (!Number.isFinite(far)) {
    if (units === 'm') return `${near.toFixed(near < 10 ? 1 : 0)} m–∞`
    return `${formatLength(near, 'ft')}–∞`
  }
  const deep = far - near
  if (units === 'm') {
    const say = (m: number) => m.toFixed(Math.max(telling(deep), deep < 0.3 ? 2 : deep < 3 || m < 10 ? 1 : 0))
    return `${say(near)}–${say(far)} m`
  }
  const decimals = telling(deep * 39.3700787)
  return `${feetAndInches(near, decimals)}–${feetAndInches(far, decimals)}`
}

/** Reads "1.35", "135cm", "4'5", "4 ft 5 in" or "53in" and gives metres. */
export function parseLength(text: string, units: Units): number | null {
  const t = text.trim().toLowerCase().replaceAll('−', '-').replace(',', '.')
  const ftIn = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:'|′|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|″|''|in|inch|inches)?)?$/)
  if (ftIn) return Number(ftIn[1]) * 0.3048 + Math.sign(Number(ftIn[1]) || 1) * Number(ftIn[2] ?? 0) * 0.0254
  const n = t.match(/^(-?\d+(?:\.\d+)?|-?\.\d+)\s*(m|cm|mm|in|"|″)?$/)
  if (!n) return null
  const v = Number(n[1])
  switch (n[2]) {
    case 'm': return v
    case 'cm': return v / 100
    case 'mm': return v / 1000
    case 'in': case '"': case '″': return v * 0.0254
    default: return units === 'm' ? v : v * 0.3048
  }
}

/** Which side of the lens something is on, seen from the camera. */
export const aside = (d: number) => (Math.abs(d) < 1.5 ? 'over the lens' : Math.abs(d) > 178.5 ? 'straight behind' : `${Math.abs(Math.round(d))}° ${d < 0 ? 'left' : 'right'}`)

export const formatAngle = (d: number) => `${Math.round(d)}°`

export function stopsOf(stops: number): string {
  const r = Math.abs(Math.round(stops * 10) / 10)
  return `${r.toFixed(1)} ${r === 1 ? 'stop' : 'stops'}`
}

/** A difference in stops, in words a photographer would use. */
export function overUnder(stops: number): string {
  const r = Math.round(stops * 10) / 10
  if (Math.abs(r) < 0.15) return 'spot on'
  return `${stopsOf(r)} ${r > 0 ? 'over' : 'under'}`
}

/** The filter on the lens: "3 stops". */
export const formatNd = (stops: number) => (stops ? `${stops} stop${stops > 1 ? 's' : ''}` : 'None')

/** What the camera is set to: "f/8 · 1/200 · ISO 100 · ND 3 stops". */
export const formatSettings = ({ aperture, shutter, iso, nd }: Exposure) => `${formatAperture(aperture)} · ${formatShutter(shutter)} · ISO ${formatIso(iso)}${nd ? ` · ND ${formatNd(nd)}` : ''}`

/** How far something went up or down: "+1.4 stops". */
export const formatChange = (stops: number) => `${formatStops(stops)} ${Math.abs(stops) >= 0.95 && Math.abs(stops) < 1.05 ? 'stop' : 'stops'}`

export const seconds = (s: number) => (s >= 0.95 ? `${s.toFixed(1)} s` : s >= 0.095 ? `${s.toFixed(1)} s` : `1/${Math.round(1 / s / (1 / s > 1000 ? 100 : 10)) * (1 / s > 1000 ? 100 : 10)} s`)
