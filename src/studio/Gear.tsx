import { type FormEvent, type MouseEvent, useMemo, useRef, useState } from 'react'
import { mainChange, partName } from '../engine/boards.ts'
import { type LightSpec, allLights, lightSpec, modifierFor } from '../engine/gear.ts'
import { faces, metered } from '../engine/meter.ts'
import { formatAperture, formatPower } from '../engine/photometry.ts'
import { MY_LIGHT, PANEL_KINDS, newId } from '../engine/presets.ts'
import { NAMES, type SetScene, WHO, isUp, people } from '../engine/scene.ts'
import { useApp } from '../state.ts'
import { Popover } from '../ui/bits.tsx'
import { formatChange } from '../ui/format.ts'
import { tagColor, useChanges, useNow } from './reading.ts'

/** A bracketed pair takes two heads out of the bag. */
const heads = (specId: string): [string, number] => (specId === 'ad200proii-pair' ? [MY_LIGHT, 2] : [specId, 1])

export function inUse(s: SetScene): Record<string, number> {
  const n: Record<string, number> = {}
  for (const l of s.lights) {
    const [id, k] = heads(l.specId)
    n[id] = (n[id] ?? 0) + k
  }
  return n
}

const about = (s: LightSpec) => (s.kind === 'flash' ? `${s.power} Ws` : `${s.power} W LED`)

function CustomForm({ done }: { done: () => void }) {
  const addCustom = useApp((s) => s.addCustom)
  const addLight = useApp((s) => s.addLight)
  const [kind, setKind] = useState<'flash' | 'led'>('flash')
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const power = Number(f.get('power'))
    const figure = Number(f.get('figure')) || undefined
    const name = String(f.get('name')).trim()
    if (!name || !(power > 0)) return
    const id = `my-${newId()}`
    addCustom({ id, name, kind, power, figure })
    addLight(id)
    done()
  }
  return (
    <form className="custom" onSubmit={submit}>
      <label>Name<input name="name" required maxLength={40} autoComplete="off" /></label>
      <div className="row">
        <label>Type
          <select value={kind} onChange={(e) => setKind(e.target.value as 'flash')}>
            <option value="flash">Flash</option><option value="led">LED</option>
          </select>
        </label>
        <label>{kind === 'flash' ? 'Power, Ws' : 'Power, W'}<input name="power" type="number" min={1} max={5000} step="any" required inputMode="decimal" /></label>
      </div>
      <label>{kind === 'flash' ? 'Guide number in metres, if you know it' : 'Lux at 1 m, if you know it'}<input name="figure" type="number" min={1} step="any" inputMode="decimal" /></label>
      <button className="btn primary" type="submit">Add to my kit</button>
    </form>
  )
}

