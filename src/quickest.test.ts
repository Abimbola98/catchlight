import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { quickest } from './quickest.ts'

/** The clock, which only the jobs below move */
let now = 0
/** A job that takes each of these times in turn */
const taking = (...ms: number[]) => vi.fn(() => { now += ms.length > 1 ? ms.shift()! : ms[0] })

describe('timing a job', () => {
  beforeEach(() => { vi.spyOn(performance, 'now').mockImplementation(() => now) })
  afterEach(() => { vi.restoreAllMocks() })
  it('forgives a go that the machine held up', () => {
    const job = taking(900, 40)
    expect(quickest(job, 100, taking(30))).toBe(40)
    expect(job).toHaveBeenCalledTimes(2)
  })
  it('allows for a machine that is slow every time', () => {
    const job = taking(120)
    // Three times slower than an ordinary computer, at the job and at the sums it is held against
    expect(quickest(job, 100, taking(90))).toBe(40)
    expect(job).toHaveBeenCalledTimes(1)
  })
  it('still catches a job that is slow every time', () => {
    const job = taking(300, 250, 280)
    expect(quickest(job, 100, taking(30))).toBe(250)
    expect(job).toHaveBeenCalledTimes(8)
  })
  it('still catches a slow job on a slow machine', () => {
    expect(quickest(taking(900, 750, 840), 100, taking(90))).toBe(250)
  })
})
