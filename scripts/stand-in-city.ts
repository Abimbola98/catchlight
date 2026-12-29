/**
 * A street of our own that answers in place of Google's 3D city, so that "Through the lens" can be tried over textured
 * tiles on this Mac. Start it with `STAND_IN_CITY=1 npm run dev`, then give the app any made-up key. Google is never
 * asked, and nothing here came from it. It is never in a build, and does nothing without that word.
 *
 * It stands at the pin the app has when the city first opens. To try another place, move the pin and reload the page.
 * It is measured like the set, for a camera facing 300° as it does at first: x to the camera's right, y up, z towards the
 * camera, and the pin in the middle. The street runs away from the camera. A place does not turn when the camera does.
 */

import { crc32, deflateSync } from 'node:zlib'
import type { Connect, Plugin } from 'vite'
import { RAD, type Vec3, clamp } from '../src/engine/vec.ts'
import site from '../vercel.json' with { type: 'json' }

type RGB = [number, number, number]
type Span = [from: number, to: number]

const FACING = 300
/** The ground is this high at the pin, for the app to find out as it does with Google's. */
export const HEIGHT = 47
/** The app shows this as the credits. It is about as long as Google's own. */
const CREDITS = 'Stand-in for the city;Drawn by Catchlight on this Mac;Nothing here came from Google'

/** A picture that repeats: the metres it covers, its pixels, and the screen colour (0 to 255) at each place in it. */
interface Paint {
  size: [number, number]
  pixels: [number, number]
  at: (x: number, y: number) => RGB
}
const plain = (...colour: RGB): Paint => ({ size: [1, 1], pixels: [4, 4], at: () => colour })

/** Middle grey, which sends back 18% of the light. */
const GREY = plain(118, 118, 118)
const STONE = plain(178, 175, 167)
const ROOF = plain(112, 108, 104)
const STEEL = plain(58, 64, 62)
const CLAY = plain(150, 148, 143)
const FIELDS: Paint = { size: [100, 100], pixels: [64, 64], at: (x, y) => (x < 50 === y < 50 ? [112, 116, 98] : [122, 125, 106]) }

/** Metre squares, to measure by. Every fifth line from the pin is wider. */
const PAVING: Paint = {
  size: [10, 10],
  pixels: [1024, 1024],
  at: (x, y) => {
    const line = (v: number) => Math.abs(v - Math.round(v)) < (Math.round(v) % 5 ? 0.015 : 0.05)
    if (line(x) || line(y)) return [84, 82, 78]
    return (Math.floor(x) + Math.floor(y)) % 2 ? [158, 154, 147] : [134, 131, 126]
  },
}

const ROAD: Paint = { size: [7, 8], pixels: [224, 256], at: (x, y) => (Math.abs(x - 6.5) < 0.07 && y < 4 ? [205, 205, 200] : [86, 87, 90]) }

const BRICK: Paint = {
  size: [0.9, 0.6],
  pixels: [128, 128],
  at: (x, y) => {
    const along = (x + (Math.floor(y / 0.075) % 2) * 0.1125) % 0.225
    return along < 0.012 || y % 0.075 < 0.012 ? [172, 164, 152] : [146, 84, 66]
  },
}

/** One window, on one floor of a wall. */
const front = (wall: RGB): Paint => ({
  size: [3, 3.2],
  pixels: [128, 128],
  at: (x, y) => {
    const across = Math.abs(x - 1.5)
    const down = Math.abs(y - 1.4)
    if (across > 0.7 || down > 0.95) return across < 0.85 && y > 2.35 && y < 2.47 ? [190, 186, 176] : wall
    return across > 0.62 || down > 0.87 || across < 0.04 || Math.abs(y - 1.2) < 0.04 ? [214, 211, 202] : [52, 60, 70]
  },
})
const FRONTS = [front([150, 92, 74]), front([196, 186, 164]), front([128, 128, 124])]

/** What one tile holds, sorted by what it is painted with: corners in threes, and where each falls in the picture. */
type Part = Map<Paint, { at: number[]; uv: number[] }>

/** Four corners, anticlockwise from the bottom left as you face them. */
function quad(part: Part, paint: Paint, corners: Vec3[], on: [number, number][]) {
  if (!part.has(paint)) part.set(paint, { at: [], uv: [] })
  const { at, uv } = part.get(paint)!
  for (const i of [0, 1, 2, 0, 2, 3]) {
    at.push(...corners[i])
    uv.push(...on[i])
  }
}

