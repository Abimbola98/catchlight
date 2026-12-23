/** Which lights are in the picture, and how one gets out. It asks the very shapes that the photo is drawn from, so that the two agree. */

import { type Blocks, bodyOf } from '../engine/body.ts'
import { buildEmitter } from '../engine/emitter.ts'
import { crosses, panelCard } from '../engine/meter.ts'
import { type LightItem, type SetScene, cameraPos, isUp, people } from '../engine/scene.ts'
import { type Hides, SPARE, cm, inRoom, parts, takesIn, viewOf } from '../engine/space.ts'
import { type Vec3, basis, dot, len, norm, scale, sub } from '../engine/vec.ts'
import { drawLight } from './assemble.ts'
import { blockedBetween, buildBvh } from './bvh.ts'
import { MeshBuilder, outline } from './gearMesh.ts'

/** Collects the shapes that would be drawn, and draws nothing. */
class Shapes extends MeshBuilder {
  readonly all: Vec3[][] = []
  override tri(a: Vec3, b: Vec3, c: Vec3) {
    this.all.push([a, b, c])
  }
}

/** Everything that the photo draws of a light, and of the stand that holds it. */
function shapesOf(s: SetScene, l: LightItem, e = buildEmitter(l, s, s.camera)): [light: Vec3[][], stand: Vec3[][]] {
  const [light, stand] = [new Shapes(), new Shapes()]
  drawLight(light, s, l, e, stand)
  // Its glowing front is drawn apart from the rest. A lantern is a ball: a disc is what the lens sees of it, and two more fill it out
  const discs = e.shape === 'globe' ? [basis(norm(sub(cameraPos(s.camera), e.pos))), e, { right: [1, 0, 0] as Vec3, up: [0, 0, 1] as Vec3 }] : [e]
  return [[...light.all, ...discs.map(({ right, up }) => outline(e.shape, e.pos, right, up, e.hw, e.hh))], stand.all]
}

/** What hides things from the lens: boards, the paper and people. */
function cover(s: SetScene): Hides {
  const flats = s.panels.filter(isUp).map(panelCard)
  // The same paper as in assemble.ts
  if (s.where === 'studio' && s.backdrop.on) flats.push({ pos: [0, 0, -s.backdrop.distance], n: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], hw: s.backdrop.width / 2, hh: 2.75, round: false })
  const bodies = people(s).map(bodyOf)
  // There are gaps between arms and legs, so people answer for one spot at a time
  return (lens, spots) => flats.some((c) => spots.every((p) => crosses(c, lens, p))) || (spots.length === 1 && bodies.some((inWay) => inWay(lens, spots[0])))
}

/** The lights that the photo shows any of, switched on or not. */
export function inShot(s: SetScene, emitters = s.lights.map((l) => buildEmitter(l, s, s.camera))): LightItem[] {
  const v = viewOf(s)
  const hides = cover(s)
  return s.lights.filter((l, i) => takesIn(v, shapesOf(s, l, emitters[i]).flat(), hides))
}

/** Something to run into: lines all over it, and whether it is in the way of one. */
interface Solid { lines: [Vec3, Vec3][]; blocks: Blocks }

/** A stand is lines and no more, so that the legs of two may cross. */
function solid(shapes: Vec3[][], stand: Vec3[][] = []): Solid {
  const pos = Float32Array.from(shapes.flatMap((p) => p.slice(2).flatMap((q, i) => [...p[0], ...p[i + 1], ...q])))
  const idx = Uint32Array.from({ length: pos.length / 3 }, (_, i) => i)
  const tree = buildBvh(pos, idx)
  return {
    // Every corner is joined to every other, so that nothing slips through the middle of a big front
    lines: [...shapes, ...stand].flatMap((p) => p.flatMap((a, i) => p.slice(i + 1).map((b): [Vec3, Vec3] => [a, b]))),
    blocks: (a, b) => blockedBetween(tree, pos, idx, a, norm(sub(b, a)), len(sub(b, a))),
  }
}

const meet = (a: Solid, b: Solid) => a.lines.some(([p, q]) => b.blocks(p, q)) || b.lines.some(([p, q]) => a.blocks(p, q))

/**
 * A light moved just far enough to be out of the picture: up, down, or sideways without crossing it, whichever is
 * shortest. It stays in the room, and clear of people and other gear. Null where there is no room for it.
 */
export function outOfShot(s: SetScene, id: string): LightItem | null {
  const l = s.lights.find((x) => x.id === id)!
  const v = viewOf(s, SPARE)
  const rest = [
    ...people(s).map((p): Solid => ({ lines: [], blocks: bodyOf(p) })),
    ...s.panels.filter(isUp).map((p) => solid(parts(v, p))),
    ...s.lights.filter((x) => x !== l).map((x) => solid(...shapesOf(s, x))),
    solid([[v.from, [v.from[0], 0, v.from[2]]]]),
  ]
  const fits = inRoom(s)
  const here = shapesOf(s, l)[0].flat()
  // Some hang so high that they are through the ceiling already, and those may stay so
  const free = here.map((p) => !fits(p))
  const side = here.map((p) => dot(sub(p, v.from), v.right))
  const ways: Vec3[] = [...(Math.max(...side) > 0 ? [v.right] : []), ...(Math.min(...side) < 0 ? [scale(v.right, -1)] : []), [0, 1, 0], [0, -1, 0]]
  for (let far = 0.01; far < 6; far += 0.01) {
    for (const to of ways) {
      const moved = { ...l, x: cm(l.x + to[0] * far), z: cm(l.z + to[2] * far), height: cm(l.height + to[1] * far) }
      const there = shapesOf(s, moved)
      if (!there[0].flat().every((p, i) => free[i] || fits(p)) || takesIn(v, there.flat())) continue
      const now = solid(...there)
      if (!rest.some((x) => meet(now, x))) return moved
    }
  }
  return null
}
