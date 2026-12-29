import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import layouts from '../../scripts/check/layouts.json'
import { RECIPES, buildRecipe, personBeside } from '../engine/presets.ts'
import { type SetScene, withSecond } from '../engine/scene.ts'
import { type Selection, useApp } from '../state.ts'
import { PlanView } from './PlanView.tsx'
import type { P2 } from './silhouette.ts'

/** The plan at this size with something chosen, as text. */
function drawn(scene: SetScene, selected: Selection, start?: P2) {
  // Drawn as text, the app shows the state it opened with
  Object.assign(useApp.getInitialState(), { scene, selected })
  return renderToStaticMarkup(<PlanView start={start} />)
}

/** Every label on the plan: what it is, its words, its middle, and half its width and height. */
const labels = (plan: string) =>
  [...plan.matchAll(/<g (?=[^>]*class="(?:[^"]* )?(tag|note|scalebar)\b)[^>]*translate\((\S+) (\S+)\)[^>]*>(.*?)<\/g>/g)].map(([, kind, ...at]) => {
    const [x, y] = at.map(Number), inside = at[2]
    const words = [...inside.matchAll(/<text[^>]*>([^<]*)/g)].map(([, t]) => t)
    const all = { kind, words: words.join(' ') }
    if (kind === 'tag') return { ...all, x, y, w: Number(inside.match(/<rect x="-([\d.]+)"/)![1]), h: 10 }
    // The distance and the angle are two lines with nothing round them, about 4.7 pixels to a letter
    if (kind === 'note') return { ...all, x, y, w: Math.max(...words.map((t) => t.length)) * 2.35, h: 13 }
    // The scale bar starts at its left end, and its words come after it
    const half = (Number(inside.match(/<text x="([\d.]+)"/)![1]) + words[0].length * 5) / 2
    return { ...all, x: x + half, y: y - 3, w: half, h: 5 }
  })

type Spot = Pick<ReturnType<typeof labels>[number], 'x' | 'y' | 'w' | 'h'>
const meet = (a: Spot, b: Spot) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h

/** The words that lie on top of others, two by two. */
const clashes = (plan: string) => {
  const all = labels(plan)
  return all.flatMap((a, i) => all.slice(i + 1).filter((b) => meet(a, b)).map((b) => `${a.words} / ${b.words}`))
}

/** The words that the camera is drawn over. */
const hidden = (plan: string) => {
  const [before, camera] = plan.split('class="item camera')
  const [, x, y, turned, size] = camera.match(/translate\((\S+) (\S+)\) rotate\((\S+)\).*?scale\((\S+)\)/)!.map(Number)
  const [sin, cos] = [Math.sin((turned * Math.PI) / 180) * size, Math.cos((turned * Math.PI) / 180) * size]
  const parts = [...camera.matchAll(/<rect x="(\S+)" y="(\S+)" width="(\S+)" height="(\S+)"/g)].slice(0, 2).map((part): Spot => {
    const [, left, top, wide, high] = part.map(Number)
    const [mx, my] = [left + wide / 2, top + high / 2]
    return { x: x + mx * cos - my * sin, y: y + mx * sin + my * cos, w: (Math.abs(wide * cos) + Math.abs(high * sin)) / 2, h: (Math.abs(wide * sin) + Math.abs(high * cos)) / 2 }
  })
  return labels(before).filter((a) => parts.some((b) => meet(a, b))).map((a) => a.words)
}

/** The same set-up with its camera and lights this many degrees round the person. */
const round = (s: SetScene, degrees: number): SetScene => {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
  const go = <T extends { x: number; z: number }>(o: T): T => {
    const [x, z] = [o.x - s.subject.x, o.z - s.subject.z]
    return { ...o, x: s.subject.x + x * cos + z * sin, z: s.subject.z + z * cos - x * sin }
  }
  return { ...s, camera: go(s.camera), lights: s.lights.map(go) }
}

const sets = [
  ...RECIPES.flatMap(({ id, name }): [string, SetScene][] => {
    const one = buildRecipe(id)
    return [[name, one], [`${name}, two people`, withSecond(one, personBeside(one))]]
  }),
  // The checks' own, with four lights and four boards
  ...(['one', 'two'] as const).map((name): [string, SetScene] => [`the checks’ “${name}”`, layouts[name].scene as SetScene]),
]
// What it measures in windows 390, 820, 1280, 1680 and 2560 pixels wide
const SIZES: [string, P2][] = [['phone', [390, 374]], ['tablet', [440, 625]], ['desktop', [581, 721]], ['large desktop', [857, 871]], ['largest desktop', [1464, 1261]]]

describe('the plan', () => {
  it.each(sets)('writes no label over another or behind the camera, whatever is chosen: %s', (_, scene) => {
    const chosen: Selection[] = [null, ...scene.lights.map(({ id }) => ({ kind: 'light' as const, id })), ...scene.panels.map(({ id }) => ({ kind: 'panel' as const, id }))]
    for (const [size, start] of SIZES) {
      for (const one of chosen) {
        const plan = drawn(scene, one, start)
        expect(labels(plan).filter((a) => a.kind === 'tag').length).toBeGreaterThanOrEqual(scene.lights.length + (scene.second ? 2 : 0))
        expect(clashes(plan), `${size}, ${JSON.stringify(one)}`).toEqual([])
        expect(hidden(plan), `behind the camera: ${size}, ${JSON.stringify(one)}`).toEqual([])
      }
    }
  })
  it.each([-150, -90, -40, 0, 25, 60, 115])('moves no label behind the camera, whichever way that looks: %s° round', (degrees) => {
    // Its lights stand in line with the lens, so B's label has to make way for A's
    const scene = round(buildRecipe('clamshell'), degrees)
    for (const [size, start] of SIZES) expect(hidden(drawn(scene, null, start)).filter((words) => words.startsWith('B')), size).toEqual([])
  })
  it('writes over the lights, not under them', () => {
    // The two stand in line with the lens, and the second is drawn over the first
    const scene = buildRecipe('clamshell')
    const plan = drawn(scene, { kind: 'light', id: scene.lights[0].id })
    const last = plan.lastIndexOf('class="glow"')
    expect(plan.indexOf('class="note"')).toBeGreaterThan(last)
    expect(plan.indexOf('class="tag"')).toBeGreaterThan(last)
  })
})