/** Ground in squares, each painted by where it lies. */
function ground(part: Part, paint: (x: number, z: number) => Paint, [x0, x1]: Span, [z0, z1]: Span, y: (x: number, z: number) => number, step = 1) {
  for (let x = x0; x < x1; x += step) {
    for (let z = z0; z < z1; z += step) {
      const [right, near] = [Math.min(x + step, x1), Math.min(z + step, z1)]
      const p = paint((x + right) / 2, (z + near) / 2)
      const four: [number, number][] = [[x, near], [right, near], [right, z], [x, z]]
      quad(part, p, four.map(([a, b]) => [a, y(a, b), b]), four.map(([a, b]) => [a / p.size[0], b / p.size[1]]))
    }
  }
}

/** A box. Its picture goes a whole number of times into a long wall, so that no window is cut in two. */
function block(part: Part, side: Paint, top: Paint, [x0, x1]: Span, [y0, y1]: Span, [z0, z1]: Span) {
  const wall = (x: number, z: number, toX: number, toZ: number) => {
    const times = Math.hypot(toX - x, toZ - z) / side.size[0]
    const across = times > 1 ? Math.round(times) : times
    const [low, high] = [-y0 / side.size[1], -y1 / side.size[1]]
    quad(part, side, [[x, y0, z], [toX, y0, toZ], [toX, y1, toZ], [x, y1, z]], [[0, low], [across, low], [across, high], [0, high]])
  }
  wall(x0, z1, x1, z1)
  wall(x1, z1, x1, z0)
  wall(x1, z0, x0, z0)
  wall(x0, z0, x0, z1)
  ground(part, () => top, [x0, x1], [z0, z1], () => y1, Infinity)
  quad(part, side, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [[0, 0], [0, 0], [0, 0], [0, 0]])
}

/** A few centimetres up and down, as photographed ground is, but level for 2 m round the pin so that a reading there is clean. */
const bumps = (x: number, z: number) => 0.012 * clamp(Math.hypot(x, z) - 2.3, 0, 1) * (Math.sin(1.1 * x + 0.4 * z) + Math.sin(0.9 * z - 0.5 * x + 1) + Math.sin(0.4 * x + 1.3 * z + 2))

/** Where each 50 m of street starts. */
const PIECES = [-125, -75, -25, 25, 75]
const WIDE = [14, 11, 16, 9]
const FLOORS = [3, 5, 4, 6, 2, 4, 5, 3]

/** Both rows of buildings, for 50 m. */
function houses(part: Part, from: number) {
  for (const left of [true, false]) {
    let z = from
    for (let i = 0; i < 4; i++) {
      const n = (from + 125) * 0.08 + i + (left ? 0 : 3)
      const end = z + WIDE[n % 4]
      // Open on the left beside the pin and behind the camera, so that the low sun the app starts with reaches them,
      // and nothing stands in front of the first view in "Look round"
      if (!left || end <= -14 || z >= 39) block(part, FRONTS[n % 3], ROOF, left ? [-21, -11] : [13, 23], [-0.6, FLOORS[n % 8] * 3.2], [z, end])
      z = end
    }
  }
}

/** The street as it is, for 50 m. */
function piece(from: number): Part {
  const part: Part = new Map()
  const along: Span = [from, from + 50]
  ground(part, (x, z) => (Math.abs(x) < 3 && Math.abs(z) < 3 ? GREY : PAVING), [-21, 3], along, bumps)
  ground(part, () => ROAD, [3, 10], along, (x, z) => bumps(x, z) - 0.12)
  ground(part, () => PAVING, [10, 13], along, bumps)
  for (const x of [3, 9.85]) block(part, STONE, STONE, [x, x + 0.15], [-0.4, 0.03], along)
  houses(part, from)
  if (from === -25) {
    // Behind them on the left only. So one side of them is against a near wall, and the other against the whole street.
    block(part, BRICK, STONE, [-3.1, -0.3], [-0.4, 2.1], [-2.75, -2.5])
    block(part, STEEL, STEEL, [1.24, 1.36], [-0.4, 5.5], [-9.06, -8.94])
    block(part, STEEL, STEEL, [1.36, 2.4], [5.42, 5.5], [-9.04, -8.96])
    block(part, STEEL, STEEL, [2.2, 2.8], [5.3, 5.42], [-9.12, -8.88])
  }
  return part
}

