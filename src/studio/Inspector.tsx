import { useState } from 'react'
import { SKIN } from '../render/assemble.ts'
import { type Change, type Job, VISIBLE, jobsFor, mainChange, partName, partPlace, placeFor } from '../engine/boards.ts'
import { type Modifier, GELS, MODIFIERS, allLights, flashDuration, lightSpec, modifierFor } from '../engine/gear.ts'
import { type Face, faceOn, faces, glance, leads, metered, powerFor } from '../engine/meter.ts'
import { GROUNDS } from '../engine/outdoors.ts'
import { formatAperture, formatPower, formatStops } from '../engine/photometry.ts'
import { type LightItem, NAMES, type PanelItem, type SetScene, type Subject, WHO, type Who, aimPoint, asItStands, boardAim, isUp, standpoint, standsAlone, withPerson } from '../engine/scene.ts'
import { shows, viewOf } from '../engine/space.ts'
import { DEG, sub, wrap180, yawOf } from '../engine/vec.ts'
import { outOfShot } from '../render/inShot.ts'
import { useApp } from '../state.ts'
import { Angle, Length, Num, Segmented, Select, Toggle } from '../ui/bits.tsx'
import { formatChange, formatLength, overUnder, seconds, stopsOf } from '../ui/format.ts'
import { Ring, type Tick } from '../ui/Ring.tsx'
import { CameraPanel } from './Camera.tsx'
import { inPicture, inTheWay, mainOn, movedOut, patternOf, tagColor, useChanges, useNow, workOut } from './reading.ts'

const byGroup = <T,>(list: T[], key: (t: T) => string) => {
  const m = new Map<string, T[]>()
  for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x])
  return [...m]
}

const POWER_TICKS = (min: number): Tick[] =>
  Array.from({ length: -min * 10 + 1 }, (_, i) => {
    const s = i / 10 + min
    const whole = i % 10 === 0
    return { at: Math.round(s * 10) / 10, size: whole ? 2 : i % 5 === 0 ? 1 : 0, label: whole ? `1/${2 ** -Math.round(s)}` : undefined }
  })

/**
 * Where something stands, measured from the subject, or with two from the one it `follows`: how far, how far round from
 * the lens, how high. `home` is where it was put, if it has moved since: changing one number keeps the others from there.
 */
function Position<T extends { x: number; z: number; height: number }>({ item, home = item, scene, onChange, follows = 'both', low = 0.1 }: { item: T; home?: T; scene: SetScene; onChange: (p: Partial<T>, key: string) => void; follows?: LightItem['aim']; low?: number }) {
  const { camera, second } = scene
  const from = standpoint(follows, scene)
  const lens = yawOf(sub([camera.x, 0, camera.z], [from.x, 0, from.z]))
  const place = (o: T) => ({ away: Math.hypot(o.x - from.x, o.z - from.z), round: wrap180(Math.atan2(o.x - from.x, o.z - from.z) * DEG - lens) })
  const now = place(item)
  const kept = place(home)
  const put = (a: number, r: number) => {
    const t = ((r + lens) * Math.PI) / 180
    return { x: from.x + Math.sin(t) * a, z: from.z + Math.cos(t) * a } as Partial<T>
  }
  const whom = !second ? 'the subject' : follows === 'subject' || follows === 'second' ? NAMES[follows] : 'halfway between them'
  return (
    <div className="fields three">
      <Length label="Distance" hint={`Along the floor, from ${whom}. Drag sideways to change.`} value={now.away} min={0.15} max={15} onChange={(v) => onChange(put(v, kept.round), 'away')} />
      <Length label="Height" value={item.height} min={low} max={6} onChange={(v) => onChange({ height: v } as Partial<T>, 'height')} />
      <Angle label="Angle" hint="Degrees round from the lens. Minus is camera left." value={now.round} min={-180} max={180} onChange={(v) => onChange(put(kept.away, v), 'round')} />
      {second && <p className="hint whole">Measured from {whom}.</p>}
    </div>
  )
}

