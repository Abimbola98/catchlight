import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../state.ts'
import { formatLength, parseLength } from './format.ts'

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" title={o.title} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.name}</button>
      ))}
    </div>
  )
}

export function Toggle({ label, on, onChange, title }: { label: string; on: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <button type="button" className="toggle" role="switch" aria-checked={on} title={title} onClick={() => onChange(!on)}>
      <i /><span>{label}</span>
    </button>
  )
}

export function Select({ label, value, onChange, children, hideLabel }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; hideLabel?: boolean }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'sr' : undefined}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </div>
  )
}

interface NumProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  parse: (t: string) => number | null
  onChange: (v: number) => void
  hint?: string
}

/** A number you can type, nudge with the arrow keys, or drag sideways by its label. */
export function Num({ label, value, min, max, step, format, parse, onChange, hint }: NumProps) {
  const id = useId()
  const [text, setText] = useState<string | null>(null)
  const drag = useRef<{ x: number; v: number } | null>(null)
  const fix = (v: number) => Math.round(Math.min(max, Math.max(min, v)) * 1000) / 1000
  const commit = () => {
    if (text !== null) {
      const v = parse(text)
      if (v !== null && Number.isFinite(v)) onChange(fix(v))
    }
    setText(null)
  }
  return (
    <div className="field num">
      <label
        htmlFor={id} title={hint}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, v: value } }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const n = Math.round((e.clientX - drag.current.x) / 5)
          if (n) onChange(fix(drag.current.v + n * step))
        }}
        onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
      >{label}</label>
      <input
        id={id} inputMode="decimal" autoComplete="off" value={text ?? format(value)} onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(); e.currentTarget.select() }
          else if (e.key === 'Escape') { setText(null); e.currentTarget.blur() }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            setText(null)
            onChange(fix(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 5 : 1)))
          }
          e.stopPropagation()
        }}
      />
    </div>
  )
}

export function Length(p: Omit<NumProps, 'format' | 'parse' | 'step'> & { step?: number }) {
  const units = useApp((s) => s.units)
  return <Num {...p} step={p.step ?? (units === 'm' ? 0.05 : 0.0254)} format={(v) => formatLength(v, units)} parse={(t) => parseLength(t, units)} />
}

export function Angle(p: Omit<NumProps, 'format' | 'parse' | 'step'> & { step?: number }) {
  return <Num {...p} step={p.step ?? 1} format={(v) => `${Math.round(v)}°`} parse={(t) => { const n = Number.parseFloat(t.replace('−', '-')); return Number.isFinite(n) ? n : null }} />
}

/** A button that opens a small panel, closed by Escape or a click elsewhere. It opens under the button, or under `below` to leave all of that in sight. */
export function Popover({ label, title, className, children, align = 'left', below }: { label: ReactNode; title?: string; className?: string; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; below?: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState({ left: 0, top: 0, maxHeight: 400 })
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // Placed against the window, so a scrolling column cannot cut it off
  useLayoutEffect(() => {
    if (!open) return
    const foot = () => (below ?? button).current!.getBoundingClientRect().bottom
    const place = () => {
      const r = button.current!.getBoundingClientRect()
      const w = panel.current!.offsetWidth
      const left = Math.max(10, Math.min(innerWidth - w - 10, align === 'right' ? r.right - w : r.left))
      setAt({ left, top: foot() + 6, maxHeight: Math.max(220, innerHeight - foot() - 20) })
    }
    // What it opens under may end low in a phone's window, so the page moves up to make room
    if (below) window.scrollBy(0, Math.max(0, foot() + panel.current!.offsetHeight + 16 - innerHeight))
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, align, below])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="pop" ref={box}>
      <button ref={button} type="button" className={className ?? 'btn'} title={title} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && <div ref={panel} className="pop-panel" style={at} role="dialog" aria-label={title ?? (typeof label === 'string' ? label : undefined)}>{children(() => setOpen(false))}</div>}
    </div>
  )
}