/** The whole street unpainted and a little low, as Google's comes before its detail does. */
function rough(): Part {
  const all: Part = new Map()
  for (const z of PIECES) houses(all, z)
  ground(all, () => CLAY, [-21, 23], [-125, 125], () => -0.3, 25)
  const parts = [...all.values()]
  return new Map([[CLAY, { at: parts.flatMap((p) => p.at), uv: parts.flatMap((p) => p.uv) }]])
}

/** Open ground out to the horizon. */
function fields(): Part {
  const part: Part = new Map()
  ground(part, () => FIELDS, [-1500, 1500], [-1500, 1500], () => -0.4, 100)
  return part
}

const drawn = new Map<Paint, Buffer>()
function png(paint: Paint): Buffer {
  const { size, pixels: [w, h], at } = paint
  const rows = Buffer.alloc(h * (w * 3 + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(at(((x + 0.5) / w) * size[0], ((y + 0.5) / h) * size[1]), y * (w * 3 + 1) + 1 + x * 3)
  const chunk = (name: string, body: Buffer) => {
    const b = Buffer.concat([Buffer.alloc(4), Buffer.from(name), body, Buffer.alloc(4)])
    b.writeUInt32BE(body.length, 0)
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4)
    return b
  }
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0])
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** A tile's file: like Google's, pictures that no light falls on, with no directions for the surfaces. */
function glb(part: Part, matrix: number[]): Buffer {
  const pad = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc(-b.length & 3, fill)])
  const data: Buffer[] = []
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = []
  let byteLength = 0
  const keep = (b: Buffer) => {
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: b.length })
    data.push(pad(b, 0))
    byteLength += data[data.length - 1].length
    return bufferViews.length - 1
  }
  const accessors: object[] = []
  const list = (values: number[], wide: 2 | 3) => {
    const ends = (pick: (...v: number[]) => number) => Array.from({ length: wide }, (_, i) => values.reduce((a, v, j) => (j % wide === i ? pick(a, v) : a), values[i]))
    accessors.push({ bufferView: keep(Buffer.from(new Float32Array(values).buffer)), componentType: 5126, count: values.length / wide, type: `VEC${wide}`, min: ends(Math.min).map(Math.fround), max: ends(Math.max).map(Math.fround) })
    return accessors.length - 1
  }
  const paints = [...part]
  const primitives = paints.map(([, { at, uv }], i) => ({ attributes: { POSITION: list(at, 3), TEXCOORD_0: list(uv, 2) }, material: i }))
  const images = paints.map(([paint]) => {
    if (!drawn.has(paint)) drawn.set(paint, png(paint))
    return { bufferView: keep(drawn.get(paint)!), mimeType: 'image/png' }
  })
  const about = {
    asset: { version: '2.0', copyright: CREDITS },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, matrix }],
    meshes: [{ primitives }],
    materials: images.map((_, index) => ({ pbrMetallicRoughness: { baseColorTexture: { index }, metallicFactor: 0 }, extensions: { KHR_materials_unlit: {} } })),
    textures: images.map((_, source) => ({ source })),
    images,
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  }
  const chunk = (name: string, body: Buffer) => {
    const b = Buffer.concat([Buffer.alloc(4), Buffer.from(name), body])
    b.writeUInt32LE(body.length, 0)
    return b
  }
  const file = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(8), chunk('JSON', pad(Buffer.from(JSON.stringify(about)), 32)), chunk('BIN\0', Buffer.concat(data))])
  file.writeUInt32LE(2, 4)
  file.writeUInt32LE(file.length, 8)
  return file
}

/** The street's own axes at a pin, in metres from the middle of the earth, which is how 3D Tiles are measured. */
function axes(lat: number, lon: number) {
  const [a, b, c] = [lat * RAD, lon * RAD, FACING * RAD]
  const up: Vec3 = [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]
  const north: Vec3 = [-Math.sin(a) * Math.cos(b), -Math.sin(a) * Math.sin(b), Math.cos(a)]
  const east: Vec3 = [-Math.sin(b), Math.cos(b), 0]
  const towards = (n: number, e: number) => north.map((v, i) => v * n + east[i] * e) as Vec3
  // The size of the earth, and how much flatter it is at the poles, as maps count them (WGS 84)
  const flat = 0.00669437999014
  const round = 6378137 / Math.sqrt(1 - flat * Math.sin(a) ** 2)
  const at = up.map((v, i) => v * ((i < 2 ? round : round * (1 - flat)) + HEIGHT)) as Vec3
  return { right: towards(-Math.sin(c), Math.cos(c)), up, back: towards(-Math.cos(c), -Math.sin(c)), at }
}

