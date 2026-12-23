/** The height of the land round a spot, from Mapterhorn's terrain tiles, and what it hides. */

import { DEG, RAD, clamp } from '../engine/vec.ts'
import { type Spot, metreAt, toMercator } from './buildings.ts'

const TILES = 'https://tiles.mapterhorn.com'
/** Heights across one tile. */
const SIDE = 512
/** The finest tiles that cover the whole world. Beyond this only places with a survey of their bare ground have any. */
const EVERYWHERE = 12

/**
 * Four squares of heights with the pin in the middle, each four times as wide and as coarse as the one inside it,
 * because the farther off a hill is, the less detail it takes to stand at the right angle.
 */
const HALF = 120
const ROW = HALF * 2 + 1
const SQUARES = [{ zoom: 13, step: 7.5 }, { zoom: 11, step: 30 }, { zoom: 9, step: 120 }, { zoom: 7, step: 480 }]
/** How far out hills are looked for, in metres. */
export const SIGHT = HALF * 480

export interface Land {
  /** Metres the ground stands above the ground at the pin. East and north are in metres from the pin. */
  rise: (east: number, north: number) => number
  /** The survey round the pin is of bare ground. If not, it was made from above, rooftops and treetops included. */
  bare: boolean
}

/** How far the round Earth drops away over a distance, less what the air bends back. */
export const dip = (d: number) => (d * d * 0.87) / (2 * 6371000)

/** A terrain tile keeps each height in a pixel's colour. */
export function heights(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(rgba.length / 4)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768
  return out
}

let canvas: CanvasRenderingContext2D | null = null
function pixels(draw: (g: CanvasRenderingContext2D) => void) {
  canvas ??= Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE }).getContext('2d', { willReadFrequently: true })!
  draw(canvas)
  return canvas.getImageData(0, 0, SIDE, SIDE).data
}

/** Some private modes alter what a page reads back from a canvas. One step of red is 256 m, so make sure first. */
let honest: boolean | null = null
function readable() {
  const known = new ImageData(SIDE, SIDE)
  for (let i = 0; i < known.data.length; i++) known.data[i] = i % 4 === 3 ? 255 : (i * 31) % 251
  return pixels((g) => g.putImageData(known, 0, 0)).every((v, i) => v === known.data[i])
}

const cache = new Map<string, Promise<Float32Array | null>>()

function tile(zoom: number, x: number, y: number): Promise<Float32Array | null> {
  const id = `${zoom}/${x}/${y}`
  const known = cache.get(id)
  if (known) return known
  const job = (async () => {
    // The answer from the buildings is already up, so let the map itself load first
    const r = await fetch(`${TILES}/${id}.webp`, { priority: 'low', signal: AbortSignal.timeout(20000) })
    if (r.status === 404) return null
    if (!r.ok) throw new Error(`terrain tile ${r.status}`)
    if (!(honest ??= readable())) throw new Error('this browser alters pictures it reads back')
    const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    return heights(pixels((g) => g.drawImage(image, 0, 0)))
  })()
  cache.set(id, job)
  job.catch(() => cache.delete(id))
  if (cache.size > 20) cache.delete(cache.keys().next().value!)
  return job
}

type Read = typeof tile

/** One square of heights, rows running east from the south-west corner. Null when there are no tiles this fine. */
async function square([x, y]: Spot, lat: number, zoom: number, step: number, read: Read): Promise<Float32Array | null> {
  const across = 2 ** zoom
  const per = step * metreAt(lat) * across * SIDE
  // Tile pixels are counted from the middle of the first one
  const px = x * across * SIDE - 0.5
  const py = y * across * SIDE - 0.5
  const [x0, x1, y0, y1] = [px - HALF * per, px + HALF * per + 1, py - HALF * per, py + HALF * per + 1].map((v) => Math.floor(v / SIDE))
  const wide = x1 - x0 + 1
  const tiles = await Promise.all(Array.from({ length: wide * (y1 - y0 + 1) }, (_, i) => read(zoom, (((x0 + (i % wide)) % across) + across) % across, clamp(y0 + Math.floor(i / wide), 0, across - 1))))
  if (zoom > EVERYWHERE && tiles.some((t) => !t)) return null
  // No tile at all means open sea
  const at = (i: number, j: number) => tiles[((j >> 9) - y0) * wide + (i >> 9) - x0]?.[(j & 511) * SIDE + (i & 511)] ?? 0
  const out = new Float32Array(ROW * ROW)
  for (let n = 0; n < ROW; n++) {
    const v = py - (n - HALF) * per
    const j = Math.floor(v)
    for (let e = 0; e < ROW; e++) {
      const u = px + (e - HALF) * per
      const i = Math.floor(u)
      const south = at(i, j + 1) * (1 - u + i) + at(i + 1, j + 1) * (u - i)
      out[n * ROW + e] = (at(i, j) * (1 - u + i) + at(i + 1, j) * (u - i)) * (1 - v + j) + south * (v - j)
    }
  }
  return out
}

