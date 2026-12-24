/** For tests: the figure that the photo draws, asked the same thing as the stand-in for it in `body.ts`. */

import { vi } from 'vitest'
import type { Blocks } from '../engine/body.ts'
import type { Subject } from '../engine/scene.ts'
import { RAD, type Vec3, len, scale, sub } from '../engine/vec.ts'
import { blockedBetween } from './bvh.ts'
import { type FigureData, type PosedFigure, loadFigure, poseFigure } from './figure.ts'

/** The figure's own data, and whether any of its triangles is between two points. */
export interface RealFigure { data: FigureData; figureOf: (s: Subject) => Blocks }

export async function realFigure(): Promise<RealFigure> {
  const { readFileSync } = await vi.importActual<{ readFileSync: (at: URL) => Uint8Array<ArrayBuffer> }>('node:fs')
  const file = readFileSync(new URL('./figure.bin', import.meta.url))
  vi.stubGlobal('fetch', async () => new Response(file))
  const data = await loadFigure()
  vi.unstubAllGlobals()
  // Posing one takes a while, and tests ask for the same few over and over
  const posed = new Map<string, PosedFigure>()
  const figureOf = (s: Subject): Blocks => {
    const pose = [s.hair, s.headYaw, s.headPitch].join()
    if (!posed.has(pose)) posed.set(pose, poseFigure(data, s.hair, s.headYaw, s.headPitch))
    const { soup, bvh } = posed.get(pose)!
    const [c, n, k] = [Math.cos(s.yaw * RAD), Math.sin(s.yaw * RAD), s.tall / 1.75]
    const near = (p: Vec3): Vec3 => {
      const [x, z] = [(p[0] - s.x) / k, (p[2] - s.z) / k]
      return [c * x - n * z, p[1] / k, n * x + c * z]
    }
    return (a, b) => {
      const from = near(a)
      const d = sub(near(b), from)
      return blockedBetween(bvh, soup.pos, soup.idx, from, scale(d, 1 / len(d)), len(d))
    }
  }
  return { data, figureOf }
}
