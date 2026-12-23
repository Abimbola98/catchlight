import { afterEach, describe, expect, it, vi } from 'vitest'
import { quickest } from './quickest.ts'

/** A job that takes each of these times in turn, on a clock that only it moves */
function taking(...ms: number[]) {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  return vi.fn(() => { now += ms.length > 1 ? ms.shift()! : ms[0] })
}

describe('timing a job', () => {
  afterEach(() => { vi.restoreAllMocks() })
  it('forgives a go that the machine held up', () => {
    const job = taking(900, 40)
    expect(quickest(job, 100)).toBe(40)
    expect(job).toHaveBeenCalledTimes(2)
  })
  it('still catches a job that is slow every time', () => {
    const job = taking(300, 250, 280)
    expect(quickest(job, 100)).toBe(250)
    expect(job).toHaveBeenCalledTimes(8)
  })
})
