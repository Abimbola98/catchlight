import { type PointerEvent as RPointerEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lightSpec, modifierFor } from '../engine/gear.ts'
import { faces, metered, panelCard } from '../engine/meter.ts'
import { depthOfField, focusDistanceOf } from '../engine/optics.ts'
import { formatAperture } from '../engine/photometry.ts'
import { NAMES, WHO, aimPoint, asItStands, cameraFrame, frameTangents, headPoint, isUp, middle, people, standsAlone } from '../engine/scene.ts'
import { type Vec3, DEG, clamp, direction } from '../engine/vec.ts'
import { type Selection, useApp } from '../state.ts'
import { formatLength } from '../ui/format.ts'
import { readLight, tagColor, useNow } from './reading.ts'
import { type P2, boardOutline, gearPoints, hull, path } from './silhouette.ts'

/** Side on, facing right, in metres for someone 1.75 m tall. */
const BODY =
  'M-.052 1.5C-.05 1.44 -.09 1.43 -.115 1.37C-.15 1.28 -.13 1.18 -.095 1.09C-.09 1.02 -.15 .96 -.145 .87C-.135 .78 -.09 .66 -.085 .5C-.105 .38 -.085 .2 -.07 .09L-.09 0H.185C.19 .035 .15 .05 .06 .085C.045 .25 .085 .42 .08 .52C.105 .68 .11 .82 .105 .93C.12 1.02 .125 1.1 .13 1.2C.135 1.31 .09 1.38 .045 1.42L.04 1.5Z'

