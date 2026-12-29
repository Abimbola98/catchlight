import { type RefObject, useEffect, useRef, useState } from 'react'
import { type Subject, people } from '../engine/scene.ts'
import { type View, assemble, buildProps, photoScale } from '../render/assemble.ts'
import { type FigureData, type Hair, type PosedFigure, loadFigure, poseFigure } from '../render/figure.ts'
import { type Look, PathTracer } from '../render/pathtracer.ts'
import type { Now } from './reading.ts'

/* Everyone on set as last posed, shared by every view that draws them. */
let data: FigureData | null = null
const cast: { hair: Hair; yaw: number; pitch: number; posed: PosedFigure }[] = []

export function posed(d: FigureData, { hair, headYaw: yaw, headPitch: pitch }: Subject, i: number): PosedFigure {
  const last = cast[i]
  if (last && last.hair === hair && last.yaw === yaw && last.pitch === pitch) return last.posed
  cast[i] = { hair, yaw, pitch, posed: poseFigure(d, hair, yaw, pitch, last) }
  return cast[i].posed
}

/* One heartbeat for every picture on the page, so they can take turns. */
let watching = 0
let frame = 0
let timer = 0
function beat() {
  cancelAnimationFrame(frame)
  clearTimeout(timer)
  PathTracer.beat(performance.now())
  frame = requestAnimationFrame(beat)
  // Browsers slow animation frames right down when a window is partly covered; a timer keeps the pictures coming
  timer = window.setTimeout(beat, 30)
}
export function watch() {
  if (!watching++) beat()
  return () => {
    if (--watching) return
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  }
}

export interface TracerState {
  phase: 'starting' | 'ready' | 'failed'
  message?: string
}

interface Options {
  view: View
  /** draw the photographer's camera and tripod */
  rig: boolean
  /** plain light so an unlit set can be seen, 0 for none */
  work: number
  look: Look
  onProgress?: (n: number, of: number) => void
}

/** Runs the light tracer on a canvas that fills its parent, following the set as it changes. */
export function useTracer(canvas: RefObject<HTMLCanvasElement | null>, now: Now, o: Options): { state: TracerState; tracer: RefObject<PathTracer | null> } {
  const tracer = useRef<PathTracer | null>(null)
  const [state, setState] = useState<TracerState>({ phase: 'starting' })
  const [loaded, setLoaded] = useState(!!data)
  const progress = useRef(o.onProgress)
  progress.current = o.onProgress

  useEffect(() => {
    const el = canvas.current!
    let pt: PathTracer
    try {
      pt = new PathTracer(el)
    } catch (e) {
      setState({ phase: 'failed', message: (e as Error).message })
      return
    }
    tracer.current = pt
    let first = true
    pt.onError = (message) => {
      first = true
      setState({ phase: 'failed', message })
    }
    pt.onProgress = (n, of) => {
      if (first) {
        first = false
        setState({ phase: 'ready' })
      }
      progress.current?.(n, of)
    }
    const fit = () => {
      const dpr = Math.min(2, devicePixelRatio || 1)
      pt.setQuality(dpr > 1.3 ? 0.72 : 1)
      pt.resize(el.clientWidth * dpr, el.clientHeight * dpr)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    fit()
    if (!data) {
      loadFigure().then((d) => { data = d; setLoaded(true) }, (e: Error) => setState({ phase: 'failed', message: e.message }))
    }
    const rest = watch()
    return () => {
      rest()
      ro.disconnect()
      pt.dispose()
      tracer.current = null
    }
  }, [canvas])

  const s = now.scene
  const poses = people(s).map((p) => `${p.hair} ${p.headYaw} ${p.headPitch}`).join()
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (loaded) tracer.current?.setFigures(people(s).map((p, i) => posed(data!, p, i)))
    })
    return () => cancelAnimationFrame(id)
  }, [loaded, poses]) // eslint-disable-line react-hooks/exhaustive-deps

  const { lights, panels, subject, second, camera } = s
  const { x, z, height, aimHeight, focal } = camera
  useEffect(() => {
    tracer.current?.setProps(buildProps(s, assemble(s, now.outdoors), o.rig))
  }, [lights, panels, subject, second, x, z, height, aimHeight, focal, o.rig]) // eslint-disable-line react-hooks/exhaustive-deps

  const v = o.view
  useEffect(() => {
    tracer.current?.setScene(assemble(s, now.outdoors), v, photoScale(s.camera), o.work)
  }, [s, now.outdoors, v, o.work])

  useEffect(() => tracer.current?.setLook(o.look), [o.look])

  return { state, tracer }
}
