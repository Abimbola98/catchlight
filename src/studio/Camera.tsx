import { lightSpec } from '../engine/gear.ts'
import { type FaceReading, brighter, faces, metered } from '../engine/meter.ts'
import { apertureForBoth, depthOfField, focusDistanceOf } from '../engine/optics.ts'
import { APERTURES, ISOS, type Mark, SHUTTERS, flashShutterFactor, formatAperture, formatIso, formatShutter, nearestMark } from '../engine/photometry.ts'
import { type CameraRig, FRAMINGS, type FocusMode, NAMES, cameraFrame, facePoint, frameSubject, middle } from '../engine/scene.ts'
import { dot, sub } from '../engine/vec.ts'
import { useApp } from '../state.ts'
import { Length, Num, Segmented, Select } from '../ui/bits.tsx'
import { formatDepth, formatLength, formatSharpCompact, formatSharpRange, overUnder } from '../ui/format.ts'
import { Ring, type Tick } from '../ui/Ring.tsx'
import { type Now, evenness, gapOf, inTheWay, lightsShown, patternOf, useNow } from './reading.ts'

const ticks = (marks: Mark[], label: (m: Mark) => string): Tick[] => marks.map((m, i) => ({ at: i, size: m.full ? 2 : 0, label: m.full ? label(m) : undefined }))
const F_TICKS = ticks(APERTURES, (m) => m.label)
const T_TICKS = ticks(SHUTTERS, (m) => m.label.replace('1/', ''))
const S_TICKS = ticks(ISOS, (m) => m.label)

/** What the light does on each of two faces. */
function patterns({ scene, reading, outdoors }: Now): string {
  const [a, b] = faces(reading).map((f) => {
    const p = patternOf(f, outdoors)
    return p && `${p.name}${f.key?.id === 'sun' ? ', from the sun' : ''}`
  })
  if (a && a === b) return `${a} on both. ${reading.pattern!.detail}`
  if (a || b) return `${NAMES.subject}: ${a ?? 'no main light'}. ${NAMES.second}: ${b ?? 'no main light'}.`
  return scene.where === 'outdoor' && outdoors ? `${outdoors.words.name}. ${outdoors.words.detail}` : ''
}

/** How the light on the face reads, in words, under the picture. */
export function Caption() {
  const now = useNow()
  const { scene, reading, outdoors } = now
  const pattern = patternOf(reading, outdoors)
  const edit = useApp((s) => s.edit)
  const c = scene.camera
  const two = reading.second
  const lead = brighter(reading)
  const f = metered(lead.total, c)
  const off = lead.total > 0 ? 2 * Math.log2(f / c.aperture) : 0
  const nearest = APERTURES[nearestMark(APERTURES, f)]
  const shown = lightsShown(now)
  const bySun = reading.key?.id === 'sun'
  const [head, detail] = two ? [evenness(reading), patterns(now)] : [
    pattern ? `${pattern.name}${bySun ? ', from the sun' : ''}` : scene.where === 'outdoor' ? outdoors?.words.name ?? 'Daylight' : 'No light on the subject',
    pattern?.detail ?? outdoors?.words.detail,
  ]
  const gear = (r: FaceReading) => !outdoors?.shaded && r.sun < r.sunClear * 0.5
  return (
    <div className="caption">
      <div>
        <h2>{head}</h2>
        <p>{detail}</p>
        {inTheWay(now).map((w) => <p key={w.words} className="hint warn">{w.words}</p>)}
        {shown && <p className="hint warn">{shown}</p>}
        {(gear(reading) || (two && gear(two))) && <p className="warn">Your gear is standing between {!two ? 'them' : !gear(two) ? NAMES.subject : !gear(reading) ? NAMES.second : 'them'} and the sun.</p>}
      </div>
      {Math.abs(off) > 0.25 && f > 0.95 && f < 34 && (
        <button type="button" className="btn small" title={two ? `Sets the aperture to what the meter reads on ${lead === two ? NAMES.second : NAMES.subject}, the brighter face` : 'Sets the aperture to what the meter reads'} onClick={() => edit((s) => ({ ...s, camera: { ...s.camera, aperture: nearest.value } }))}>Expose at f/{nearest.label}</button>
      )}
    </div>
  )
}