export function AddLight() {
  const { scene, kit, addLight, own, removeCustom, custom } = useApp()
  const [q, setQ] = useState('')
  const [form, setForm] = useState(false)
  const used = inUse(scene)
  const full = scene.lights.length >= 10
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const list = allLights().filter((l) => words.every((w) => `${l.brand} ${l.name} ${about(l)}`.toLowerCase().includes(w)))
    const mine = list.filter((l) => kit[l.id] || (l.id === 'ad200proii-pair' && (kit[MY_LIGHT] ?? 0) >= 2))
    const rest = new Map<string, LightSpec[]>()
    for (const l of list) if (!mine.includes(l)) rest.set(l.brand, [...(rest.get(l.brand) ?? []), l])
    return { mine, rest }
  }, [q, kit, custom]) // eslint-disable-line react-hooks/exhaustive-deps

  const row = (l: LightSpec, close: () => void, mine: boolean) => {
    const have = kit[l.id] ?? 0
    return (
      <li key={l.id}>
        <button type="button" className="add-row" disabled={full} onClick={() => { addLight(l.id); close() }}>
          <span>{l.name}</span><small>{about(l)}{mine && have ? `, ${used[l.id] ?? 0} of ${have} on set` : ''}</small>
        </button>
        {l.custom
          ? <button type="button" className="icon" title={`Forget ${l.name}`} onClick={() => removeCustom(l.id)}>×</button>
          : l.id !== 'ad200proii-pair' && (
            <span className="count" title="How many you own">
              <button type="button" className="icon" aria-label={`Own one fewer ${l.name}`} disabled={!have} onClick={() => own(l.id, have - 1)}>−</button>
              <output>{have}</output>
              <button type="button" className="icon" aria-label={`Own one more ${l.name}`} onClick={() => own(l.id, have + 1)}>+</button>
            </span>
          )}
      </li>
    )
  }

  return (
    <Popover label="Add light" title="Add a light to the set" className="btn primary">
      {(close) => (
        <div className="add">
          {form ? (
            <>
              <button type="button" className="link" onClick={() => setForm(false)}>Back to the list</button>
              <CustomForm done={() => { setForm(false); close() }} />
            </>
          ) : (
            <>
              <input type="search" placeholder="Find a light" aria-label="Find a light" autoFocus={matchMedia('(pointer: fine)').matches} value={q} onChange={(e) => setQ(e.target.value)} />
              {full && <p className="hint">Ten lights is the most one set can hold.</p>}
              <div className="add-list">
                {groups.mine.length > 0 && <h4>My kit</h4>}
                <ul>{groups.mine.map((l) => row(l, close, true))}</ul>
                {[...groups.rest].map(([brand, list]) => (
                  <div key={brand}><h4>{brand}</h4><ul>{list.map((l) => row(l, close, false))}</ul></div>
                ))}
                {!groups.mine.length && !groups.rest.size && <p className="hint">Nothing by that name. You can add it yourself.</p>}
              </div>
              <button type="button" className="link" onClick={() => setForm(true)}>Add a light that is not listed</button>
            </>
          )}
        </div>
      )}
    </Popover>
  )
}

