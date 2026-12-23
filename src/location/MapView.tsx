import 'maplibre-gl/dist/maplibre-gl.css'
import { type CanvasSource, type LngLatLike, Map as MapLibre, Marker, NavigationControl, ScaleControl, type StyleSpecification, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { planMoment, sunKind } from '../engine/outdoors.ts'
import { frameTangents } from '../engine/scene.ts'
import { RISE, compass, formatClock, sunPosition } from '../engine/sun.ts'
import { DEG, RAD, clamp } from '../engine/vec.ts'
import { useApp } from '../state.ts'
import { type Building, buildingsIn, fromMercator, metreAt, toMercator, woodsIn } from './buildings.ts'
import { paintShade, paintTrees } from './shade.ts'
import { type DayLine, clockMinutes, keyOf, standAt, useSpot } from './spot.ts'

setWorkerUrl(workerUrl)

const STYLE = 'https://tiles.openfreemap.org/styles/positron'
const PIXELS = 1792

async function loadStyle(shadows: HTMLCanvasElement): Promise<StyleSpecification> {
  const r = await fetch(STYLE)
  if (!r.ok) throw new Error(`map style ${r.status}`)
  const s = (await r.json()) as StyleSpecification
  // Buildings go above the roads so that shadows can fall on the roads and not on the roofs
  const plain = s.layers.filter((l) => l.id !== 'building')
  const at = plain.findIndex((l) => l.type === 'symbol')
  plain.splice(
    at, 0,
    { id: 'shadows', type: 'raster', source: 'shadows', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
    { id: 'houses', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': '#dedcd8', 'fill-outline-color': '#b9b6b0' } },
  )
  return {
    ...s, layers: plain, sources: { ...s.sources, shadows: { type: 'canvas', canvas: shadows, animate: false, coordinates: [[0, 0.01], [0.01, 0.01], [0.01, 0], [0, 0]] } as never },
  }
}

const R = 150
/** A bearing and an altitude on the compass: the rim is the horizon and the middle is overhead. */
const place = (azimuth: number, altitude: number): [number, number] => {
  const r = R * (1 - clamp(altitude, 0, 90) / 90)
  return [Math.sin(azimuth * RAD) * r, -Math.cos(azimuth * RAD) * r]
}
const rim = (azimuth: number, r = R): [number, number] => [Math.sin(azimuth * RAD) * r, -Math.cos(azimuth * RAD) * r]

export default function MapView({ day }: { day: DayLine }) {
  const plan = useApp((s) => s.plan)
  const setPlan = useApp((s) => s.setPlan)
  const camera = useApp((s) => s.scene.camera)
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [pin] = useState(() => Object.assign(document.createElement('div'), { className: 'pinpoint' }))
  const [shadows] = useState(() => Object.assign(document.createElement('canvas'), { width: PIXELS, height: PIXELS }))
  const marker = useRef<Marker | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  const [seen, setSeen] = useState(0)
  const [houses, setHouses] = useState<{ buildings: Building[]; woods: Building[] } | null>(null)
  const spot = useSpot()
  // Only place and time move the sun: turning the camera must not repaint every shadow
  const sun = useMemo(() => sunPosition(planMoment(plan), plan), [plan.lat, plan.lon, plan.date, plan.minutes, plan.zone]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let gone = false
    let m: MapLibre | null = null
    loadStyle(shadows).then((style) => {
      if (gone) return
      const { lat, lon } = useApp.getState().plan
      m = new MapLibre({ container: box.current!, style, center: [lon, lat], zoom: 16.3, maxPitch: 0, attributionControl: { compact: false, customAttribution: '<a href="https://mapterhorn.com/attribution" target="_blank">© Mapterhorn</a>' } })
      m.addControl(new NavigationControl(), 'top-right')
      m.addControl(new ScaleControl({ maxWidth: 110 }), 'bottom-left')
      marker.current = new Marker({ element: pin, pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat([lon, lat]).addTo(m)
      m.on('load', () => setReady(true))
      m.on('click', (e) => standAt(e.lngLat.lat, e.lngLat.lng))
      m.on('moveend', () => setSeen((n) => n + 1))
      m.on('rotate', () => setTurn(m!.getBearing()))
      map.current = m
    }, () => !gone && setFailed(true))
    const ro = new ResizeObserver(() => map.current?.resize())
    ro.observe(box.current!)
    return () => {
      gone = true
      ro.disconnect()
      m?.remove()
      map.current = null
    }
  }, [pin, shadows])

  // Follow the pin, and travel to it when it lands somewhere off the map
  useEffect(() => {
    const m = map.current
    const at: LngLatLike = [plan.lon, plan.lat]
    marker.current?.setLngLat(at)
    if (m && !m.getBounds().contains(at)) m.jumpTo({ center: at, zoom: Math.max(m.getZoom(), 16) })
  }, [plan.lat, plan.lon, ready])

  /** The square of ground that gets shadows: what is on screen, within reason. */
  const patch = useMemo(() => {
    const m = map.current
    if (!m || !ready || m.getZoom() < 13.6) return null
    const c = m.getCenter()
    const [x, y] = toMercator(c.lng, c.lat)
    const b = m.getBounds()
    const [w, n] = toMercator(b.getWest(), b.getNorth())
    const [e, s] = toMercator(b.getEast(), b.getSouth())
    const half = Math.min(Math.max(e - w, s - n) * 0.56, 1200 * metreAt(c.lat))
    return { x: x - half, y: y - half, size: half * 2, lat: c.lat }
  }, [ready, seen])

  useEffect(() => {
    if (!patch) return
    // Shadows can come from buildings well off screen
    const r = 500 * metreAt(patch.lat)
    let gone = false
    const box: [number, number, number, number] = [patch.x - r, patch.y - r, patch.x + patch.size + r, patch.y + patch.size + r]
    Promise.all([buildingsIn(box), woodsIn(box)]).then(([buildings, woods]) => !gone && setHouses({ buildings, woods }), () => {})
    return () => { gone = true }
  }, [patch])

  // Paint the shadows
  useEffect(() => {
    const m = map.current
    if (!m || !ready || !patch || !houses) return
    const id = requestAnimationFrame(() => {
      const g = shadows.getContext('2d')!
      g.clearRect(0, 0, PIXELS, PIXELS)
      const look = { view: { x: patch.x, y: patch.y, scale: PIXELS / patch.size }, w: PIXELS, h: PIXELS }
      // What is known about trees and hills belongs to the pin
      const here = spot.at === keyOf(plan)
      const [trees, land] = here ? [spot.singles, spot.land] : [[], null]
      if (plan.sky !== 'overcast') paintShade(g, { ...houses, trees, land, pin: toMercator(plan.lon, plan.lat) }, sun, patch.lat, look, day.bare, plan.sky === 'hazy' ? 0.26 : 0.5)
      paintTrees(g, trees, patch.lat, look)
      const src = m.getSource('shadows') as CanvasSource | undefined
      if (!src) return
      const at = (x: number, y: number) => fromMercator([patch.x + x * patch.size, patch.y + y * patch.size])
      src.setCoordinates([at(0, 0), at(1, 0), at(1, 1), at(0, 1)])
      src.play()
      m.once('render', () => src.pause())
      m.triggerRepaint()
    })
    return () => cancelAnimationFrame(id)
  }, [sun, plan.sky, patch, houses, ready, shadows, spot.at, spot.singles, spot.land, day.bare]) // eslint-disable-line react-hooks/exhaustive-deps

  // Let the map warm and darken with the evening
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const lit = clamp((sun.altitude + 9) / 15, 0, 1)
    const warm = clamp(1 - Math.abs(sun.altitude - 2) / 7, 0, 1) * (plan.sky === 'overcast' ? 0.2 : 1)
    m.getCanvas().style.filter = `brightness(${(0.42 + 0.52 * lit).toFixed(2)}) sepia(${(warm * 0.42).toFixed(2)}) saturate(${(1 + warm * 0.5).toFixed(2)})`
  }, [sun, plan.sky, ready])

  const held = useRef(false)
  const swing = (e: PointerEvent) => {
    const m = map.current
    if (!held.current || !m) return
    const r = box.current!.getBoundingClientRect()
    const p = m.unproject([e.clientX - r.left, e.clientY - r.top])
    const [x, y] = toMercator(p.lng, p.lat)
    const [px, py] = toMercator(plan.lon, plan.lat)
    if (Math.hypot(x - px, y - py) < metreAt(plan.lat)) return
    const bearing = Math.atan2(x - px, -(y - py)) * DEG
    const heading = Math.round(bearing + 180)
    setPlan({ heading: ((e.shiftKey ? Math.round(heading / 15) * 15 : heading) + 360) % 360 })
  }
  const stop = { onMouseDown: (e: { stopPropagation(): void }) => e.stopPropagation(), onTouchStart: (e: { stopPropagation(): void }) => e.stopPropagation(), onClick: (e: { stopPropagation(): void }) => e.stopPropagation() }

  const arc = day.steps.filter((s) => s.altitude > RISE)
  const runs: { light: string; points: string[] }[] = []
  for (const s of arc) {
    const at = place(s.azimuth, s.altitude).map((v) => v.toFixed(1)).join(' ')
    const last = runs[runs.length - 1]
    if (last?.light === s.light) last.points.push(at)
    else runs.push({ light: s.light, points: [...(last ? [last.points[last.points.length - 1]] : []), at] })
  }
  const up = sun.altitude > RISE
  const [sx, sy] = place(sun.azimuth, sun.altitude)
  const [ex, ey] = rim(sun.azimuth)
  // Drawn length stands for the length of a person's shadow, up to the rim
  const reach = up ? Math.min(R, 16 / Math.tan(Math.max(sun.altitude, 1) * RAD)) : 0
  const [hx, hy] = rim(sun.azimuth + 180, reach)
  const [tanX] = frameTangents(camera)
  const half = Math.atan(tanX) * DEG
  const back = plan.heading + 180
  const [cx, cy] = rim(back, 92)
  const cone = [-half, half].map((a) => {
    const [dx, dy] = rim(plan.heading + a, 250)
    return `${(cx + dx).toFixed(1)} ${(cy + dy).toFixed(1)}`
  })
  const events = ([['sunrise', day.sun.sunrise], ['sunset', day.sun.sunset]] as const).flatMap(([name, t]) => (t === null ? [] : [{ name, t, az: sunPosition(t, plan).azimuth }]))
  const upright = (x: number, y: number) => `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)})`

  return (
    <div className="mapbox">
      <div ref={box} className="map" aria-label="Map. Click to choose where your subject stands." />
      {failed && <p className="photo-wait on-paper"><strong>The map could not load.</strong> Check your internet connection. Sun times and the preview still work.</p>}
      {createPortal(
        <svg viewBox="-200 -200 400 400" width={400} height={400}>
          <circle r={R} className="dial" />
          {Array.from({ length: 36 }, (_, i) => i * 10).map((a) => {
            const [x0, y0] = rim(a)
            const [x1, y1] = rim(a, a % 90 ? (a % 30 ? R - 4 : R - 7) : R - 11)
            return <line key={a} x1={x0} y1={y0} x2={x1} y2={y1} className="dial-tick" />
          })}
          {(['N', 'E', 'S', 'W'] as const).map((l, i) => <text key={l} transform={upright(...rim(i * 90, R + 12))} dy={4} textAnchor="middle" className={`dial-point${i ? '' : ' north'}`}>{l}</text>)}
          <path d={`M${cx} ${cy}L${cone[0]}L${cone[1]}Z`} className="view-cone" />
          {events.map((e) => {
            const [x, y] = rim(e.az)
            return (
              <g key={e.name}>
                <line x1={0} y1={0} x2={x} y2={y} className={`event ${e.name}`} />
                <text transform={upright(...rim(e.az, R + 27))} dy={4} textAnchor="middle" className="event-time">{formatClock(e.t, plan.zone)}</text>
              </g>
            )
          })}
          {runs.map((r, i) => <path key={i} d={`M${r.points.join('L')}`} className={`arc ${r.light}`} />)}
          {up && <line x1={0} y1={0} x2={hx} y2={hy} className="thrown" />}
          {up && <line x1={0} y1={0} x2={ex} y2={ey} className="ray" />}
          {up && <circle cx={sx} cy={sy} r={10} className={`sun ${sunKind(plan.mapShade?.sun ?? 1)}`}><title>{`Sun ${Math.round(sun.altitude)}° up, ${compass(sun.azimuth)}`}</title></circle>}
          <circle r={6.5} className="stand" />
          <g
            className="shooter" transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${plan.heading})`} {...stop}
            onPointerDown={(e) => { e.stopPropagation(); held.current = true; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={swing}
            onPointerUp={() => (held.current = false)} onPointerCancel={() => (held.current = false)}
          >
            <title>Camera. Drag round the pin to change direction.</title>
            <circle r={21} className="hit" />
            <rect x={-10} y={-5} width={20} height={13} rx={2.5} />
            <rect x={-5} y={-13} width={10} height={9} rx={1.5} />
          </g>
        </svg>, pin,
      )}
    </div>
  )
}

/** Marks for the strip: when things happen, as wall-clock minutes. */
export const eventMinutes = (day: DayLine, zone: string) => ({
  sunrise: day.sun.sunrise === null ? null : clockMinutes(day.sun.sunrise, zone),
  sunset: day.sun.sunset === null ? null : clockMinutes(day.sun.sunset, zone),
})
