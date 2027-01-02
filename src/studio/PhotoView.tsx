import { type PointerEvent, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { luminance } from '../engine/color.ts'
import { depthOfField, focusDistanceOf, minFocus } from '../engine/optics.ts'
import { formatAperture, formatIso, formatShutter, formatStops } from '../engine/photometry.ts'
import { useReference } from '../match/reference.ts'
import type { Look } from '../render/pathtracer.ts'
import { photoView } from '../render/assemble.ts'
import { useApp } from '../state.ts'
import { Boundary } from '../ui/Boundary.tsx'
import { Segmented } from '../ui/bits.tsx'
import { formatLength } from '../ui/format.ts'
import type { Now } from './reading.ts'
import { useTracer } from './tracer.ts'

const ReferencePane = lazy(() => import('./FromPhoto.tsx').then((m) => ({ default: m.ReferencePane })))

/** The picture on screen, for the shot card. */
export const photo: { take: ((look?: Look) => Promise<Blob | null>) | null; look: Look; settled: () => boolean } = { take: null, look: 'photo', settled: () => false }

const LOOKS: { id: Look; name: string; title: string }[] = [
  { id: 'photo', name: 'Colour', title: 'As the camera would record it' },
  { id: 'mono', name: 'Mono', title: 'Black and white, to judge shape and contrast' },
  { id: 'stops', name: 'Stops', title: 'Exposure of every part of the picture, against middle grey' },
]

type Tool = 'compare' | 'meter' | 'focus'
const TOOLS: { id: Tool; name: string; title: string }[] = [
  { id: 'meter', name: 'Meter', title: 'Tap the photo to spot-meter it (Alt-click to focus)' },
  { id: 'focus', name: 'Focus', title: 'Tap anywhere in the photo to focus there' },
]
const TOOLS_PHONE: { id: Tool; name: string; title: string }[] = [
  { id: 'compare', name: 'Swap', title: 'Tap the photo to swap between Catchlight and your photo' },
  ...TOOLS,
]
const SHOWING: { id: 'app' | 'photo'; name: string; title: string }[] = [
  { id: 'app', name: 'Catchlight', title: 'Show Catchlight’s photo' },
  { id: 'photo', name: 'Your photo', title: 'Show your reference photo' },
]

/** Colours of the exposure view; the same steps as in the shader. */
const ZONES: [name: string, color: string][] = [
  ['−5', '#33205e'], ['−3', '#214db0'], ['−2', '#1f80a0'], ['−1', '#388f66'], ['0', '#858585'], ['+1', '#db9e99'], ['+1½', '#e6cc52'], ['+2', '#ed8529'], ['clip', '#e02924'],
]

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 680px)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 680px)')
    const onChange = () => setNarrow(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return narrow
}