export function LightPanel({ l }: { l: LightItem }) {
  const now = useNow()
  const { scene, reading } = now
  const { scene: saved, plan, units, edit, duplicate, removeSelected } = useApp()
  const [short, setShort] = useState<number | null>(null)
  /** What came of moving it out of the picture, with no words if there was no room. It goes for the set as it was then, and not once anything has changed. */
  const [out, setOut] = useState<{ on: SetScene; words: string | null } | null>(null)
  const spec = lightSpec(l.specId)
  const mod = modifierFor(spec, l.modifierId)
  const two = !!scene.second
  const each = faces(reading).map((q) => q.lights.find((x) => x.id === l.id)!)
  const lead = leads(reading, l)
  const r = each[WHO.indexOf(lead)]
  const c = scene.camera
  const f = metered(r.lux, c)
  const over = (lux: number) => (lux > 0 ? 2 * Math.log2(metered(lux, c) / c.aperture) : 0)
  const set = (p: Partial<LightItem>, key?: string) => {
    setShort(null)
    edit((s) => ({ ...s, lights: s.lights.map((x) => (x.id === l.id ? { ...x, ...p } : x)) }), key && `${key}:${l.id}`)
  }
  const match = () => {
    const p = powerFor(scene, l.id, c.aperture * 2 ** (c.nd / 2))
    if (!p) return
    set({ power: p.power, on: true })
    setShort(p.short > 0.05 ? p.short : null)
  }
  const moveOut = () => {
    const to = outOfShot(scene, l.id)
    if (to) set({ x: to.x, z: to.z, height: to.height })
    const on = useApp.getState().scene
    setOut({ on, words: to && movedOut(now, workOut(on, plan), l.id, units) })
  }
  const done = out?.on === saved ? out : null
  const t01 = flashDuration(spec, l.power)
  const groups: [string, Modifier[]][] = [[`Comes with the ${spec.short}`, spec.own], ...byGroup(MODIFIERS, (m) => m.group)]
  return (
    <>
      <header className="insp-head">
        <b className="letter" style={{ background: tagColor(l.tag) }}>{l.tag}</b>
        <h3>{spec.name}</h3>
        <Toggle label={l.on ? 'On' : 'Off'} on={l.on} onChange={(on) => set({ on })} />
      </header>
      <Ring
        label="Power" value={l.power} min={spec.minStops} max={0} step={0.1} pitch={42} ticks={POWER_TICKS(spec.minStops)} read={formatPower(l.power)}
        onChange={(power) => set({ power }, 'power')} disabled={!l.on}
      />
      <div className="verdict">
        <p>
          {!l.on ? 'This light is off.' : two ? each.map((q, i) => (
            <span key={WHO[i]} className="line">{q.lux > 0 ? <><strong>{formatAperture(metered(q.lux, c))}</strong> on {NAMES[WHO[i]]}{q.role === 'background' ? ', mostly missing them' : `, ${overUnder(over(q.lux))}`}</> : `It does not reach ${NAMES[WHO[i]]}.`}</span>
          )) : r.lux > 0 ? <><strong>{formatAperture(f)}</strong> by itself{r.role === 'background' ? ', mostly missing them' : `, ${overUnder(over(r.lux))}`}</> : 'It does not reach the subject.'}
        </p>
        <button type="button" className="btn small" title={two ? `For ${NAMES[lead]}` : undefined} onClick={match}>Set to {formatAperture(c.aperture)}</button>
      </div>
      {inTheWay(now).filter((w) => w.id === l.id).map((w) => <p key={w.words} className="hint warn">{w.words}</p>)}
      {short !== null && <p className="hint warn">Full power is {short.toFixed(1)} stops short. Move it closer, open up, or raise the ISO.</p>}
      {inPicture(now).some((x) => x.id === l.id) ? (
        <div className="verdict">
          <p className="hint warn" role={done ? 'status' : undefined}>Part of it is in the picture{l.on ? '' : ', even though it is off'}{done ? ', and there is no room to move it out' : ''}.</p>
          {!done && <button type="button" className="btn small" title="Moves it up, down or to one side, just far enough" onClick={moveOut}>Move it out</button>}
        </div>
      ) : done?.words && <p className="hint" role="status">{done.words}</p>}

      <Select label="Modifier" value={mod.id} onChange={(id) => set({ modifierId: id })}>
        {groups.map(([g, list]) => <optgroup key={g} label={g}>{list.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>)}
      </Select>
      {(mod.grid || (mod.shape === 'rect' && mod.w !== mod.h)) && (
        <div className="toggles">
          {mod.grid && <Toggle label="Grid" on={l.grid} onChange={(grid) => set({ grid })} title="Narrows the beam and keeps light off the background" />}
          {mod.shape === 'rect' && mod.w !== mod.h && <Toggle label="On its side" on={l.turned} onChange={(turned) => set({ turned })} />}
        </div>
      )}

      <Position item={l} scene={scene} follows={l.aim} onChange={set} />
      <div className="aim">
        {two && <span className="label">Points at</span>}
        <Segmented<LightItem['aim']>
          label="Aim" value={l.aim}
          options={two
            ? [{ id: 'subject', name: NAMES.subject }, { id: 'both', name: 'Both', title: 'Halfway between the two faces' }, { id: 'second', name: NAMES.second }, { id: 'free', name: 'Fixed', title: 'Stays as it is when they move' }]
            : [{ id: 'subject', name: 'Follow the face' }, { id: 'free', name: 'Fixed aim' }]}
          onChange={(aim) => {
            // Start a fixed aim from wherever it points now
            const h = aim === 'free' ? aimPoint(l.aim, scene) : null
            const d = h && sub(h, [l.x, l.height, l.z])
            set(d ? { aim, yaw: Math.round(yawOf(d)), pitch: Math.round(Math.atan2(d[1], Math.hypot(d[0], d[2])) * DEG) } : { aim })
          }}
        />
        {l.aim === 'free' && (
          <div className="fields two">
            <Angle label="Turn" hint="0 faces the camera; positive turns to camera right" value={l.yaw} min={-180} max={180} onChange={(yaw) => set({ yaw }, 'yaw')} />
            <Angle label="Tilt" hint="Above or below level" value={l.pitch} min={-90} max={90} onChange={(pitch) => set({ pitch }, 'pitch')} />
          </div>
        )}
      </div>

      <div className="fields two">
        <Select label="Gel" value={l.gel} onChange={(gel) => set({ gel })}>{GELS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
        <Select label="Light" value={l.specId} onChange={(specId) => set({ specId, power: Math.max(l.power, lightSpec(specId).minStops) })}>
          {byGroup(allLights(), (x) => x.brand).map(([b, list]) => <optgroup key={b} label={b}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}
        </Select>
      </div>
      {spec.cctRange && <Num label="Colour temperature" value={l.cct ?? spec.cct} min={spec.cctRange[0]} max={spec.cctRange[1]} step={100} format={(v) => `${Math.round(v)} K`} parse={(t) => Number.parseFloat(t)} onChange={(cct) => set({ cct }, 'cct')} />}

      <details>
        <summary>Match my meter, and flash facts</summary>
        <p className="hint">Metered this light for real{two && `, at ${NAMES[lead]}’s face`}? Type the f-number you got and the app corrects itself for this light.</p>
        <div className="fields two">
          <Num
            label="My meter says f/" value={f} min={0.7} max={90} step={0.1} format={(v) => (r.lux > 0 ? formatAperture(v) : '')} parse={(t) => Number.parseFloat(t.replace(/^f\/?/i, '').replace(',', '.')) || null}
            onChange={(v) => r.lux > 0 && set({ trim: Math.round((l.trim + 2 * Math.log2(v / f)) * 100) / 100 })}
          />
          <div className="field"><label>Correction</label><button type="button" className="btn small" disabled={!l.trim} onClick={() => set({ trim: 0 })}>{l.trim ? `${l.trim > 0 ? '+' : '−'}${Math.abs(l.trim).toFixed(1)}, clear` : 'none'}</button></div>
        </div>
        <dl className="facts">
          {spec.kind === 'flash' && t01 && <><dt>Flash length at this power</dt><dd>about {seconds(t01)}</dd></>}
          {spec.recycle && <><dt>Recycle at this power</dt><dd>about {(spec.recycle * 2 ** l.power + 0.01).toFixed(l.power < -2 ? 2 : 1)} s</dd></>}
          <dt>Output figure</dt><dd>{spec.basis}</dd>
        </dl>
      </details>
      <footer className="insp-foot">
        <button type="button" className="btn small" onClick={duplicate}>Mirror a copy</button>
        <button type="button" className="btn small" onClick={removeSelected}>Remove</button>
      </footer>
    </>
  )
}

const DARKEN: Record<Exclude<Job, 'fill'>, string> = { backdrop: 'Backdrop', clothes: 'Clothes', shadow: 'Shadow side', face: 'Face' }

/** Why a board stayed where it was. */
function noPlace({ job, who }: { job: Job; who: Who | 'both' }, p: PanelItem, scene: SetScene, everyone: Face[]): string {
  const name = scene.second && who !== 'both' ? NAMES[who] : null
  if (job === 'fill') {
    if (!glance({ ...p, aim: 'light', onto: who }, scene, everyone)) return name ? `No light reaches ${name}, so there is nothing for it to catch.` : 'There is no light on the set for it to catch.'
    return scene.second && who === 'both' ? 'Nowhere out of the picture helps both of them. Try it for one.' : 'There is no clear space for it out of the picture.'
  }
  const what = job === 'backdrop' || !name ? `the ${partName({ part: job })}` : partName({ part: job, who: who as Who })
  if (job !== 'shadow') return `Nowhere out of the picture keeps light off ${what}.`
  return `Nowhere out of the picture makes ${what} darker.${scene.where === 'studio' ? ' A black board helps most in a small, pale room, where light comes back off the walls.' : ''}`
}

function PanelPanel({ p }: { p: PanelItem }) {
  const { scene, reading, emitters, outdoors } = useNow()
  const does = useChanges().get(p.id)
  const { scene: saved, units, edit, duplicate, removeSelected } = useApp()
  const two = !!scene.second
  const home = saved.panels.find((x) => x.id === p.id) ?? p
  const moved = Math.hypot(p.x - home.x, p.z - home.z, p.height - home.height)
  /** The job that nowhere does, and for whom. */
  const [stuck, setStuck] = useState<{ job: Job; who: Who | 'both' } | null>(null)
  const set = (q: Partial<PanelItem>, key?: string) => {
    setStuck(null)
    edit((s) => ({ ...s, panels: s.panels.map((x) => (x.id === p.id ? { ...x, ...q } : x)) }), key && `${key}:${p.id}`)
  }
  const black = p.surface === 'black'
  const aim = boardAim(p, scene)
  const follows = aim !== 'free'
  const ambient = outdoors?.ambient ?? null
  const jobs = jobsFor(scene, ambient)
  const move = (job: Job, who: Who | 'both') => {
    const to = placeFor(job, p, scene, ambient, emitters, who)
    if (to) set({ x: to.x, z: to.z, height: to.height, yaw: to.yaw, pitch: to.pitch, aim: to.aim, ...(to.onto && { onto: to.onto }), on: true })
    else setStuck({ job, who })
  }
  const up = isUp(p)
  const most = mainChange(p, does)
  const each = faces(reading).map((f) => ({ lux: f.panels.find((x) => x.id === p.id)?.lux ?? 0, key: mainOn(f, outdoors) }))
  const rows = (list: Change[]) => list.map((c) => (
    <div key={c.part} className={Math.abs(c.stops) < VISIBLE ? 'same' : undefined}><dt>{partName({ part: c.part })}</dt><dd>{Math.abs(c.stops) < 0.05 ? '0' : formatStops(c.stops)}</dd></div>
  ))
  return (
    <>
      <header className="insp-head">
        <i className={`swatch ${p.surface}`} /><h3>{p.name}</h3>
        <Toggle label={up ? 'On' : 'Off'} on={up} onChange={(on) => set({ on })} title="Turn it off and on to compare" />
      </header>
      <div className="verdict">
        <p>{!up ? 'It is off the set. Turn it on to compare.' : most ? <><strong>{formatChange(most.stops)}</strong> {partPlace(most)}</> : does && 'It changes nothing you could see from here.'}</p>
        {!black && <button type="button" className="btn small" onClick={() => move('fill', (two && p.onto) || 'subject')} title="Finds a place out of the picture where it opens the shadows">Best spot</button>}
      </div>
      {black && (
        <div className="field">
          <span className="label">Move it to darken</span>
          {two ? (
            <>
              {jobs.includes('backdrop') && <div className="jobs"><button type="button" className="btn small" onClick={() => move('backdrop', 'both')}>{DARKEN.backdrop}</button></div>}
              {WHO.map((who) => (
                <div key={who} className="jobs" role="group" aria-label={NAMES[who]}>
                  <h4>{NAMES[who]}</h4>
                  {jobs.filter((job) => job !== 'backdrop').map((job) => <button key={job} type="button" className="btn small" onClick={() => move(job, who)}>{DARKEN[job as Exclude<Job, 'fill'>]}</button>)}
                </div>
              ))}
            </>
          ) : <div className="jobs">{jobs.map((job) => <button key={job} type="button" className="btn small" onClick={() => move(job, 'subject')}>{DARKEN[job as Exclude<Job, 'fill'>]}</button>)}</div>}
        </div>
      )}
      {stuck && <p className="hint warn" role="status">{noPlace(stuck, p, scene, reading.everyone)}</p>}
      {up && does && (
        <div className="field">
          <span className="label">What it changes, in stops</span>
          {two ? (
            <div className="does-two">
              {WHO.map((who) => <div key={who}><h4>{NAMES[who]}</h4><dl className="does">{rows(does.filter((c) => c.who === who))}</dl></div>)}
              {does.some((c) => !c.who) && <dl className="does">{rows(does.filter((c) => !c.who))}</dl>}
            </div>
          ) : <dl className="does">{rows(does)}</dl>}
        </div>
      )}
      <Position item={p} home={home} scene={scene} follows={aim} onChange={set} />
      {moved > 0.005 && <p className="hint">It has moved {formatLength(moved, units)} to stay out of the picture.</p>}
      {up && shows(viewOf(scene), p) && <p className="hint warn">Part of it is in the picture{follows ? ', and there is no room to move it out' : ''}.</p>}
      {!black && (two ? (
        <div className="aim">
          <span className="label">Throws light on</span>
          <Segmented<LightItem['aim']>
            label="Throws light on" value={aim}
            options={[{ id: 'subject', name: NAMES.subject }, { id: 'both', name: 'Both', title: 'Halfway between the two faces' }, { id: 'second', name: NAMES.second }, { id: 'free', name: 'Fixed', title: 'Stays as it is when they or the lights move' }]}
            onChange={(onto) => set(onto === 'free' ? asItStands(p) : { aim: 'light', onto })}
          />
        </div>
      ) : (
        // A fixed aim starts from wherever it stands now
        <Segmented
          label="Aim" value={follows ? 'light' : 'free'} options={[{ id: 'light', name: 'Follow the light', title: 'Keeps it turned so that the main light glances on to the face, and out of the picture' }, { id: 'free', name: 'Fixed aim' }]}
          onChange={(aim) => set(aim === 'free' ? asItStands(p) : { aim })}
        />
      ))}
      <div className="fields two">
        {!follows && <Angle label="Turn" hint="0 faces the camera; positive turns to camera right" value={p.yaw} min={-180} max={180} onChange={(yaw) => set({ yaw }, 'yaw')} />}
        {!follows && (!standsAlone(p) || p.pitch !== 0) && <Angle label="Tilt" hint="Above or below level" value={p.pitch} min={-90} max={90} onChange={(pitch) => set({ pitch }, 'pitch')} />}
        <Length label="Width" value={p.w} min={0.1} max={6} onChange={(w) => set(p.round ? { w, h: w } : { w }, 'w')} />
        {!p.round && <Length label="Tall" value={p.h} min={0.1} max={4} onChange={(h) => set({ h }, 'h')} />}
      </div>
      <Segmented
        label="Surface" value={p.surface} options={[{ id: 'white', name: 'White' }, { id: 'silver', name: 'Silver' }, { id: 'gold', name: 'Gold' }, { id: 'black', name: 'Black' }]}
        onChange={(surface) => set({
          surface, name: p.name.replace(/white|silver|gold|black/i, surface),
          // Black has nothing to throw, so it stays as it stands. Turned back to a reflecting side, it looks for the light.
          ...(surface === 'black' ? asItStands(p) : black ? { aim: 'light', ...(two && !p.onto && { onto: 'both' }) } : {}),
        })}
      />
      {up && !black && each.some((f) => f.lux > 0.01) && (
        <dl className="facts">
          <dt>Its bounce alone, metered at {two ? 'each face' : 'the face'}</dt>
          {each.map(({ lux, key }, i) => {
            const under = key ? Math.log2(lux / key.lux) : 0
            return (
              <dd key={WHO[i]}>
                {two && `${NAMES[WHO[i]]}: `}{lux > 0.01 ? formatAperture(metered(lux, scene.camera)) : 'none'}{lux > 0.01 && key && (Math.abs(under) < 0.15 ? ', level with the main light' : `, ${overUnder(under)} the main light`)}
              </dd>
            )
          })}
        </dl>
      )}
      <footer className="insp-foot">
        <button type="button" className="btn small" onClick={duplicate}>Mirror a copy</button>
        <button type="button" className="btn small" onClick={removeSelected}>Remove</button>
      </footer>
    </>
  )
}

function SubjectPanel({ who, s }: { who: Who; s: Subject }) {
  const { scene, reading, outdoors } = useNow()
  const { edit, removePerson } = useApp()
  const c = scene.camera
  const two = !!scene.second
  const face = faceOn(reading, who)
  const { total, ratio } = face
  const pattern = patternOf(face, outdoors)
  const set = (p: Partial<Subject>, key?: string) => edit((q) => withPerson(q, who, p), key && `${who}:${key}`)
  return (
    <>
      <header className="insp-head"><h3>{two ? NAMES[who] : 'Subject'}</h3></header>
      {two && (
        <div className="verdict">
          <p>
            <span className="line">{total > 0 ? <><strong>{formatAperture(metered(total, c))}</strong> at the face, {overUnder(2 * Math.log2(metered(total, c) / c.aperture))}</> : 'No light reaches this face.'}</span>
            {pattern && <span className="line">{pattern.name}{ratio !== null && (ratio < 0.15 ? ', even across the face' : `, ${stopsOf(ratio)} across the face`)}. {pattern.detail}</span>}
          </p>
        </div>
      )}
      <div className="fields three">
        <Angle label="Body" hint="0 faces the camera" value={s.yaw} min={-180} max={180} onChange={(yaw) => set({ yaw }, 'yaw')} />
        <Angle label="Head turn" hint="Relative to the body" value={s.headYaw} min={-70} max={70} onChange={(headYaw) => set({ headYaw }, 'head')} />
        <Angle label="Head tilt" value={s.headPitch} min={-25} max={25} onChange={(headPitch) => set({ headPitch }, 'nod')} />
      </div>
      <label className="range">Turn the head<input type="range" min={-70} max={70} value={s.headYaw} onChange={(e) => set({ headYaw: Number(e.target.value) }, 'head')} /></label>
      <div className="field">
        <span className="label">Skin tone</span>
        <div className="tones" role="radiogroup" aria-label="Skin tone">
          {SKIN.map((k, i) => (
            <button
              key={k.name} type="button" role="radio" aria-checked={s.skin === i} title={k.name} aria-label={k.name}
              style={{ background: `rgb(${k.rgb.map((v) => Math.round(255 * Math.min(1, 1.055 * (v * 1.25) ** (1 / 2.4) - 0.055))).join(' ')})` }} onClick={() => set({ skin: i })}
            />
          ))}
        </div>
      </div>
      <div className="fields three">
        <Select label="Hair" value={s.hair} onChange={(hair) => set({ hair: hair as Subject['hair'] })}><option value="short">Short</option><option value="long">Long</option><option value="none">None</option></Select>
        <div className="field"><label htmlFor="hair-c">Hair colour</label><input id="hair-c" type="color" value={s.hairColor} onChange={(e) => set({ hairColor: e.target.value }, 'hair')} /></div>
        <div className="field"><label htmlFor="top-c">Top</label><input id="top-c" type="color" value={s.top} onChange={(e) => set({ top: e.target.value }, 'top')} /></div>
      </div>
      <Length label="Height" value={s.tall} min={0.9} max={2.1} step={0.01} onChange={(tall) => set({ tall }, 'tall')} />
      {two && <footer className="insp-foot"><button type="button" className="btn small" onClick={() => removePerson(who)}>Remove</button></footer>}
    </>
  )
}

const PAPERS: [string, string][] = [
  ['White', '#f0efec'], ['Dove grey', '#b7b5b0'], ['Storm grey', '#77777a'], ['Charcoal', '#3b3b3d'], ['Black', '#141415'], ['Beige', '#cbb79c'], ['Terracotta', '#b4654a'], ['Olive', '#6b6b45'], ['Teal', '#2f6a6c'], ['Navy', '#24324d'], ['Burgundy', '#5e2230'],
]
const WALLS: [string, string][] = [['White', '#e9e8e4'], ['Grey', '#8f8f90'], ['Black', '#1b1b1c'], ['Cream', '#dccfb4'], ['Brick', '#8a4b3a']]

function SetPanel() {
  const scene = useApp((s) => s.scene)
  const { edit, plan, setPlan, setMode } = useApp()
  const { outdoors, reading } = useNow()
  const { backdrop: b, room: r } = scene
  const back = (p: Partial<typeof b>, key?: string) => edit((s) => ({ ...s, backdrop: { ...s.backdrop, ...p } }), key && `backdrop:${key}`)
  const walls = (p: Partial<typeof r>, key?: string) => edit((s) => ({ ...s, room: { ...s.room, ...p } }), key && `room:${key}`)
  return (
    <>
      <header className="insp-head"><h3>{scene.where === 'studio' ? 'Backdrop and room' : 'Outdoors'}</h3></header>
      <Segmented label="Where" value={scene.where} options={[{ id: 'studio', name: 'Studio' }, { id: 'outdoor', name: 'Outdoors' }]} onChange={(where) => edit((s) => ({ ...s, where }))} />
      {scene.where === 'outdoor' && outdoors ? (
        <>
          <p className="hint">{outdoors.words.name} in {plan.name}. {outdoors.words.detail}</p>
          <dl className="facts">
            <dt>Sun and sky at the face</dt><dd>{faces(reading).map((f, i) => `${scene.second ? `${NAMES[WHO[i]]} ` : ''}${formatAperture(metered(f.ambient, scene.camera))}`).join(', ')} at this shutter speed</dd>
          </dl>
          <Select label="Ground" value={plan.ground} onChange={(ground) => setPlan({ ground })}>{GROUNDS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
          <button type="button" className="btn" onClick={() => setMode('location')}>Change place or time</button>
        </>
      ) : (
        <>
          <Toggle label="Paper backdrop" on={b.on} onChange={(on) => back({ on })} />
          {b.on && (
            <>
              <div className="papers" role="group" aria-label="Paper colour">
                {PAPERS.map(([n, c]) => <button key={c} type="button" title={n} aria-label={n} aria-pressed={b.color === c} style={{ background: c }} onClick={() => back({ color: c })} />)}
                <input type="color" aria-label="Another colour" title="Another colour" value={b.color} onChange={(e) => back({ color: e.target.value }, 'color')} />
              </div>
              <div className="fields two">
                <Length label="Behind subject" value={b.distance} min={0.4} max={8} onChange={(distance) => back({ distance }, 'distance')} />
                <Length label="Width" value={b.width} min={1} max={6} onChange={(width) => back({ width }, 'width')} />
              </div>
            </>
          )}
          <Toggle label="Walls and ceiling" on={r.on} onChange={(on) => walls({ on })} title="Light walls bounce light back and soften the shadows" />
          {r.on && (
            <>
              <div className="papers" role="group" aria-label="Wall colour">
                {WALLS.map(([n, c]) => <button key={c} type="button" title={n} aria-label={n} aria-pressed={r.color === c} style={{ background: c }} onClick={() => walls({ color: c })} />)}
                <input type="color" aria-label="Another wall colour" title="Another colour" value={r.color} onChange={(e) => walls({ color: e.target.value }, 'color')} />
              </div>
              <div className="fields three">
                <Length label="Room width" value={r.w} min={2} max={20} onChange={(w) => walls({ w }, 'w')} />
                <Length label="Length" value={r.d} min={2.5} max={25} onChange={(d) => walls({ d }, 'd')} />
                <Length label="Ceiling" value={r.h} min={2} max={8} onChange={(h) => walls({ h }, 'h')} />
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}

export function Inspector() {
  const { scene } = useNow()
  const sel = useApp((s) => s.selected)
  const light = sel?.kind === 'light' && scene.lights.find((l) => l.id === sel.id)
  const panel = sel?.kind === 'panel' && scene.panels.find((p) => p.id === sel.id)
  const who = sel?.kind === 'subject' || sel?.kind === 'second' ? sel.kind : null
  const person = who && scene[who]
  return (
    <section className="inspector" aria-label="Settings for what is selected">
      {light ? <LightPanel key={light.id} l={light} /> : panel ? <PanelPanel key={panel.id} p={panel} /> : sel?.kind === 'camera' ? <CameraPanel /> : who && person ? <SubjectPanel key={who} who={who} s={person} /> : sel?.kind === 'set' ? <SetPanel /> : (
        <p className="hint">Pick something above, or on the plan, to change it.</p>
      )}
    </section>
  )
}
