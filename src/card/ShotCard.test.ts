import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withPhoto } from './ShotCard.tsx'

describe('the photo on the shot card', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** Draws the card while the photo gets cleaner, and gives the passes that each photo on it had had. The grain has gone after 200. */
  async function drawn({ passes, asItIsDrawn = 0, aSecond = 0, closedAfter = Infinity }: { passes: number; asItIsDrawn?: number; aSecond?: number; closedAfter?: number }) {
    const began = Date.now()
    const now = () => passes + ((Date.now() - began) / 1000) * aSecond
    const shown: number[] = []
    const card = withPhoto({ look: 'photo', settled: () => now() >= 200, take: async () => new Blob([`${now()}`]) }, async (shot) => {
      shown.push(Number(await shot!.text()))
      passes += asItIsDrawn
    }, () => Date.now() - began >= closedAfter)
    await vi.advanceTimersByTimeAsync(20_000)
    await card
    return shown
  }

  it('is drawn once when its grain has gone already', async () => expect(await drawn({ passes: 200 })).toEqual([200]))
  it('is drawn again when its grain goes while the card is being drawn', async () => expect(await drawn({ passes: 190, asItIsDrawn: 60 })).toEqual([190, 250]))
  it('is drawn again as soon as its grain has gone', async () => {
    const [first, second, ...more] = await drawn({ passes: 20, aSecond: 60 })
    expect(first).toBe(20)
    expect(second).toBeGreaterThanOrEqual(200)
    expect(second).toBeLessThan(215)
    expect(more).toEqual([])
  })
  it('is drawn again after twelve seconds if some grain is still there', async () => expect(await drawn({ passes: 20, aSecond: 5 })).toEqual([20, 80]))
  it('is left alone once the card is closed', async () => expect(await drawn({ passes: 20, aSecond: 60, closedAfter: 1000 })).toEqual([20]))
})
