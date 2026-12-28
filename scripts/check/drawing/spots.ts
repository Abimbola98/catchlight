/** Reads the photo's light where the app's meter can say what should be there: each cheek and forehead, and the backdrop. */

import { luminance } from '@app/engine/color.ts'
import { lightOn, paper, type Standing } from '@app/engine/meter.ts'
import { NAMES, WHO, people, type SetScene } from '@app/engine/scene.ts'
import { add, dot, len, scale, sub, type Vec3 } from '@app/engine/vec.ts'
import type { View } from '@app/render/assemble.ts'
import type { PosedFigure } from '@app/render/figure.ts'
import type { Spot } from '../sums/compare.ts'

/** What the renderer keeps for each pixel, row by row from the bottom left, four numbers each: light; which way the surface faces, and how far ahead of the lens it is; its colour. */
export interface Kept { w: number; h: number; light: Float32Array; facing: Float32Array; colour: Float32Array }

const at3 = (a: Float32Array, i: number): Vec3 => [a[i * 4], a[i * 4 + 1], a[i * 4 + 2]]
/** Light falling on what a pixel shows, in lux-seconds. A matt surface sends back its colour times the light, over pi. */
const falling = (p: Kept, i: number) => luminance(at3(p.light, i).map((v, c) => (v * Math.PI) / p.colour[i * 4 + c]) as Vec3)
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length
/** One spot's photo against its reading. Both go along, as a gap that isn't a number comes back as nothing at all. */
function spot(where: string, used: number, photo: number[], meter: number[]): Spot {
  const [p, m] = [mean(photo), mean(meter)]
  return { where, used, gap: Math.log2(p / m), photo: p, meter: m }
}

export function spots(p: Kept, s: SetScene, view: View, posed: PosedFigure[], k: Standing): Spot[] {
  const out: Spot[] = []
  const way = (x: number, y: number) => add(add(view.fwd, scale(view.right, ((x + 0.5) / p.w * 2 - 1) * view.tan[0])), scale(view.up, ((y + 0.5) / p.h * 2 - 1) * view.tan[1]))
  people(s).forEach((who, n) => {
    const { head } = posed[n], turn = (who.yaw * Math.PI) / 180, big = who.tall / 1.75
    const own = (v: Vec3): Vec3 => [v[0] * Math.cos(turn) - v[2] * Math.sin(turn), v[1], v[0] * Math.sin(turn) + v[2] * Math.cos(turn)]
    const onHead = (v: Vec3) => [dot(v, head.r), dot(v, head.u), dot(v, head.f)]
    const sides: Record<string, [i: number, p: Vec3, n: Vec3][]> = { 'camera right': [], 'camera left': [] }
    for (let i = 0; i < p.w * p.h; i++) {
      const far = p.facing[i * 4 + 3], raw = at3(p.facing, i), l = len(raw)
      if (far <= 0 || far > 30 || l < 0.97) continue // sky, or an edge that mixes two surfaces
      // `far` is measured straight ahead of the lens, and `way` goes one metre that way
      const spot = add(view.pos, scale(way(i % p.w, Math.floor(i / p.w)), far)), facing = scale(raw, 1 / l)
      const [x, y, z] = onHead(sub(own(scale(sub(spot, [who.x, 0, who.z]), 1 / big)), head.o)).map((v) => v * 100) // centimetres
      const [a, b, c] = onHead(own(facing)), round = (Math.atan2(a, c) * 180) / Math.PI, rise = (Math.asin(b) * 180) / Math.PI
      const skin = (y > -4.5 && y < -1.2) || (y > 3.8 && y < 6) // cheeks and forehead, clear of eyes, brows, lips and hair
      if (skin && z > 2 && Math.abs(x) > 2.2 && Math.abs(x) < 9 && Math.abs(rise) < 30 && Math.abs(round) > 15 && Math.abs(round) < 70) sides[round > 0 ? 'camera right' : 'camera left'].push([i, spot, facing])
    }
    for (const [side, all] of Object.entries(sides)) {
      const step = Math.max(1, Math.floor(Math.sqrt(all.length / 300))) // a grid, so that a few pixels more or fewer don't move every spot
      const some = all.filter(([i]) => (i % p.w) % step === 0 && Math.floor(i / p.w) % step === 0)
      out.push(spot(`${NAMES[WHO[n]]}, ${side}`, some.length, some.map(([i]) => falling(p, i)), some.map(([, q, f]) => lightOn(k, q, f, k.everyone[n]))))
    }
  })
  const seen = paper(s).flatMap((q) => {
    const v = sub(q, view.pos), z = dot(v, view.fwd), near: number[] = []
    const x0 = Math.round(((dot(v, view.right) / z / view.tan[0] + 1) / 2) * p.w), y0 = Math.round(((dot(v, view.up) / z / view.tan[1] + 1) / 2) * p.h)
    for (let y = y0 - 4; y <= y0 + 4; y++) for (let x = x0 - 4; x <= x0 + 4; x++) if (x >= 0 && y >= 0 && x < p.w && y < p.h && Math.abs(p.facing[(y * p.w + x) * 4 + 3] - z) < 0.12) near.push(falling(p, y * p.w + x))
    return near.length < 60 ? [] : [{ photo: mean(near), meter: lightOn(k, q, [0, 0, 1], null) }] // otherwise someone stands in front of it
  })
  if (paper(s).length) out.push(spot('backdrop', seen.length, seen.map((x) => x.photo), seen.map((x) => x.meter)))
  return out
}
