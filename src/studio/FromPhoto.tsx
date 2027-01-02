/**
 * Lazy-loaded UI for "Set-ups from photos":
 * - `ReferencePane`: their photo beside Catchlight's, with clickable multi-face outlines and 4-tap fallback.
 * - `ReadingNotes`: plain-English breakdown of what was read, how sure Catchlight is, what it chose itself,
 *   and any kit-shortfall warnings.
 */

import type { CSSProperties, PointerEvent } from 'react'
import type { Sure } from '../match/fit.ts'
import { pickNewPhoto, useReference } from '../match/reference.ts'

const TAP_PROMPTS = [
  'No face found. Tap their left eye.',
  'Tap their right eye.',
  'Tap the tip of their nose.',
  'Tap their chin.',
] as const

function sureClass(sure: Sure): 'high' | 'mid' | 'low' {
  if (sure === 'sure') return 'high'
  if (sure === 'fairly sure') return 'mid'
  return 'low'
}

export interface ReferencePaneProps {
  /** On phone (<= 680 px), tapping their photo swaps back to Catchlight's photo. */
  onSwap?: () => void
  /** Shows a subtle tap-to-swap hint on phone when tap-to-swap is active. */
  phoneSwapHint?: boolean
}

export function ReferencePane({ onSwap, phoneSwapHint = false }: ReferencePaneProps) {
  const photoUrl = useReference((s) => s.photoUrl)
  const size = useReference((s) => s.size)
  const status = useReference((s) => s.status)
  const source = useReference((s) => s.source)
  const faces = useReference((s) => s.faces)
  const faceIndex = useReference((s) => s.faceIndex)
  const manualTaps = useReference((s) => s.manualTaps)
  const message = useReference((s) => s.message)
  const pickFace = useReference((s) => s.pickFace)
  const addManualTap = useReference((s) => s.addManualTap)
  const undoManualTap = useReference((s) => s.undoManualTap)
  const cancelManual = useReference((s) => s.cancelManual)

  const ratio = size && size.w > 0 && size.h > 0 ? size.w / size.h : 2 / 3
  const showFaces = faces.length > 1 && status !== 'manual' && status !== 'reading' && size !== null
  const isManual = status === 'manual' && size !== null
  const canSwap = Boolean(onSwap && status !== 'manual' && status !== 'reading')

  const onTap = (e: PointerEvent<HTMLDivElement>) => {
    if (!size || e.button !== 0) return
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = ((e.clientX - rect.left) / rect.width) * size.w
    const y = ((e.clientY - rect.top) / rect.height) * size.h
    void addManualTap(x, y)
  }

  const stepPrompt =
    manualTaps.length === 0 && message
      ? message
      : manualTaps.length === 0 && (faces.length > 0 || source !== null)
        ? 'Tap their left eye.'
        : TAP_PROMPTS[Math.min(manualTaps.length, TAP_PROMPTS.length - 1)]

  return (
    <div className="ref-pane">
      <div className="ref-box">
        <div
          className={`ref-stage${isManual ? ' tapping' : ''}${canSwap ? ' swappable' : ''}`}
          style={{ '--ref-ar': String(ratio) } as CSSProperties}
          onClick={canSwap ? onSwap : undefined}
        >
          {photoUrl && <img src={photoUrl} alt="Your reference portrait" draggable={false} />}
          <span className="photo-tag">
            {phoneSwapHint && canSwap ? 'Your photo · tap to swap' : 'Your photo'}
          </span>
          {status === 'reading' && (
            <div className="ref-scrim" role="status">Reading the light in your photo…</div>
          )}
          {showFaces && faces.map((f, i) => {
            const [bx, by, bw, bh] = f.box
            const padX = bw * 0.05
            const padY = bh * 0.05
            const x0 = Math.max(0, bx - padX)
            const y0 = Math.max(0, by - padY)
            const x1 = Math.min(size.w, bx + bw + padX)
            const y1 = Math.min(size.h, by + bh + padY)
            const active = i === faceIndex
            return (
              <button
                key={i}
                type="button"
                className={`ref-face${active ? ' on' : ''}`}
                style={{
                  left: `${(x0 / size.w) * 100}%`,
                  top: `${(y0 / size.h) * 100}%`,
                  width: `${Math.max(1, ((x1 - x0) / size.w) * 100)}%`,
                  height: `${Math.max(1, ((y1 - y0) / size.h) * 100)}%`,
                }}
                aria-label={`Person ${i + 1}`}
                aria-pressed={active}
                title={`Read light on Person ${i + 1}`}
                onClick={(e) => {
                  e.stopPropagation()
                  void pickFace(i)
                }}
              >
                <span>{i + 1}</span>
              </button>
            )
          })}
          {isManual && (
            <div className="ref-tap-layer" onPointerDown={onTap}>
              {manualTaps.map(([tx, ty], i) => (
                <span
                  key={i}
                  className="ref-pin"
                  style={{ left: `${(tx / size.w) * 100}%`, top: `${(ty / size.h) * 100}%` }}
                >
                  <i>{i + 1}</i>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {isManual && (
        <div className="ref-bar" role="status">
          <span className="ref-prompt">{stepPrompt}</span>
          <div className="ref-bar-actions">
            {manualTaps.length > 0 && (
              <button type="button" className="btn small" onClick={undoManualTap}>Undo tap</button>
            )}
            <button type="button" className="btn small" onClick={cancelManual}>Cancel</button>
          </div>
        </div>
      )}

      {showFaces && (
        <div className="ref-bar" role="group" aria-label="Choose a person in your photo">
          {faces.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`btn small${i === faceIndex ? ' primary' : ''}`}
              aria-pressed={i === faceIndex}
              onClick={() => void pickFace(i)}
            >
              Person {i + 1}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ReadingNotes() {
  const status = useReference((s) => s.status)
  const source = useReference((s) => s.source)
  const summary = useReference((s) => s.summary)
  const message = useReference((s) => s.message)
  const faces = useReference((s) => s.faces)
  const faceIndex = useReference((s) => s.faceIndex)
  const hasPixels = useReference((s) => s.hasPixels)
  const savedId = useReference((s) => s.savedId)
  const pickFace = useReference((s) => s.pickFace)
  const startManual = useReference((s) => s.startManual)
  const clear = useReference((s) => s.clear)

  const heading =
    status === 'manual'
      ? 'Mark the face in your photo'
      : status === 'reading'
        ? 'Reading your photo'
        : 'Read from your photo'

  return (
    <section className="ref-notes" aria-label="Reading from your photo">
      <div className="ref-notes-head">
        <h3>{heading}</h3>
        <button type="button" className="btn small" onClick={pickNewPhoto}>New photo</button>
        <button type="button" className="icon" title="Hide photo" aria-label="Hide photo" onClick={clear}>×</button>
      </div>

      {faces.length > 1 && status !== 'manual' && (
        <div className="ref-people" role="group" aria-label="People in your photo">
          {faces.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`btn small${i === faceIndex ? ' primary' : ''}`}
              aria-pressed={i === faceIndex}
              disabled={status === 'reading'}
              onClick={() => void pickFace(i)}
            >
              Person {i + 1}
            </button>
          ))}
        </div>
      )}

      {status === 'reading' && (
        <p className="hint" role="status">Reading the light in your photo…</p>
      )}

      {status === 'manual' && (
        <>
          <p className="hint">Tap their left eye, right eye, the tip of their nose, and their chin on your photo.</p>
          {message && <p className="hint warn" role="status">{message}</p>}
        </>
      )}

      {status === 'ready' && summary && (
        <>
          {summary.headline && <p className="ref-headline">{summary.headline}</p>}
          {summary.warnings.map((w) => <p key={w} className="hint warn">{w}</p>)}
          <dl className="ref-grid">
            {summary.read.map((line) => {
              const unknown = line.sure === 'can’t tell' && line.value === 'Couldn’t tell'
              return (
                <div key={line.label}>
                  <dt>{line.label}</dt>
                  <dd className={unknown ? 'unsure' : undefined}>
                    <span>{line.value}</span>
                    {!unknown && <em className={`ref-sure ${sureClass(line.sure)}`}>{line.sure}</em>}
                  </dd>
                </div>
              )
            })}
          </dl>
          {summary.choices.length > 0 && (
            <details className="ref-choices">
              <summary>What Catchlight chose</summary>
              <ul>
                {summary.choices.map((c) => <li key={c}>{c}</li>)}
              </ul>
            </details>
          )}
          {source && source !== 'face' && hasPixels && (
            <div className="ref-actions">
              <button type="button" className="btn small" onClick={startManual}>Mark face by hand</button>
            </div>
          )}
          {savedId && !hasPixels && <p className="hint">Kept on this device only.</p>}
        </>
      )}

      {status === 'unmatched' && (
        <>
          {message && <p className="hint warn" role="status">{message}</p>}
          <div className="ref-actions">
            {hasPixels && (
              <button type="button" className="btn small" onClick={startManual}>Mark face by hand</button>
            )}
            <button type="button" className="btn small" onClick={clear}>Hide photo</button>
          </div>
        </>
      )}

      {status === 'error' && (
        <>
          {message && <p className="hint warn" role="alert">{message}</p>}
          <div className="ref-actions">
            <button type="button" className="btn small" onClick={pickNewPhoto}>Try another photo</button>
            <button type="button" className="btn small" onClick={clear}>Dismiss</button>
          </div>
        </>
      )}
    </section>
  )
}
