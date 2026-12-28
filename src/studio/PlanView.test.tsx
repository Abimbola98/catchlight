import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RECIPES, buildRecipe, personBeside } from '../engine/presets.ts'
import { type SetScene, withSecond } from '../engine/scene.ts'
import { useApp } from '../state.ts'
import { PlanView } from './PlanView.tsx'

/** Every label on the plan with this light's settings open: what it is, its words, its middle, and half its width and height. */
function labels(scene: SetScene, id: string) {
  // Drawn as text, the app shows the state it opened with
  Object.assign(useApp.getInitialState(), { scene, selected: { kind: 'light', id } })
  const plan = renderToStaticMarkup(<PlanView />)
  return [...plan.matchAll(/<g (?=[^>]*class="(?:[^"]* )?(tag|note)\b)[^>]*translate\((\S+) (\S+)\)[^>]*>(.*?)<\/g>/g)].map(([, kind, x, y, inside]) => {
    const words = [...inside.matchAll(/<text[^>]*>([^<]*)/g)].map(([, t]) => t)
    // The distance and the angle are two lines with nothing round them, about 4.7 pixels to a letter
    const [w, h] = kind === 'note' ? [Math.max(...words.map((t) => t.length)) * 2.35, 13] : [Number(inside.match(/<rect x="-([\d.]+)"/)![1]), 10]
    return { kind, words: words.join(' '), x: Number(x), y: Number(y), w, h }
  })
}

describe('the plan', () => {
  const sets = RECIPES.flatMap(({ id, name }): [string, SetScene][] => {
    const one = buildRecipe(id)
    return [[name, one], [`${name}, two people`, withSecond(one, personBeside(one))]]
  })
  it.each(sets)('writes how far a light is where it covers no other label: %s', (_, scene) => {
    for (const l of scene.lights) {
      const all = labels(scene, l.id)
      expect(all.filter((a) => a.kind === 'tag').length).toBe(scene.lights.length + scene.panels.length + (scene.second ? 2 : 0))
      for (const n of all.filter((a) => a.kind === 'note')) {
        const under = all.filter((a) => a !== n && Math.abs(a.x - n.x) < a.w + n.w && Math.abs(a.y - n.y) < a.h + n.h)
        expect(under.map((a) => a.words), n.words).toEqual([])
      }
    }
  })
})
