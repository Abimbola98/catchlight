/** A plain model of the neighbourhood from OpenStreetMap: buildings at their real heights and trees, on the land with a painted street plan. */

import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, LineBasicMaterial, LineSegments, type Material, Mesh, MeshLambertMaterial, SRGBColorSpace, ShapeUtils, Vector2 } from 'three'
import { type Building, PAPER, type Shape, type Spot, buildingsIn, metreAt, offTo, paintPlan, shapesIn, toMercator, woodsIn } from './buildings.ts'
import { FARTHEST, type Grove, LEVEL, type Planted, fill, ground, grove } from './country.ts'
import { evenSun, inked } from './evenSun.ts'
import type { Ground, Trouble } from './ground.ts'
import type { Land } from './land.ts'
import { type Spot as Survey, keyOf, useSpot } from './spot.ts'

/** Everything this close is drawn; farther off, only what stands out on the skyline. */
const NEAR = 550
const FAR = 1300
/** The street plan is painted twice: finely where you stand, coarsely beyond. */
const PLAN = 520
const CLOSE = 105
const PIXELS = 2048
/** Metres at which haze starts and ends: over a town, and where hills stand higher than a few degrees. */
const TOWN: [number, number] = [350, 4200]
const HILLS: [number, number] = [1200, 45000]

function model(list: Building[], [x, y]: Spot, lat: number, rise: Land['rise']) {
  const m = metreAt(lat)
  const faces: number[] = []
  const edges: number[] = []
  for (const b of list) {
    const lift = rise(...offTo([x, y], lat, b))
    const top = b.top + lift
    // Walls go down to the ground at every corner, and a little into it
    const foot = (p: Vector2) => (b.base ? b.base + lift : Math.min(lift, rise(-p.x, p.y)) - 0.5)
    const rings = b.rings.map((r) => Array.from({ length: r.length / 2 }, (_, i) => new Vector2(-(r[i * 2] - x) / m, -(r[i * 2 + 1] - y) / m)))
    for (const r of rings) {
      r.forEach((p, i) => {
        const q = r[(i + 1) % r.length]
        const o = r[(i + r.length - 1) % r.length]
        faces.push(p.x, foot(p), p.y, q.x, foot(q), q.y, q.x, top, q.y, p.x, foot(p), p.y, q.x, top, q.y, p.x, top, p.y)
        edges.push(p.x, top, p.y, q.x, top, q.y)
        // Upright lines only at real corners, not along curves
        const turn = Math.abs(Math.atan2((p.x - o.x) * (q.y - p.y) - (p.y - o.y) * (q.x - p.x), (p.x - o.x) * (q.x - p.x) + (p.y - o.y) * (q.y - p.y)))
        if (turn > 0.5) edges.push(p.x, foot(p), p.y, p.x, top, p.y)
      })
    }
    const all = rings.flat()
    for (const t of ShapeUtils.triangulateShape(rings[0], rings.slice(1))) for (const k of t) faces.push(all[k].x, top, all[k].y)
  }
  const geometry = (v: number[]) => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(v), 3))
  const walls = new Mesh(geometry(faces), evenSun(new MeshLambertMaterial({ color: 0xe2dfd8, flatShading: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })))
  walls.castShadow = walls.receiveShadow = true
  return [walls, new LineSegments(geometry(edges), inked(new LineBasicMaterial({ color: 0x3a3833, transparent: true, opacity: 0.35 })))]
}

/** The street plan round the pin, as a picture laid over so many metres each way. */
function sheet(shapes: Shape[], [x, y]: Spot, m: number, reach: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width: PIXELS, height: PIXELS })
  const g = canvas.getContext('2d')!
  g.fillStyle = PAPER
  g.fillRect(0, 0, PIXELS, PIXELS)
  paintPlan(g, shapes, { x: x - reach * m, y: y - reach * m, scale: PIXELS / (2 * reach * m) }, PIXELS / (2 * reach))
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 8
  // The ground is marked in metres from the pin
  map.repeat.set(1 / (2 * reach), 1 / (2 * reach))
  map.offset.set(0.5, 0.5)
  return map
}

interface Read { near: Building[]; far: Building[]; woods: Planted[]; close: CanvasTexture; plan: CanvasTexture }

