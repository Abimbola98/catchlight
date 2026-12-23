/** The land, trees and woods of the plain 3D place. World axes run x west, y up, z north, in metres. */

import { BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial, NearestFilter, Quaternion, RepeatWrapping, Vector3 } from 'three'
import { type Building, type Spot, WOOD, inside, metreAt } from './buildings.ts'
import { type Land, SIGHT, dip } from './land.ts'
import { type Tree, sheds } from './trees.ts'

export const LEVEL: Land['rise'] = () => 0

/** The ground between two distances from the pin, in rings that lie wider apart the farther out they are. */
export function ground(rise: Land['rise'], from: number, to: number): BufferGeometry {
  const sectors = 320
  const radii = [from]
  while (radii[radii.length - 1] < to) radii.push(Math.min(to, radii[radii.length - 1] * 1.05 + 0.4))
  const at = new Float32Array(radii.length * sectors * 3)
  const flat = new Float32Array(radii.length * sectors * 2)
  const faces = new Uint32Array((radii.length - 1) * sectors * 6)
  radii.forEach((r, k) => {
    for (let i = 0; i < sectors; i++) {
      const a = (i / sectors) * 2 * Math.PI
      const [e, n] = [Math.sin(a) * r, Math.cos(a) * r]
      const v = k * sectors + i
      at.set([-e, rise(e, n) - dip(r), n], v * 3)
      flat.set([e, n], v * 2)
      if (!k) continue
      const next = k * sectors + ((i + 1) % sectors)
      faces.set([v - sectors, next, v, v - sectors, next - sectors, next], ((k - 1) * sectors + i) * 6)
    }
  })
  const g = new BufferGeometry().setAttribute('position', new BufferAttribute(at, 3)).setAttribute('uv', new BufferAttribute(flat, 2))
  g.setIndex(new BufferAttribute(faces, 1))
  g.computeVertexNormals()
  return g
}
export const FARTHEST = SIGHT

/** A tree in the model: metres east and north of the pin, and its own size. */
export type Planted = Pick<Tree, 'top' | 'base' | 'reach' | 'drops'> & { e: number; n: number }

/** The same number from 0 to 1 every time for the same place. */
const chance = (a: number, b: number) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** The map says where a wood is but not where its trees stand, so these are only made up to fill it. */
export function fill([x, y]: Spot, lat: number, woods: Building[], reach: number): Planted[] {
  const m = metreAt(lat)
  const out: Planted[] = []
  const drops = sheds({}, lat)
  const plant = (step: number, from: number, to: number) => {
    const cells = Math.ceil(to / step)
    for (let i = -cells; i <= cells; i++) {
      for (let j = -cells; j <= cells; j++) {
        const e = (i + (chance(i, j) - 0.5) * 0.8) * step
        const n = (j + (chance(j, i + 0.5) - 0.5) * 0.8) * step
        const away = Math.hypot(e, n)
        if (away < from || away >= to || !woods.some((w) => inside([x + e * m, y - n * m], w))) continue
        const top = WOOD * (0.88 + 0.17 * chance(i + 7, j))
        out.push({ e, n, top, base: top * 0.25, reach: step * 0.62, drops })
      }
    }
  }
  // Never right on top of the person
  plant(8, 5, 200)
  plant(14, 200, reach)
  return out
}

/* ---- How they look ---- */

/** A crown a metre in radius, a little uneven. */
function crown(detail: number) {
  const g = new IcosahedronGeometry(1, detail)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const k = 0.98 + 0.07 * Math.sin(4.1 * x + 2.3 * z + 1) + 0.06 * Math.sin(5.3 * y - 3.1 * x) + 0.05 * Math.sin(6.7 * z + 4.3 * y)
    p.setXYZ(i, x * k, y * k, z * k)
  }
  return g
}

/**
 * Twigs over the crown of a bare tree. The sun passes two layers of them, so each is two thirds holes to let through
 * the 45% that the sums count on.
 */
