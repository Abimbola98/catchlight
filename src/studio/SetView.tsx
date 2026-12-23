import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mainChange } from '../engine/boards.ts'
import { lightSpec, modifierFor } from '../engine/gear.ts'
import { faces, metered } from '../engine/meter.ts'
import { formatAperture, formatStops } from '../engine/photometry.ts'
import { NAMES, WHO, isUp, people, withPerson } from '../engine/scene.ts'
import { type Vec3, RAD, add, basis, clamp, dot, scale, sub } from '../engine/vec.ts'
import type { View } from '../render/assemble.ts'
import { type Selection, useApp } from '../state.ts'
import { Toggle } from '../ui/bits.tsx'
import { readLight, tagColor, useChanges, useNow } from './reading.ts'
import { useTracer } from './tracer.ts'

interface Orbit {
  yaw: number
  pitch: number
  away: number
  target: Vec3
}
const START: Orbit = { yaw: 40, pitch: 22, away: 6.2, target: [0, 1.05, -0.1] }
let kept = START

/** The whole set in 3D, lit as it would be, from any side. */
export function SetView() {
  const now = useNow()
  const { scene, reading, emitters } = now
  const does = useChanges()
  const selected = useApp((s) => s.selected)
  const select = useApp((s) => s.select)
  const edit = useApp((s) => s.edit)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [orbit, setOrbit] = useState(kept)
  const [size, setSize] = useState<[number, number]>([600, 450])
  const [work, setWork] = useState(true)
  kept = orbit

  useLayoutEffect(() => {
    const el = box.current!
    const read = () => setSize([el.clientWidth || 1, el.clientHeight || 1])
    const ro = new ResizeObserver(read)
    ro.observe(el)
    read()
    return () => ro.disconnect()
  }, [])

  const [w, h] = size
  const view = useMemo((): View => {
    const cp = Math.cos(orbit.pitch * RAD)
    const back: Vec3 = [Math.sin(orbit.yaw * RAD) * cp, Math.sin(orbit.pitch * RAD), Math.cos(orbit.yaw * RAD) * cp]
    const b = basis(back)
    const t = 0.36
    const wide = w / h
    return { pos: add(orbit.target, scale(back, orbit.away)), fwd: scale(back, -1), right: b.right, up: b.up, tan: wide > 1 ? [t * wide, t] : [t, t / wide], lens: 0, focus: 1 }
  }, [orbit, w, h])
  const { state } = useTracer(canvas, now, { view, rig: true, work: work ? 0.3 : 0, look: 'photo' })

  const project = (p: Vec3): [number, number] | null => {
    const d = sub(p, view.pos)
    const z = dot(d, view.fwd)
    if (z < 0.1) return null
    return [w / 2 + (dot(d, view.right) / z / view.tan[0]) * (w / 2), h / 2 - (dot(d, view.up) / z / view.tan[1]) * (h / 2)]
  }
  /** Where a pointer lands on the level plane at some height. */
  const onLevel = (e: { clientX: number; clientY: number }, y: number): [number, number] | null => {
    const r = box.current!.getBoundingClientRect()
    const nx = (((e.clientX - r.left) / w) * 2 - 1) * view.tan[0]
    const ny = (1 - ((e.clientY - r.top) / h) * 2) * view.tan[1]
    const d = add(add(view.fwd, scale(view.right, nx)), scale(view.up, ny))
    const t = (y - view.pos[1]) / d[1]
    return t > 0 && t < 60 ? [view.pos[0] + d[0] * t, view.pos[2] + d[2] * t] : null
  }

  const drag = useRef<{ x: number; y: number; from: Orbit; pan: boolean; moved: boolean } | null>(null)
  const down = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, from: orbit, pan: e.shiftKey || e.button === 2, moved: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 3) return
    d.moved = true
    if (d.pan) {
      const k = (2 * view.tan[1] * d.from.away) / h
      setOrbit({ ...d.from, target: add(add(d.from.target, scale(view.right, -dx * k)), scale(view.up, dy * k)) })
    } else setOrbit({ ...d.from, yaw: d.from.yaw - dx * 0.35, pitch: clamp(d.from.pitch + dy * 0.3, 1, 88) })
  }
  const up = () => {
    if (drag.current && !drag.current.moved) select(null)
    drag.current = null
  }
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      setOrbit((o) => ({ ...o, away: clamp(o.away * Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), 1.2, 16) }))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const hold = useRef<{ sel: NonNullable<Selection>; y: number; dx: number; dz: number; cy: number } | null>(null)
  const pick = (sel: NonNullable<Selection>, p: Vec3) => (e: PointerEvent) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    select(sel)
    const g = onLevel(e, p[1])
    if (g) hold.current = { sel, y: p[1], dx: p[0] - g[0], dz: p[2] - g[1], cy: e.clientY }
  }
  const shift = (e: PointerEvent) => {
    const d = hold.current
    if (!d) return
    e.stopPropagation()
    const { sel } = d
    const by = Math.round((((d.cy - e.clientY) * 2 * view.tan[1] * orbit.away) / h) * 20) / 20
    const g = e.shiftKey ? null : onLevel(e, d.y)
    const spot = g && { x: clamp(Math.round((g[0] + d.dx) * 20) / 20, -12, 12), z: clamp(Math.round((g[1] + d.dz) * 20) / 20, -12, 12) }
    const put = <T extends { id: string; height: number }>(o: T): T => {
      if (!('id' in sel) || o.id !== sel.id) return o
      if (e.shiftKey) return { ...o, height: clamp(Math.round((d.y + by) * 20) / 20, 0.1, 6) }
      return spot ? { ...o, height: d.y, ...spot } : o
    }
    edit((s) => {
      if (sel.kind === 'subject' || sel.kind === 'second') return spot ? withPerson(s, sel.kind, spot) : s
      return sel.kind === 'light' ? { ...s, lights: s.lights.map(put) } : { ...s, panels: s.panels.map(put) }
    }, 'move3d')
  }
  const drop = () => (hold.current = null)

  return (
    <div ref={box} className="set3d" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvas} aria-label="The set in three dimensions" />
      {state.phase === 'starting' && <p className="photo-wait">Building the set…</p>}
      {state.phase === 'failed' && <p className="photo-wait"><strong>No 3D view.</strong> {state.message}</p>}
      {state.phase === 'ready' && scene.lights.map((l, i) => {
        const at = project(add(emitters[i].pos, [0, emitters[i].hh * 0.9 + 0.12, 0]))
        if (!at || at[0] < 0 || at[1] < 0 || at[0] > w || at[1] > h) return null
        const spec = lightSpec(l.specId)
        const { lux } = readLight(now, i)
        return (
          <button
            key={l.id} type="button" className={`pin${selected?.kind === 'light' && selected.id === l.id ? ' on' : ''}`} style={{ left: at[0], top: at[1] }}
            title={`${spec.short}, ${modifierFor(spec, l.modifierId).short}. Drag to move, Shift and drag for height.`}
            onPointerDown={pick({ kind: 'light', id: l.id }, emitters[i].pos)} onPointerMove={shift} onPointerUp={drop} onPointerCancel={drop}
          ><b style={{ background: tagColor(l.tag) }}>{l.tag}</b>{l.on ? (lux > 0 ? `${formatAperture(metered(lux, scene.camera))}` : 'no hit') : 'off'}</button>
        )
      })}
      {state.phase === 'ready' && scene.panels.map((p) => {
        const at = project([p.x, p.height + p.h / 2 + 0.08, p.z])
        if (!at || at[0] < 0 || at[1] < 0 || at[0] > w || at[1] > h) return null
        const most = mainChange(p, does.get(p.id))
        return (
          <button
            key={p.id} type="button" className={`pin plain${selected?.kind === 'panel' && selected.id === p.id ? ' on' : ''}`} style={{ left: at[0], top: at[1] }}
            onPointerDown={pick({ kind: 'panel', id: p.id }, [p.x, p.height, p.z])} onPointerMove={shift} onPointerUp={drop} onPointerCancel={drop}
          >{p.name.split(',')[0]} {!isUp(p) ? 'off' : most && <strong>{formatStops(most.stops)}</strong>}</button>
        )
      })}
      {state.phase === 'ready' && scene.second && people(scene).map((s, i) => {
        // At their feet: above their heads it would sit on the labels of the boards, and a board can hide a head
        const feet = project([s.x, 0, s.z])
        const head = project([s.x, s.tall, s.z])
        if (!feet || !head || feet[0] < 0 || feet[0] > w || feet[1] < 0 || head[1] > h) return null
        const { total } = faces(reading)[i]
        return (
          <button
            key={WHO[i]} type="button" className={`pin feet${selected?.kind === WHO[i] ? ' on' : ''}`} style={{ left: feet[0], top: Math.min(feet[1], h - 32) }}
            title={`${NAMES[WHO[i]]}. Drag to move.`}
            onPointerDown={pick({ kind: WHO[i] }, [s.x, 0, s.z])} onPointerMove={shift} onPointerUp={drop} onPointerCancel={drop}
          ><b style={{ background: 'var(--text)' }}>{i + 1}</b>{total > 0 ? formatAperture(metered(total, scene.camera)) : 'no light'}</button>
        )
      })}
      <div className="set3d-tools" onPointerDown={(e) => e.stopPropagation()}>
        <Toggle label="Work lights" on={work} onChange={setWork} title="Adds plain light so you can see unlit parts of the set. It never affects the photo." />
        <button type="button" className="btn small" onClick={() => setOrbit(START)}>Reset view</button>
      </div>
    </div>
  )
}
