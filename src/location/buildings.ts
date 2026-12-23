/** Building outlines and heights from OpenStreetMap, the woods between them, and the shadows they throw. */

import { VectorTile, classifyRings } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { DEG, RAD } from '../engine/vec.ts'

/** The most detailed tiles there are; every building is in them. */
const ZOOM = 14
const ACROSS = 2 ** ZOOM
const EQUATOR = 40075016.686

/** Positions are fractions of the square Mercator world: x runs east, y runs south. */
export type Spot = [x: number, y: number]
export const toMercator = (lon: number, lat: number): Spot => [(lon + 180) / 360, (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2]
export const fromMercator = ([x, y]: Spot): [lon: number, lat: number] => [x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * DEG]
/** One metre on the ground, in those units. */
export const metreAt = (lat: number) => 1 / (EQUATOR * Math.cos(lat * RAD))

export interface Building {
  /** outline first, then any courtyards; x, y, x, y… without repeating the first corner */
  rings: Float64Array[]
  /** metres above the street */
  top: number
  base: number
  box: [number, number, number, number]
}

/** The map gives no height for any wood, so this is a plain estimate, in metres. */
export const WOOD = 15

const TILES = 'https://tiles.openfreemap.org/planet'
let template: Promise<string> | null = null

interface Tile {
  buildings: Building[]
  woods: Building[]
  /** read only when something wants to draw the streets */
  shapes: () => Shape[]
}
const cache = new Map<string, Promise<Tile>>()

function source(): Promise<string> {
  template ??= fetch(TILES)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`map index ${r.status}`))))
    .then((j: { tiles: string[] }) => j.tiles[0])
  template.catch(() => (template = null))
  return template
}

/** The buildings in a tile, or its woods, which are blocks of leaves of one height. */
export function readTile(data: Uint8Array, tx: number, ty: number, woods = false): Building[] {
  const layer = new VectorTile(new Pbf(data)).layers[woods ? 'landcover' : 'building']
  if (!layer) return []
  const k = 1 / (layer.extent * ACROSS)
  const out: Building[] = []
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i)
    // An outline whose parts are drawn separately would count twice
    if (f.type !== 3 || (woods ? f.properties.class !== 'wood' : f.properties.hide_3d)) continue
    const top = woods ? WOOD : Number(f.properties.render_height) || 5
    const base = woods ? 0 : Number(f.properties.render_min_height) || 0
    for (const poly of classifyRings(f.loadGeometry())) {
      const box: Building['box'] = [1, 1, 0, 0]
      const rings = poly.map((ring) => {
        const n = ring.length > 1 && ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y ? ring.length - 1 : ring.length
        const r = new Float64Array(n * 2)
        for (let j = 0; j < n; j++) {
          const x = tx / ACROSS + ring[j].x * k
          const y = ty / ACROSS + ring[j].y * k
          r[j * 2] = x
          r[j * 2 + 1] = y
          box[0] = Math.min(box[0], x)
          box[1] = Math.min(box[1], y)
          box[2] = Math.max(box[2], x)
          box[3] = Math.max(box[3], y)
        }
        return r
      })
      if (rings[0]?.length >= 6) out.push({ rings, top, base, box })
    }
  }
  return out
}

export type Paint = 'grass' | 'wood' | 'water' | 'paved' | 'rail' | 'road'

/** Something flat on the ground: an area, or a line with a width. */
export interface Shape {
  paint: Paint
  /** metres across, for lines */
  wide: number
  lines: Float64Array[]
  order: number
}

const ROADS: Record<string, number> = { motorway: 20, trunk: 14, primary: 13, secondary: 11, tertiary: 9, minor: 7, service: 4, track: 3, path: 2.2 }

export function readShapes(data: Uint8Array, tx: number, ty: number): Shape[] {
  const { layers } = new VectorTile(new Pbf(data))
  const out: Shape[] = []
  const take = (name: string, pick: (type: number, p: Record<string, unknown>) => Pick<Shape, 'paint' | 'wide' | 'order'> | null) => {
    const layer = layers[name]
    if (!layer) return
    const k = 1 / (layer.extent * ACROSS)
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i)
      const look = pick(f.type, f.properties)
      if (!look) continue
      out.push({ ...look, lines: f.loadGeometry().map((l) => Float64Array.from({ length: l.length * 2 }, (_, j) => (j % 2 ? ty / ACROSS + l[j >> 1].y * k : tx / ACROSS + l[j >> 1].x * k))) })
    }
  }
  take('landcover', (type, p) => (type !== 3 ? null : p.class === 'grass' ? { paint: 'grass', wide: 0, order: 0 } : p.class === 'wood' ? { paint: 'wood', wide: 0, order: 1 } : null))
  take('water', (type, p) => (type === 3 && p.brunnel !== 'tunnel' ? { paint: 'water', wide: 0, order: 2 } : null))
  take('waterway', (type, p) => (type === 2 && p.brunnel !== 'tunnel' ? { paint: 'water', wide: p.class === 'river' ? 12 : 4, order: 2 } : null))
  take('transportation', (type, p) => {
    if (p.brunnel === 'tunnel') return null
    if (type === 3) return { paint: 'paved', wide: 0, order: 3 }
    if (p.class === 'rail' || p.class === 'transit') return { paint: 'rail', wide: 3, order: 4 }
    const wide = ROADS[String(p.class)]
    return wide ? { paint: wide < 3 ? 'paved' : 'road', wide, order: 4 + wide / 100 } : null
  })
  return out
}

