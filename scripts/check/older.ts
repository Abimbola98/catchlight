/** Draws the version a job started from: with this job's drawing page, or with its own. `photo` and `time` both go by it. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from './sums/photo.ts'
import { buildDrawing, type Version } from './versions.ts'

export const oneLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim()

/**
 * `drew`: the version was given a page that built, and didn't draw with it: `failed` is then what that drawing said.
 * `noOwn`: it has no drawing page of its own to try.
 */
export type Older<T> = { got: T; used: Page; folder: string; noOwn: boolean } | { failed: string; drew: boolean }

export async function older<T extends { failed: string }>(v: Version, order: Page[], draw: (page: string, again: boolean) => Promise<T>): Promise<Older<T>> {
  let unbuilt = '', undrawn = ''
  const noOwn = !existsSync(join(v.folder, 'scripts/check/drawing'))
  for (const used of order) {
    const tools = used === 'own' ? join(v.folder, 'scripts/check') : undefined
    if (tools && noOwn) continue
    let folder: string
    try {
      folder = await buildDrawing(v, tools)
    } catch (e) {
      unbuilt ||= oneLine(e)
      continue
    }
    // A second try for one page only, so that a version that never draws is soon named
    const got = await draw(folder, !undrawn)
    if (!got.failed) return { got, used, folder, noOwn }
    undrawn ||= got.failed
  }
  return { failed: undrawn || unbuilt, drew: !!undrawn }
}