export function GearList() {
  const { scene, reading } = useNow()
  const does = useChanges()
  const { selected, select, edit, addPanel, addPerson, removePerson, kit } = useApp()
  const used = inUse(scene)
  const over = Object.entries(used).filter(([id, n]) => n > (kit[id] ?? 0))
  const is = (kind: string, id?: string) => selected?.kind === kind && (!id || (selected as { id?: string }).id === id)
  const c = scene.camera
  const two = !!scene.second
  // "Add person" and the × for Person 1 take each other's place, so the second half of a double tap would undo the first
  const pressed = useRef(-Infinity)
  const once = (act: () => void) => (e: MouseEvent) => {
    if (e.timeStamp - pressed.current < 500) return
    pressed.current = e.timeStamp
    act()
  }
  return (
    <section className="gear" aria-label="On set">
      <div className="gear-add">
        <AddLight />
        <Popover label="Add reflector or flag" title="Add a reflector, V-flat or flag" className="btn">
          {(close) => (
            <ul className="menu">
              {PANEL_KINDS.map((p) => (
                <li key={p.kind}><button type="button" onClick={() => { addPanel(p.kind); close() }}><i className={`swatch ${p.surface}`} />{p.name}</button></li>
              ))}
            </ul>
          )}
        </Popover>
      </div>
      <ul className="gear-list">
        {scene.lights.map((l, i) => {
          const spec = lightSpec(l.specId)
          const each = faces(reading).map((f) => f.lights[i].lux)
          return (
            <li key={l.id} className={`${is('light', l.id) ? 'on' : ''}${l.on ? '' : ' dim'}`}>
              <button type="button" className="gear-row" aria-pressed={is('light', l.id)} onClick={() => select({ kind: 'light', id: l.id })}>
                <b className="letter" style={{ background: tagColor(l.tag) }}>{l.tag}</b>
                <span className="gear-name">{spec.short}<small>{modifierFor(spec, l.modifierId).short}{l.grid && modifierFor(spec, l.modifierId).grid ? ' with grid' : ''}</small></span>
                <span className="gear-read">{l.on ? formatPower(l.power) : 'off'}<small title={two && l.on ? 'By itself, on Person 1 and on Person 2' : undefined}>{l.on ? (each.some(Boolean) ? each.map((lux) => (lux > 0 ? formatAperture(metered(lux, c)) : '–')).join(' | ') : 'misses') : ''}</small></span>
              </button>
              <button
                type="button" className="icon power" role="switch" aria-checked={l.on} aria-label={`Light ${l.tag}`} title={l.on ? 'Turn off' : 'Turn on'}
                onClick={() => edit((s) => ({ ...s, lights: s.lights.map((x) => (x.id === l.id ? { ...x, on: !x.on } : x)) }))}
              />
            </li>
          )
        })}
        {scene.panels.map((p) => {
          const up = isUp(p)
          const list = does.get(p.id)
          const most = mainChange(p, list)
          // "Reflector 110 cm, silver" is too long for one line beside its reading
          const [, what, which] = /^([^\d,]+),? (.*)$/.exec(p.name) ?? [, p.name, '']
          return (
            <li key={p.id} className={`${is('panel', p.id) ? 'on' : ''}${up ? '' : ' dim'}`}>
              <button type="button" className="gear-row" aria-pressed={is('panel', p.id)} onClick={() => select({ kind: 'panel', id: p.id })}>
                <i className={`swatch ${p.surface}`} /><span className="gear-name">{what}{which && <small>{which}</small>}</span>
                {!up ? <span className="gear-read">off</span> : most ? <span className="gear-read">{formatChange(most.stops)}<small>{partName(most)}</small></span> : <span className="gear-read quiet">{list && 'no change'}</span>}
              </button>
              <button
                type="button" className="icon power" role="switch" aria-checked={up} aria-label={p.name} title={up ? 'Take it off the set' : 'Put it back'}
                onClick={() => edit((s) => ({ ...s, panels: s.panels.map((x) => (x.id === p.id ? { ...x, on: !up } : x)) }))}
              />
            </li>
          )
        })}
        <li className={is('camera') ? 'on' : ''}>
          <button type="button" className="gear-row" aria-pressed={is('camera')} onClick={() => select({ kind: 'camera' })}>
            <i className="swatch cam" /><span className="gear-name">Camera</span><span className="gear-read quiet">{Math.round(c.focal)} mm</span>
          </button>
        </li>
        {people(scene).map((p, i) => {
          const who = WHO[i]
          const { total } = faces(reading)[i]
          return (
            <li key={who} className={is(who) ? 'on' : ''}>
              <button type="button" className="gear-row" aria-pressed={is(who)} onClick={() => select({ kind: who })}>
                <i className="swatch" style={{ background: p.top }} /><span className="gear-name">{two ? NAMES[who] : 'Subject'}</span>
                {two && <span className="gear-read" title="A meter held at this face, with every light on">{total > 0 ? formatAperture(metered(total, c)) : 'no light'}</span>}
              </button>
              {two
                ? <button type="button" className="icon" aria-label={`Take ${NAMES[who]} off the set`} title={`Take ${NAMES[who]} off the set`} onClick={once(() => removePerson(who))}>×</button>
                : <button type="button" className="btn small" title="Put a second person on the set" onClick={once(addPerson)}>Add person</button>}
            </li>
          )
        })}
        <li className={is('set') ? 'on' : ''}>
          <button type="button" className="gear-row" aria-pressed={is('set')} onClick={() => select({ kind: 'set' })}><i className="swatch" style={{ background: scene.where === 'studio' ? scene.backdrop.color : '#71804f' }} /><span className="gear-name">{scene.where === 'studio' ? 'Backdrop and room' : 'Outdoors'}</span></button>
        </li>
      </ul>
      {over.length > 0 && (
        <p className="hint">
          {[
            ...over.filter(([id]) => kit[id]).map(([id, n]) => `You own ${kit[id]} × ${lightSpec(id).short} and this set uses ${n}.`),
            over.some(([id]) => !kit[id]) ? `Not in your kit: ${over.filter(([id]) => !kit[id]).map(([id]) => lightSpec(id).short).join(', ')}.` : '',
          ].join(' ')}
        </p>
      )}
    </section>
  )
}
