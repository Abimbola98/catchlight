/** A plain model of the neighbourhood from OpenStreetMap: buildings at their real heights over a painted street plan. */

import { BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, type Material, Mesh, MeshLambertMaterial, PlaneGeometry, SRGBColorSpace, ShapeUtils, Vector2 } from 'three'
import { type Building, PAPER, type Shape, buildingsIn, metreAt, paintPlan, shapesIn, toMercator } from './buildings.ts'
import { evenSun } from './evenSun.ts'
import type { Ground, Trouble } from './ground.ts'

/** Everything this close is drawn; farther off, only what stands out on the skyline. */
const NEAR = 550
const FAR = 1300
/** The street plan is painted twice: finely where you stand, coarsely beyond. */
const PLAN = 520
const CLOSE = 105
const PIXELS = 2048

function model(list: Building[], x: number, y: number, m: number) {
  const faces: number[] = []
  const edges: number[] = []
  for (const b of list) {
    const rings = b.rings.map((r) => Array.from({ length: r.length / 2 }, (_, i) => new Vector2(-(r[i * 2] - x) / m, -(r[i * 2 + 1] - y) / m)))
    for (const r of rings) {
      r.forEach((p, i) => {
        const q = r[(i + 1) % r.length]
        const o = r[(i + r.length - 1) % r.length]
        faces.push(p.x, b.base, p.y, q.x, b.base, q.y, q.x, b.top, q.y, p.x, b.base, p.y, q.x, b.top, q.y, p.x, b.top, p.y)
        edges.push(p.x, b.top, p.y, q.x, b.top, q.y)
        // Upright lines only at real corners, not along curves
        const turn = Math.abs(Math.atan2((p.x - o.x) * (q.y - p.y) - (p.y - o.y) * (q.x - p.x), (p.x - o.x) * (q.x - p.x) + (p.y - o.y) * (q.y - p.y)))
        if (turn > 0.5) edges.push(p.x, b.base, p.y, p.x, b.top, p.y)
      })
    }
    const all = rings.flat()
    for (const t of ShapeUtils.triangulateShape(rings[0], rings.slice(1))) for (const k of t) faces.push(all[k].x, b.top, all[k].y)
  }
  const geometry = (v: number[]) => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(v), 3))
  const walls = new Mesh(geometry(faces), evenSun(new MeshLambertMaterial({ color: 0xe2dfd8, flatShading: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })))
  walls.castShadow = walls.receiveShadow = true
  return [walls, new LineSegments(geometry(edges), new LineBasicMaterial({ color: 0x3a3833, transparent: true, opacity: 0.35 }))]
}

function street(shapes: Shape[], x: number, y: number, m: number) {
  const sheet = (reach: number, height: number) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: PIXELS, height: PIXELS })
    const g = canvas.getContext('2d')!
    g.fillStyle = PAPER
    g.fillRect(0, 0, PIXELS, PIXELS)
    paintPlan(g, shapes, { x: x - reach * m, y: y - reach * m, scale: PIXELS / (2 * reach * m) }, PIXELS / (2 * reach))
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    map.anisotropy = 8
    return new Mesh(new PlaneGeometry(2 * reach, 2 * reach).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, height, 0), evenSun(new MeshLambertMaterial({ map })))
  }
  const rest = new Mesh(new CircleGeometry(6000, 48).rotateX(-Math.PI / 2).translate(0, -0.35, 0), evenSun(new MeshLambertMaterial({ color: PAPER })))
  const all = [sheet(CLOSE, 0), sheet(PLAN, -0.04), rest]
  for (const s of all) s.receiveShadow = true
  return all
}

export class PlainCity implements Ground {
  readonly group = new Group()
  readonly haze: [number, number] = [350, 4200]
  readonly solid = true
  changed = () => {}
  failed: (t: Trouble) => void = () => {}
  private at: [lat: number, lon: number] = [0, 0]
  private trip = 0
  private settled = false

  goTo(lat: number, lon: number) {
    this.at = [lat, lon]
    this.group.position.set(0, 0, 0)
    this.group.updateMatrixWorld()
    void this.build(++this.trip)
  }

  private async build(trip: number) {
    this.settled = false
    const [lat, lon] = this.at
    const [x, y] = toMercator(lon, lat)
    const m = metreAt(lat)
    try {
      const reach = (r: number): [number, number, number, number] => [x - r * m, y - r * m, x + r * m, y + r * m]
      const [near, far, shapes] = await Promise.all([buildingsIn(reach(NEAR)), buildingsIn(reach(FAR)), shapesIn(reach(PLAN))])
      if (trip !== this.trip) return
      const close = new Set(near)
      this.clear()
      this.group.add(...street(shapes, x, y, m), ...model([...near, ...far.filter((b) => b.top >= 14 && !close.has(b))], x, y, m))
      this.group.updateMatrixWorld(true)
      this.settled = true
      this.changed()
    } catch {
      if (trip === this.trip) this.failed({ title: 'The buildings could not load.', detail: 'Check your internet connection, then try again.' })
    }
  }

  private clear() {
    for (const o of [...this.group.children] as Mesh[]) {
      o.geometry.dispose()
      const mat = o.material as Material & { map?: CanvasTexture | null }
      mat.map?.dispose()
      mat.dispose()
      this.group.remove(o)
    }
  }

  raise(by: number) {
    this.group.position.y -= by
    this.group.updateMatrixWorld()
  }
  watch() {}
  unwatch() {}
  frame() {
    return { settled: this.settled, progress: this.settled ? 1 : 0, credits: '© OpenStreetMap contributors, OpenMapTiles, OpenFreeMap' }
  }
  retry() {
    void this.build(++this.trip)
  }
  dispose() {
    this.trip++
    this.clear()
  }
}
