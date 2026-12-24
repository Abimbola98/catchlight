/**
 * A reporter of our own for Vitest: Vitest's JSON counts the groups that fail but never says which, or why.
 * Plain JavaScript, so that no version of Vitest has to translate it.
 */

import { writeFileSync } from 'node:fs'

const said = (errors) => (errors ?? []).map((e) => ({ name: e.name ?? 'Error', message: e.message ?? '' }))

export default class {
  onTestRunEnd(modules, loose) {
    const tests = [], groups = []
    // A file is the outermost group, with no name
    const walk = (group, file, name) => {
      // What went wrong in setting the group up or clearing it away, not in its tests
      const errors = said(group.errors())
      if (errors.length) groups.push({ file, name, errors })
      for (const child of group.children) {
        const called = [...name, child.name]
        if (child.type !== 'test') {
          walk(child, file, called)
          continue
        }
        const { state, errors } = child.result()
        tests.push({ file, name: called, state, errors: said(errors) })
      }
    }
    for (const module of modules) walk(module, module.relativeModuleId, [])
    writeFileSync(process.env.CHECK_LIST, JSON.stringify({ tests, groups, loose: said(loose) }))
  }
}