let twigs: { near: CanvasTexture; shadow: CanvasTexture } | null = null
function lace() {
  if (twigs) return twigs
  const side = 512
  const canvas = Object.assign(document.createElement('canvas'), { width: side, height: side })
  const g = canvas.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, side, side)
  g.strokeStyle = '#fff'
  const [wide, long] = [2.6, 58]
  g.lineWidth = wide
  // Strokes laid at random cover 1 − e^(−their area ÷ the whole)
  const count = Math.round((-Math.log(0.67) * side * side) / (wide * long))
  g.beginPath()
  for (let i = 0; i < count; i++) {
    const [x, y] = [chance(i, 1) * side, chance(i, 2) * side]
    const a = (chance(i, 3) - 0.5) * 2.4
    const b = a + (chance(i, 4) - 0.5) * 1.2
    g.moveTo(x, y)
    g.quadraticCurveTo(x + (Math.sin(a) * long) / 2, y - (Math.cos(a) * long) / 2, x + (Math.sin(b) * long) / 2 + (Math.sin(a) * long) / 2, y - (Math.cos(b) * long) / 2 - (Math.cos(a) * long) / 2)
  }
  g.stroke()
  const texture = () => {
    const t = new CanvasTexture(canvas)
    t.repeat.set(3, 1)
    t.wrapS = t.wrapT = RepeatWrapping
    return t
  }
  // Seen small, its holes blur into a thin veil. In a shadow they have to stay holes
  const shadow = texture()
  shadow.minFilter = shadow.magFilter = NearestFilter
  shadow.generateMipmaps = false
  return (twigs = { near: texture(), shadow })
}

export interface Grove {
  meshes: InstancedMesh[]
  season: (bare: boolean) => void
}

/** Trees standing on the land. */
export function grove(trees: Planted[], rise: Land['rise']): Grove {
  const leaf = new MeshLambertMaterial({ color: 0xffffff })
  const bark = new MeshLambertMaterial({ color: 0x8b8073 })
  const bald = new MeshLambertMaterial({ color: 0x8b8073, side: DoubleSide })
  const at = new Matrix4()
  const turn = new Quaternion()
  const up = new Vector3(0, 1, 0)
  const tint = new Color()
  const all: { mesh: InstancedMesh; drops: boolean }[] = []
  const put = (list: Planted[], geometry: BufferGeometry, material: MeshLambertMaterial, size: (t: Planted) => [y: number, wide: number, high: number]) => {
    const mesh = new InstancedMesh(geometry, material, list.length)
    list.forEach((t, i) => {
      const [y, wide, high] = size(t)
      mesh.setMatrixAt(i, at.compose(new Vector3(-t.e, rise(t.e, t.n) + y, t.n), turn.setFromAxisAngle(up, chance(t.e, t.n) * 6.28), new Vector3(wide, high, wide)))
      if (material === leaf) mesh.setColorAt(i, tint.setHSL(0.19 + 0.05 * chance(t.n, t.e), 0.17, 0.5 + 0.1 * chance(t.e, 3)))
    })
    mesh.castShadow = mesh.receiveShadow = true
    // The pin stands on the ground, never on a treetop
    mesh.raycast = () => {}
    return mesh
  }
  // Rounder close by, simpler farther off, so that a valley full of trees still turns smoothly on a phone
  const near = (t: Planted) => Math.hypot(t.e, t.n) < 120
  for (const drops of [true, false]) {
    for (const close of [true, false]) {
      const list = trees.filter((t) => t.drops === drops && near(t) === close)
      if (list.length) all.push({ drops, mesh: put(list, crown(close ? 3 : 1), leaf, (t) => [(t.top + t.base) / 2, t.reach, (t.top - t.base) / 2]) })
    }
  }
  const trunks = trees.length ? [put(trees, new CylinderGeometry(0.6, 1, 1, 6, 1, true).translate(0, 0.5, 0), bark, (t) => [-0.5, 0.02 * t.top, (t.top + t.base) / 2 + 0.5])] : []
  return {
    meshes: [...all.map((a) => a.mesh), ...trunks],
    season: (bare) => {
      for (const { mesh, drops } of all) {
        if (bare && drops) {
          const { near: veil, shadow } = lace()
          if (!bald.alphaMap) Object.assign(bald, { alphaMap: veil, alphaToCoverage: true })
          mesh.material = bald
          mesh.onBeforeShadow = (...a) => { (a[5] as MeshLambertMaterial).alphaMap = shadow }
        } else {
          mesh.material = leaf
          mesh.onBeforeShadow = () => {}
        }
      }
    },
  }
}