/** Takes off whatever is narrower than a street block: buildings, belts of trees. Hills are wider, so they stay. */
function shave(h: Float32Array): Float32Array {
  const reach = 12
  const pass = (from: Float32Array, along: number, across: number, pick: (a: number, b: number) => number) => {
    const out = new Float32Array(from.length)
    for (let r = 0; r < ROW; r++) {
      for (let i = 0; i < ROW; i++) {
        let v = from[r * across + i * along]
        for (let k = Math.max(0, i - reach); k <= Math.min(ROW - 1, i + reach); k++) v = pick(v, from[r * across + k * along])
        out[r * across + i * along] = v
      }
    }
    return out
  }
  const low = pass(pass(h, 1, ROW, Math.min), ROW, 1, Math.min)
  return pass(pass(low, 1, ROW, Math.max), ROW, 1, Math.max)
}

export async function landRound(place: { lat: number; lon: number }, read: Read = tile): Promise<Land> {
  const spot = toMercator(place.lon, place.lat)
  const [fine, ...far] = await Promise.all(SQUARES.map((s) => square(spot, place.lat, s.zoom, s.step, read)))
  const near = fine ?? shave((await square(spot, place.lat, EVERYWHERE, SQUARES[0].step, read))!)
  const all = [near, ...far] as Float32Array[]
  const pin = near[HALF * ROW + HALF]
  // Building heights are only good to a couple of metres. Rises smaller than that are left out, so that a level
  // town stays level. A survey from above still has some rooftops in it, so it has to rise more to count.
  const least = fine ? 2 : 4
  return {
    bare: !!fine,
    rise: (east, north) => {
      for (let k = 0; k < all.length; k++) {
        const u = east / SQUARES[k].step + HALF
        const v = north / SQUARES[k].step + HALF
        if (!(u >= 0 && v >= 0 && u < ROW - 1 && v < ROW - 1)) continue
        const i = Math.floor(u)
        const j = Math.floor(v)
        const h = all[k]
        const q = j * ROW + i
        const south = h[q] + (h[q + 1] - h[q]) * (u - i)
        const up = south + (h[q + ROW] + (h[q + ROW + 1] - h[q + ROW]) * (u - i) - south) * (v - j) - pin
        const t = clamp((Math.abs(up) - least) / (2 * least), 0, 1)
        return up * t * t * (3 - 2 * t)
      }
      return 0
    },
  }
}

/**
 * How high the land reaches, in degrees above level, in every direction. `eye` is metres above the ground at the pin.
 * Entry i looks along compass bearing i × 360 / length, like the skyline of the rooftops.
 */
export function horizon(rise: Land['rise'], eye = 1.6, steps = 720): Float32Array {
  const out = new Float32Array(steps)
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI
    const s = Math.sin(a)
    const c = Math.cos(a)
    let best = 0
    for (let d = 15; d < SIGHT; d *= 1.012) best = Math.max(best, (rise(s * d, c * d) - eye - dip(d)) / d)
    out[i] = Math.atan(best) * DEG
  }
  return out
}

/**
 * Which ground the land itself keeps from the sun, over a square turned so that the sun is at the top.
 * Returns cells × cells values from 0 in the sun to 1 in shade, row by row. `centre` is metres east and north of the pin.
 */
export function landShade(rise: Land['rise'], sun: { azimuth: number; altitude: number }, centre: [number, number], half: number, cells = 96): Float32Array {
  const out = new Float32Array(cells * cells)
  const s = Math.sin(sun.azimuth * RAD)
  const c = Math.cos(sun.azimuth * RAD)
  const fall = Math.tan(Math.max(0.1, sun.altitude) * RAD)
  const w = (2 * half) / cells
  for (let i = 0; i < cells; i++) {
    const side = (i + 0.5) * w - half
    const at = (on: number) => rise(centre[0] + c * side + s * on, centre[1] - s * side + c * on)
    // The lowest sunlight over the top edge, after everything beyond it
    let edge = -Infinity
    for (let d = w; d < SIGHT; d *= 1.06) edge = Math.max(edge, at(half - w / 2 + d) - dip(d) - d * fall)
    // From there each cell passes on whichever is higher: the light that came over the last one, or its own ground
    for (let j = 0; j < cells; j++) {
      const ground = at(half - (j + 0.5) * w)
      out[j * cells + i] = clamp((edge - ground) / 2, 0, 1)
      edge = Math.max(edge, ground) - w * fall
    }
  }
  return out
}
