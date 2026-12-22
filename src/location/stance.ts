/** Small sums for the 3D view: which way is which, how the photo's frame fits, and what to stand on. */

import { RAD, type Vec3 } from '../engine/vec.ts'

/** World direction of a compass bearing and a height above the horizon. The 3D world runs x west, y up, z north. */
export const towards = (bearing: number, altitude = 0): Vec3 => {
  const flat = Math.cos(altitude * RAD)
  return [-Math.sin(bearing * RAD) * flat, Math.sin(altitude * RAD), Math.cos(bearing * RAD) * flat]
}

/** How the photo's frame sits inside a wider view: the view's half-height tangent, and the frame as shares of the view. */
export function finder(tan: [number, number], w: number, h: number, fill = 0.84) {
  const high = Math.max(tan[1] / fill, (tan[0] * h) / w / fill)
  return { high, w: tan[0] / (high * (w / h)), h: tan[1] / high }
}

/**
 * The height to stand at, given every surface straight above the pin and the ground round about.
 * `gap` is how far the top surface is above the ground: a tree, a bridge or a roof.
 */
export function footing(column: number[], round: number[], onTop: boolean): { y: number; gap: number } | null {
  if (!column.length) return null
  const top = Math.max(...column)
  if (round.length < 6) return { y: top, gap: 0 }
  // A quarter of the way up the neighbours skips walls and trees but follows a slope
  const level = [...round].sort((a, b) => a - b)[Math.floor(round.length / 4)]
  const under = column.reduce((a, b) => (Math.abs(b - level) < Math.abs(a - level) ? b : a))
  const ground = Math.abs(under - level) < 2 ? under : Math.min(level, top)
  return { y: onTop ? top : ground, gap: top - ground }
}
