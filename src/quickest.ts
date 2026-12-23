import { type Vec3, add, dot, len, norm, scale, sub } from './engine/vec.ts'

/** Somewhere to put the answers. Sums that nobody reads might not be done at all. */
const page = new Float32Array(1000)

/** A fixed helping of sums like the app's own, so that a new version of Node speeds up both or neither. */
function sums() {
  let at: Vec3 = [0.3, 1.6, 2]
  for (let i = 0; i < 120_000; i++) {
    const to = norm(sub([Math.sin(i), 1, Math.cos(i)], at))
    page[i % page.length] += dot(at, to) * Math.exp(-len(at))
    at = add(scale(at, 0.5), to)
  }
}

/** How many milliseconds an ordinary computer takes over them. */
const ORDINARY = 30

function clock(job: () => void): number {
  const t = performance.now()
  job()
  return performance.now() - t
}

/**
 * For tests: the milliseconds a job takes on an ordinary computer when nothing else gets in its way. A busy machine only
 * ever makes a job slower, so this keeps the best of several goes, and stops at the first one inside the limit. A machine
 * that is slow every time is just as slow at the sums, so the job is held against those.
 */
export function quickest(job: () => void, limit: number, yardstick = sums, goes = 8): number {
  let [best, bestSums, ms] = [Infinity, Infinity, Infinity]
  for (let i = 0; i < goes && ms >= limit; i++) {
    best = Math.min(best, clock(job))
    bestSums = Math.min(bestSums, clock(yardstick))
    ms = (best * ORDINARY) / bestSums
  }
  return ms
}