/** Each file by its name, for a pin written `lat,lon`. */
export function standIn(name: string, pin: string): Buffer | object | null {
  const [lat, lon] = pin.split(',').map(Number)
  const { right, up, back, at } = axes(lat, lon)
  const box = (...spans: Span[]) => {
    const middle = at.map((v, i) => v + [right, up, back].reduce((sum, way, k) => sum + (way[i] * (spans[k][0] + spans[k][1])) / 2, 0))
    return { box: [...middle, ...[right, up, back].flatMap((way, k) => way.map((v) => (v * (spans[k][1] - spans[k][0])) / 2))] }
  }
  // Google's links carry the visit they belong to, and the app reads it from the first one. Ours carry the pin as well.
  const content = (file: string) => ({ uri: `/v1/3dtiles/datasets/stand-in/files/${file}?session=stand-in&pin=${pin}` })
  const tileset = (root: object) => ({ asset: { version: '1.0' }, geometricError: 1e7, root })
  const all = box([-1500, 1500], [-1, 21], [-1500, 1500])

  if (name === 'root.json') {
    const earth = { box: [0, 0, 0, 8e6, 0, 0, 0, 8e6, 0, 0, 0, 8e6] }
    return tileset({ boundingVolume: earth, geometricError: 1e7, refine: 'REPLACE', children: [{ boundingVolume: all, geometricError: 1000, content: content('street.json') }] })
  }
  if (name === 'street.json') {
    const pieces = PIECES.map((z) => ({ boundingVolume: box([-21, 23], [-1, 21], [z, z + 50]), geometricError: 0, content: content(`street${z}.glb`) }))
    const children = [
      { boundingVolume: all, geometricError: 0, content: content('fields.glb') },
      { boundingVolume: box([-21, 23], [-1, 21], [-125, 125]), geometricError: 12, content: content('rough.glb'), children: pieces },
    ]
    return tileset({ boundingVolume: all, geometricError: 1000, refine: 'REPLACE', children })
  }
  const from = PIECES.find((z) => name === `street${z}.glb`)
  const part = from !== undefined ? piece(from) : name === 'rough.glb' ? rough() : name === 'fields.glb' ? fields() : null
  // These files hold y up, and are turned to stand on z when they are read
  return part && glb(part, [right, up, back, at].flatMap(([x, y, z], i) => [x, z, -y, i === 3 ? 1 : 0]))
}

/** Runs in the page before the app does. It asks the app itself where the pin is, and a key goes no further than the page. */
const PAGE = `{
  const ask = window.fetch
  window.fetch = async (what, options) => {
    const url = new URL(what.url ?? what, location.href)
    if (url.host !== 'tile.googleapis.com') return ask(what, options)
    const { useApp } = await import('/src/state.ts')
    const { lat, lon } = useApp.getState().plan
    url.searchParams.delete('key')
    if (!url.searchParams.has('pin')) url.searchParams.set('pin', lat + ',' + lon)
    return ask('/stand-in-city' + url.pathname + url.search, options)
  }
}`

export function standInCity(): Plugin {
  const reply: Connect.NextHandleFunction = (req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '', 'http://localhost')
    const file = standIn(pathname.slice(pathname.lastIndexOf('/') + 1), searchParams.get('pin') ?? '')
    const model = file instanceof Buffer
    res.writeHead(file ? 200 : 404, { 'content-type': model ? 'model/gltf-binary' : 'application/json', 'cache-control': 'no-store' })
    res.end(model ? file : JSON.stringify(file))
  }
  // The website's own rules without Google's address, so the browser itself refuses anything the page's script misses.
  // The other two changes let Vite put its own scripts in the page and talk to it.
  const rules = site.headers[0].headers
    .find((h) => h.key === 'Content-Security-Policy')!
    .value.replace(/ [^\s;]*googleapis[^\s;]*/g, '')
    .replace('script-src', "script-src 'unsafe-inline'")
    .replace('connect-src', 'connect-src ws:')
  return {
    name: 'stand-in-city',
    apply: (_, { command, isPreview }) => command === 'serve' && !isPreview && process.env.STAND_IN_CITY === '1',
    config: () => ({ server: { headers: { 'Content-Security-Policy': rules } } }),
    configureServer(server) {
      server.middlewares.use('/stand-in-city', reply)
      server.config.logger.info('  Google’s 3D city is a street of our own. Any made-up key opens it, and nothing goes to Google.')
    },
    transformIndexHtml: () => [{ tag: 'script', children: PAGE, injectTo: 'head-prepend' }],
  }
}