/** One face on the meter: its f-number, and how far that is from the camera's setting. */
function Face({ name, total, c }: { name: string; total: number; c: CameraRig }) {
  const f = metered(total, c)
  const off = 2 * Math.log2(f / c.aperture)
  return (
    <div>
      <dt title={name === 'Face' ? 'A meter held at the face, dome towards the camera, with every light on' : `A meter held at the face of ${name}, dome towards the camera, with every light on`}>{name}</dt>
      <dd>{total > 0 ? <>{formatAperture(f)}<small className={Math.abs(off) > 0.5 ? 'warn' : ''}>{overUnder(off)}</small></> : '–'}</dd>
    </div>
  )
}

/** Meter and exposure controls in one strip. */
export function Exposure() {
  const { scene, reading } = useNow()
  const edit = useApp((s) => s.edit)
  const units = useApp((s) => s.units)
  const c = scene.camera
  const set = (p: Partial<CameraRig>, key: string) => edit((q) => ({ ...q, camera: { ...q.camera, ...p } }), `camera:${key}`)
  const { second, gap } = reading
  const f = metered(brighter(reading).total, c)
  const bg = reading.background !== null && reading.background > 0 ? 2 * Math.log2(metered(reading.background, c) / c.aperture) : null
  const ratio = reading.ratio === null ? null : 2 ** reading.ratio
  const flash = scene.lights.some((l) => l.on && lightSpec(l.specId).kind === 'flash')
  const loss = -Math.log2(flashShutterFactor(c.shutter, c.sync, c.hssLoss))
  const dof = depthOfField(c, focusDistanceOf(scene))
  return (
    <section className={`exposure${second ? ' pair' : ''}`} aria-label="Meter and exposure">
      <dl className="meter">
        <Face name={second ? NAMES.subject : 'Face'} total={reading.total} c={c} />
        {second ? (
          <>
            <Face name={NAMES.second} total={second.total} c={c} />
            <div>
              <dt title="How much brighter one face is than the other">Difference</dt>
              <dd>{gap === null ? '–' : Math.abs(gap) < 0.05 ? <>none<small>both the same</small></> : <>{gapOf(gap)}<small className={Math.abs(gap) > 0.5 ? 'warn' : ''}>{NAMES[gap > 0 ? 'subject' : 'second']} brighter</small></>}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt title="Lit side of the face against the shadow side, with the light that comes back off boards, walls and ground">Ratio</dt>
            <dd>{ratio === null || reading.ratio === null ? '–' : <>{reading.ratio < 0.15 ? 'even' : reading.ratio > 6 ? 'over 64:1' : `${ratio.toFixed(ratio < 3 ? 1 : 0)}:1`}<small>{reading.ratio.toFixed(1)} stops</small></>}</dd>
          </div>
        )}
        <div>
          <dt title="Light falling on the backdrop in the picture, against the camera setting">Backdrop</dt>
          <dd>{bg === null ? '–' : <>{bg >= 0 ? '+' : '−'}{Math.abs(bg).toFixed(1)}<small>stops</small></>}</dd>
        </div>
      </dl>
      <Ring
        label="Aperture" value={nearestMark(APERTURES, c.aperture)} min={0} max={APERTURES.length - 1} step={1} pitch={15} ticks={F_TICKS} read={formatAperture(c.aperture)}
        onChange={(i) => set({ aperture: APERTURES[i].value }, 'aperture')}
        ghost={f > 0.9 ? Math.min(APERTURES.length - 1, Math.max(0, Math.log2(f) * 6)) : null} ghostTitle={`The meter says ${formatAperture(f)}${second ? ' for the brighter face' : ''}`}
      >
        <small className="ring-note" title={`Sharp from ${formatSharpRange(dof.near, dof.far, units)}, focused at ${formatLength(dof.focus, units)}`}>
          {Number.isFinite(dof.total) ? `${formatDepth(dof.total, units)} sharp` : formatSharpCompact(dof.near, dof.far, units)}
        </small>
      </Ring>
      <Ring label="Shutter" value={nearestMark(SHUTTERS, c.shutter)} min={0} max={SHUTTERS.length - 1} step={1} pitch={15} ticks={T_TICKS} read={formatShutter(c.shutter)} onChange={(i) => set({ shutter: SHUTTERS[i].value }, 'shutter')}>
        {flash && loss > 0.05 && <small className="warn" title={`Faster than your ${formatShutter(c.sync)} sync speed, so flashes switch to high-speed sync and give ${loss.toFixed(1)} stops less light`}>HSS, flash −{loss.toFixed(1)}</small>}
      </Ring>
      <Ring label="ISO" value={nearestMark(ISOS, c.iso)} min={0} max={ISOS.length - 1} step={1} pitch={15} ticks={S_TICKS} read={formatIso(c.iso)} onChange={(i) => set({ iso: ISOS[i].value }, 'iso')} />
    </section>
  )
}

