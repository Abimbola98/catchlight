import { useEffect, useRef, useState } from 'react'
import { buildingsIn, metreAt, shapesIn, toMercator, woodsIn } from '../location/buildings.ts'
import { counted } from '../location/counted.ts'
import { dayLine, survey, useSpot } from '../location/spot.ts'
import { useApp } from '../state.ts'
import { photo } from '../studio/PhotoView.tsx'
import type { Now } from '../studio/reading.ts'
import { FACES, type Site, drawCard } from './draw.ts'
import { cardText } from './facts.ts'

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function neighbourhood(lat: number, lon: number): Promise<Site | null> {
  const [x, y] = toMercator(lon, lat)
  const m = metreAt(lat)
  const within = (r: number): [number, number, number, number] => [x - r * m, y - r * m, x + r * m, y + r * m]
  try {
    const [buildings, woods, shapes] = await Promise.all([buildingsIn(within(600)), woodsIn(within(600)), shapesIn(within(260)), Promise.race([survey({ lat, lon }), wait(8000)])])
    const spot = useSpot.getState()
    // The card does not wait for ever: whatever is still on its way is not in it
    const now = (p: typeof spot.hills) => (p === 'loading' ? 'failed' : p)
    return { buildings, woods, shapes, trees: spot.singles, land: spot.land, pin: [x, y], counts: counted({ ...spot, state: now(spot.state), hills: now(spot.hills), trees: now(spot.trees) }, lat).line }
  } catch {
    return null
  }
}

/** Draws with the photo as it is, and once more when the grain has gone from it, unless it had already. */
export async function withPhoto(from: typeof photo, draw: (shot: Blob | null) => Promise<void>, gone: () => boolean) {
  const once = async () => {
    // Asked in the moment it is taken, as the grain may go while the card is being drawn
    const clean = from.settled()
    await draw((await from.take?.(from.look === 'mono' ? 'mono' : 'photo')) ?? null)
    return clean
  }
  if (await once()) return
  for (let i = 0; i < 80 && !gone() && !from.settled(); i++) await wait(150)
  if (!gone()) await once()
}

/** One picture with everything on it, to keep on the phone or print for the shoot. */
export function ShotCard({ now, onClose }: { now: Now; onClose: () => void }) {
  const plan = useApp((s) => s.plan)
  const units = useApp((s) => s.units)
  const box = useRef<HTMLDialogElement>(null)
  const [card, setCard] = useState<{ blob: Blob; url: string } | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => { if (!box.current!.open) box.current!.showModal() }, [])

  useEffect(() => {
    let gone = false
    let url = ''
    const make = async () => {
      const outside = now.scene.where === 'outdoor'
      const [site] = await Promise.all([outside ? neighbourhood(plan.lat, plan.lon) : null, ...FACES.map((f) => document.fonts.load(f))])
      const spot = useSpot.getState()
      const facts = cardText(now, plan, dayLine(plan, spot), !!spot.line, units)
      await withPhoto(photo, async (shot) => {
        const picture = shot ? await createImageBitmap(shot) : null
        const blob = await new Promise<Blob | null>((done) => drawCard(facts, now, plan, site, picture, units).toBlob(done, 'image/png'))
        if (gone || !blob) return
        const old = url
        url = URL.createObjectURL(blob)
        setCard({ blob, url })
        if (old) URL.revokeObjectURL(old)
      }, () => gone)
    }
    make().catch(() => !gone && setNote('The card could not be drawn. Close it and try again.'))
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [now, plan, units])

  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': card!.blob })])
      setNote('Copied.')
    } catch {
      setNote('This browser would not copy it. Save it instead.')
    }
  }
  const name = `${(now.scene.lights.length ? now.scene.name : plan.name) || 'shot card'}, shot card.png`
  return (
    <dialog ref={box} className="card" aria-label="Shot card" onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <header>
        <h2>Shot card</h2>
        {note && <span className="hint" role="status">{note}</span>}
        <button type="button" className="btn" disabled={!card} onClick={copy}>Copy</button>
        <a className="btn primary" aria-disabled={!card} href={card?.url} download={name}>Save picture</a>
        <button type="button" className="icon" aria-label="Close" title="Close" onClick={() => box.current!.close()}>×</button>
      </header>
      <div className="card-sheet">{card ? <img src={card.url} alt="The shot card: photo, plan and every setting" /> : <p className="hint">Drawing the card…</p>}</div>
    </dialog>
  )
}
