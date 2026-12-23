import { type FormEvent, useState } from 'react'
import { type SkyKind, daylight } from '../engine/atmosphere.ts'
import { type OutdoorPlan, planMoment, sunKind } from '../engine/outdoors.ts'
import { people } from '../engine/scene.ts'
import { compass, formatClock, localDate, sunPosition } from '../engine/sun.ts'
import { RAD } from '../engine/vec.ts'
import { useApp } from '../state.ts'
import { Angle, Segmented, Select } from '../ui/bits.tsx'
import { formatLength } from '../ui/format.ts'
import { counted } from './counted.ts'
import { type DayLine, SKY_NAMES, clockMinutes, landHides, sunSide, survey, useSpot, standAt } from './spot.ts'
import { GROUNDS } from '../engine/outdoors.ts'

interface Found { place_id: number; display_name: string; name: string; lat: string; lon: string }

function Search() {
  const name = useApp((s) => s.plan.name)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [note, setNote] = useState('')
  const find = async (e: FormEvent) => {
    e.preventDefault()
    if (!q.trim()) return
    setNote('Searching…')
    setFound(null)
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q.trim())}`)
      if (!r.ok) throw new Error()
      const list = (await r.json()) as Found[]
      setFound(list)
      setNote(list.length ? '' : 'Nothing found. Try adding the town.')
    } catch {
      setNote('The place search did not answer. Try again in a moment.')
    }
  }
  const pick = (f: Found) => {
    standAt(Number(f.lat), Number(f.lon), f.name || f.display_name.split(',')[0])
    setFound(null)
    setQ('')
  }
  const locate = () => {
    if (!('geolocation' in navigator)) return setNote('This browser cannot share your location.')
    setNote('Finding you…')
    navigator.geolocation.getCurrentPosition(
      (p) => { standAt(p.coords.latitude, p.coords.longitude, 'Where I am'); setNote('') },
      () => setNote('Your browser did not share your location.'),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }
  return (
    <div className="place">
      <h2 title={name}>{name}</h2>
      <form onSubmit={find} role="search">
        <input type="search" value={q} placeholder="Find a place" aria-label="Find a place" onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="icon" title="Use my location" aria-label="Use my location" onClick={locate}>
          <svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="5" /><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3" /></svg>
        </button>
      </form>
      {note && <p className="hint" role="status">{note}</p>}
      {found && found.length > 0 && (
        <ul className="found">
          {found.map((f) => <li key={f.place_id}><button type="button" onClick={() => pick(f)}><span>{f.name || f.display_name.split(',')[0]}</span><small>{f.display_name}</small></button></li>)}
        </ul>
      )}
    </div>
  )
}

const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10)

/** How much cloud is forecast for the chosen hour. Asked for by button only, since it sends the coordinates away. */
async function cloudAt(lat: number, lon: number, date: string, minutes: number): Promise<number | null> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=cloud_cover&timezone=auto&start_date=${date}&end_date=${date}`
  const r = await fetch(url)
  if (!r.ok) return null
  const j = (await r.json()) as { hourly?: { cloud_cover?: (number | null)[] } }
  return j.hourly?.cloud_cover?.[Math.min(23, Math.round(minutes / 60))] ?? null
}

/** What the sun is doing at the pin right now. `hill` is what to call the land when it hides the sun, too. */
function sunHere({ by, sun }: NonNullable<OutdoorPlan['mapShade']>, hill: string): string {
  const kind = sunKind(sun)
  if (!by || kind === 'full') return 'The sun reaches this spot right now.'
  if (by === 'hill') return `${hill.replace('a', 'A')} hides the sun here right now.`
  if (kind === 'none') return `${by === 'building' ? 'A building hides' : 'Trees hide'} the sun here right now${hill && `, and so does ${hill} behind`}.`
  const down = Math.round(-2 * Math.log2(sun)) / 2
  return `The sun comes through trees here right now, about ${down} stop${down === 1 ? '' : 's'} down.`
}