export function PhotoView({ now }: { now: Now }) {
  const { camera, subject, second } = now.scene
  const onSet = useApp((s) => s.mode === 'studio')
  const edit = useApp((s) => s.edit)
  const units = useApp((s) => s.units)
  const refActive = useReference((s) => s.active)
  const refShowing = useReference((s) => s.showing)
  const setShowing = useReference((s) => s.setShowing)
  const swapShowing = useReference((s) => s.swapShowing)
  const comparing = onSet && refActive
  const narrow = useNarrow()
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const [look, setLook] = useState<Look>('photo')
  const [tool, setTool] = useState<Tool>('meter')
  const [spot, setSpot] = useState<{ u: number; v: number } | null>(null)
  const [read, setRead] = useState<number | null>(null)
  const [focusMark, setFocusMark] = useState<{ u: number; v: number; label: string } | null>(null)
  const fadeRef = useRef(0)
  const view = useMemo(() => photoView(now.scene), [camera, subject, second]) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useRef(0)
  const spotNow = useRef(spot)
  spotNow.current = spot

  const phoneCompare = comparing && narrow
  useEffect(() => {
    if (phoneCompare) setTool('compare')
    else setTool((t) => (t === 'compare' ? 'meter' : t))
  }, [phoneCompare])
  const activeTool: Tool = phoneCompare ? tool : tool === 'compare' ? 'meter' : tool

  const measure = useCallback(() => {
    const p = spotNow.current
    const c = p && api.current?.tracer.current?.spot(p.u, p.v)
    setRead(c ? Math.log2(Math.max(luminance(c), 1e-5) / 0.18) : null)
  }, [])
  const onProgress = useCallback((n: number, of: number) => {
    if (bar.current) {
      bar.current.style.transform = `scaleX(${Math.min(1, Math.log2(n + 1) / Math.log2(of + 1))})`
      bar.current.style.opacity = n >= of ? '0' : '1'
    }
    // A quick graphics card finishes several passes at once, so look for the ones just gone by
    const from = n < seen.current ? 0 : seen.current
    seen.current = n
    if (spotNow.current && [2, 8, 64, of].some((k) => from < k && n >= k)) measure()
  }, [measure])

  const got = useTracer(canvas, now, { view, rig: false, work: 0, look, onProgress })
  const api = useRef(got)
  api.current = got
  useEffect(measure, [spot, measure])
  useEffect(() => {
    photo.take = (l) => api.current.tracer.current?.snapshot(l) ?? Promise.resolve(null)
    photo.settled = () => api.current.tracer.current?.settled ?? false
    return () => {
      photo.take = null
      window.clearTimeout(fadeRef.current)
    }
  }, [])
  photo.look = look

  const point = (e: PointerEvent) => {
    const r = frame.current!.getBoundingClientRect()
    const u = (e.clientX - r.left) / r.width
    const v = (e.clientY - r.top) / r.height
    if (u < 0 || v < 0 || u > 1 || v > 1) return
    if (phoneCompare && activeTool === 'compare' && !e.altKey) {
      if (e.type === 'pointerdown') swapShowing()
      return
    }
    if (activeTool === 'focus' || (e.type === 'pointerdown' && e.altKey)) {
      if (e.type !== 'pointerdown') return
      const hit = api.current?.tracer.current?.pick(u, v) ?? null
      const dof = depthOfField(camera, focusDistanceOf(now.scene))
      const dist = hit !== null && Number.isFinite(hit) && hit > 0
        ? Math.max(minFocus(camera.focal), Math.round(hit * 100) / 100)
        : Math.min(50, Math.max(10, Math.ceil(dof.hyperfocal)))
      edit((s) => ({ ...s, camera: { ...s.camera, focus: 'manual', focusDistance: dist } }), 'camera:focus')
      setFocusMark({ u, v, label: hit !== null ? formatLength(dist, units) : 'Infinity' })
      window.clearTimeout(fadeRef.current)
      fadeRef.current = window.setTimeout(() => setFocusMark(null), 2500)
      return
    }
    if (e.type === 'pointermove' && !(e.buttons & 1)) return
    setSpot({ u, v })
  }

  const resetFocus = () => {
    setFocusMark(null)
    edit((s) => {
      const { focus: _, focusDistance: __, ...cam } = s.camera
      return { ...s, camera: cam }
    })
  }

  const save = async () => {
    const blob = await photo.take?.()
    if (!blob) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${now.scene.name || 'catchlight'}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const { state } = got
  const frameClass = `photo-frame ${camera.portrait ? 'portrait' : 'landscape'}${comparing ? ` comparing show-${refShowing}` : ''}`
  const paperClass = phoneCompare && activeTool === 'compare' ? 'photo-paper swappable' : 'photo-paper'
  return (
    <section className="photo" aria-label="Photo preview">
      <div className={frameClass}>
        {comparing && (
          <div className="ref-slot">
            <Boundary title="Your photo could not be shown." advice="Reload the page or pick the photo again.">
              <Suspense fallback={<div className="ref-pane"><p className="photo-wait">Opening your photo…</p></div>}>
                <ReferencePane onSwap={narrow ? swapShowing : undefined} phoneSwapHint={narrow} />
              </Suspense>
            </Boundary>
          </div>
        )}
        <div key="photo-paper" className={paperClass} ref={frame} onPointerDown={point} onPointerMove={point}>
          <canvas ref={canvas} aria-label="Picture of the subject under this lighting" />
          {state.phase === 'starting' && <p className="photo-wait">Developing the first picture…</p>}
          {state.phase === 'failed' && <p className="photo-wait"><strong>No picture preview.</strong> {state.message}</p>}
          {comparing && (
            <span className="photo-tag">
              {phoneCompare && activeTool === 'compare' ? 'Catchlight · tap to swap' : 'Catchlight'}
            </span>
          )}
          {spot && state.phase === 'ready' && (
            <div className="spot" style={{ left: `${spot.u * 100}%`, top: `${spot.v * 100}%` }}>
              <i />
              {read !== null && <span className={spot.u > 0.6 ? 'left' : ''}>{Math.abs(read) < 0.05 ? 'middle grey' : `${formatStops(read)} from grey`}</span>}
            </div>
          )}
          {focusMark && state.phase === 'ready' && (
            <div className="focus-mark" style={{ left: `${focusMark.u * 100}%`, top: `${focusMark.v * 100}%` }}>
              <i />
              <span className={focusMark.u > 0.6 ? 'left' : ''}>{focusMark.label}</span>
            </div>
          )}
          <i className="photo-progress" ref={bar} />
        </div>
      </div>
      {look === 'stops' && (
        <div className="zones" aria-label="Stops from middle grey">
          {ZONES.map(([n, c]) => <span key={n} style={{ background: c }}>{n}</span>)}
        </div>
      )}
      <div className="photo-bar">
        {phoneCompare && <Segmented label="Which photo is shown" value={refShowing} options={SHOWING} onChange={setShowing} />}
        <Segmented label="Look" value={look} options={LOOKS} onChange={setLook} />
        <Segmented label="Tap photo to" value={activeTool} options={phoneCompare ? TOOLS_PHONE : TOOLS} onChange={setTool} />
        <span className="photo-data">{formatAperture(camera.aperture)}, {formatShutter(camera.shutter)}, ISO {formatIso(camera.iso)}</span>
        {camera.focus === 'manual' && <button type="button" className="btn small" title="Return focus to the face" onClick={resetFocus}>Follow face</button>}
        {spot && <button type="button" className="btn small" onClick={() => setSpot(null)}>Clear spot</button>}
        <button type="button" className="icon" title="Save the picture" aria-label="Save the picture" onClick={save}><svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 3v9.5M6 9l4 4 4-4M3.5 16.5h13" /></svg></button>
      </div>
    </section>
  )
}
