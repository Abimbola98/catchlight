/** Trees and woods round a spot: where they stand, how big they are, and how much sun gets past them. */

import { RAD, clamp } from '../engine/vec.ts'
import { type Building, type Spot, WOOD, fromMercator, metreAt, toMercator } from './buildings.ts'
import type { Land } from './land.ts'

export interface Tree {
  x: number
  y: number
  /** metres above the ground: the top, and the lowest leaves */
  top: number
  base: number
  /** metres from the trunk to the edge of the leaves */
  reach: number
  /** stands bare in winter */
  drops: boolean
  /** the map gives no height, so this one is an estimate */
  guessed: boolean
}

/** A tree with no height on the map. Paris's own survey of 199,058 street and park trees averages 10.1 m. */
export const USUAL = 10

interface Tags {
  /** height, width of the crown, leaf cycle, leaf type, genus or species */
  h?: string
  d?: string
  c?: string
  l?: string
  k?: string
  /** one of a row, placed along its line */
  r?: 1
}
type Row = [lon: number, lat: number, tags: Tags]

const PALMS = /^(phoenix|washingtonia|cocos|roystonea|trachycarpus|sabal|syagrus|coconut)/
const KEEPS = /^(quercus (ilex|suber|agrifolia|virginiana)|magnolia grandiflora|olea|eucalyptus|corymbia|ficus|citrus|laurus|ilex|ligustrum|cinnamomum|camphora|lophostemon|melaleuca|callistemon|acacia|arbutus|ceratonia|schinus|casuarina|mangifera|pin[ue]|picea|abies|ced[ra]|cupress|taxus|thuja|sequoia|juniper|araucaria|chamaecyparis|pseudotsuga|tsuga|cryptomeria)/
const DROPS = /^(platanus|quercus|acer|tilia|fraxinus|betula|populus|salix|ulmus|prunus|robinia|gleditsia|aesculus|fagus|carpinus|juglans|alnus|malus|pyrus|sorbus|crataegus|liquidambar|liriodendron|zelkova|celtis|jacaranda|larix|metasequoia|taxodium|ginkgo)/

/** Whether a tree stands bare in winter, from what the map says about it. */
export function sheds(t: Tags, lat: number): boolean {
  const kind = (t.k ?? '').toLowerCase()
  if (t.c) return !t.c.includes('evergreen')
  if (PALMS.test(kind) || KEEPS.test(kind)) return false
  if (DROPS.test(kind)) return true
  if (t.l === 'needleleaved') return false
  // Of the rest, most drop their leaves in the cooler north, and most keep them nearer the equator and in the south
  return lat >= 35
}

