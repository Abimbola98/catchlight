/** Loads the baked person, turns the head, and keeps the ray-tracing tree up to date. */

import { RAD, type Vec3 } from '../engine/vec.ts'
import { type Bvh, type Soup, buildBvh, refitBvh } from './bvh.ts'
import figureUrl from './figure.bin?url'

interface Header {
  verts: number
  tris: number
  tall: number
  neck: Vec3
  eyes: { x: number; y: number; z: number; r: number }
  /** how far forward the ears sit, metres */
  ears: number
  parts: { name: string; group: string; mat: number; tri: [number, number]; vert: [number, number] }[]
}

export interface FigureData {
  header: Header
  pos: Float32Array
  nrm: Float32Array
  idx: Uint32Array
  /** tint and head-follow, per vertex */
  extra: Uint8Array
}

export interface PosedFigure {
  soup: Soup
  bvh: Bvh
  lo: Vec3
  hi: Vec3
  eyes: [Vec3, Vec3]
  eyeR: number
  gaze: Vec3
  /** head space for painting the face: origin between the ears at eye level, then its three axes */
  head: { o: Vec3; r: Vec3; u: Vec3; f: Vec3 }
  /** goes up whenever the geometry changes */
  version: number
}

export type Hair = 'none' | 'short' | 'long'

let loading: Promise<FigureData> | null = null

export function loadFigure(): Promise<FigureData> {
  loading ??= (async () => {
    const res = await fetch(figureUrl).catch(() => null)
    if (!res?.ok || !res.body) throw new Error('The person could not be downloaded. Check your internet connection, then reload the page.')
    const buf = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    const len = new DataView(buf).getUint32(0, true)
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))) as Header
    let o = 4 + len
    const pos = new Float32Array(buf, o, header.verts * 3)
    o += pos.byteLength
    const idx = new Uint32Array(buf, o, header.tris * 3)
    o += idx.byteLength
    const n16 = new Int16Array(buf, o, header.verts * 3)
    o += n16.byteLength
    const extra = new Uint8Array(buf, o, header.verts * 2)
    return { header, pos, idx, nrm: Float32Array.from(n16, (v) => v / 32767), extra }
  })()
  loading.catch(() => (loading = null))
  return loading
}

let version = 0

/** Tilt then turn, about the top of the neck. */
function turn(v: Vec3, pivot: Vec3, yaw: number, pitch: number, move: boolean): Vec3 {
  const p = move ? pivot : ([0, 0, 0] as Vec3)
  const x = v[0] - p[0]
  const y = v[1] - p[1]
  const z = v[2] - p[2]
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const y1 = y * cp + z * sp
  const z1 = -y * sp + z * cp
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  return [x * cy + z1 * sy + p[0], y1 + p[1], -x * sy + z1 * cy + p[2]]
}

/** Which pieces of the figure to use for this hairstyle. */
const partsFor = (header: Header, hair: Hair) => header.parts.filter((p) => p.group === 'body' || p.group === `hair-${hair}`)

/** Turns the head and lets the neck follow. `moving` skips vertices that never move. */
function bend(data: FigureData, parts: Header['parts'], headYaw: number, headPitch: number, pos: Float32Array, nrm: Float32Array, moving: boolean) {
  const { neck } = data.header
  const yaw = headYaw * RAD
  const pitch = headPitch * RAD
  for (const p of parts) {
    for (let i = p.vert[0]; i < p.vert[1]; i++) {
      const k = data.extra[i * 2 + 1] / 255
      const o = i * 3
      if (k === 0) {
        if (moving) continue
        for (let a = 0; a < 3; a++) {
          pos[o + a] = data.pos[o + a]
          nrm[o + a] = data.nrm[o + a]
        }
        continue
      }
      const q = turn([data.pos[o], data.pos[o + 1], data.pos[o + 2]], neck, yaw * k, pitch * k, true)
      const m = turn([data.nrm[o], data.nrm[o + 1], data.nrm[o + 2]], neck, yaw * k, pitch * k, false)
      for (let a = 0; a < 3; a++) {
        pos[o + a] = q[a]
        nrm[o + a] = m[a]
      }
    }
  }
}

