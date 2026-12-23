import { Fragment, type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { daylight, skyModel } from '../engine/atmosphere.ts'
import { rgbToCss } from '../engine/color.ts'
import { compass, sunPosition } from '../engine/sun.ts'
import { planMoment, sunKind } from '../engine/outdoors.ts'
import { clamp } from '../engine/vec.ts'
import { useApp } from '../state.ts'
import { counted } from './counted.ts'
import { type DayLine, clock, clockMinutes, spells, useSpot } from './spot.ts'
import { through } from './trees.ts'

const TALL = 74

/** Times that only break between one spell and the next. */
const Times = ({ list }: { list: DayLine['lit'] }) => spells(list).split(', ').map((t, i) => <Fragment key={t}>{i > 0 && ', '}<span>{t}</span></Fragment>)

/** Sky from top to bottom of the strip at one moment, as it feels rather than as a meter reads it. */
function skyAt(altitude: number, sky: 'clear' | 'hazy' | 'overcast'): [string, string] {
  const d = daylight(altitude, sky)
  const m = skyModel(altitude, sky, d, 5600)
  const b = clamp((Math.log10(d.skyLux + 0.01) + 1.2) / 5.4, 0.02, 1) ** 2.2
  return [rgbToCss(m.zenith, b * 0.5), rgbToCss(m.horizon, b * 0.95)]
}

export function DayStrip({ day }: { day: DayLine }) {
  const plan = useApp((s) => s.plan)
  const setPlan = useApp((s) => s.setPlan)
  const spot = useSpot()
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [w, setW] = useState(800)
  const [playing, setPlaying] = useState(false)
  useLayoutEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const top = Math.max(20, day.sun.noonAltitude * 1.18)
  const Y = (alt: number) => TALL - 14 - (alt / top) * (TALL - 22)
  const X = (minutes: number) => (minutes / 1440) * w

  useEffect(() => {
    const c = canvas.current!
    const dpr = Math.min(2, devicePixelRatio || 1)
    c.width = Math.max(1, Math.round(w * dpr))
    c.height = Math.round(TALL * dpr)
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    const upper = g.createLinearGradient(0, 0, w, 0)
    const lower = g.createLinearGradient(0, 0, w, 0)
    for (let i = 0; i < day.steps.length; i += 3) {
      const [a, b] = skyAt(day.steps[i].altitude, plan.sky)
      upper.addColorStop(i / (day.steps.length - 1), a)
      lower.addColorStop(i / (day.steps.length - 1), b)
    }
    g.fillStyle = upper
    g.fillRect(0, 0, w, TALL)
    // Lay the horizon colours over the zenith colours, fading upwards
    const layer = document.createElement('canvas')
    layer.width = c.width
    layer.height = c.height
    const l = layer.getContext('2d')!
    l.scale(dpr, dpr)
    l.fillStyle = lower
    l.fillRect(0, 0, w, TALL)
    const fade = l.createLinearGradient(0, 0, 0, TALL)
    fade.addColorStop(0.1, '#0000')
    fade.addColorStop(0.85, '#000')
    l.globalCompositeOperation = 'destination-in'
    l.fillStyle = fade
    l.fillRect(0, 0, w, TALL)
    g.drawImage(layer, 0, 0, w, TALL)
    // Hills, trees and rooftops as the sun passes behind them. Only while it is about: at night they say nothing
    const outline = (of: 'land' | 'roof', ink: string) => {
      g.beginPath()
      g.moveTo(0, TALL)
      for (const s of day.steps) g.lineTo((s.minutes / 1440) * w, TALL - 14 - ((s.altitude > -2 ? Math.min(s[of], top * 1.3) : 0) / top) * (TALL - 22))
      g.lineTo(w, TALL)
      g.fillStyle = ink
      g.fill()
    }
    outline('land', '#2c3138')
    if (day.steps.some((s) => s.glade?.crowns.length || s.glade?.woods.length)) {
      // How much of the sun is lost at every height, a dot for each step and each pixel and a half
      const rows = 40
      const lost = day.steps.map(({ glade }) => Array.from({ length: rows }, (_, j) => (glade ? 1 - through(glade, ((1 - (j + 0.5) / rows) * (TALL - 14) * top) / (TALL - 22), day.bare) : 0)))
      const dots = new ImageData(lost.length, rows)
      // A dot is in a crown or out of it, so each is blended with its neighbours. Without that, round crowns have steps
      const near = [[-1, 1], [0, 2], [1, 1]]
      lost.forEach((_, i) => {
        for (let j = 0; j < rows; j++) {
          let sum = 0
          for (const [di, a] of near) for (const [dj, b] of near) sum += a * b * (lost[i + di]?.[clamp(j + dj, 0, rows - 1)] ?? 0)
          dots.data.set([14, 19, 9, (sum / 16) * 225], (j * dots.width + i) * 4)
        }
      })
      const small = Object.assign(document.createElement('canvas'), { width: dots.width, height: rows })
      small.getContext('2d')!.putImageData(dots, 0, 0)
      const wide = w / (day.steps.length - 1)
      g.drawImage(small, -wide / 2, 0, w + wide, TALL - 14)
    }
    outline('roof', '#121212')
  }, [day, w, plan.sky, top])

  const curve = useMemo(() => {
    const parts: { light: string; d: string }[] = []
    let last: { light: string; d: string } | null = null
    let prev = ''
    for (const s of day.steps) {
      if (s.altitude < -1) { last = null; continue }
      const at = `${((s.minutes / 1440) * w).toFixed(1)} ${(TALL - 14 - (s.altitude / top) * (TALL - 22)).toFixed(1)}`
      if (!last || last.light !== s.light) {
        last = { light: s.light, d: `M${last ? `${prev}L` : ''}${at}` }
        parts.push(last)
      } else last.d += `L${at}`
      prev = at
    }
    return parts
  }, [day, w, top])

  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      const m = useApp.getState().plan.minutes + 4
      useApp.getState().setPlan({ minutes: m >= 1440 ? 0 : m })
    }, 60)
    return () => clearInterval(id)
  }, [playing])

  const go = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setPlaying(false)
    setPlan({ minutes: clamp(Math.round((((e.clientX - r.left) / r.width) * 1440) / 5) * 5, 0, 1439) })
  }
  const key = (e: KeyboardEvent) => {
    const by: Record<string, number> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 60, PageDown: -60 }
    if (!(e.key in by)) return
    e.preventDefault()
    e.stopPropagation()
    setPlan({ minutes: clamp(plan.minutes + by[e.key] * (e.shiftKey ? 6 : 1), 0, 1439) })
  }

  const sun = sunPosition(planMoment(plan), plan)
  const x = X(plan.minutes)
  const mark = (t: number | null) => (t === null ? null : clockMinutes(t, plan.zone))
  const rise = mark(day.sun.sunrise)
  const set = mark(day.sun.sunset)
  return (
    <section className="exposure day" aria-label="Time of day">
      <div className="day-now">
        <button type="button" className="icon play" aria-label={playing ? 'Pause' : 'Play the day'} title={playing ? 'Pause' : 'Play the day'} onClick={() => setPlaying((p) => !p)}>
          <svg viewBox="0 0 20 20" width="18" height="18"><path d={playing ? 'M7 4v12M13 4v12' : 'M6 3.5v13l10.5-6.5z'} /></svg>
        </button>
        <div>
          <output>{clock(plan.minutes)}</output>
          <small>{sun.altitude > -0.27 ? `Sun ${Math.max(0, Math.round(sun.altitude))}° up, ${compass(sun.azimuth)}` : `Sun ${Math.round(-sun.altitude)}° below the horizon`}</small>
        </div>
      </div>
      <div className="day-track">
        <div
          ref={box} className="day-band" role="slider" tabIndex={0} aria-label="Time" aria-valuemin={0} aria-valuemax={1439} aria-valuenow={plan.minutes} aria-valuetext={clock(plan.minutes)}
          onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); go(e) }} onPointerMove={(e) => e.buttons & 1 && go(e)} onKeyDown={key}
        >
          <canvas ref={canvas} aria-hidden="true" />
          <svg width={w} height={TALL} aria-hidden="true">
            {curve.map((c, i) => <path key={i} d={c.d} className={`track ${c.light}`} />)}
            {sun.altitude > -1 && <circle cx={x} cy={Y(sun.altitude)} r={5.5} className={`sun ${sunKind(plan.mapShade?.sun ?? 1)}`} />}
          </svg>
          <i className="day-index" style={{ left: x }} />
        </div>
        <div className="day-hours" aria-hidden="true">
          {[0, 3, 6, 9, 12, 15, 18, 21, 24].filter((h) => [rise, set].every((e) => e === null || Math.abs(e - h * 60) > 72)).map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{h % 24 ? h : ''}</span>)}
          {rise !== null && <b style={{ left: `${(rise / 1440) * 100}%` }}>{clock(rise)}</b>}
          {set !== null && <b style={{ left: `${(set / 1440) * 100}%` }}>{clock(set)}</b>}
        </div>
        {plan.sky !== 'overcast' && spot.state !== 'loading' && <p className="day-counts">{counted(spot, plan.lat).line}</p>}
      </div>
      <div className="day-sun">
        {plan.sky === 'overcast' ? 'Overcast: no direct sun.' : spot.state === 'loading' ? 'Checking the buildings…' : (
          <>
            {day.lit.length > 0 ? <p>Sun on this spot<strong><Times list={day.lit} /></strong></p> : <p>{day.thin.length ? 'No clear sun on this spot that day.' : 'No direct sun on this spot that day.'}</p>}
            {day.thin.length > 0 && <p>Sun through trees<strong className="thin"><Times list={day.thin} /></strong></p>}
          </>
        )}
      </div>
    </section>
  )
}
