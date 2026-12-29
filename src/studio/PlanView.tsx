import { type PointerEvent as RPointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mainChange, partName } from '../engine/boards.ts'
import { lightSpec, modifierFor } from '../engine/gear.ts'
import { bounces, faces, glance, metered, panelCard, standing } from '../engine/meter.ts'
import { depthOfField, focusDistanceOf } from '../engine/optics.ts'
import { exposureScale, formatAperture, formatStops, luxSecondsFor } from '../engine/photometry.ts'
import { type LightItem, NAMES, WHO, aimPoint, asItStands, cameraFrame, frameTangents, headPoint, isUp, middle, people, standpoint, withPerson } from '../engine/scene.ts'
import { type Vec3, DEG, clamp } from '../engine/vec.ts'
import { type Selection, useApp } from '../state.ts'
import { aside, formatLength } from '../ui/format.ts'
import { type Line, contour, lightField } from './field.ts'
import { readLight, tagColor, useChanges, useNow } from './reading.ts'
import { type Box, NOSE, type P2, type PlanFrame, SHOULDERS, around, beside, boardOutline, gearPoints, hull, labelSpot, nearby, noteSpot, overlap, path, settle } from './silhouette.ts'

const tone = (v: number) => {
  const x = 0.2 * (v / 0.18) ** 1.18
  const y = x < 0.5 ? x : 0.5 + 0.5 * (1 - Math.exp(-((x - 0.5) / 0.5) * 0.9))
  return y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055
}

/** Half the width and height of a light's or a person's label, and a pixel to spare. */
const TAG = [34, 11] as const

function lightName(l: LightItem) {
  const spec = lightSpec(l.specId)
  return `${l.tag}: ${spec.short}, ${modifierFor(spec, l.modifierId).short}`
}