/** "12", "12 m", "12,5" or "40 ft" in metres; null if it makes no sense for a tree. */
const metres = (v = '') => {
  const m = Number.parseFloat(v.replace(',', '.')) * (/ft|'/.test(v) ? 0.3048 : 1)
  return m >= 1 && m <= 100 ? m : null
}

export function readTree([lon, lat, t]: Row): Tree {
  const [x, y] = toMercator(lon, lat)
  const given = metres(t.h)
  const top = given ?? USUAL
  const wide = metres(t.d)
  const palm = PALMS.test((t.k ?? '').toLowerCase())
  const needles = t.l === 'needleleaved'
  return {
    x, y, top, guessed: given === null, drops: sheds(t, lat),
    // Crowns in Vienna's tree register are about 0.6 of the height across. The bare trunk below them is an estimate.
    reach: wide ? wide / 2 : palm ? 2.5 : top * (needles ? 0.2 : 0.3),
    base: palm ? Math.max(0, top - 3) : top * (needles ? 0.1 : 0.25),
  }
}

const SERVER = 'https://postpass.geofabrik.de/api/interpreter'
/** Trees farther off than this, in metres, only matter in the last minutes of the day. */
export const NEAR = 350
/** The box asked for is snapped to a grid of 2¹⁷ round the world, so that nearby pins share one answer. */
const GRID = 2 ** 17

const question = (box: string) => `SELECT json_agg(json_build_array(round(st_x(p)::numeric,6),round(st_y(p)::numeric,6),jsonb_strip_nulls(jsonb_build_object('h',t->'height','d',t->'diameter_crown','c',t->'leaf_cycle','l',t->'leaf_type','k',coalesce(t->'genus',t->'species',t->'taxon'),'r',r)))) AS trees FROM (SELECT geom p,tags t,NULL::int r FROM postpass_point WHERE tags->>'natural'='tree' AND geom && ${box} UNION ALL SELECT (st_dumppoints(st_segmentize(geom::geography,8)::geometry)).geom,tags,1 FROM postpass_line WHERE tags->>'natural'='tree_row' AND geom && ${box}) q`

const cache = new Map<string, Promise<Tree[]>>()

/** Every single tree on OpenStreetMap round a spot, and trees set along each mapped row. */
export function treesRound(place: { lat: number; lon: number }): Promise<Tree[]> {
  const [x, y] = toMercator(place.lon, place.lat)
  const r = NEAR * metreAt(place.lat)
  const [x0, y0, x1, y1] = [Math.floor((x - r) * GRID), Math.floor((y - r) * GRID), Math.ceil((x + r) * GRID), Math.ceil((y + r) * GRID)]
  const id = `${x0},${y0},${x1},${y1}`
  const known = cache.get(id)
  if (known) return known
  const [west, north] = fromMercator([x0 / GRID, y0 / GRID])
  const [east, south] = fromMercator([x1 / GRID, y1 / GRID])
  const box = `st_makeenvelope(${[west, south, east, north].map((v) => v.toFixed(5)).join()},4326)`
  const job = (async () => {
    const a = await fetch(`${SERVER}?${new URLSearchParams({ data: question(box), 'options[geojson]': 'false', cache_for: '172800' })}`, { signal: AbortSignal.timeout(12000) })
    if (!a.ok) throw new Error(`trees ${a.status}`)
    return readTrees(await a.json())
  })()
  cache.set(id, job)
  job.catch(() => cache.delete(id))
  if (cache.size > 12) cache.delete(cache.keys().next().value!)
  return job
}

/** Turns the server's answer into trees. Anything but a proper list is a failure, never "no trees here". */
export function readTrees(answer: unknown): Tree[] {
  const rows = (answer as { result?: { trees: Row[] | null }[] } | null)?.result
  if (!Array.isArray(rows) || !rows.length || !('trees' in rows[0])) throw new Error('trees: unexpected answer')
  const all = rows[0].trees ?? []
  const single = all.filter((q) => !q[2].r).map(readTree)
  // Trees in a row are often mapped one by one as well
  const m = metreAt(all[0]?.[1] ?? 0)
  return [...single, ...all.filter((q) => q[2].r).map(readTree).filter((t) => !single.some((s) => Math.hypot(s.x - t.x, s.y - t.y) < 5 * m))]
}

/* ---- Seasons ---- */

/**
 * When trees that drop their leaves stand bare, as days of the year from the first to the last; null where winters are
 * too mild for it. Leaves open about 23 April across middle Europe (Rötzer and Chmielewski, 2001), and British trees are
 * bare between 4 November and 1 December, kind by kind (Nature's Calendar, 2019). The day and a half that each degree
 * nearer the equator adds to the leafy season at both ends is an estimate.
 */
export function winter(lat: number): [from: number, to: number] | null {
  const off = 1.5 * (Math.abs(lat) - 52)
  if (Math.abs(lat) < 25) return null
  return [321 - off, 112 + off].map((d) => ((Math.round(d) + (lat < 0 ? 182 : 0) - 1) % 365) + 1) as [number, number]
}

export function isBare(lat: number, date: string): boolean {
  const w = winter(lat)
  if (!w) return false
  const [y, m, d] = date.split('-').map(Number)
  const day = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000 + 1
  return w[0] > w[1] ? day >= w[0] || day <= w[1] : day >= w[0] && day <= w[1]
}

/* ---- What the sun meets on its way to the spot ---- */

/**
 * Share of the direct sun that gets through one crown. Under single street trees in Gothenburg it was 1 to 5% in leaf
 * and 40 to 52% bare (Konarska and others, 2014).
 */
const CROWN = { leaf: 0.03, bare: 0.45 }
/**
 * How fast a wood dims the sun, per metre of the way through it: a leaf area index of 5.5, or 0.6 when bare, measured
 * in one wood near Oak Ridge, with half of it facing the sun and spread over the height of the trees.
 */
const DEPTH = { leaf: (0.5 * 5.5) / WOOD, bare: (0.5 * 0.6) / WOOD }

/** Trees and woods as seen from one spot, in metres east, north and above the eye. */
export interface Stand {
  crowns: { e: number; n: number; z: number; reach: number; half: number; drops: boolean }[]
  /** the outlines of each wood: east, north, east, north… */
  woods: Float64Array[][]
  /** how high the leaves of a wood reach, which follows the ground under it */
  canopy: (east: number, north: number) => number
  /** woods here are taken to stand bare in winter */
  drops: boolean
}

/** Woods farther off than this, in metres, only matter in the last minutes of the day. */
const FAR = 600

export function standRound([x, y]: Spot, lat: number, trees: Tree[], woods: Building[], rise: Land['rise'] = () => 0, eye = 1.6): Stand {
  const m = metreAt(lat)
  return {
    drops: sheds({}, lat),
    crowns: trees.map((t) => {
      const e = (t.x - x) / m
      const n = (y - t.y) / m
      return { e, n, z: (t.top + t.base) / 2 + rise(e, n) - eye, reach: t.reach, half: (t.top - t.base) / 2, drops: t.drops }
    }),
    woods: woods.map((w) => w.rings.map((r) => r.map((v, i) => (i % 2 ? (y - v) / m : (v - x) / m)))),
    canopy: (e, n) => WOOD + rise(e, n) - eye,
  }
}

/** What one line of sight meets: the slopes each crown fills, and pieces of wood with how high they reach. */
export interface Glade {
  crowns: { from: number; to: number; drops: boolean }[]
  woods: { d: number; long: number; top: number }[]
  drops: boolean
}

export function along(stand: Stand, azimuth: number): Glade {
  const s = Math.sin(azimuth * RAD)
  const c = Math.cos(azimuth * RAD)
  const crowns: Glade['crowns'] = []
  for (const t of stand.crowns) {
    // A slice through the crown along this bearing: an ellipse, `d` away and `z` up
    const thin = 1 - ((t.e * c - t.n * s) / t.reach) ** 2
    if (thin <= 0) continue
    const d = t.e * s + t.n * c
    const a = t.reach ** 2 * thin
    const b = t.half ** 2 * thin
    const k = d * d - a || 1e-9
    if (k > 0 && d < 0) continue
    // Slopes of the two lines through the eye that just touch it
    const root = d * d * b + a * t.z * t.z - a * b
    if (root < 0) crowns.push({ from: -Infinity, to: Infinity, drops: t.drops })
    else {
      const [one, two] = [(d * t.z - Math.sqrt(root)) / k, (d * t.z + Math.sqrt(root)) / k]
      // Standing underneath, everything above the near edge is leaves; standing over it, everything below
      if (k > 0) crowns.push({ from: one, to: two, drops: t.drops })
      else if (t.z > 0) crowns.push({ from: one, to: Infinity, drops: t.drops })
      else crowns.push({ from: -Infinity, to: two, drops: t.drops })
    }
  }

  const spans: [from: number, to: number][] = []
  for (const w of stand.woods) {
    const cuts: number[] = []
    for (const r of w) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        // Which side of the line of sight each corner is on
        const p = r[j] * c - r[j + 1] * s
        const q = r[i] * c - r[i + 1] * s
        if (p > 0 === q > 0) continue
        const f = p / (p - q)
        const d = (r[j] + (r[i] - r[j]) * f) * s + (r[j + 1] + (r[i + 1] - r[j + 1]) * f) * c
        if (d > 0) cuts.push(d)
      }
    }
    cuts.sort((p, q) => p - q)
    // An odd number of edges ahead means the spot is inside
    if (cuts.length % 2) cuts.unshift(0)
    for (let i = 0; i < cuts.length; i += 2) spans.push([cuts[i], Math.min(FAR, cuts[i + 1])])
  }
  const woods: Glade['woods'] = []
  let reached = 0
  // Woods overlap where two map tiles meet, and must count once
  for (const [from, to] of spans.sort((p, q) => p[0] - q[0])) {
    for (let d = Math.max(from, reached); d < to; d += 5) {
      const long = Math.min(5, to - d)
      const mid = d + long / 2
      woods.push({ d: mid, long, top: stand.canopy(s * mid, c * mid) })
    }
    reached = Math.max(reached, to)
  }
  return { crowns, woods, drops: stand.drops }
}

/** Share of the direct sun that gets through one tree. */
export const sheer = (drops: boolean, bare: boolean) => (bare && drops ? CROWN.bare : CROWN.leaf)

/** Share of the direct sun that gets through, with the sun this high along that line of sight. */
export function through(g: Glade, altitude: number, bare: boolean): number {
  const slope = Math.tan(altitude * RAD)
  let share = 1
  for (const t of g.crowns) if (slope > t.from && slope < t.to) share *= sheer(t.drops, bare)
  let way = 0
  // The light is under the treetops for all, some or none of each piece
  for (const w of g.woods) way += w.long * clamp((w.top - slope * w.d) / Math.max(1e-6, Math.abs(slope) * w.long) + 0.5, 0, 1)
  return share * Math.exp(-way * Math.hypot(1, slope) * (bare && g.drops ? DEPTH.bare : DEPTH.leaf))
}
