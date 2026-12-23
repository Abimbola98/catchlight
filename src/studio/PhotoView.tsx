import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { luminance } from '../engine/color.ts'
import { formatAperture, formatIso, formatShutter, formatStops } from '../engine/photometry.ts'
import type { Look } from '../render/pathtracer.ts'
import { photoView } from '../render/assemble.ts'
import { Segmented } from '../ui/bits.tsx'
import type { Now } from './reading.ts'
import { useTracer } from './tracer.ts'

/** The picture on screen, for the shot card. */
export const photo: { take: ((look?: Look) => Promise<Blob | null>) | null; look: Look; settled: () => boolean } = { take: null, look: 'photo', settled: () => false }

const LOOKS: { id: Look; name: string; title: string }[] = [
  { id: 'photo', name: 'Colour', title: 'As the camera would record it' },
  { id: 'mono', name: 'Mono', title: 'Black and white, to judge shape and contrast' },
  { id: 'stops', name: 'Stops', title: 'Exposure of every part of the picture, against middle grey' },
]

/** Colours of the exposure view; the same steps as in the shader. */
const ZONES: [name: string, color: string][] = [
  ['−5', '#33205e'], ['−3', '#214db0'], ['−2', '#1f80a0'], ['−1', '#388f66'], ['0', '#858585'], ['+1', '#db9e99'], ['+1½', '#e6cc52'], ['+2', '#ed8529'], ['clip', '#e02924'],
]

export function PhotoView({ now }: { now: Now }) {
  const { camera, subject, second } = now.scene
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const [look, setLook] = useState<Look>('photo')
  const [spot, setSpot] = useState<{ u: number; v: number } | null>(null)
  const [read, setRead] = useState<number | null>(null)
  const view = useMemo(() => photoView(now.scene), [camera, subject, second]) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useRef(0)
  const spotNow = useRef(spot)
  spotNow.current = spot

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
    return () => { photo.take = null }
  }, [])
  photo.look = look

  const point = (e: PointerEvent) => {
    if (e.type === 'pointermove' && !(e.buttons & 1)) return
    const r = frame.current!.getBoundingClientRect()
    const u = (e.clientX - r.left) / r.width
    const v = (e.clientY - r.top) / r.height
    if (u < 0 || v < 0 || u > 1 || v > 1) return
    setSpot({ u, v })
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
  return (
    <section className="photo" aria-label="Photo preview">
      <div className={`photo-frame ${camera.portrait ? 'portrait' : 'landscape'}`}>
        <div className="photo-paper" ref={frame} onPointerDown={point} onPointerMove={point}>
          <canvas ref={canvas} aria-label="Picture of the subject under this lighting" />
          {state.phase === 'starting' && <p className="photo-wait">Developing the first picture…</p>}
          {state.phase === 'failed' && <p className="photo-wait"><strong>No picture preview.</strong> {state.message}</p>}
          {spot && state.phase === 'ready' && (
            <div className="spot" style={{ left: `${spot.u * 100}%`, top: `${spot.v * 100}%` }}>
              <i />
              {read !== null && <span className={spot.u > 0.6 ? 'left' : ''}>{Math.abs(read) < 0.05 ? 'middle grey' : `${formatStops(read)} from grey`}</span>}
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
        <Segmented label="Look" value={look} options={LOOKS} onChange={setLook} />
        <span className="photo-data">{formatAperture(camera.aperture)}, {formatShutter(camera.shutter)}, ISO {formatIso(camera.iso)}</span>
        {spot && <button type="button" className="btn small" onClick={() => setSpot(null)}>Clear spot</button>}
        <button type="button" className="icon" title="Save the picture" aria-label="Save the picture" onClick={save}><svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 3v9.5M6 9l4 4 4-4M3.5 16.5h13" /></svg></button>
      </div>
    </section>
  )
}
