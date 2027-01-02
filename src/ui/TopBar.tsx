import { type ChangeEvent, useEffect, useRef, useState } from 'react'
import { type CustomLight, customSpec, lightSpec } from '../engine/gear.ts'
import { MY_LIGHT, RECIPES, buildRecipe } from '../engine/presets.ts'
import { registerPhotoPicker, useReference } from '../match/reference.ts'
import { isScene, useApp } from '../state.ts'
import { useSync } from '../sync/client.ts'
import { PLACE } from '../sync/place.ts'
import { Popover, Segmented } from './bits.tsx'

const LIVE = 'https://catchlight-studio.vercel.app'

/** What the other copies say of themselves: the mark beside the name, and a note in the menu. The live site has neither. */
const APART =
  PLACE === 'test' ? { mark: 'Test link', note: 'This is a test link. Set-ups saved here do not reach the live site.' }
  : PLACE === 'here' ? { mark: 'On this computer', note: 'This copy runs on this computer. Set-ups saved here stay on it and do not reach the live site.' }
  : null

const others = PLACE === 'test' ? 'the other test links' : 'your other devices'
const SHARING = {
  asking: `Checking ${others}…`,
  sending: `Sharing with ${others}…`,
  same: `Your set-ups are shared with ${others}.`,
  offline: `No connection. Your set-ups are kept here, and shared with ${others} when it is back.`,
  'signed-out': `You are signed out. Your set-ups are kept here, and shared with ${others} once you sign in.`,
  failing: `The online copy is not answering. Your set-ups are kept here, and shared with ${others} when it does.`,
  off: 'Your set-ups are kept in this browser only.',
}

/** Whether what they save reaches their other devices. From the other copies of the app it never reaches the live site, so those say that first. */
export function Sharing() {
  const state = useSync((s) => s.state)
  return (
    <>
      {APART && <p className="hint warn apart">{APART.note} <a href={LIVE}>Open the live site</a></p>}
      {PLACE !== 'here' && (
        <div className="sharing">
          <p className="hint" role="status">{SHARING[state]}</p>
          {/* Vercel's sign-in only answers a whole page, and brings them back here */}
          {state === 'signed-out' && <button type="button" className="btn small" onClick={() => location.reload()}>Sign in</button>}
        </div>
      )}
    </>
  )
}

