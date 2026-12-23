/**
 * For tests: the milliseconds a job takes when nothing else gets in its way. A busy machine only ever makes a job
 * slower, so this keeps the best of several goes, and stops at the first one inside the limit.
 */
export function quickest(job: () => void, limit: number, goes = 8): number {
  let best = Infinity
  for (let i = 0; i < goes && best >= limit; i++) {
    const t = performance.now()
    job()
    best = Math.min(best, performance.now() - t)
  }
  return best
}
