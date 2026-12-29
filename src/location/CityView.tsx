import { type PointerEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { planMoment } from '../engine/outdoors.ts'
import { APERTURES, ISOS, type Mark, SHUTTERS, nearestMark } from '../engine/photometry.ts'
import { type CameraRig, frameTangents, middle } from '../engine/scene.ts'
import { sunPosition } from '../engine/sun.ts'
import { useApp } from '../state.ts'
import { useNow, workOut } from '../studio/reading.ts'
import { Length, Num, Popover, Segmented, Select } from '../ui/bits.tsx'
import { formatNd, formatSettings } from '../ui/format.ts'
import { type City, type CityMode, type CityState, theCity } from './city.ts'
import { KeyForm, keepKey, readKey } from './GoogleKey.tsx'
import { PlainCity } from './plain.ts'
import { type DayLine, landHides, useSpot } from './spot.ts'
import { finder } from './stance.ts'

type Kind = 'plain' | 'google'
// Google is chosen afresh each time the app opens, because every start of it counts as a load
const kept: { mode: CityMode; kind: Kind } = { mode: 'round', kind: 'plain' }
let plain: PlainCity | null = null

/** One of the camera's own scales, to pick from. */
function Scale({ label, marks, value, onChange, before }: { label: string; marks: Mark[]; value: number; onChange: (v: number) => void; before?: string }) {
  return (
    <Select label={label} value={String(nearestMark(marks, value))} onChange={(i) => onChange(marks[Number(i)].value)}>
      {marks.map((m, i) => <option key={m.label} value={i}>{before}{m.label}</option>)}
    </Select>
  )
}

/** What makes the place come out light or dark: a button that says how the camera is set, and opens a panel to change it. */
function CameraSettings({ camera: c, change, view }: { camera: CameraRig; change: (p: Partial<CameraRig>, what?: string) => void; view: RefObject<HTMLElement | null> }) {
  return (
    <Popover label={<>{formatSettings(c)}<i className="caret" /></>} title="Camera settings" className="btn small" align="right" below={view}>
      {() => (
        <div className="fields two">
          <Scale label="Aperture" marks={APERTURES} value={c.aperture} onChange={(aperture) => change({ aperture }, 'aperture')} before="f/" />
          <Scale label="Shutter" marks={SHUTTERS} value={c.shutter} onChange={(shutter) => change({ shutter }, 'shutter')} />
          <Scale label="ISO" marks={ISOS} value={c.iso} onChange={(iso) => change({ iso }, 'iso')} />
          <Select label="ND filter" value={String(c.nd)} onChange={(v) => change({ nd: Number(v) })}>{[0, 1, 2, 3, 4, 5, 6, 10].map((n) => <option key={n} value={n}>{formatNd(n)}</option>)}</Select>
        </div>
      )}
    </Popover>
  )
}

/** The place in 3D, from the air or through the lens. */
export default function CityView({ day }: { day: DayLine }) {
  const plan = useApp((s) => s.plan)
  const setPlan = useApp((s) => s.setPlan)
  const edit = useApp((s) => s.edit)
  const scene = useApp((s) => s.scene)
  const { camera, subject, second } = scene
  const set = useNow()
  // Here they stand outdoors wherever the set is, without its room or its backdrop
  const now = useMemo(() => (scene.where === 'outdoor' ? set : workOut({ ...scene, where: 'outdoor' }, plan)), [scene, set, plan])
  const box = useRef<HTMLDivElement>(null)
  const city = useRef<City | null>(null)
  const [state, setState] = useState<CityState | null>(null)
  const [broken, setBroken] = useState('')
  const [mode, setMode] = useState(kept.mode)
  const [kind, setKind] = useState(kept.kind)
  const [key, setKey] = useState(readKey)
  // The map knows when the pin is on a roof; anything else overhead is taken for a tree until told otherwise
  const onRoof = useSpot((s) => s.floor > 2)
  const [choice, setChoice] = useState<boolean | null>(null)
  const onTop = choice ?? onRoof
  const [size, setSize] = useState<[number, number]>([1, 1])
  kept.mode = mode
  kept.kind = kind
  const sun = useMemo(() => sunPosition(planMoment(plan), plan), [plan])
  const hill = useSpot((s) => landHides(s, sun))
  const asking = kind === 'google' && !key

  useLayoutEffect(() => {
    const el = box.current!
    let c: City
    try {
      c = theCity()
    } catch {
      setBroken('This browser could not start it.')
      return
    }
    city.current = c
    c.attach(el, setState)
    const read = () => {
      const s: [number, number] = [el.clientWidth || 1, el.clientHeight || 1]
      setSize(s)
      c.resize(...s)
    }
    const ro = new ResizeObserver(read)
    ro.observe(el)
    read()
    return () => {
      ro.disconnect()
      c.detach()
      city.current = null
    }
  }, [])

  useEffect(() => {
    if (kind === 'plain') city.current?.use((plain ??= new PlainCity()))
    if (kind !== 'google' || !key) return
    let gone = false
    import('./google.ts').then(({ googleCity }) => { if (!gone) city.current?.use(googleCity(key)) }, () => !gone && setBroken('Google’s part of the app did not download. Check your internet connection, then reload the page.'))
    return () => { gone = true }
  }, [kind, key])

  useEffect(() => setChoice(null), [plan.lat, plan.lon])
  useEffect(() => {
    city.current?.show({ lat: plan.lat, lon: plan.lon, heading: plan.heading, sky: plan.sky, minutes: plan.minutes, sun, path: day.steps, camera, who: { subject, second }, mode, onTop, bare: day.bare, hill, now, plan })
  }, [plan, sun, day, camera, subject, second, mode, onTop, hill, now])

  const drag = useRef<{ x: number; heading: number } | null>(null)
  const swing = (e: PointerEvent) => {
    if (!drag.current) return
    const turned = Math.round(drag.current.heading - ((e.clientX - drag.current.x) / size[0]) * 70)
    setPlan({ heading: ((turned % 360) + 360) % 360 })
  }
  const change = (p: Partial<CameraRig>, what?: string) => edit((q) => ({ ...q, camera: { ...q.camera, ...p } }), what && `camera:${what}`)
  const changeKey = (k: string) => {
    if (!k) {
      // Step off Google's city before it is taken down
      city.current?.use((plain ??= new PlainCity()))
      void import('./google.ts').then(({ closeGoogle }) => closeGoogle(key))
    }
    keepKey(k)
    setKey(k)
  }
  const mid = middle({ subject, second })
  const away = Math.hypot(camera.x - mid.x, camera.z - mid.z)
  const frame = finder(frameTangents(camera), size[0], size[1])
  const refused = state?.phase === 'refused'
  const showing = !asking && !refused

  return (
    <div ref={box} className="city">
      {broken && <p className="photo-wait"><strong>No 3D view.</strong> {broken}</p>}
      {mode === 'lens' && showing && (
        <div
          className="finder" title="Drag to walk round your subject"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, heading: plan.heading } }}
          onPointerMove={swing} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
        ><i style={{ width: `${frame.w * 100}%`, height: `${frame.h * 100}%` }} /></div>
      )}
      {showing && (
        <div className="city-tools">
          <Segmented label="Where you look from" value={mode} options={[{ id: 'round', name: 'Look round' }, { id: 'lens', name: 'Through the lens' }]} onChange={setMode} />
          {mode === 'round' && <button type="button" className="btn small" onClick={() => city.current?.home()}>Reset view</button>}
          {(state?.gap ?? 0) > 1.5 && (
            <Segmented label="Where they stand" value={onTop ? 'top' : 'ground'} options={[{ id: 'ground', name: 'On the ground' }, { id: 'top', name: 'On top', title: 'For a bridge, a roof or raised steps' }]} onChange={(v) => setChoice(v === 'top')} />
          )}
        </div>
      )}
      {showing && (
        <div className="city-source">
          <Segmented label="Buildings" value={kind} options={[{ id: 'plain', name: 'Plain' }, { id: 'google', name: 'Google', title: 'Google’s photographed city, with your own key' }]} onChange={setKind} />
          {kind === 'google' && (
            <Popover label="Key" title="Your Google key" className="btn small" align="right">
              {(close) => (
                <div className="key-panel">
                  <p>Using the key ending in <b>{key.slice(-4)}</b>, kept only in this browser.</p>
                  <button type="button" className="btn small" onClick={() => { close(); changeKey('') }}>Remove key</button>
                </div>
              )}
            </Popover>
          )}
        </div>
      )}
      {asking && <KeyForm onKey={changeKey} onBack={() => setKind('plain')} />}
      {refused && !asking && state.trouble && (
        <div className="key-form">
          <div role="alert">
            <h2>{state.trouble.title}</h2>
            <p>{state.trouble.detail}</p>
            {state.trouble.said && <p className="hint">Google said: {state.trouble.said}</p>}
            <div className="key-row">
              <button type="button" className="btn primary" onClick={() => city.current?.retry()}>Try again</button>
              {kind === 'google' && <button type="button" className="btn" onClick={() => changeKey('')}>Use another key</button>}
              {kind === 'google' && <button type="button" className="btn" onClick={() => setKind('plain')}>Back to plain buildings</button>}
            </div>
          </div>
        </div>
      )}
      {showing && (
        <div className="city-foot">
          {state && state.progress < 0.98 && <p className="city-wait" role="status">{kind === 'google' ? `Loading the city, ${Math.round(state.progress * 100)}%` : 'Loading the buildings…'}</p>}
          {mode === 'lens' && (
            <div className="city-dials">
              <Num label="Lens" value={camera.focal} min={14} max={400} step={5} format={(v) => `${Math.round(v)} mm`} parse={(t) => Number.parseFloat(t)} onChange={(focal) => change({ focal }, 'focal')} />
              <Length
                label="Distance" value={away} min={0.35} max={20}
                onChange={(v) => { const a = Math.atan2(camera.x - mid.x, camera.z - mid.z); change({ x: mid.x + Math.sin(a) * v, z: mid.z + Math.cos(a) * v }, 'away') }}
              />
              <CameraSettings camera={camera} change={change} view={box} />
            </div>
          )}
          {state?.why && <p className="city-why">{second ? 'Plain figures stand' : 'A plain figure stands'} in for the photo. {state.why}</p>}
          <p className="city-credit">
            {typeof state?.photo === 'number' && <i className="photo-progress" style={{ transform: `scaleX(${state.photo})`, opacity: state.photo < 1 ? 1 : 0 }} />}
            {kind === 'google' && <b translate="no">Google Maps</b>}
            {state?.credits && <span>{state.credits}</span>}
            {kind === 'google' && <span>Person, lights, camera, sun and shadows added by Catchlight</span>}
          </p>
        </div>
      )}
    </div>
  )
}
