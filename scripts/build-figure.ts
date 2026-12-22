/**
 * Bakes the sculpted person into src/render/figure.bin. Run with `npm run figure`.
 * Gzipped, because hosts leave files of this kind as they are. Inside: uint32 header length, JSON header, then position (f32 x3), index (u32 x3), normal (i16 x3) and extra (u8 x2) blocks.
 */
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import {
  EYE_R, EYE_X, EYE_Y, EYE_Z, HEAD_Y, HEAD_Z, arms, flushMask, headAndNeck, lashSdf, lipMask, longHair, shirt, shoes, shortHair, trousers,
} from './person.ts'
import { type Mesh, type Sdf, type V, meshSdf, smooth } from './sdf.ts'

export const MAT = { skin: 0, hair: 2, top: 3, trousers: 4, shoes: 5, brow: 6 }

interface Part {
  name: string
  mat: number
  group: 'body' | 'hair-short' | 'hair-long'
  head: boolean
  meshes: Mesh[]
}

const time = <T,>(label: string, f: () => T): T => {
  const t = performance.now()
  const r = f()
  const m = r as unknown as Mesh | Mesh[]
  const tris = (Array.isArray(m) ? m : [m]).reduce((s, q) => s + q.idx.length / 3, 0)
  console.log(`${label.padEnd(14)} ${String(tris).padStart(7)} triangles  ${((performance.now() - t) / 1000).toFixed(1)} s`)
  return r
}

export function buildParts(only?: string[]): Part[] {
  const want = (n: string) => !only || only.includes(n)
  const parts: Part[] = []
  const add = (name: string, mat: number, group: Part['group'], head: boolean, f: () => Mesh[]) => {
    if (want(name)) parts.push({ name, mat, group, head, meshes: time(name, f) })
  }

  add('head', MAT.skin, 'body', true, () => {
    const front = (x: number, y: number, z: number, m: number) => Math.abs(x) < 6 - m && y > -11.9 + m && y < 4.2 - m && z > 4.6 + m
    const ear = (x: number, y: number, z: number, m: number) => Math.abs(x) > 6.5 + m && y > -5 + m && y < 3.2 - m && z > -3.6 + m && z < 2.6 - m
    return [
      meshSdf(headAndNeck, [-6.2, -12.2, 4.3], [6.2, 4.5, 12.4], 0.155, (x, y, z) => front(x, y, z, 0), 0.03),
      meshSdf(headAndNeck, [-9.8, -5.4, -4], [-6.3, 3.6, 3], 0.17, (x, y, z) => ear(x, y, z, 0), 0.05),
      meshSdf(headAndNeck, [6.3, -5.4, -4], [9.8, 3.6, 3], 0.17, (x, y, z) => ear(x, y, z, 0), 0.05),
      meshSdf(headAndNeck, [-21, -31, -14], [21, 12.4, 13], 0.48, (x, y, z) => !front(x, y, z, 1.1) && !ear(x, y, z, 0.95), 0.1),
    ]
  })
  add('lashes', MAT.brow, 'body', true, () => [meshSdf(lashSdf, [-4.8, -0.4, 6.6], [4.8, 1, 8.6], 0.05)])
  add('hair-short', MAT.hair, 'hair-short', true, () => [meshSdf(shortHair, [-10.5, -9.5, -13], [10.5, 15, 11.5], 0.3, undefined, 0.09)])
  add('hair-long', MAT.hair, 'hair-long', true, () => [meshSdf(longHair, [-12, -22, -15], [12, 15, 11.5], 0.4, undefined, 0.11)])
  add('arms', MAT.skin, 'body', false, () => {
    const hand = (y: number) => y < 88
    const both = (h: number, keep: (y: number) => boolean, lo: number, hi: number, e: number) => [
      meshSdf(arms, [13, lo, -10], [34, hi, 14], h, (_x, y) => keep(y), e),
      meshSdf(arms, [-34, lo, -10], [-13, hi, 14], h, (_x, y) => keep(y), e),
    ]
    return [...both(0.36, hand, 62, 89, 0.12), ...both(0.8, (y) => y > 85.4, 83, 146, 0.3)]
  })
  add('shirt', MAT.top, 'body', false, () => [meshSdf(shirt, [-32, 84, -18], [32, 156, 17], 0.66, undefined, 0.22)])
  add('trousers', MAT.trousers, 'body', false, () => [meshSdf(trousers, [-23, 4, -18], [23, 106, 17], 1.15, undefined, 0.45)])
  add('shoes', MAT.shoes, 'body', false, () => [
    meshSdf(shoes, [2, -1, -16], [22, 16, 24], 0.55, undefined, 0.2),
    meshSdf(shoes, [-22, -1, -16], [-2, 16, 24], 0.55, undefined, 0.2),
  ])
  return parts
}

