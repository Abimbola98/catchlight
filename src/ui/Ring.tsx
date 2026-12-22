import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

export interface Tick {
  at: number
  label?: string
  /** 2 long, 1 medium, 0 short */
  size: 0 | 1 | 2
}

interface Props {
  label: string
  value: number
  min: number
  max: number
  /** smallest change */
  step: number
  /** pixels per unit */
  pitch: number
  ticks: Tick[]
  /** what the setting reads now */
  read: string
  onChange: (v: number) => void
  /** place a second, hollow mark, such as the metered value */
  ghost?: number | null
  ghostTitle?: string
  children?: ReactNode
  disabled?: boolean
}

/**
 * A setting engraved on a ring, like the scales on a lens: the ring turns under a fixed red index.
 * Drag, scroll, or use the arrow keys.
 */
export function Ring({ label, value, min, max, step, pitch, ticks, read, onChange, ghost, ghostTitle, children, disabled }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(240)
  const [held, setHeld] = useState(false)
  const drag = useRef<{ x: number; v: number } | null>(null)
  const latest = useRef({ value, onChange })
  latest.current = { value, onChange }

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const snap = useCallback((v: number) => {
    const s = Math.round((Math.min(max, Math.max(min, v)) - min) / step) * step + min
    return Math.round(s * 1e4) / 1e4
  }, [min, max, step])

  const go = useCallback((v: number) => {
    const s = snap(v)
    if (Math.abs(s - latest.current.value) > step * 0.01) latest.current.onChange(s)
  }, [snap, step])

  // React's wheel handler is passive, so attach one that can stop the page from scrolling
  useEffect(() => {
    const el = box.current!
    let sum = 0
    const wheel = (e: WheelEvent) => {
      if (disabled || !(el.contains(document.activeElement) || Math.abs(e.deltaX) > Math.abs(e.deltaY))) return
      e.preventDefault()
      sum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      const n = Math.trunc(sum / 14)
      if (n) {
        sum -= n * 14
        go(latest.current.value + n * step)
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [go, step, disabled])

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, v: value }
    setHeld(true)
  }
  const move = (e: PointerEvent) => {
    if (drag.current) go(drag.current.v - (e.clientX - drag.current.x) / pitch)
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    setHeld(false)
    if (!d || Math.abs(e.clientX - d.x) > 3) return
    // A tap brings the mark under the finger round to the index
    const r = e.currentTarget.getBoundingClientRect()
    go(value + (e.clientX - r.left - r.width / 2) / pitch)
  }
  const key = (e: KeyboardEvent) => {
    const by: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: step * 5, PageDown: -step * 5 }
    if (e.key in by) go(value + by[e.key])
    else if (e.key === 'Home') go(min)
    else if (e.key === 'End') go(max)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const half = width / 2
  const x = (v: number) => {
    // Wrap the scale round a cylinder so it narrows towards the edges
    const a = ((v - value) * pitch) / (half * 1.02)
    return Math.abs(a) >= Math.PI / 2 ? null : half + Math.sin(a) * half
  }
  const fade = (x: number) => Math.sqrt(Math.max(0, 1 - ((x - half) / half) ** 2))
  const squeeze = (x: number) => 0.55 + 0.45 * fade(x)
  const seen = ticks.map((t) => ({ t, x: x(t.at) })).filter((k): k is { t: Tick; x: number } => k.x !== null)
  // Marks crowd together at the edges: working outwards from the index, leave out a name that would touch another
  const named: { at: number; x: number; reach: number }[] = []
  for (const { t, x } of [...seen].sort((a, b) => Math.abs(a.x - half) - Math.abs(b.x - half))) {
    const reach = (t.label?.length ?? 0) * 3.1 * squeeze(x)
    if (reach && fade(x) > 0.35 && named.every((n) => Math.abs(n.x - x) > n.reach + reach + 3)) named.push({ at: t.at, x, reach })
  }

  return (
    <div className={`ring${disabled ? ' off' : ''}`}>
      <div className="ring-top">
        <span className="ring-label">{label}</span>
        <output className="ring-read">{read}</output>
        {children}
      </div>
      <div
        ref={box} className={`ring-band${held ? ' held' : ''}`} role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-valuemin={min} aria-valuemax={max}
        aria-valuenow={value} aria-valuetext={read} aria-disabled={disabled} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
      >
        <svg width={width} height={38} aria-hidden="true">
          {seen.map(({ t, x }) => (
            <g key={t.at} opacity={0.12 + 0.88 * fade(x)}>
              <line x1={x} x2={x} y1={0} y2={[5, 8, 12][t.size]} className={`tick t${t.size}`} />
              {named.some((n) => n.at === t.at) && <text x={x} y={28} textAnchor="middle" transform={`translate(${x} 0) scale(${squeeze(x)} 1) translate(${-x} 0)`}>{t.label}</text>}
            </g>
          ))}
          {ghost != null && x(ghost) !== null && (
            <path d={`M${x(ghost)} 13 l4 6 h-8 z`} className="ring-ghost"><title>{ghostTitle}</title></path>
          )}
        </svg>
        <i className="ring-index" />
      </div>
    </div>
  )
}
