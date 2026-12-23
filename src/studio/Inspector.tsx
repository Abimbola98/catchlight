import { useState } from 'react'
import { SKIN } from '../render/assemble.ts'
import { type Modifier, GELS, MODIFIERS, allLights, flashDuration, lightSpec, modifierFor } from '../engine/gear.ts'
import { faceOn, faces, leads, metered, powerFor } from '../engine/meter.ts'
import { GROUNDS } from '../engine/outdoors.ts'
import { formatAperture, formatPower } from '../engine/photometry.ts'
import { type LightItem, NAMES, type PanelItem, type SetScene, type Subject, WHO, type Who, aimPoint, bouncePose, headPoint, standpoint, withPerson } from '../engine/scene.ts'
import { DEG, add, scale, sub, wrap180, yawOf } from '../engine/vec.ts'
import { useApp } from '../state.ts'
import { Angle, Length, Num, Segmented, Select, Toggle } from '../ui/bits.tsx'
import { overUnder, seconds, stopsOf } from '../ui/format.ts'
import { Ring, type Tick } from '../ui/Ring.tsx'
import { CameraPanel } from './Camera.tsx'
import { inTheWay, tagColor, useNow } from './reading.ts'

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

/** Where something stands, measured from the subject, or with two from the one it `follows`: how far, how far round from the lens, how high. */
function Position<T extends { x: number; z: number; height: number }>({ item, scene, onChange, follows = 'both', low = 0.1 }: { item: T; scene: SetScene; onChange: (p: Partial<T>, key: string) => void; follows?: LightItem['aim']; low?: number }) {
  const { camera, second } = scene
  const from = standpoint(follows, scene)
  const dx = item.x - from.x
  const dz = item.z - from.z
  const away = Math.hypot(dx, dz)
  const lens = yawOf(sub([camera.x, 0, camera.z], [from.x, 0, from.z]))
  const round = wrap180(Math.atan2(dx, dz) * DEG - lens)
  const put = (a: number, r: number) => {
    const t = ((r + lens) * Math.PI) / 180
    return { x: from.x + Math.sin(t) * a, z: from.z + Math.cos(t) * a } as Partial<T>
  }
  const whom = !second ? 'the subject' : follows === 'subject' || follows === 'second' ? NAMES[follows] : 'halfway between them'
  return (
    <div className="fields three">
      <Length label="Distance" hint={`Along the floor, from ${whom}. Drag sideways to change.`} value={away} min={0.15} max={15} onChange={(v) => onChange(put(v, round), 'away')} />
      <Length label="Height" value={item.height} min={low} max={6} onChange={(v) => onChange({ height: v } as Partial<T>, 'height')} />
      <Angle label="Angle" hint="Degrees round from the lens. Minus is camera left." value={round} min={-180} max={180} onChange={(v) => onChange(put(away, v), 'round')} />
      {second && <p className="hint whole">Measured from {whom}.</p>}
    </div>
  )
}

function LightPanel({ l }: { l: LightItem }) {
  const now = useNow()
  const { scene, reading } = now
  const { edit, duplicate, removeSelected } = useApp()
  const [short, setShort] = useState<number | null>(null)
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

function PanelPanel({ p }: { p: PanelItem }) {
  const { scene, reading, emitters, outdoors } = useNow()
  const { edit, duplicate, removeSelected } = useApp()
  const set = (q: Partial<PanelItem>, key?: string) => edit((s) => ({ ...s, panels: s.panels.map((x) => (x.id === p.id ? { ...x, ...q } : x)) }), key && `${key}:${p.id}`)
  const each = faces(reading).map((f) => ({ lux: f.panels.find((x) => x.id === p.id)?.lux ?? 0, key: f.key }))
  const key = reading.key ?? reading.second?.key
  const from = key?.id === 'sun' && outdoors
    ? add([p.x, p.height, p.z], scale(outdoors.sunDir, 1000))
    : emitters.find((e) => e.id === key?.id)?.pos
  const c = scene.camera
  return (
    <>
      <header className="insp-head"><i className={`swatch ${p.surface}`} /><h3>{p.name}</h3></header>
      {p.surface !== 'black' && (
        <div className="verdict">
          <p>
            {each.some((f) => f.lux > 0.01) ? each.map(({ lux, key }, i) => (
              <span key={WHO[i]} className="line"><strong>{lux > 0.01 ? formatAperture(metered(lux, c)) : 'None'}</strong> of bounce {scene.second ? `on ${NAMES[WHO[i]]}` : 'at the face'}{lux > 0.01 && key && `, ${Math.log2(key.lux / lux).toFixed(1)} stops under the key`}</span>
            )) : `No light is bouncing to ${scene.second ? 'either face' : 'the face'} from here.`}
          </p>
          {from && <button type="button" className="btn small" onClick={() => set(bouncePose([p.x, p.height, p.z], from, aimPoint('both', scene) ?? headPoint(scene.subject)))}>Aim the bounce</button>}
        </div>
      )}
      {p.surface === 'black' && <p className="hint">Soaks up bounce and blocks light. Put it between a light and whatever should stay dark.</p>}
      <Position item={p} scene={scene} onChange={set} />
      <div className="fields two">
        <Angle label="Turn" value={p.yaw} min={-180} max={180} onChange={(yaw) => set({ yaw }, 'yaw')} />
        <Angle label="Tilt" value={p.pitch} min={-90} max={90} onChange={(pitch) => set({ pitch }, 'pitch')} />
        <Length label="Width" value={p.w} min={0.1} max={6} onChange={(w) => set(p.round ? { w, h: w } : { w }, 'w')} />
        {!p.round && <Length label="Tall" value={p.h} min={0.1} max={4} onChange={(h) => set({ h }, 'h')} />}
      </div>
      <Segmented label="Surface" value={p.surface} options={[{ id: 'white', name: 'White' }, { id: 'silver', name: 'Silver' }, { id: 'gold', name: 'Gold' }, { id: 'black', name: 'Black' }]} onChange={(surface) => set({ surface, name: p.name.replace(/white|silver|gold|black/i, surface) })} />
      <footer className="insp-foot">
        <button type="button" className="btn small" onClick={duplicate}>Mirror a copy</button>
        <button type="button" className="btn small" onClick={removeSelected}>Remove</button>
      </footer>
    </>
  )
}

function SubjectPanel({ who, s }: { who: Who; s: Subject }) {
  const { scene, reading } = useNow()
  const { edit, removePerson } = useApp()
  const c = scene.camera
  const two = !!scene.second
  const { total, ratio, pattern } = faceOn(reading, who)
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
