import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useApp } from '../state.ts'
import { type Now, evenness, inTheWay } from '../studio/reading.ts'
import { Boundary } from '../ui/Boundary.tsx'
import { Segmented } from '../ui/bits.tsx'
import { DayStrip } from './DayStrip.tsx'
import { PlacePanel } from './PlacePanel.tsx'
import { bringLights, dayLine, naturalNow, sunSide, survey, useSpot } from './spot.ts'

/** Knows what the buildings hide at the pin for as long as daylight is in use. */
export function useSurvey(on: boolean) {
  const { lat, lon } = useApp((s) => s.plan)
  useEffect(() => { if (on) void survey({ lat, lon }) }, [on, lat, lon])
}

function useDay() {
  const { lat, lon, date, zone } = useApp((s) => s.plan)
  const { line } = useSpot()
  return useMemo(() => dayLine({ lat, lon, date, zone }, line), [lat, lon, date, zone, line])
}

export function useNatural(on: boolean): Now | null {
  const scene = useApp((s) => s.scene)
  const plan = useApp((s) => s.plan)
  return useMemo(() => (on ? naturalNow(scene, plan) : null), [on, scene, plan])
}

// The map and the 3D view bring big libraries with them, so each is fetched when it is first opened
const MapView = lazy(() => import('./MapView.tsx'))
const CityView = lazy(() => import('./CityView.tsx'))

type View = 'map' | 'city'
const HINTS: Record<View, string> = {
  map: 'Click where your subject stands. Drag the camera round them.',
  city: 'Drag to move round your subject. Go back to the map to move the pin.',
}

export function LocationStage() {
  const day = useDay()
  const [view, setView] = useState<View>('map')
  return (
    <section className="stage" aria-label="Location">
      <div className="stage-view">
        <Boundary key={view} title={view === 'map' ? 'The map did not load.' : 'The 3D view did not load.'} advice="Check your internet connection, then reload the page.">
          <Suspense fallback={<p className="photo-wait">{view === 'map' ? 'Opening the map…' : 'Opening the 3D view…'}</p>}>
            {view === 'map' ? <MapView day={day} /> : <CityView day={day} />}
          </Suspense>
        </Boundary>
      </div>
      <div className="stage-bar">
        <Segmented label="View of the place" value={view} options={[{ id: 'map', name: 'Map' }, { id: 'city', name: '3D' }]} onChange={setView} />
        <span className="hint">{HINTS[view]}</span>
      </div>
    </section>
  )
}
export const LocationStrip = () => <DayStrip day={useDay()} />
export const LocationPanel = () => <PlacePanel day={useDay()} />

/** What this daylight is, under the picture. */
export function DaylightCaption({ now }: { now: Now }) {
  const heading = useApp((s) => s.plan.heading)
  const o = now.outdoors!
  return (
    <div className="caption">
      <div>
        <h2>{o.words.name}{o.altitude > 0 && !o.shaded && o.light.sunLux > 500 ? `, ${sunSide(o.azimuth, heading)}` : ''}</h2>
        <p>{o.words.detail} Natural light only.{now.scene.second && ` ${evenness(now.reading)}.`}</p>
        {inTheWay(now).map((w) => <p key={w.words} className="hint warn">{w.words}</p>)}
      </div>
      <button type="button" className="btn primary" title="Opens the set outdoors in this light, with daylight a stop under your lights and the two together on exposure." onClick={bringLights}>Add my lights</button>
    </div>
  )
}
