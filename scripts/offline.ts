/** Writes `sw.js` beside the finished app, with the names of the files it keeps in the browser. */

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

export function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    writeBundle({ dir = 'dist' }, bundle) {
      // Google's city needs a connection whatever is kept, no browser that runs this asks for .woff,
      // and the on-device photo reader's model/table assets load only when "From a photo" is used
      const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !/\/(google|draco|vision_wasm|headLight)|\.(woff|wasm|task)$/.test(f)).map((f) => `/${f}`).sort()
      // A new name for every version, so that each is kept whole and the last one is cleared away
      const name = createHash('sha256').update(readFileSync(join(dir, 'index.html'))).update(files.join()).digest('hex').slice(0, 12)
      const code = readFileSync(new URL('../src/offline/sw.js', import.meta.url), 'utf8')
      writeFileSync(join(dir, 'sw.js'), code.replace("'__NAME__'", JSON.stringify(`catchlight-${name}`)).replace("['__FILES__']", JSON.stringify(files)))
    },
  }
}