export function CameraPanel() {
  const scene = useApp((s) => s.scene)
  const edit = useApp((s) => s.edit)
  const units = useApp((s) => s.units)
  const { camera: c } = scene
  const s = middle(scene)
  const set = (p: Partial<CameraRig>, key?: string) => edit((q) => ({ ...q, camera: { ...q.camera, ...p } }), key && `camera:${key}`)
  const away = Math.hypot(c.x - s.x, c.z - s.z)
  const two = !!scene.second
  const focusDist = focusDistanceOf(scene)
  const dof = depthOfField(c, focusDist)
  const frame = cameraFrame(c, s)
  const d1 = dot(sub(facePoint(scene.subject), frame.pos), frame.fwd)
  const d2 = scene.second ? dot(sub(facePoint(scene.second), frame.pos), frame.fwd) : null
  const focusValue: FocusMode = two
    ? (c.focus ?? (d2 !== null && d2 < d1 ? 'second' : 'subject'))
    : (c.focus === 'manual' ? 'manual' : 'subject')
  const in1 = d1 >= dof.near - 1e-4 && d1 <= dof.far + 1e-4
  const in2 = d2 !== null && d2 >= dof.near - 1e-4 && d2 <= dof.far + 1e-4
  const bothF = d2 !== null ? apertureForBoth(c, d1, d2) : 0
  const twoNote = (() => {
    if (!two || d2 === null) return null
    if (in1 && in2) return 'Both faces are sharp.'
    const who = !in1 && !in2 ? 'Both faces are' : `${NAMES[!in1 ? 'subject' : 'second']} is`
    const fix =
      bothF > 0 && bothF <= 32 && bothF > c.aperture * 1.05
        ? ` Close down to ${formatAperture(bothF)} to keep both sharp.`
        : bothF > 0 && bothF <= c.aperture * 1.05 && c.focus !== 'both'
          ? ' Focus on Both to keep both sharp.'
          : ''
    return `${who} soft here.${fix}`
  })()
  return (
    <>
      <header className="insp-head"><h3>Camera</h3></header>
      <div className="field">
        <span className="label">Framing, by moving the camera</span>
        <div className="framing" role="group" aria-label="Framing">
          {FRAMINGS.map((k) => <button key={k.id} type="button" className="btn small" onClick={() => edit((q) => ({ ...q, camera: frameSubject(q.camera, q, k.id) }))}>{k.name}</button>)}
        </div>
      </div>
      <div className="fields three">
        <Num label="Lens" value={c.focal} min={14} max={400} step={5} format={(v) => `${Math.round(v)} mm`} parse={(t) => Number.parseFloat(t)} onChange={(focal) => set({ focal }, 'focal')} />
        <Length
          label="Distance" value={away} min={0.35} max={20}
          onChange={(v) => { const a = Math.atan2(c.x - s.x, c.z - s.z); set({ x: s.x + Math.sin(a) * v, z: s.z + Math.cos(a) * v }, 'away') }}
        />
        <Length label="Height" value={c.height} min={0.1} max={4} onChange={(height) => set({ height }, 'height')} />
      </div>
      <Segmented label="Orientation" value={c.portrait ? 'p' : 'l'} options={[{ id: 'p', name: 'Upright' }, { id: 'l', name: 'Landscape' }]} onChange={(v) => set({ portrait: v === 'p' })} />
      <div className="aim">
        <span className="label">Focus</span>
        <Segmented<FocusMode>
          label="Focus" value={focusValue}
          options={two
            ? [
                { id: 'subject', name: NAMES.subject },
                { id: 'both', name: 'Both', title: 'Splits focus between the two faces so both stay sharp at the widest aperture' },
                { id: 'second', name: NAMES.second },
                { id: 'manual', name: 'Manual', title: 'Holds one distance when you or they move' },
              ]
            : [{ id: 'subject', name: 'Follow the face' }, { id: 'manual', name: 'Manual', title: 'Holds one distance when you or they move' }]}
          onChange={(mode) => {
            if (mode === 'manual') set({ focus: 'manual', focusDistance: Math.round(focusDist * 100) / 100 })
            else if (!two) edit((q) => { const { focus: _, focusDistance: __, ...cam } = q.camera; return { ...q, camera: cam } })
            else set({ focus: mode })
          }}
        />
        {c.focus === 'manual' && (
          <div className="fields">
            <Length label="Focus distance" value={focusDist} min={0.2} max={30} step={0.05} onChange={(focusDistance) => set({ focus: 'manual', focusDistance }, 'focus')} />
          </div>
        )}
        <p className="hint">
          Sharp from {formatSharpRange(dof.near, dof.far, units)}{Number.isFinite(dof.total) ? ` (${formatDepth(dof.total, units)} deep)` : ''}.{twoNote ? ` ${twoNote}` : ''}
        </p>
      </div>
      <div className="fields two">
        <Num label="White balance" value={c.wb} min={2500} max={10000} step={100} format={(v) => `${Math.round(v)} K`} parse={(t) => Number.parseFloat(t)} onChange={(wb) => set({ wb }, 'wb')} />
        <Select label="ND filter" value={String(c.nd)} onChange={(v) => set({ nd: Number(v) })}>{[0, 1, 2, 3, 4, 5, 6, 10].map((n) => <option key={n} value={n}>{n ? `${n} stop${n > 1 ? 's' : ''} (ND${2 ** n})` : 'None'}</option>)}</Select>
      </div>
      <details>
        <summary>My camera body</summary>
        <div className="fields two">
          <Select label="Sensor" value={String(c.sensor)} onChange={(v) => set({ sensor: Number(v) })}>
            <option value="43.8">Medium format, 44 × 33</option><option value="36">Full frame</option><option value="23.5">APS-C</option><option value="22.3">APS-C, Canon</option><option value="17.3">Micro Four Thirds</option>
          </Select>
          <Select label="Flash sync speed" value={String(Math.round(1 / c.sync))} onChange={(v) => set({ sync: 1 / Number(v) })}>{[125, 160, 180, 200, 250, 320, 400, 500].map((n) => <option key={n} value={n}>1/{n}</option>)}</Select>
        </div>
        <Select label="Aperture shape" value={String(c.blades ?? 0)} onChange={(v) => { const n = Number(v); edit((q) => { if (!n) { const { blades: _, ...cam } = q.camera; return { ...q, camera: cam } } return { ...q, camera: { ...q.camera, blades: n } } }) }}>
          <option value="0">Round</option>
          {[5, 6, 7, 8, 9, 11].map((n) => <option key={n} value={n}>{n} blades</option>)}
        </Select>
        <Num label="Stops lost to high-speed sync" hint="What you lose the moment you pass sync speed. Test yours and set it here." value={c.hssLoss} min={0} max={4} step={0.1} format={(v) => v.toFixed(1)} parse={(t) => Number.parseFloat(t)} onChange={(hssLoss) => set({ hssLoss }, 'hss')} />
        <p className="hint">1.5 is an estimate. Meter one of your lights at sync speed and one step past it to find the real figure.</p>
      </details>
    </>
  )
}