export function PlacePanel({ day }: { day: DayLine }) {
  const { plan, setPlan, units } = useApp()
  const tall = useApp((s) => Math.max(...people(s.scene).map((p) => p.tall)))
  const spot = useSpot()
  const [cloud, setCloud] = useState('')
  const sun = sunPosition(planMoment(plan), plan)
  const today = localDate(Date.now(), plan.zone)
  const jump = (t: number) => setPlan({ minutes: clockMinutes(t, plan.zone) })
  const at = (t: number | null) => (t === null ? null : formatClock(t, plan.zone))

  const moments: { name: string; from: number; to?: number; note: string }[] = []
  const { sunrise, sunset, golden, blue, noon, noonAltitude } = day.sun
  const face = (t: number) => compass(sunPosition(t, plan).azimuth)
  for (const [a, b] of blue) moments.push({ name: 'Blue hour', from: a, to: b, note: '' })
  for (const [a, b] of golden) moments.push({ name: 'Golden hour', from: a, to: b, note: '' })
  if (sunrise !== null) moments.push({ name: 'Sunrise', from: sunrise, note: face(sunrise) })
  if (sunset !== null) moments.push({ name: 'Sunset', from: sunset, note: face(sunset) })
  moments.push({ name: 'Highest sun', from: noon, note: noonAltitude > 0 ? `${Math.round(noonAltitude)}° up` : 'below the horizon' })
  moments.sort((a, b) => a.from - b.from)

  const forecast = async () => {
    setCloud('Asking Open-Meteo…')
    try {
      const c = await cloudAt(plan.lat, plan.lon, plan.date, plan.minutes)
      if (c === null) return setCloud('No forecast for that day yet. It covers about two weeks ahead.')
      const sky: SkyKind = c > 80 ? 'overcast' : c > 35 ? 'hazy' : 'clear'
      setPlan({ sky })
      setCloud(`${Math.round(c)}% cloud forecast at that hour, so the sky is set to ${SKY_NAMES[sky].toLowerCase()}.`)
    } catch {
      setCloud('The forecast did not answer. Try again in a moment.')
    }
  }

  const shade = sun.altitude > 0 && plan.sky !== 'overcast'
  const here = !shade ? null : plan.mapShade === null
    ? (spot.state === 'failed' ? 'The building data could not load, so choose sun or shade yourself.' : 'Checking the buildings…')
    : sunHere(plan.mapShade, !landHides(spot, sun) ? '' : spot.land?.bare ? 'a hill' : 'a hill or something tall far off')
  const turnTo = (offset: number) => setPlan({ heading: Math.round((sun.azimuth + offset + 720) % 360) })
  const light = daylight(sun.altitude, plan.sky)
  return (
    <section className="place-panel" aria-label="Place and time">
      <Search />
      <div className="date">
        <button type="button" className="icon" aria-label="Day before" title="Day before" onClick={() => setPlan({ date: shiftDate(plan.date, -1) })}><svg viewBox="0 0 20 20" width="16" height="16"><path d="M12.5 4L6.5 10l6 6" /></svg></button>
        <input type="date" aria-label="Date" value={plan.date} onChange={(e) => e.target.value && setPlan({ date: e.target.value })} />
        <button type="button" className="icon" aria-label="Day after" title="Day after" onClick={() => setPlan({ date: shiftDate(plan.date, 1) })}><svg viewBox="0 0 20 20" width="16" height="16"><path d="M7.5 4l6 6-6 6" /></svg></button>
        <button type="button" className="btn small" disabled={plan.date === today} onClick={() => setPlan({ date: today })}>Today</button>
      </div>
      <ul className="moments">
        {moments.map((m) => (
          <li key={`${m.name}${m.from}`}>
            <button type="button" onClick={() => jump(m.to ? (m.from + m.to) / 2 : m.from)}>
              <span>{m.name}</span><small>{m.note}</small><b>{at(m.from)}{m.to ? `–${at(m.to)}` : ''}</b>
            </button>
          </li>
        ))}
      </ul>

      <div className="field">
        <span className="label">Sky</span>
        <div className="inline">
          <Segmented label="Sky" value={plan.sky} options={(['clear', 'hazy', 'overcast'] as const).map((id) => ({ id, name: SKY_NAMES[id] }))} onChange={(sky) => { setPlan({ sky }); setCloud('') }} />
          <button type="button" className="btn small" title="Looks up cloud cover from Open-Meteo for this place and hour" onClick={forecast}>Forecast</button>
        </div>
        {cloud && <p className="hint" role="status">{cloud}</p>}
      </div>

      <div className="field">
        <span className="label">Where they stand</span>
        <Segmented label="Sun or shade" value={plan.shade} options={[{ id: 'auto', name: 'As mapped' }, { id: 'open', name: 'In the sun' }, { id: 'shade', name: 'In shade' }]} onChange={(s) => setPlan({ shade: s })} />
        {plan.shade === 'auto' && here && <p className="hint">{here}{spot.floor > 2 ? ` The pin is on a roof ${formatLength(spot.floor, units).replace(/\.\d+ m/, ' m')} up.` : ''}</p>}
      </div>

      <div className="field">
        <span className="label">Camera looks {compass(plan.heading)}{sun.altitude > 0 && `, light ${sunSide(sun.azimuth, plan.heading)}`}</span>
        <div className="inline">
          <button type="button" className="btn small" onClick={() => turnTo(0)}>Backlight</button>
          <button type="button" className="btn small" onClick={() => turnTo(-90)}>Sidelight</button>
          <button type="button" className="btn small" onClick={() => turnTo(180)}>Sun on face</button>
        </div>
      </div>
      <div className="fields two">
        <Angle label="Direction" hint="Compass bearing the lens points along" value={plan.heading} min={0} max={359} onChange={(heading) => setPlan({ heading })} />
        <Select label="Ground" value={plan.ground} onChange={(ground) => setPlan({ ground })}>{GROUNDS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      </div>
      <dl className="facts">
        {sun.altitude > 1 && plan.sky !== 'overcast' && <><dt>Their shadow on the ground</dt><dd>{formatLength(Math.min(99, tall / Math.tan(sun.altitude * RAD)), units)}</dd></>}
        {sun.altitude > 0 && plan.sky !== 'overcast' && <><dt>Colour of the sunlight</dt><dd>{Math.round(light.sunCct / 50) * 50} K</dd></>}
      </dl>
      {spot.state !== 'loading' && (
        <div className="counted">
          <h3>What the shade counts</h3>
          <ul>{counted(spot, plan.lat).notes.map((n) => <li key={n}>{n}</li>)}</ul>
          {[spot.state, spot.hills, spot.trees].includes('failed') && <button type="button" className="btn small" onClick={() => void survey(plan)}>Try again</button>}
        </div>
      )}
    </section>
  )
}