export class PlainCity implements Ground {
  readonly group = new Group()
  haze = TOWN
  readonly solid = true
  changed = () => {}
  failed: (t: Trouble) => void = () => {}
  private at = { lat: 0, lon: 0 }
  private trip = 0
  private read: Read | null = null
  private trees: Grove | null = null
  private bare = false
  private hilly = false
  private readonly stop: () => void

  constructor() {
    // The land and the single trees often come after the map: draw again once, when both are in or have failed. The
    // woods can come even later, and then the trees that stand in them go from the list
    const all = (s: Survey) => s.hills !== 'loading' && s.trees !== 'loading'
    this.stop = useSpot.subscribe((s, old) => { if (this.read && s.at === keyOf(this.at) && all(s) && (!all(old) || s.singles !== old.singles)) this.draw() })
  }

  goTo(lat: number, lon: number) {
    this.at = { lat, lon }
    this.group.position.set(0, 0, 0)
    this.group.updateMatrixWorld()
    void this.build(++this.trip)
  }

  private async build(trip: number) {
    this.forget()
    const { lat, lon } = this.at
    const spot = toMercator(lon, lat)
    const m = metreAt(lat)
    try {
      const reach = (r: number): [number, number, number, number] => [spot[0] - r * m, spot[1] - r * m, spot[0] + r * m, spot[1] + r * m]
      const [near, far, woods, shapes] = await Promise.all([buildingsIn(reach(NEAR)), buildingsIn(reach(FAR)), woodsIn(reach(NEAR)), shapesIn(reach(PLAN))])
      if (trip !== this.trip) return
      const close = new Set(near)
      this.read = { near, far: far.filter((b) => b.top >= 14 && !close.has(b)), woods: fill(spot, lat, woods, NEAR), close: sheet(shapes, spot, m, CLOSE), plan: sheet(shapes, spot, m, PLAN) }
      this.draw()
    } catch {
      if (trip === this.trip) this.failed({ title: 'The buildings could not load.', detail: 'Check your internet connection, then try again.' })
    }
  }

  /** Puts the model together from the map, and from the land and the trees if they are known yet. */
  private draw() {
    const { near, far, woods, close, plan } = this.read!
    const { lat, lon } = this.at
    const spot = toMercator(lon, lat)
    const m = metreAt(lat)
    const s = useSpot.getState()
    const known = s.at === keyOf(this.at)
    const land = known ? s.land : null
    const rise = land?.rise ?? LEVEL
    const singles = known ? s.singles.map((t) => ({ ...t, e: (t.x - spot[0]) / m, n: (spot[1] - t.y) / m })) : []
    this.hilly = !!land
    this.haze = known && s.ridge?.some((h) => h > 4) ? HILLS : TOWN
    this.clear()
    const lay = (from: number, to: number, map: CanvasTexture | null) => {
      const g = new Mesh(ground(rise, from, to), evenSun(new MeshLambertMaterial(map ? { map } : { color: PAPER })))
      g.receiveShadow = true
      // Only the ground close by is ever stood on
      if (from) g.raycast = () => {}
      return g
    }
    this.trees = grove([...singles, ...woods], rise)
    this.trees.season(this.bare)
    this.group.add(lay(0, CLOSE, close), lay(CLOSE, PLAN, plan), lay(PLAN, land ? FARTHEST : 6000, null), ...model([...near, ...far], spot, lat, rise), ...this.trees.meshes)
    this.group.updateMatrixWorld(true)
    this.changed()
  }

  season(bare: boolean) {
    if (this.bare === bare) return
    this.bare = bare
    this.trees?.season(bare)
    this.changed()
  }

  private clear() {
    for (const o of [...this.group.children] as Mesh[]) {
      o.geometry.dispose()
      ;(o.material as Material).dispose()
      this.group.remove(o)
    }
    for (const t of this.trees?.meshes ?? []) t.dispose()
    this.trees = null
  }
  private forget() {
    this.read?.close.dispose()
    this.read?.plan.dispose()
    this.read = null
  }

  raise(by: number) {
    this.group.position.y -= by
    this.group.updateMatrixWorld()
  }
  watch() {}
  unwatch() {}
  frame() {
    return { settled: !!this.read, progress: this.read ? 1 : 0, credits: `© OpenStreetMap contributors, OpenMapTiles, OpenFreeMap${this.hilly ? ', Mapterhorn' : ''}` }
  }
  retry() {
    void this.build(++this.trip)
  }
  dispose() {
    this.trip++
    this.stop()
    this.clear()
    this.forget()
  }
}