/** Ground that nothing is drawn on. */
export const PAPER = '#b4b2ac'
const INKS: Record<Paint, string> = { grass: '#a3a98d', wood: '#8f987b', water: '#8798a6', paved: '#c4c1ba', rail: '#94918b', road: '#d0cec8' }

/** Draws the street plan with north up. `x, y` is the top left corner and `perMetre` is in pixels. */
export function paintPlan(g: CanvasRenderingContext2D, shapes: Shape[], view: { x: number; y: number; scale: number }, perMetre: number) {
  g.lineJoin = g.lineCap = 'round'
  for (const s of [...shapes].sort((a, b) => a.order - b.order)) {
    g.beginPath()
    for (const l of s.lines) {
      for (let i = 0; i < l.length; i += 2) g[i ? 'lineTo' : 'moveTo']((l[i] - view.x) * view.scale, (l[i + 1] - view.y) * view.scale)
      if (!s.wide) g.closePath()
    }
    if (s.wide) {
      g.strokeStyle = INKS[s.paint]
      g.lineWidth = s.wide * perMetre
      g.stroke()
    } else {
      g.fillStyle = INKS[s.paint]
      g.fill()
    }
  }
}

function tile(tx: number, ty: number): Promise<Tile> {
  const id = `${tx}/${ty}`
  const known = cache.get(id)
  if (known) return known
  const job = source().then(async (t) => {
    const r = await fetch(t.replace('{z}', String(ZOOM)).replace('{x}', String(tx)).replace('{y}', String(ty)))
    // Open sea and empty land have no tile at all
    if (r.status === 404 || r.status === 204) return { buildings: [], woods: [], shapes: () => [] }
    if (!r.ok) throw new Error(`map tile ${r.status}`)
    const data = new Uint8Array(await r.arrayBuffer())
    let shapes: Shape[] | null = null
    return { buildings: readTile(data, tx, ty), woods: readTile(data, tx, ty, true), shapes: () => (shapes ??= readShapes(data, tx, ty)) }
  })
  cache.set(id, job)
  job.catch(() => cache.delete(id))
  if (cache.size > 48) cache.delete(cache.keys().next().value!)
  return job
}

type Box = [west: number, north: number, east: number, south: number]

function tilesIn(box: Box): Promise<Tile[]> {
  const jobs: Promise<Tile>[] = []
  for (let x = Math.floor(box[0] * ACROSS); x <= Math.floor(box[2] * ACROSS); x++) {
    for (let y = Math.max(0, Math.floor(box[1] * ACROSS)); y <= Math.min(ACROSS - 1, Math.floor(box[3] * ACROSS)); y++) jobs.push(tile(((x % ACROSS) + ACROSS) % ACROSS, y))
  }
  return Promise.all(jobs)
}

const within = (box: Box) => (b: Building) => b.box[2] >= box[0] && b.box[0] <= box[2] && b.box[3] >= box[1] && b.box[1] <= box[3]

/** Every building in a rectangle of the map. */
export const buildingsIn = async (box: Box): Promise<Building[]> => (await tilesIn(box)).flatMap((t) => t.buildings).filter(within(box))

/** Every wood in it. They come in the same tiles, cut off a little way past the edge of each. */
export const woodsIn = async (box: Box): Promise<Building[]> => (await tilesIn(box)).flatMap((t) => t.woods).filter(within(box))

/** Streets, water and parks in the same rectangle. */
export const shapesIn = async (box: Box): Promise<Shape[]> => (await tilesIn(box)).flatMap((t) => t.shapes())

export function inside([x, y]: Spot, b: Building): boolean {
  if (x < b.box[0] || x > b.box[2] || y < b.box[1] || y > b.box[3]) return false
  let hit = false
  for (const r of b.rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit
    }
  }
  return hit
}