/** Just the surface of the figure, for views that do not trace rays. */
export function standIn(data: FigureData, hair: Hair, headYaw: number, headPitch: number) {
  const parts = partsFor(data.header, hair)
  const pos = new Float32Array(data.pos.length)
  const nrm = new Float32Array(data.nrm.length)
  bend(data, parts, headYaw, headPitch, pos, nrm, false)
  const idx = new Uint32Array(parts.reduce((s, p) => s + (p.tri[1] - p.tri[0]) * 3, 0))
  let at = 0
  for (const p of parts) {
    idx.set(data.idx.subarray(p.tri[0] * 3, p.tri[1] * 3), at)
    at += (p.tri[1] - p.tri[0]) * 3
  }
  return { pos, nrm, idx }
}

/** A tree for each hairstyle. Building one is slow, so a second person with the same hair starts from a copy and moves its boxes. */
const trees = new Map<Hair, Bvh>()

/** `last` is this person's previous pose. Its arrays are written over, so never pass someone else's. */
export function poseFigure(data: FigureData, hair: Hair, headYaw: number, headPitch: number, last?: { hair: Hair; posed: PosedFigure }): PosedFigure {
  const { header } = data
  const reuse = last && last.hair === hair ? last.posed : null
  const parts = partsFor(header, hair)
  const yaw = headYaw * RAD
  const pitch = headPitch * RAD

  const pos = reuse?.soup.pos ?? new Float32Array(data.pos.length)
  const nrm = reuse?.soup.nrm ?? new Float32Array(data.nrm.length)
  bend(data, parts, headYaw, headPitch, pos, nrm, !!reuse)

  let soup: Soup
  let bvh: Bvh
  if (reuse) {
    soup = reuse.soup
    bvh = reuse.bvh
    refitBvh(bvh, pos, soup.idx)
  } else {
    const total = parts.reduce((s, p) => s + p.tri[1] - p.tri[0], 0)
    const idx = new Uint32Array(total * 3)
    const mat = new Uint8Array(total)
    let at = 0
    for (const p of parts) {
      idx.set(data.idx.subarray(p.tri[0] * 3, p.tri[1] * 3), at * 3)
      mat.fill(p.mat, at, at + p.tri[1] - p.tri[0])
      at += p.tri[1] - p.tri[0]
    }
    const tint = new Uint8Array(header.verts)
    for (let i = 0; i < header.verts; i++) tint[i] = data.extra[i * 2]
    soup = { pos, nrm, idx, mat, tint }
    const tree = trees.get(hair)
    if (tree) {
      bvh = { ...tree, nodes: tree.nodes.slice() }
      refitBvh(bvh, pos, idx)
    } else {
      bvh = buildBvh(pos, idx)
      trees.set(hair, bvh)
    }
  }
  const n = bvh.nodes
  const lo = [0, 1, 2].map((a) => Math.min(n[a], n[6 + a]) - 0.002) as Vec3
  const hi = [0, 1, 2].map((a) => Math.max(n[3 + a], n[9 + a]) + 0.012) as Vec3
  const e = header.eyes
  const at = (v: Vec3) => turn(v, header.neck, yaw, pitch, true)
  const axis = (v: Vec3) => turn(v, header.neck, yaw, pitch, false)
  return {
    soup, bvh, lo, hi, eyeR: e.r, eyes: [at([e.x, e.y, e.z]), at([-e.x, e.y, e.z])],
    head: { o: at([0, e.y, header.ears]), r: axis([1, 0, 0]), u: axis([0, 1, 0]), f: axis([0, 0, 1]) },
    // Eyes stay a little more on the lens than the head does
    gaze: turn([0, 0, 1], header.neck, yaw * 0.72, pitch * 0.7, false),
    version: ++version,
  }
}
