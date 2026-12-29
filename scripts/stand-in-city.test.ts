import { WGS84_ELLIPSOID } from '3d-tiles-renderer'
import { Matrix4, Vector3 } from 'three'
import { afterEach, expect, test, vi } from 'vitest'
import { RAD } from '../src/engine/vec.ts'
import { towards } from '../src/location/stance.ts'
import { HEIGHT, standIn, standInCity } from './stand-in-city.ts'

afterEach(() => vi.unstubAllEnvs())

test('is only ever in npm run dev, and only when asked for', () => {
  const on = (command: string, isPreview = false) => (standInCity().apply as (config: object, env: object) => boolean)({}, { command, isPreview })
  vi.stubEnv('STAND_IN_CITY', '')
  expect(on('serve')).toBe(false)
  vi.stubEnv('STAND_IN_CITY', '1')
  expect([on('serve'), on('serve', true), on('build')]).toEqual([true, false, false])
})

test('has the browser refuse every Google address', () => {
  const { server } = (standInCity().config as () => { server: { headers: Record<string, string> } })()
  const rules = server.headers['Content-Security-Policy']
  expect(rules).toMatch(/connect-src [^;]*'self'/)
  expect(rules).not.toMatch(/google/)
})

/** Every corner in a tile where the app will have it: x west, y up, z north, with the pin at the origin. */
function corners(name: string, lat: number, lon: number): Vector3[] {
  const file = standIn(name, `${lat},${lon}`) as Buffer
  const long = file.readUInt32LE(12)
  const about = JSON.parse(file.toString('utf8', 20, 20 + long))
  const place = WGS84_ELLIPSOID.getObjectFrame(lat * RAD, lon * RAD, HEIGHT, 0, 0, 0, new Matrix4()).invert()
  place.multiply(new Matrix4().makeRotationX(Math.PI / 2)).multiply(new Matrix4().fromArray(about.nodes[0].matrix))
  return about.meshes[0].primitives.flatMap(({ attributes }: { attributes: { POSITION: number } }) => {
    const { count, bufferView } = about.accessors[attributes.POSITION]
    const from = 28 + long + about.bufferViews[bufferView].byteOffset
    return Array.from({ length: count }, (_, i) => new Vector3(...[0, 4, 8].map((k) => file.readFloatLE(from + i * 12 + k))).applyMatrix4(place))
  })
}

test.each([[51.507, -0.074], [-33.859, 151.21], [0, 179.99], [64.15, -21.95]])('puts level ground under a pin at %f, %f and a wall 2.5 m behind it', (lat, lon) => {
  const all = corners('street-25.glb', lat, lon)
  const near = all.filter((p) => Math.hypot(p.x, p.z) < 2.3 && p.y < 1)
  expect(near.length).toBeGreaterThan(50)
  expect(Math.max(...near.map((p) => Math.abs(p.y)))).toBeLessThan(0.001)

  const ahead = new Vector3(...towards(300))
  const left = new Vector3(...towards(210))
  const top = all.filter((p) => Math.abs(p.y - 2.1) < 0.001)
  expect(Math.min(...top.map((p) => p.dot(ahead)))).toBeCloseTo(2.5, 3)
  expect(Math.min(...top.map((p) => p.dot(left)))).toBeCloseTo(0.3, 3)
  expect(Math.max(...top.map((p) => p.dot(left)))).toBeCloseTo(3.1, 3)
})