function Setups({ close, onPhoto }: { close: () => void; onPhoto: () => void }) {
  const { scene, saved, load, save, forget, kit, custom, addCustom } = useApp()
  const [name, setName] = useState(RECIPES.some((r) => r.name === scene.name) ? '' : scene.name)
  const [note, setNote] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const mine = kit[MY_LIGHT] ?? 0

  const exportFile = () => {
    const used = custom.filter((c) => scene.lights.some((l) => l.specId === c.id))
    const blob = new Blob([JSON.stringify({ app: 'catchlight', version: 1, scene, custom: used }, null, 1)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${scene.name || 'lighting setup'}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const importFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const j = JSON.parse(await f.text()) as { scene?: unknown; custom?: CustomLight[] }
      if (!isScene(j.scene)) throw new Error()
      for (const c of Array.isArray(j.custom) ? j.custom : []) {
        if (typeof c.id === 'string' && typeof c.name === 'string' && c.power > 0 && lightSpec(c.id).id !== c.id && customSpec(c)) addCustom(c)
      }
      useReference.getState().clear()
      load(j.scene)
      close()
    } catch {
      setNote('That file is not a Catchlight set-up.')
    }
  }

  return (
    <div className="setups">
      <form onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) {
          save(name.trim())
          const savedEntry = useApp.getState().saved[0]
          if (savedEntry) useReference.getState().rememberForSaved(savedEntry.id)
          setNote('Saved.')
        }
      }}>
        <label htmlFor="setup-name">Save what is on set</label>
        <div className="row"><input id="setup-name" value={name} maxLength={60} placeholder="Name this set-up" autoComplete="off" onChange={(e) => { setName(e.target.value); setNote('') }} /><button className="btn" type="submit" disabled={!name.trim()}>Save</button></div>
        {note && <p className="hint" role="status">{note}</p>}
      </form>
      <Sharing />
      {saved.length > 0 && (
        <>
          <h4>My set-ups</h4>
          <ul>
            {saved.map((s) => (
              <li key={s.id}>
                <button type="button" className="setup" onClick={() => { load(s.scene); useReference.getState().openSaved(s.id); close() }}><span>{s.name}</span><small>{new Date(s.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, {s.scene.lights.length} light{s.scene.lights.length === 1 ? '' : 's'}</small></button>
                <button type="button" className="icon" title={`Delete ${s.name}`} aria-label={`Delete ${s.name}`} onClick={() => { forget(s.id); useReference.getState().forgetSaved(s.id) }}>×</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="setups-photo">
        <button type="button" className="setup-photo" onClick={() => { onPhoto(); close() }}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <rect x="2.5" y="4.5" width="15" height="12" rx="2" />
            <circle cx="10" cy="10.5" r="3" />
            <path d="M7 4.5l1.1-1.7h3.8L13 4.5" />
          </svg>
          <span>
            <strong>From a photo</strong>
            <small>Match the light in a portrait — stays on this device</small>
          </span>
        </button>
      </div>
      <h4>Start from</h4>
      <ul>
        {RECIPES.map((r) => (
          <li key={r.id}>
            <button type="button" className="setup" onClick={() => { useReference.getState().clear(); load(buildRecipe(r.id)); close() }}>
              <span>{r.name}</span><small>{r.note}{r.heads > mine ? ` Needs ${r.heads} heads.` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
      <div className="row files">
        <button type="button" className="btn small" onClick={exportFile}>Save to a file</button>
        <button type="button" className="btn small" onClick={() => file.current?.click()}>Open a file</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={importFile} />
      </div>
    </div>
  )
}

export function TopBar({ onCard }: { onCard: () => void }) {
  const { mode, setMode, scene, units, setUnits, undo, redo, past, future } = useApp()
  const photoInput = useRef<HTMLInputElement>(null)
  const openPhoto = () => photoInput.current?.click()

  useEffect(() => {
    registerPhotoPicker(openPhoto)
    return () => registerPhotoPicker(null)
  }, [])

  const pickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) void useReference.getState().openFile(f)
  }

  return (
    <header className="top">
      <h1>
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#3d2f27" stroke="#6d574a" strokeWidth="1.4" />
          <circle cx="12" cy="12" r="5" fill="#0b0b0b" />
          <path d="M6.2 5.1l2.3-.9 2.2.9.9 2.2-.9 2.2-2.2.9-2.3-.9-.8-2.2z" fill="#fff" />
        </svg>
        Catchlight{APART && <> <span className="top-mark">{APART.mark}</span></>}
      </h1>
      <Segmented label="Where you are planning" value={mode} options={[{ id: 'studio', name: 'Set' }, { id: 'location', name: 'Location' }]} onChange={setMode} />
      <Popover label={<><span className="setup-name">{scene.name || 'Untitled'}</span><i className="caret" /></>} title="Set-ups" className="btn setups-btn">{(close) => <Setups close={close} onPhoto={openPhoto} />}</Popover>
      <input ref={photoInput} type="file" accept="image/*" hidden onChange={pickPhoto} />
      <div className="top-end">
        <button type="button" className="icon" title="Undo" aria-label="Undo" disabled={!past.length} onClick={undo}><svg viewBox="0 0 20 20" width="18" height="18"><path d="M7 4L3 8l4 4M3.5 8H12a4.5 4.5 0 010 9H8" /></svg></button>
        <button type="button" className="icon" title="Redo" aria-label="Redo" disabled={!future.length} onClick={redo}><svg viewBox="0 0 20 20" width="18" height="18"><path d="M13 4l4 4-4 4M16.5 8H8a4.5 4.5 0 000 9h4" /></svg></button>
        <Segmented label="Units" value={units} options={[{ id: 'm', name: 'm' }, { id: 'ft', name: 'ft' }]} onChange={setUnits} />
        <button type="button" className="btn" onClick={onCard} title="One picture with the photo, the plan and every setting">Shot card</button>
      </div>
    </header>
  )
}