/** Metres above the street here: 0, or the height of the roof the spot is on. */
export const floorAt = (spot: Spot, list: Building[]) => list.reduce((h, b) => (b.top > h && inside(spot, b) ? b.top : h), 0)

/** Metres east and north of a spot to the middle of something on the map. */
export function offTo([x, y]: Spot, lat: number, b: Building): [east: number, north: number] {
  const m = metreAt(lat)
  return [((b.box[0] + b.box[2]) / 2 - x) / m, (y - (b.box[1] + b.box[3]) / 2) / m]
}

/**
 * How high the rooftops reach, in degrees above level, in every direction from a spot.
 * Entry i looks along compass bearing i × 360 / length. `rise` is how far the ground stands above the ground
 * at the spot, so many metres east and north of it.
 */
export function skyline(spot: Spot, lat: number, list: Building[], steps = 720, eye = 1.6, rise: (east: number, north: number) => number = () => 0): Float32Array {
  const out = new Float32Array(steps)
  const m = metreAt(lat)
  const from = floorAt(spot, list) + eye
  const per = 360 / steps
  for (const b of list) {
    const up = b.top + rise(...offTo(spot, lat, b)) - from
    if (up <= 0) continue
    for (const r of b.rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        // East and north of the spot, in metres
        const ax = (r[j] - spot[0]) / m, ay = -(r[j + 1] - spot[1]) / m
        const bx = (r[i] - spot[0]) / m, by = -(r[i + 1] - spot[1]) / m
        const a0 = Math.atan2(ax, ay) * DEG
        let span = Math.atan2(bx, by) * DEG - a0
        if (span > 180) span -= 360
        if (span < -180) span += 360
        const lo = span < 0 ? a0 + span : a0
        const hi = span < 0 ? a0 : a0 + span
        const ex = bx - ax, ey = by - ay
        const cross = ax * ey - ay * ex
        for (let q = Math.ceil(lo / per); q * per <= hi; q++) {
          const s = Math.sin(q * per * RAD), c = Math.cos(q * per * RAD)
          const across = s * ey - c * ex
          if (Math.abs(across) < 1e-9) continue
          const d = cross / across
          if (d <= 0) continue
          const high = Math.atan2(up, d) * DEG
          const k = ((q % steps) + steps) % steps
          if (high > out[k]) out[k] = high
        }
      }
    }
  }
  return out
}

/** Reads a skyline between its steps, taking the higher neighbour. */
export function skylineAt(line: Float32Array, bearing: number): number {
  const n = line.length
  const p = ((((bearing % 360) + 360) % 360) / 360) * n
  const i = Math.floor(p) % n
  return p === i ? line[i] : Math.max(line[i], line[(i + 1) % n])
}

/** Shadows longer than this are beyond what the data can say. */
const LONGEST = 1500

/**
 * Adds one shape covering every shadow to a drawing path. Overlaps do not matter when it is
 * filled, because each piece runs the same way round.
 */
export function traceShadows(path: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }, list: Building[], sun: { azimuth: number; altitude: number }, lat: number, view: { x: number; y: number; scale: number }) {
  if (sun.altitude <= 0) return
  const m = metreAt(lat)
  const per = 1 / Math.tan(sun.altitude * RAD)
  const away = (sun.azimuth + 180) * RAD
  const ux = Math.sin(away) * m * view.scale
  const uy = -Math.cos(away) * m * view.scale
  const put = (pts: number[], positive: boolean) => {
    let area = 0
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) area += pts[j] * pts[i + 1] - pts[i] * pts[j + 1]
    const flip = area > 0 !== positive
    const n = pts.length / 2
    for (let i = 0; i < n; i++) {
      const k = (flip ? n - 1 - i : i) * 2
      if (i) path.lineTo(pts[k], pts[k + 1])
      else path.moveTo(pts[k], pts[k + 1])
    }
    // Filling closes each piece by itself. Closing them here makes browsers measure the whole path again every time.
  }
  for (const b of list) {
    const near = Math.min(LONGEST, b.base * per)
    const far = Math.min(LONGEST, b.top * per)
    const nx = ux * near, ny = uy * near, fx = ux * far, fy = uy * far
    b.rings.forEach((r, h) => {
      const start: number[] = []
      const end: number[] = []
      for (let i = 0; i < r.length; i += 2) {
        const x = (r[i] - view.x) * view.scale
        const y = (r[i + 1] - view.y) * view.scale
        start.push(x + nx, y + ny)
        end.push(x + fx, y + fy)
      }
      put(start, h === 0)
      put(end, h === 0)
      for (let i = 0, j = start.length - 2; i < start.length; j = i, i += 2) {
        put([start[j], start[j + 1], start[i], start[i + 1], end[i], end[i + 1], end[j], end[j + 1]], true)
      }
    })
  }
}
