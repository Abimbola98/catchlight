import { formatStops } from '../engine/photometry.ts'
import type { Units } from '../state.ts'

/** Lengths as people say them on set: 1.35 m, or 4′ 5″. */
export function formatLength(m: number, units: Units): string {
  if (units === 'm') return `${m.toFixed(2)} m`
  const inches = Math.round(m * 39.3700787)
  const feet = Math.floor(Math.abs(inches) / 12)
  const rest = Math.abs(inches) % 12
  return `${inches < 0 ? '−' : ''}${feet}′${rest ? ` ${rest}″` : ''}`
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

/** How far something went up or down: "+1.4 stops". */
export const formatChange = (stops: number) => `${formatStops(stops)} ${Math.abs(stops) >= 0.95 && Math.abs(stops) < 1.05 ? 'stop' : 'stops'}`

export const seconds = (s: number) => (s >= 0.95 ? `${s.toFixed(1)} s` : s >= 0.095 ? `${s.toFixed(1)} s` : `1/${Math.round(1 / s / (1 / s > 1000 ? 100 : 10)) * (1 / s > 1000 ? 100 : 10)} s`)