/** `start` is the size it has until the page has given it one. */
export function PlanView({ start = [600, 500] }: { start?: P2 }) {
  const now = useNow()
  const { scene, emitters, reading, outdoors } = now
  const does = useChanges()
  const selected = useApp((s) => s.selected)
  const select = useApp((s) => s.select)
  const edit = useApp((s) => s.edit)
  const units = useApp((s) => s.units)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState(start)
  const [own, setOwn] = useState<PlanFrame | null>(null)
  const [held, setHeld] = useState<PlanFrame | null>(null)
  const [levels, setLevels] = useState<{ f: number; own: boolean; lines: Line[] }[]>([])

  useLayoutEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setSize([Math.max(80, el.clientWidth), Math.max(80, el.clientHeight)]))
    ro.observe(el)
    setSize([Math.max(80, el.clientWidth), Math.max(80, el.clientHeight)])
    return () => ro.disconnect()
  }, [])

  const [w, h] = size
  const auto = useMemo(() => around(scene, w, h), [scene, w, h])
  // Hold the view still while something is being dragged
  const v = held ?? own ?? auto
  const X = useCallback((x: number) => w / 2 + (x - v.cx) * v.k, [w, v])
  const Y = useCallback((z: number) => h / 2 + (z - v.cz) * v.k, [h, v])
  const P = useCallback((p: Vec3): P2 => [X(p[0]), Y(p[2])], [X, Y])
  const world = useCallback((px: number, py: number): P2 => [(px - w / 2) / v.k + v.cx, (py - h / 2) / v.k + v.cz], [w, h, v])

  const { camera, backdrop, room } = scene
  const studio = scene.where === 'studio'
  const all = people(scene)
  const mid = middle(scene)
  const face = all.reduce((sum, s) => sum + headPoint(s)[1], 0) / all.length

  const frame = cameraFrame(camera, mid)
  const camYaw = Math.atan2(frame.fwd[0], frame.fwd[2])
  /** How large the camera is drawn: it grows with the plan, but stays large enough to see. */
  const cameraSize = Math.max(v.k, 70) / 100

  const bar = v.k > 90 ? 0.5 : v.k > 40 ? 1 : 2
  /** What words keep clear of when they have to move: everyone, the camera and the lights. */
  const drawn = useMemo((): Box[] => [
    ...people(scene).map((s): Box => [X(s.x), Y(s.z), (0.26 * v.k * s.tall) / 1.75, (0.16 * v.k * s.tall) / 1.75]), [X(scene.camera.x), Y(scene.camera.z), 14, 16],
    ...scene.lights.map((l): Box => [X(l.x), Y(l.z), 16, 16]),
  ], [scene, v, X, Y])
  /** The same for words that the camera is drawn over, as it would hide them: all that it covers, whichever way it is turned. */
  const drawnOver = useMemo((): Box[] => {
    // With its outline it reaches 9.2 to either side and 15.7 to the back
    const [sin, cos] = [Math.abs(Math.sin(camYaw)) * cameraSize, Math.abs(Math.cos(camYaw)) * cameraSize]
    return [...drawn, [X(scene.camera.x), Y(scene.camera.z), 9.2 * cos + 15.7 * sin, 9.2 * sin + 15.7 * cos]]
  }, [drawn, scene, X, Y, camYaw, cameraSize])
  /** The scale bar and its words. */
  const scaleBox = useMemo((): Box => [35 + (bar * v.k) / 2, h - 19, 21 + (bar * v.k) / 2, 7], [bar, v, h])
  /** Where each light's label goes: behind it, seen from what it points at. */
  const lightTags = useMemo(() => settle(scene.lights.map((l): Box => {
    const from = standpoint(l.aim, scene)
    const away = Math.atan2(l.x - from.x, l.z - from.z)
    const back = (0.3 + modifierFor(lightSpec(l.specId), l.modifierId).depth) * v.k
    return [clamp(X(l.x) + Math.sin(away) * back, 46, w - 46), clamp(Y(l.z) + Math.cos(away) * back, 16, h - 16), ...TAG]
  }), [scaleBox], drawnOver, [w, h]), [scene, v, w, h, X, Y, scaleBox, drawnOver])
  /** Where two people stand on the screen. One person needs no labels, so none then. */
  const pair = useMemo(() => (scene.second ? people(scene).map((s): P2 => [X(s.x), Y(s.z)]) : []), [scene, X, Y])
  const tags = useMemo(() => {
    const busy: P2[] = [...lightTags, ...[...scene.lights, ...scene.panels, scene.camera].map((o): P2 => [X(o.x), Y(o.z)])]
    return settle(pair.map((q, i): Box => {
      const [x, y] = labelSpot(q, pair[1 - i], busy, 0.27 * v.k + 38, 0.2 * v.k + 16)
      return [clamp(x, 40, w - 40), clamp(y, 16, h - 16), ...TAG]
    }), [scaleBox, ...lightTags.map((at): Box => [...at, ...TAG])], drawnOver, [w, h])
  }, [scene, pair, lightTags, v, w, h, X, Y, scaleBox, drawnOver])

  // The light on the floor plan, at the height of the face
  const quick = !!held
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const c = canvas.current
      if (!c) return
      const step = Math.max((quick ? 9 : 4.5) / v.k, 0.012)
      const [x0, z0] = world(0, 0)
      const nx = Math.ceil(w / v.k / step) + 2
      const nz = Math.ceil(h / v.k / step) + 2
      const set = standing(scene, outdoors?.ambient ?? null, emitters, reading.everyone)
      const f = lightField(emitters, set.walls.map((x) => x.card), people(scene), face, { x0, z0, step, nx, nz }, quick ? 3 : 5, bounces(set, quick ? 3 : 4))
      const gain = exposureScale(camera) * 0.18
      const img = new ImageData(nx, nz)
      for (let i = 0; i < nx * nz; i++) {
        for (let a = 0; a < 3; a++) img.data[i * 4 + a] = 18 + 226 * clamp(tone(Math.max(0, f.rgb[i * 3 + a] * gain)), 0, 1)
        img.data[i * 4 + 3] = 255
      }
      const small = document.createElement('canvas')
      small.width = nx
      small.height = nz
      small.getContext('2d')!.putImageData(img, 0, 0)
      const dpr = Math.min(2, devicePixelRatio || 1)
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
      const g = c.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      const px = step * v.k * dpr
      g.drawImage(small, -px / 2, -px / 2, nx * px, nz * px)

      const out: typeof levels = []
      for (let s = -4; s <= 4; s++) {
        const stop = camera.aperture * 2 ** (s / 2)
        if (stop < 0.95 || stop > 46) continue
        const lines = contour(f, luxSecondsFor(stop, camera.iso) * 2 ** camera.nd)
        if (lines.length) out.push({ f: stop, own: s === 0, lines })
      }
      setLevels(out)
    })
    return () => cancelAnimationFrame(id)
  }, [scene, emitters, outdoors, reading, v, w, h, quick, world, face, camera])

  /* ---- Moving things ---- */
  const drag = useRef<{ sel: Selection; dx: number; dz: number; from: { x: number; z: number } | undefined; r: number; turn?: boolean; moved: boolean } | { pan: PlanFrame; x: number; y: number; moved: boolean } | null>(null)
  const local = (e: { clientX: number; clientY: number }): P2 => {
    const r = box.current!.getBoundingClientRect()
    return world(e.clientX - r.left, e.clientY - r.top)
  }
  const at = (sel: Selection): P2 | null => {
    if (!sel) return null
    if (sel.kind === 'camera') return [camera.x, camera.z]
    const o = sel.kind === 'subject' || sel.kind === 'second' ? scene[sel.kind] : sel.kind === 'light' ? scene.lights.find((l) => l.id === sel.id) : sel.kind === 'panel' ? scene.panels.find((p) => p.id === sel.id) : null
    return o ? [o.x, o.z] : null
  }
  /** What Shift keeps this at the same distance from. One of two people circles the other. */
  const pivot = (sel: NonNullable<Selection>) => {
    if (sel.kind === 'subject') return scene.second
    if (sel.kind === 'second') return scene.subject
    const l = sel.kind === 'light' && scene.lights.find((x) => x.id === sel.id)
    return l ? standpoint(l.aim, scene) : mid
  }
  const grab = (sel: NonNullable<Selection>, turn = false) => (e: RPointerEvent) => {
    if (e.button) return
    e.stopPropagation()
    box.current!.setPointerCapture(e.pointerId)
    select(sel)
    const o = at(sel)!
    const [x, z] = local(e)
    const from = pivot(sel)
    drag.current = { sel, dx: o[0] - x, dz: o[1] - z, from, r: from ? Math.hypot(o[0] - from.x, o[1] - from.z) : 0, turn, moved: false }
    setHeld(v)
  }
  const down = (e: RPointerEvent) => {
    if (e.button) return
    box.current!.setPointerCapture(e.pointerId)
    drag.current = { pan: v, x: e.clientX, y: e.clientY, moved: false }
  }
  const move = (e: RPointerEvent) => {
    const d = drag.current
    if (!d) return
    if ('pan' in d) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      d.moved = true
      setOwn({ ...d.pan, cx: d.pan.cx - dx / d.pan.k, cz: d.pan.cz - dy / d.pan.k })
      return
    }
    d.moved = true
    const [mx, mz] = local(e)
    const sel = d.sel!
    if (d.turn) {
      const o = at(sel)!
      const yaw = Math.round(Math.atan2(mx - o[0], mz - o[1]) * DEG)
      const y = e.shiftKey ? Math.round(yaw / 15) * 15 : yaw
      edit((s) => {
        if (sel.kind === 'subject' || sel.kind === 'second') return withPerson(s, sel.kind, { yaw: y })
        if (sel.kind === 'light') return { ...s, lights: s.lights.map((l) => (l.id === sel.id ? { ...l, aim: 'free', yaw: y } : l)) }
        if (sel.kind === 'panel') {
          const now = scene.panels.find((p) => p.id === sel.id)
          return now ? { ...s, panels: s.panels.map((p) => (p.id === sel.id ? { ...p, ...asItStands(now), yaw: y } : p)) } : s
        }
        return s
      }, 'turn')
      return
    }
    const snap = (n: number) => (e.altKey ? Math.round(n * 1000) / 1000 : Math.round(n / 0.05) * 0.05)
    let x = mx + d.dx
    let z = mz + d.dz
    if (e.shiftKey && d.from && d.r > 0.1) {
      const a = Math.atan2(x - d.from.x, z - d.from.z)
      x = d.from.x + Math.sin(a) * d.r
      z = d.from.z + Math.cos(a) * d.r
    } else {
      x = snap(x)
      z = snap(z)
    }
    x = clamp(x, -30, 30)
    z = clamp(z, -30, 30)
    edit((s) => {
      if (sel.kind === 'subject' || sel.kind === 'second') return withPerson(s, sel.kind, { x, z })
      if (sel.kind === 'camera') return [...people(s), middle(s)].some((p) => Math.hypot(x - p.x, z - p.z) < 0.35) ? s : { ...s, camera: { ...s.camera, x, z } }
      if (sel.kind === 'light') return { ...s, lights: s.lights.map((l) => (l.id === sel.id ? { ...l, x, z } : l)) }
      if (sel.kind === 'panel') return { ...s, panels: s.panels.map((p) => (p.id === sel.id ? { ...p, x, z } : p)) }
      return s
    }, 'move')
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    setHeld(null)
    if (d && 'pan' in d && !d.moved) select(null)
  }
  const viewNow = useRef(v)
  viewNow.current = v
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const px = e.clientX - r.left - r.width / 2
      const py = e.clientY - r.top - r.height / 2
      const o = viewNow.current
      const k = clamp(o.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)), 18, 600)
      setOwn({ k, cx: o.cx + px / o.k - px / k, cz: o.cz + py / o.k - py / k })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  /* ---- Drawing ---- */
  const is = (kind: string, id?: string) => selected?.kind === kind && (!id || (selected as { id?: string }).id === id)
  const [tanX] = frameTangents(camera)
  const dof = depthOfField(camera, focusDistanceOf(scene))
  const horiz = Math.hypot(frame.fwd[0], frame.fwd[2]) || 1
  const floorRun = (d: number) => (d - (face - camera.height) * frame.fwd[1]) / horiz
  const rFocus = Math.max(0.05, floorRun(dof.focus))
  const baseReach = studio && backdrop.on ? Math.abs((camera.z + backdrop.distance) / Math.max(0.3, Math.abs(Math.cos(camYaw)))) : Math.hypot(camera.x - mid.x, camera.z - mid.z) + 1.5
  const reach = Math.max(baseReach, rFocus + 0.5)
  const edge = (s: number): Vec3 => {
    const a = camYaw + Math.atan(tanX) * s
    const l = reach / Math.cos(Math.atan(tanX))
    return [camera.x + Math.sin(a) * l, 0, camera.z + Math.cos(a) * l]
  }
  const uFwd: P2 = [Math.sin(camYaw), Math.cos(camYaw)]
  const uRight: P2 = [Math.cos(camYaw), -Math.sin(camYaw)]
  const slicePt = (r: number, side: number): P2 => [
    X(camera.x + uFwd[0] * r + uRight[0] * side * r * tanX),
    Y(camera.z + uFwd[1] * r + uRight[1] * side * r * tanX),
  ]
  const rNear = clamp(floorRun(dof.near), 0.05, reach)
  const rFarRaw = Number.isFinite(dof.far) ? floorRun(dof.far) : Infinity
  const rFar = clamp(rFarRaw, rNear, reach)
  const gridLines = useMemo(() => {
    const [x0, z0] = world(0, 0)
    const [x1, z1] = world(w, h)
    const every = v.k > 45 ? 1 : 2
    const out: string[] = []
    for (let x = Math.ceil(x0 / every) * every; x < x1; x += every) out.push(`M${X(x).toFixed(1)} 0V${h}`)
    for (let z = Math.ceil(z0 / every) * every; z < z1; z += every) out.push(`M0 ${Y(z).toFixed(1)}H${w}`)
    return out.join('')
  }, [world, w, h, v.k, X, Y])

  const turnHandle = (sel: NonNullable<Selection>, x: number, z: number, yaw: number, len: number) => {
    const a = (yaw * Math.PI) / 180
    const [hx, hy] = [X(x) + Math.sin(a) * len, Y(z) + Math.cos(a) * len]
    return (
      <g className="turn" onPointerDown={grab(sel, true)}>
        <line x1={X(x)} y1={Y(z)} x2={hx} y2={hy} />
        <circle cx={hx} cy={hy} r={16} className="hit" />
        <circle cx={hx} cy={hy} r={5.5} />
        <title>Drag to turn. Hold Shift for 15° steps.</title>
      </g>
    )
  }

  // What each board does goes beside it, where it covers nothing
  const written = [scaleBox, ...[...lightTags, ...tags].map((at): Box => [...at, ...TAG])]
  const boards = scene.panels.map((p) => {
    const outline = boardOutline(panelCard(p), P)
    const on = is('panel', p.id)
    const list = does.get(p.id)
    const most = mainChange(p, list)
    const words = !isUp(p) ? 'off' : most ? `${formatStops(most.stops)}${on ? ` ${partName(most)}` : ''}` : list ? 'no change' : ''
    const half = 9 + words.length * 2.9
    const [at] = settle([[...beside(outline, Math.atan2(p.x - mid.x, p.z - mid.z), half, 10, [...drawn, ...written], [w, h]), half, 10]], written, drawn, [w, h])
    if (words) written.push([...at, half, 10])
    return { p, outline, on, words, half, at, quiet: !most }
  })
  // How far the chosen light is goes along its line, or as near there as it covers no other words
  const note = (() => {
    const i = scene.lights.findIndex((l) => is('light', l.id))
    const target = i < 0 ? null : aimPoint(scene.lights[i].aim, scene)
    if (!target) return null
    const [from, to] = [P(emitters[i].pos), P(target)]
    if (Math.hypot(from[0] - to[0], from[1] - to[1]) <= 70) return null
    const r = readLight(now, i)
    const words = [formatLength(r.distance, units), aside(r.fromLens)]
    const half = Math.max(...words.map((t) => t.length)) * 2.4
    const along = noteSpot(from, to, 0.5, [...pair, ...tags], 0.27 * v.k + 24)
    const at = overlap(along, half, 14, written) ? nearby(along, half, 14, [...drawnOver, ...written], [w, h]) : along
    // A line's label keeps 5 pixels off a box, which bare words can do without
    written.push([...at, half - 5, 9])
    return { words, at }
  })()
  // Each line is labelled where there is room and nothing else is written, close to the subject if possible
  const taken: P2[] = [...all, camera, ...scene.lights, ...scene.panels].map((o) => [o.x, o.z])
  const busy = [...drawn, ...written]
  const labels = levels.map(({ lines }) => {
    let best = 0.1
    let label: P2 | null = null
    for (const l of lines) {
      for (let i = 0; i < l.length; i += 3) {
        const [x, z] = l[i]
        const [px, py] = [X(x), Y(z)]
        if (px < 34 || py < 16 || px > w - 34 || py > h - 44 || busy.some(([bx, by, bw, bh]) => Math.abs(px - bx) < bw + 18 && Math.abs(py - by) < bh + 8)) continue
        const score = Math.min(0.75, ...taken.map(([ox, oz]) => Math.hypot(ox - x, oz - z))) - 0.12 * Math.hypot(x - mid.x, z - mid.z)
        if (score > best) {
          best = score
          label = [x, z]
        }
      }
    }
    if (label) taken.push(label, [label[0] + 0.15, label[1]], [label[0] - 0.15, label[1]])
    return label
  })

  return (
    <div ref={box} className="plan" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => setOwn(null)}>
      <canvas ref={canvas} style={{ width: w, height: h }} />
      <svg width={w} height={h} aria-label="Plan of the set from above">
        <path d={gridLines} className="grid" />
        {studio && room.on && (() => {
          const back = -Math.max(room.d * 0.45, backdrop.on ? backdrop.distance + 0.12 : 0)
          return <rect x={X(-room.w / 2)} y={Y(back)} width={room.w * v.k} height={room.d * v.k} className="room" />
        })()}
        {studio && backdrop.on && (
          <g className="backdrop">
            <rect x={X(-backdrop.width / 2)} y={Y(-backdrop.distance)} width={backdrop.width * v.k} height={(backdrop.distance + 1.3) * v.k} className="sweep" />
            <rect x={X(-backdrop.width / 2)} y={Y(-backdrop.distance) - 4} width={backdrop.width * v.k} height={5} fill={backdrop.color} className="roll" />
          </g>
        )}
        <path d={path([P(frame.pos), P(edge(-1)), P(edge(1))])} className="cone" />
        <g className={`dof${is('camera') ? ' on' : ''}`}>
          {rFar > rNear + 1e-4 && <path d={path([slicePt(rNear, -1), slicePt(rFar, -1), slicePt(rFar, 1), slicePt(rNear, 1)])} className="dof-band" />}
          {rNear > 0.05 && rNear < reach && <path d={path([slicePt(rNear, -1), slicePt(rNear, 1)], false)} className="dof-edge" />}
          {Number.isFinite(rFarRaw) && rFarRaw > 0.05 && rFarRaw < reach && <path d={path([slicePt(rFarRaw, -1), slicePt(rFarRaw, 1)], false)} className="dof-edge" />}
          <path d={path([slicePt(rFocus, -1), slicePt(rFocus, 1)], false)} className="dof-focus" />
        </g>
        {levels.map((l) => (
          <g key={l.f} className={l.own ? 'iso own' : 'iso'}>
            {l.lines.map((line, i) => <path key={i} d={path(line.map(([x, z]): P2 => [X(x), Y(z)]), false)} />)}
          </g>
        ))}

        {boards.map(({ p, outline, on }) => {
          const [bx, by] = P([p.x, 0, p.z])
          // The way the light goes: from the main light, off the board, to the face
          const way = on && isUp(p) ? glance(p, scene, reading.everyone) : null
          const from = way && way.from.id !== 'sky' ? P(way.from.at) : null
          const far = from ? Math.max(1, Math.hypot(from[0] - bx, from[1] - by) / (w + h)) : 1
          return (
            <g key={p.id} className={`item panel ${p.surface}${on ? ' on' : ''}${isUp(p) ? '' : ' away'}`} onPointerDown={grab({ kind: 'panel', id: p.id })}>
              {from && <path d={path([[bx + (from[0] - bx) / far, by + (from[1] - by) / far], [bx, by], P(way!.to)], false)} className="aim" />}
              <path d={path(outline)} className="hit-line" />
              <path d={path(outline)} className="board" />
              <title>{p.name}</title>
              {on && turnHandle({ kind: 'panel', id: p.id }, p.x, p.z, p.yaw, 42)}
            </g>
          )
        })}

        {all.map((s, i) => {
          const who = WHO[i]
          const [sx, sy] = [X(s.x), Y(s.z)]
          const k = (s.tall / 1.75) * v.k
          return (
            <g key={who} className={`item person${is(who) ? ' on' : ''}`} onPointerDown={grab({ kind: who })}>
              <title>{scene.second ? NAMES[who] : 'Subject'}</title>
              <circle cx={sx} cy={sy} r={Math.max(18, 0.26 * k)} className="hit" />
              <g transform={`translate(${sx} ${sy}) rotate(${-s.yaw}) scale(${k})`}>
                <path d={SHOULDERS} className="shoulders" style={{ fill: s.top }} />
              </g>
              <g transform={`translate(${sx} ${sy}) rotate(${-(s.yaw + s.headYaw)}) scale(${k})`}>
                <path d={NOSE} className="nose" />
                <ellipse cx={0} cy={0.012} rx={0.077} ry={0.1} className="head" />
              </g>
              {is(who) && turnHandle({ kind: who }, s.x, s.z, s.yaw, Math.max(40, 0.36 * k))}
            </g>
          )
        })}

        {scene.lights.map((l, i) => {
          const e = emitters[i]
          const g = gearPoints(e, modifierFor(lightSpec(l.specId), l.modifierId))
          const on = is('light', l.id)
          const shell = hull([...g.shell, ...g.head].map(P))
          const [lx, ly] = P(e.pos)
          const target = aimPoint(l.aim, scene)
          const [sx, sy] = P(target ?? e.pos)
          return (
            <g key={l.id} className={`item light${on ? ' on' : ''}${l.on ? '' : ' dark'}`} style={{ color: tagColor(l.tag) }} onPointerDown={grab({ kind: 'light', id: l.id })}>
              {on && target && <line x1={lx} y1={ly} x2={sx} y2={sy} className="aim" />}
              <circle cx={lx} cy={ly} r={20} className="hit" />
              <path d={path(shell)} className="shell" />
              <path d={path(hull(g.face.map(P)))} className="glow" />
              <title>{lightName(l)}</title>
            </g>
          )
        })}
        {/* Their words come after all of them, as one light may stand over another */}
        {scene.lights.map((l, i) => {
          const on = is('light', l.id)
          const r = readLight(now, i)
          return (
            <g key={l.id} className={`item light${on ? ' on' : ''}`} style={{ color: tagColor(l.tag) }} onPointerDown={grab({ kind: 'light', id: l.id })}>
              <g transform={`translate(${lightTags[i][0]} ${lightTags[i][1]})`} className="tag">
                <rect x={-33} y={-10} width={66} height={20} rx={10} />
                <circle cx={-23} cy={0} r={7.5} />
                <text x={-23} y={3.6} textAnchor="middle" className="letter">{l.tag}</text>
                <text x={9} y={4} textAnchor="middle">{l.on ? (r.lux > 0 ? `${formatAperture(metered(r.lux, camera))}` : 'no hit') : 'off'}</text>
              </g>
              <title>{lightName(l)}</title>
              {on && l.aim === 'free' && turnHandle({ kind: 'light', id: l.id }, l.x, l.z, l.yaw, 54)}
              {on && note && (
                <g transform={`translate(${note.at[0]} ${note.at[1]})`} className="note">
                  <text textAnchor="middle" y={-3}>{note.words[0]}</text>
                  <text textAnchor="middle" y={11}>{note.words[1]}</text>
                </g>
              )}
            </g>
          )
        })}

        {tags.map(([x, y], i) => {
          const who = WHO[i]
          const { total } = faces(reading)[i]
          return (
            <g key={who} className={`item person${is(who) ? ' on' : ''}`} onPointerDown={grab({ kind: who })}>
              <title>{NAMES[who]}</title>
              <g transform={`translate(${x} ${y})`} className="tag">
                <rect x={-33} y={-10} width={66} height={20} rx={10} />
                <circle cx={-23} cy={0} r={7.5} />
                <text x={-23} y={3.6} textAnchor="middle" className="letter">{i + 1}</text>
                <text x={9} y={4} textAnchor="middle">{total > 0 ? formatAperture(metered(total, camera)) : 'no light'}</text>
              </g>
            </g>
          )
        })}

        <g className={`item camera${is('camera') ? ' on' : ''}`} onPointerDown={grab({ kind: 'camera' })} transform={`translate(${X(camera.x)} ${Y(camera.z)}) rotate(${-camYaw * DEG})`}>
          <title>Camera</title>
          <circle r={20} className="hit" />
          <g transform={`scale(${cameraSize})`}>
            <rect x={-8.5} y={-15} width={17} height={9} rx={1.6} />
            <rect x={-4.6} y={-7} width={9.2} height={7 + Math.min(9, camera.focal * 0.05)} rx={1} />
          </g>
        </g>
        {outdoors && outdoors.altitude > 0 && !outdoors.shaded && outdoors.light.sunLux > 500 && (() => {
          // From the edge of the drawing towards the people, the way the sun shines
          const [dx, , dz] = outdoors.sunDir
          const flat = Math.hypot(dx, dz) || 1
          const ux = dx / flat, uy = dz / flat
          const [ax, ay] = [X(mid.x), Y(mid.z)]
          const t = Math.min(...[(ux > 0 ? w - 44 - ax : 44 - ax) / ux, (uy > 0 ? h - 44 - ay : 44 - ay) / uy].filter((q) => q > 0 && Number.isFinite(q)))
          const [bx, by] = [ax + ux * t, ay + uy * t]
          return (
            <g className="sunray">
              <title>The sun</title>
              <line x1={bx} y1={by} x2={ax + ux * 0.32 * v.k} y2={ay + uy * 0.32 * v.k} />
              <circle cx={bx} cy={by} r={12} />
              <text x={bx} y={by + 29} textAnchor="middle">{Math.round(outdoors.altitude)}° up</text>
            </g>
          )
        })()}
        {levels.map((l, i) => labels[i] && (
          <g key={l.f} className={l.own ? 'iso-label own' : 'iso-label'} transform={`translate(${X(labels[i][0])} ${Y(labels[i][1])})`}>
            <text textAnchor="middle" y={4}>{formatAperture(l.f)}</text>
          </g>
        ))}
        {boards.map(({ p, on, words, half, at, quiet }) => words && (
          <g key={p.id} className={`item panel tag${on ? ' on' : ''}${quiet ? ' quiet' : ''}`} transform={`translate(${at[0]} ${at[1]})`} onPointerDown={grab({ kind: 'panel', id: p.id })}>
            <rect x={-half} y={-10} width={half * 2} height={20} rx={10} />
            <text textAnchor="middle" y={4}>{words}</text>
            <title>{p.name}</title>
          </g>
        ))}
        <g className="scalebar" transform={`translate(14 ${h - 16})`}>
          <path d={`M0 -5V0H${bar * v.k}V-5`} />
          <text x={bar * v.k + 8} y={1}>{formatLength(bar, units)}</text>
        </g>
      </svg>
      {own && <button type="button" className="btn small fit" onPointerDown={(e) => e.stopPropagation()} onClick={() => setOwn(null)}>Fit</button>}
    </div>
  )
}