export function pack(parts: Part[]) {
  const pos: number[] = []
  const nrm: number[] = []
  const extra: number[] = []
  const idx: number[] = []
  const table: { name: string; group: string; mat: number; tri: [number, number]; vert: [number, number] }[] = []
  for (const p of parts) {
    const tri0 = idx.length / 3
    const v0 = pos.length / 3
    for (const m of p.meshes) {
      const base = pos.length / 3
      for (let i = 0; i < m.pos.length; i += 3) {
        const v: V = [m.pos[i], m.pos[i + 1], m.pos[i + 2]]
        pos.push(v[0] / 100, (p.head ? v[1] + HEAD_Y : v[1]) / 100, (p.head ? v[2] + HEAD_Z : v[2]) / 100)
        nrm.push(...[0, 1, 2].map((k) => Math.round(m.nrm[i + k] * 32767)))
        let tint = 0
        if (p.name === 'head') {
          const lip = lipMask(...v)
          tint = lip > 0.02 ? 0.5 + lip * 0.5 : flushMask(...v) * 0.5
        }
        const follow = p.head ? (p.name === 'head' ? smooth(-18.5, -7.5, v[1]) : 1) : 0
        extra.push(Math.round(tint * 255), Math.round(follow * 255))
      }
      for (const i of m.idx) idx.push(i + base)
    }
    table.push({ name: p.name, group: p.group, mat: p.mat, tri: [tri0, idx.length / 3], vert: [v0, pos.length / 3] })
  }
  return { pos, nrm, extra, idx, table }
}

if (import.meta.url === `file://${process.argv[1].replaceAll(' ', '%20')}`) {
  const m = pack(buildParts())
  const nv = m.pos.length / 3
  const header = JSON.stringify({
    verts: nv, tris: m.idx.length / 3, tall: 1.75,
    // Pivot of the head, and the eyes, in metres
    neck: [0, (HEAD_Y - 9) / 100, (HEAD_Z - 1.5) / 100],
    eyes: { x: EYE_X / 100, y: (HEAD_Y + EYE_Y) / 100, z: (HEAD_Z + EYE_Z) / 100, r: EYE_R / 100 },
    ears: HEAD_Z / 100,
    parts: m.table,
  })
  const head = Buffer.from(header.padEnd(Math.ceil(header.length / 4) * 4))
  const len = Buffer.alloc(4)
  len.writeUInt32LE(head.length)
  const out = Buffer.concat([
    len, head, Buffer.from(new Float32Array(m.pos).buffer), Buffer.from(new Uint32Array(m.idx).buffer), Buffer.from(new Int16Array(m.nrm).buffer),
    Buffer.from(new Uint8Array(m.extra).buffer),
  ])
  const packed = gzipSync(out, { level: 9 })
  writeFileSync('src/render/figure.bin', packed)
  console.log(`src/render/figure.bin: ${nv} vertices, ${m.idx.length / 3} triangles, ${(packed.length / 1e6).toFixed(1)} MB`)
}
export type { Sdf }