export function SideView() {
  const now = useNow()
  const { scene, emitters, reading, outdoors } = now
  const selected = useApp((s) => s.selected)
  const select = useApp((s) => s.select)
  const edit = useApp((s) => s.edit)
  const units = useApp((s) => s.units)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<P2>([600, 500])
  const [held, setHeld] = useState<{ u0: number; k: number } | null>(null)

  useLayoutEffect(() => {
    const el = box.current!
    const read = () => setSize([Math.max(80, el.clientWidth), Math.max(80, el.clientHeight)])
    const ro = new ResizeObserver(read)
    ro.observe(el)
    read()
    return () => ro.disconnect()
  }, [])

  const { camera, backdrop, room } = scene
  const studio = scene.where === 'studio'
  const mid = middle(scene)
  const lens = { x: camera.x - mid.x, z: camera.z - mid.z }
  const lensAway = Math.hypot(lens.x, lens.z) || 1
  /** Everyone, by how far they stand towards the lens. Seen from camera left, so whoever is on that side is drawn last. */
  const cast = people(scene).map((s, i) => {
    const [dx, dz] = [s.x - mid.x, s.z - mid.z]
    return { s, who: WHO[i], u: (dx * lens.x + dz * lens.z) / lensAway, behind: (dx * lens.z - dz * lens.x) / lensAway }
  }).sort((a, b) => b.behind - a.behind)
  const two = cast.length > 1

  /** The upright slice through the subject, or the middle of two, and this thing; things nearer the lens go to the right. */
  const slice = (x: number, z: number) => {
    const dx = x - mid.x
    const dz = z - mid.z
    const away = Math.hypot(dx, dz)
    const b: P2 = away > 0.01 ? [dx / away, dz / away] : [lens.x / lensAway, lens.z / lensAway]
    const side = b[0] * lens.x + b[1] * lens.z >= -1e-6 ? 1 : -1
    return { away, b, side, u: (p: Vec3) => side * ((p[0] - mid.x) * b[0] + (p[2] - mid.z) * b[1]) }
  }

  const [w, h] = size
  const auto = useMemo(() => {
    const us = [...cast.flatMap(({ u }) => [u + 0.6, u - 0.6]), lensAway + 0.35]
    let top = Math.max(...cast.map(({ s }) => s.tall + 0.35), camera.height + 0.3)
    for (const o of [...scene.lights, ...scene.panels]) {
      const s = slice(o.x, o.z)
      us.push(s.side * (s.away + 0.6))
      top = Math.max(top, o.height + 0.6)
    }
    if (studio && backdrop.on) us.push(-backdrop.distance - 0.2)
    if (studio && room.on) top = Math.max(top, room.h + 0.12)
    const u0 = Math.min(...us), u1 = Math.max(...us)
    const k = clamp(Math.min((w - 60) / (u1 - u0), (h - 46) / top), 20, 320)
    return { u0: (u0 + u1) / 2, k }
  }, [scene, w, h]) // eslint-disable-line react-hooks/exhaustive-deps
  const v = held ?? auto
  const U = (u: number) => w / 2 + 16 + (u - v.u0) * v.k
  const Y = (y: number) => h - 26 - y * v.k
  const back = (px: number, py: number): P2 => [(px - w / 2 - 16) / v.k + v.u0, (h - 26 - py) / v.k]

  const drag = useRef<{ sel: NonNullable<Selection>; du: number; dy: number; b: P2; side: number; tilt?: number } | null>(null)
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return back(e.clientX - r.left, e.clientY - r.top)
  }
  const grab = (sel: NonNullable<Selection>, x: number, y: number, z: number, tilt?: number) => (e: RPointerEvent) => {
    if (e.button) return
    e.stopPropagation()
    box.current!.setPointerCapture(e.pointerId)
    select(sel)
    const s = slice(x, z)
    const [mu, my] = local(e)
    drag.current = { sel, du: s.side * s.away - mu, dy: y - my, b: s.b, side: s.side, tilt }
    setHeld(v)
  }
  const move = (e: RPointerEvent) => {
    const d = drag.current
    if (!d) return
    const [mu, my] = local(e)
    const id = (d.sel as { id?: string }).id
    if (d.tilt !== undefined) {
      const o = d.sel.kind === 'light' ? scene.lights.find((l) => l.id === id) : scene.panels.find((p) => p.id === id)
      if (!o) return
      const s = slice(o.x, o.z)
      const pitch = Math.round(clamp(Math.atan2(my - o.height, (mu - s.side * s.away) * d.tilt) * DEG, -89, 89))
      edit((q) => (d.sel.kind === 'light'
        ? { ...q, lights: q.lights.map((l) => (l.id === id ? { ...l, aim: 'free', pitch } : l)) }
        : { ...q, panels: q.panels.map((p) => (p.id === id ? { ...p, ...asItStands(o), pitch } : p)) }), 'tilt')
      return
    }
    const snap = (n: number) => Math.round((e.altKey ? n * 100 : n * 20)) / (e.altKey ? 100 : 20)
    const away = e.shiftKey ? null : Math.max(0.15, snap((mu + d.du) * d.side))
    const y = clamp(snap(my + d.dy), 0.1, 6)
    const put = <T extends { x: number; z: number; height: number }>(o: T): T => ({
      ...o, height: y, ...(away === null ? {} : { x: mid.x + d.b[0] * away, z: mid.z + d.b[1] * away }),
    })
    edit((q) => {
      if (d.sel.kind === 'light') return { ...q, lights: q.lights.map((l) => (l.id === id ? put(l) : l)) }
      if (d.sel.kind === 'panel') return { ...q, panels: q.panels.map((p) => (p.id === id ? put(p) : p)) }
      if (d.sel.kind === 'camera') return { ...q, camera: put({ ...q.camera }) }
      return q
    }, 'side')
  }
  const up = () => {
    drag.current = null
    setHeld(null)
  }

  /** Where each person's label goes: under their feet, or moved apart when they stand side by side and overlap in this view. */
  const under = (() => {
    const [a, b] = WHO.map((who) => U(cast.find((c) => c.who === who)?.u ?? 0))
    const push = Math.max(0, 70 - Math.abs(a - b)) / 2
    return a <= b ? [a - push, b + push] : [a + push, b - push]
  })()

  const head = aimPoint('both', scene)!
  const cam = cameraFrame(camera, mid)
  const cs = slice(camera.x, camera.z)
  const [, tanY] = frameTangents(camera)
  const pitch = Math.asin(clamp(cam.fwd[1], -1, 1))
  const dof = depthOfField(camera, focusDistanceOf(scene))
  const run = Math.max(lensAway + (studio && backdrop.on ? backdrop.distance : 1.2), dof.focus * Math.cos(pitch) + 0.5)
  const uMin = lensAway - run
  const ray = (s: number): P2 => {
    const a = pitch + s * Math.atan(tanY)
    return [U(uMin), Y(camera.height + Math.tan(a) * run)]
  }
  const sidePt = (d: number, s: number): P2 => [
    lensAway - d * Math.cos(pitch) + s * d * tanY * Math.sin(pitch),
    camera.height + d * Math.sin(pitch) + s * d * tanY * Math.cos(pitch),
  ]
  const clipHalf = (poly: P2[], keep: (p: P2) => number): P2[] =>
    poly.flatMap((a, i) => {
      const b = poly[(i + 1) % poly.length]
      const [ka, kb] = [keep(a), keep(b)]
      const hit: P2[] = (ka >= 0) !== (kb >= 0) ? [[a[0] + ((b[0] - a[0]) * ka) / (ka - kb), a[1] + ((b[1] - a[1]) * ka) / (ka - kb)]] : []
      return ka >= 0 ? [a, ...hit] : hit
    })
  const clipSeg = (a: P2, b: P2): [P2, P2] | null => {
    let p0 = a
    let p1 = b
    for (const keep of [(p: P2) => p[1], (p: P2) => p[0] - uMin]) {
      const [k0, k1] = [keep(p0), keep(p1)]
      if (k0 < 0 && k1 < 0) return null
      if (k0 < 0 || k1 < 0) {
        const cut: P2 = [p0[0] + ((p1[0] - p0[0]) * k0) / (k0 - k1), p0[1] + ((p1[1] - p0[1]) * k0) / (k0 - k1)]
        if (k0 < 0) p0 = cut
        else p1 = cut
      }
    }
    return [p0, p1]
  }
  const dCap = (run / Math.max(0.2, Math.cos(pitch))) * 1.5
  const dNear = clamp(dof.near, 0.05, dCap)
  const dFar = Number.isFinite(dof.far) ? Math.min(dof.far, dCap) : dCap
  const dofPoly = dFar > dNear + 1e-4
    ? clipHalf(clipHalf([sidePt(dNear, -1), sidePt(dFar, -1), sidePt(dFar, 1), sidePt(dNear, 1)], (p) => p[1]), (p) => p[0] - uMin)
    : []
  const dofNearSeg = dNear > 0.05 && dNear < dCap ? clipSeg(sidePt(dNear, -1), sidePt(dNear, 1)) : null
  const dofFarSeg = Number.isFinite(dof.far) && dof.far > 0.05 && dof.far < dCap ? clipSeg(sidePt(dof.far, -1), sidePt(dof.far, 1)) : null
  const dofFocusSeg = clipSeg(sidePt(dof.focus, -1), sidePt(dof.focus, 1))
  const toSvg = (pts: P2[]): P2[] => pts.map(([u, y]) => [U(u), Y(y)])
  const ceiling = studio && room.on ? room.h : null
  const is = (kind: string, id?: string) => selected?.kind === kind && (!id || (selected as { id?: string }).id === id)
  const topM = Math.floor((h - 26) / v.k * 2) / 2

  return (
    <div ref={box} className="plan side" onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerDown={() => select(null)}>
      <svg width={w} height={h} aria-label="Side view: height and distance from the subject">
        <g className="rule">
          {Array.from({ length: Math.max(0, Math.round(topM * 2)) + 1 }, (_, i) => i / 2).map((y) => (
            <g key={y}>
              <path d={`M30 ${Y(y)}H${w}`} className={Number.isInteger(y) ? 'grid' : 'grid faint'} />
              {Number.isInteger(y) && <text x={24} y={Y(y) + 4} textAnchor="end">{units === 'm' ? y : `${Math.round(y * 3.281)}′`}</text>}
            </g>
          ))}
        </g>
        {ceiling && <g className="ceiling"><path d={`M30 ${Y(ceiling)}H${w}`} /><text x={w - 10} y={Y(ceiling) - 6} textAnchor="end">ceiling {formatLength(ceiling, units)}</text></g>}
        <path d={`M30 ${Y(0)}H${w}`} className="floor" />
        {studio && backdrop.on && (
          <path d={`M${U(-backdrop.distance)} ${Y(2.75)}V${Y(0.5)}Q${U(-backdrop.distance)} ${Y(0)} ${U(-backdrop.distance + 0.5)} ${Y(0)}H${U(1.3)}`} className="paper" style={{ stroke: backdrop.color }} />
        )}
        <path d={path([[U(lensAway), Y(camera.height)], ray(1), ray(-1)])} className="cone" />
        <g className={`dof${is('camera') ? ' on' : ''}`}>
          {dofPoly.length > 2 && <path d={path(toSvg(dofPoly))} className="dof-band" />}
          {dofNearSeg && <path d={path(toSvg(dofNearSeg), false)} className="dof-edge" />}
          {dofFarSeg && <path d={path(toSvg(dofFarSeg), false)} className="dof-edge" />}
          {dofFocusSeg && <path d={path(toSvg(dofFocusSeg), false)} className="dof-focus" />}
        </g>

        {cast.map(({ s, who, u }) => (
          <g key={who} className={`item person${is(who) ? ' on' : ''}`} onPointerDown={(e) => { e.stopPropagation(); select({ kind: who }) }}>
            <title>{two ? NAMES[who] : 'Subject'}</title>
            <g transform={`translate(${U(u)} ${Y(0)}) scale(${(v.k * s.tall) / 1.75} ${(-v.k * s.tall) / 1.75})`}>
              <path d={BODY} className="shoulders" style={{ fill: s.top }} />
              <path d="M.09 1.645L.122 1.606L.088 1.592Z" className="nose" />
              <ellipse cx={0} cy={1.636} rx={0.097} ry={0.12} className="head" />
            </g>
          </g>
        ))}
        {two && WHO.map((who, i) => {
          const { total } = faces(reading)[i]
          return (
            <g key={who} className={`item person${is(who) ? ' on' : ''}`} onPointerDown={(e) => { e.stopPropagation(); select({ kind: who }) }}>
              <g transform={`translate(${under[i]} ${Y(0) + 14})`} className="tag">
                <rect x={-33} y={-10} width={66} height={20} rx={10} />
                <circle cx={-23} cy={0} r={7.5} />
                <text x={-23} y={3.6} textAnchor="middle" className="letter">{i + 1}</text>
                <text x={9} y={4} textAnchor="middle">{total > 0 ? formatAperture(metered(total, camera)) : 'no light'}</text>
              </g>
            </g>
          )
        })}

        {scene.panels.map((p) => {
          const s = slice(p.x, p.z)
          const outline = path(boardOutline(panelCard(p), (q) => [U(s.u(q)), Y(q[1])]))
          const on = is('panel', p.id)
          const f = direction(p.yaw, 0)
          const fu = s.side * (f[0] * s.b[0] + f[2] * s.b[1]) >= 0 ? 1 : -1
          const cx = U(s.side * s.away), cy = Y(p.height)
          const a = (p.pitch * Math.PI) / 180
          return (
            <g key={p.id} className={`item panel ${p.surface}${on ? ' on' : ''}${isUp(p) ? '' : ' away'}`} onPointerDown={grab({ kind: 'panel', id: p.id }, p.x, p.height, p.z)}>
              <path d={outline} className="hit-line" />
              <path d={outline} className="board" />
              <title>{p.name}</title>
              {on && !standsAlone(p) && (
                <g className="turn" onPointerDown={grab({ kind: 'panel', id: p.id }, p.x, p.height, p.z, fu)}>
                  <line x1={cx} y1={cy} x2={cx + Math.cos(a) * fu * 42} y2={cy - Math.sin(a) * 42} />
                  <circle cx={cx + Math.cos(a) * fu * 42} cy={cy - Math.sin(a) * 42} r={16} className="hit" />
                  <circle cx={cx + Math.cos(a) * fu * 42} cy={cy - Math.sin(a) * 42} r={5.5} />
                </g>
              )}
            </g>
          )
        })}

        {scene.lights.map((l, i) => {
          const e = emitters[i]
          const spec = lightSpec(l.specId)
          const mod = modifierFor(spec, l.modifierId)
          const s = slice(l.x, l.z)
          const flat = (p: Vec3): P2 => [U(s.u(p)), Y(p[1])]
          const g = gearPoints(e, mod)
          const on = is('light', l.id)
          const r = readLight(now, i)
          const [lx, ly] = flat(e.pos)
          // To the face as drawn here
          const them = l.aim === 'free' ? null : cast.find((c) => c.who === l.aim)
          const [hx, hy] = them ? [U(them.u), Y(headPoint(them.s)[1])] : [U(0), Y(head[1])]
          const out = s.side * (0.3 + mod.depth)
          const tx = clamp(lx + out * v.k, 64, w - 46)
          const ty = clamp(ly - 0.22 * v.k, 16, h - 40)
          const f = e.fwd
          const fu = s.side * (f[0] * s.b[0] + f[2] * s.b[1]) >= 0 ? 1 : -1
          const a = Math.asin(clamp(f[1], -1, 1))
          return (
            <g key={l.id} className={`item light${on ? ' on' : ''}${l.on ? '' : ' dark'}`} style={{ color: tagColor(l.tag) }} onPointerDown={grab({ kind: 'light', id: l.id }, l.x, l.height, l.z)}>
              <path d={`M${lx} ${ly}V${Y(0)}`} className="mast" />
              {on && l.aim !== 'free' && <line x1={lx} y1={ly} x2={hx} y2={hy} className="aim" />}
              <circle cx={lx} cy={ly} r={20} className="hit" />
              <path d={path(hull([...g.shell, ...g.head].map(flat)))} className="shell" />
              <path d={path(hull(g.face.map(flat)))} className="glow" />
              <g transform={`translate(${tx} ${ty})`} className="tag">
                <rect x={-33} y={-10} width={66} height={20} rx={10} />
                <circle cx={-23} cy={0} r={7.5} />
                <text x={-23} y={3.6} textAnchor="middle" className="letter">{l.tag}</text>
                <text x={9} y={4} textAnchor="middle">{l.on ? (r.lux > 0 ? `${formatAperture(metered(r.lux, camera))}` : 'no hit') : 'off'}</text>
              </g>
              <title>{`${l.tag}: ${spec.short}, ${mod.short}`}</title>
              {on && (
                <g className="note">
                  <text x={lx + 8} y={(ly + Y(0)) / 2}>{formatLength(l.height, units)} high</text>
                  {l.aim !== 'free' && Math.abs(lx - hx) > 60 && <text x={(lx + hx) / 2} y={(ly + hy) / 2 - 8} textAnchor="middle">{Math.abs(Math.round(r.rise))}° {r.rise >= 0 ? 'above' : 'below'}</text>}
                </g>
              )}
              {on && l.aim === 'free' && (
                <g className="turn" onPointerDown={grab({ kind: 'light', id: l.id }, l.x, l.height, l.z, fu)}>
                  <line x1={lx} y1={ly} x2={lx + Math.cos(a) * fu * 54} y2={ly - Math.sin(a) * 54} />
                  <circle cx={lx + Math.cos(a) * fu * 54} cy={ly - Math.sin(a) * 54} r={16} className="hit" />
                  <circle cx={lx + Math.cos(a) * fu * 54} cy={ly - Math.sin(a) * 54} r={5.5} />
                </g>
              )}
            </g>
          )
        })}

        <g className={`item camera${is('camera') ? ' on' : ''}`} onPointerDown={grab({ kind: 'camera' }, camera.x, camera.height, camera.z)}>
          <title>Camera</title>
          <path d={`M${U(lensAway)} ${Y(camera.height)}V${Y(0)}`} className="mast" />
          <g transform={`translate(${U(cs.side * cs.away)} ${Y(camera.height)}) rotate(${pitch * DEG}) scale(${Math.max(v.k, 70) / 100})`}>
            <circle r={18} className="hit" />
            <rect x={6} y={-6} width={9} height={12} rx={1.6} />
            <rect x={-Math.min(9, camera.focal * 0.05)} y={-4.4} width={7 + Math.min(9, camera.focal * 0.05)} height={8.8} rx={1} />
          </g>
        </g>
        {outdoors && outdoors.altitude > 0 && !outdoors.shaded && outdoors.light.sunLux > 500 && (() => {
          const [dx, dy, dz] = outdoors.sunDir
          const side = dx * lens.x + dz * lens.z >= 0 ? 1 : -1
          const [ax, ay] = [U(0), Y(head[1])]
          const c = Math.hypot(dx, dz) * side, t = Math.min(((side > 0 ? w - 40 : 70) - ax) / (c || 1e-6), (ay - 40) / Math.max(dy, 1e-6))
          return (
            <g className="sunray">
              <title>The sun</title>
              <line x1={ax + c * t} y1={ay - dy * t} x2={ax + c * 26} y2={ay - dy * 26} />
              <circle cx={ax + c * t} cy={ay - dy * t} r={12} />
              <text x={ax + c * t} y={ay - dy * t + 29} textAnchor="middle">{Math.round(outdoors.altitude)}° up</text>
            </g>
          )
        })()}
      </svg>
    </div>
  )
}
