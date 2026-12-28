/** Only one page in the whole Mac may draw the photo at a time, so checks take turns. */

import { closeSync, constants, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as rest } from 'node:timers/promises'
import { HOME } from './versions.ts'

const EXLOCK = 0x20 // macOS's O_EXLOCK, which Node has no name for: opens the file and locks it in one step
const AGAIN = 200 // milliseconds between tries

/**
 * The system lets go of the lock when the file is closed or the process ends, however it ends, so a check
 * that was cut short leaves nothing behind. The file stays for good: deleted, two checks could each lock their own.
 */
function take(): number | null {
  mkdirSync(HOME, { recursive: true })
  try {
    return openSync(join(HOME, 'turn'), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | EXLOCK, 0o600)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EAGAIN') return null
    throw e
  }
}

export async function alone<T>(work: () => Promise<T>, waiting: (words: string) => void): Promise<T> {
  let turn = take()
  if (turn === null) waiting('Waiting for another check to finish drawing')
  while (turn === null) {
    await rest(AGAIN)
    turn = take()
  }
  try {
    return await work()
  } finally {
    closeSync(turn)
  }
}
