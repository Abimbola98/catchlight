/** Paints shade over a street plan: what buildings, trees, woods and the land itself throw. */

import { RAD } from '../engine/vec.ts'
import { type Building, type Spot, metreAt, traceShadows } from './buildings.ts'
import { type Land, landShade } from './land.ts'
import { type Tree, sheds, sheer } from './trees.ts'

export interface Throwers {
  buildings: Building[]
  woods: Building[]
  trees: Tree[]
  /** the land, and the pin that its heights are counted from */
  land: Land | null
  pin: Spot
}
interface Look {
  /** the top left corner on the map, and pixels to one unit of it */
  view: { x: number; y: number; scale: number }
  w: number
  h: number
}

/** Patches across the shade of the land. Its edge is soft, so a few will do. */
const CELLS = 128

/**
 * Paints the shade at one moment on a clear canvas, `strength` dark where no sun gets through. Shadows fall as they
 * would on level ground, so on a steep slope the answer for the pin is better than the map.
 */
export function paintShade(g: CanvasRenderingContext2D, t: Throwers, sun: { azimuth: number; altitude: number }, lat: number, { view, w, h }: Look, bare: boolean, strength: number) {
  if (sun.altitude <= 0) return
  const m = metreAt(lat)
  const per = m * view.scale
  const turn = sun.azimuth * RAD
  g.fillStyle = '#26304a'

  if (t.land) {
    // Wide enough to reach the corners however it is turned
    const half = Math.hypot(w, h) / 2 / per
    const middle: Spot = [view.x + w / 2 / view.scale, view.y + h / 2 / view.scale]
    const dark = landShade(t.land.rise, sun, [(middle[0] - t.pin[0]) / m, (t.pin[1] - middle[1]) / m], half, CELLS)
    if (dark.some((v) => v > 0)) {
      const small = Object.assign(document.createElement('canvas'), { width: CELLS, height: CELLS })
      const image = new ImageData(CELLS, CELLS)
      dark.forEach((v, i) => image.data.set([0x26, 0x30, 0x4a, v * 255], i * 4))
      small.getContext('2d')!.putImageData(image, 0, 0)
      g.save()
      g.translate(w / 2, h / 2)
      g.rotate(turn)
      g.drawImage(small, -half * per, -half * per, 2 * half * per, 2 * half * per)
      g.restore()
    }
  }

  const flat = (list: Building[], alpha: number) => {
    const path = new Path2D()
    traceShadows(path, list, sun, lat, view)
    g.globalAlpha = alpha
    g.fill(path)
  }
  flat(t.woods, 1 - sheer(sheds({}, lat), bare))
  for (const q of t.trees) {
    // The shadow of an egg-shaped crown on the ground is an ellipse, stretched away from the sun
    const run = Math.min(1 / Math.tan(sun.altitude * RAD), 1500 / q.top) * per
    const off = ((q.top + q.base) / 2) * run
    g.globalAlpha = 1 - sheer(q.drops, bare)
    g.beginPath()
    g.ellipse((q.x - view.x) * view.scale - Math.sin(turn) * off, (q.y - view.y) * view.scale + Math.cos(turn) * off, q.reach * per, Math.hypot(q.reach * per, ((q.top - q.base) / 2) * run), turn, 0, 7)
    g.fill()
  }
  flat(t.buildings, 1)

  g.globalCompositeOperation = 'destination-in'
  g.globalAlpha = strength
  g.fillRect(0, 0, w, h)
  g.globalCompositeOperation = 'source-over'
  g.globalAlpha = 1
}

/** The single trees that are counted, as they stand. */
export function paintTrees(g: CanvasRenderingContext2D, trees: Tree[], lat: number, { view }: Look, ink = '#7c8f61b0') {
  const per = metreAt(lat) * view.scale
  g.fillStyle = ink
  for (const q of trees) {
    g.beginPath()
    g.arc((q.x - view.x) * view.scale, (q.y - view.y) * view.scale, q.reach * per, 0, 7)
    g.fill()
  }
}
