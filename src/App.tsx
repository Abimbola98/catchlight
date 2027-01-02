import { Suspense, lazy, useEffect, useState } from 'react'
import { ShotCard } from './card/ShotCard.tsx'
import { DaylightCaption, LocationPanel, LocationStage, LocationStrip, useNatural, useSurvey } from './location/Location.tsx'
import { useReference } from './match/reference.ts'
import { useApp } from './state.ts'
import { Caption, Exposure } from './studio/Camera.tsx'
import { GearList } from './studio/Gear.tsx'
import { Inspector } from './studio/Inspector.tsx'
import { PhotoView } from './studio/PhotoView.tsx'
import { PlanView } from './studio/PlanView.tsx'
import { useNow, workOut } from './studio/reading.ts'
import { SetView } from './studio/SetView.tsx'
import { SideView } from './studio/SideView.tsx'
import { Boundary } from './ui/Boundary.tsx'
import { Segmented } from './ui/bits.tsx'
import { TopBar } from './ui/TopBar.tsx'

const ReadingNotes = lazy(() => import('./studio/FromPhoto.tsx').then((m) => ({ default: m.ReadingNotes })))

const HINTS = {
  plan: 'Drag to move. Shift keeps the distance.',
  side: 'Drag for height and distance. Shift for height only.',
  set: 'Drag to look around, scroll to zoom, drag a label to move it.',
}

function SetStage() {
  const stage = useApp((s) => s.stage)
  const setStage = useApp((s) => s.setStage)
  const outside = useApp((s) => s.scene.where === 'outdoor')
  return (
    <section className="stage" aria-label="The set">
      <div className="stage-view">{stage === 'plan' ? <PlanView /> : stage === 'side' ? <SideView /> : <SetView />}</div>
      <div className="stage-bar">
        <Segmented label="View of the set" value={stage} options={[{ id: 'plan', name: 'Plan' }, { id: 'side', name: 'Side' }, { id: 'set', name: '3D set' }]} onChange={setStage} />
        <span className="hint">{HINTS[stage]}{outside && stage === 'plan' ? ' The lines leave out direct sun and sky.' : ''}</span>
      </div>
    </section>
  )
}

/** Both halves share one screen: the picture stays put while the place around it changes. */
function Workspace({ card, onCard }: { card: boolean; onCard: (open: boolean) => void }) {
  const onSet = useApp((s) => s.mode === 'studio')
  const upright = useApp((s) => s.scene.camera.portrait)
  const refActive = useReference((s) => s.active)
  const comparing = onSet && refActive
  const set = useNow()
  const natural = useNatural(!onSet)
  useSurvey(!onSet || set.scene.where === 'outdoor')
  return (
    <main className={`studio ${upright ? 'upright' : 'wide'}${comparing ? ' comparing' : ''}`}>
      {onSet ? <SetStage /> : <LocationStage />}
      <div className="col-photo">
        <PhotoView now={natural ?? set} />
        {natural ? <DaylightCaption now={natural} /> : <Caption />}
        {comparing && (
          <Boundary title="The photo notes did not load." advice="Reload the page or pick the photo again.">
            <Suspense fallback={null}>
              <ReadingNotes />
            </Suspense>
          </Boundary>
        )}
      </div>
      {onSet ? <Exposure /> : <LocationStrip />}
      <div className="col-gear">{onSet ? <><GearList /><Inspector /></> : <LocationPanel />}</div>
      {card && <ShotCard now={natural ?? set} onClose={() => onCard(false)} />}
    </main>
  )
}

export function App() {
  const [card, setCard] = useState(false)

  useEffect(() => {
    const s = useApp.getState()
    if (!s.selected && s.scene.lights.length) s.select({ kind: 'light', id: s.scene.lights[0].id })
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, select, textarea, dialog, [role=slider], [role=dialog]')) return
      const a = useApp.getState()
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) a.redo()
        else a.undo()
        return
      }
      if (e.metaKey || e.ctrlKey || a.mode !== 'studio') return
      if (e.key === 'Escape') a.select(null)
      if ((e.key === 'Delete' || e.key === 'Backspace') && a.selected) {
        e.preventDefault()
        a.removeSelected()
      }
      const step = e.shiftKey ? 0.25 : 0.05
      const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      const d = by[e.key]
      const sel = a.selected
      if (d && (sel?.kind === 'light' || sel?.kind === 'panel')) {
        e.preventDefault()
        // From where it stands, which for a reflector may not be where it was put
        const from = (sel.kind === 'light' ? a.scene.lights : workOut(a.scene, a.plan).scene.panels).find((o) => o.id === sel.id)
        const go = <T extends { id: string }>(o: T): T => (from && o.id === sel.id ? { ...o, x: from.x + d[0], z: from.z + d[1] } : o)
        a.edit((q) => (sel.kind === 'light' ? { ...q, lights: q.lights.map(go) } : { ...q, panels: q.panels.map(go) }), 'nudge')
      }
      // Group letters pick lights, as on a trigger
      const l = !e.altKey && a.scene.lights.find((x) => x.tag.toLowerCase() === e.key.toLowerCase())
      if (l) a.select({ kind: 'light', id: l.id })
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  return (
    <div className="app">
      <TopBar onCard={() => setCard(true)} />
      <Workspace card={card} onCard={setCard} />
    </div>
  )
}
