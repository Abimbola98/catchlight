/** Says what the shade was worked out from, and what it cannot know. */

import { compass } from '../engine/sun.ts'
import { WOOD } from './buildings.ts'
import { SIGHT } from './land.ts'
import { REACH, type Spot } from './spot.ts'
import { NEAR, USUAL, sheds, winter } from './trees.ts'

const and = (list: string[]) => list.join(', ').replace(/, ([^,]*)$/, ' and $1')
const first = (words: string) => words.replace(/^./, (c) => c.toUpperCase())
const some = (n: number, one: string) => `${n.toLocaleString('en-GB')} ${one}${n === 1 ? '' : 's'}`

/** A sentence or two for beside the times, and the whole story for the panel. */
export function counted(s: Spot, lat: number): { line: string; notes: string[] } {
  // The woods load with the buildings, so both are missing at once
  const named = [['state', 'buildings'], ['hills', 'hills'], ['state', 'woods'], ['trees', 'single trees']] as const
  const missing = and(named.filter(([k]) => s[k] === 'failed').map(([, name]) => name))
  const coming = and(named.filter(([k]) => s[k] === 'loading').map(([, name]) => name))
  const green = s.woods.length + s.singles.length > 0
  const guessed = s.singles.filter((t) => t.guessed).length

  const line = missing ? `${first(missing)} did not load, so they are not counted.`
    : coming ? `Adding ${coming}…`
    : !green ? 'Counts buildings and hills. No trees are mapped here.'
    : `Counts buildings, hills and mapped trees.${guessed || s.woods.length ? ' Tree heights are estimated.' : ''}`

  const notes: string[] = []
  if (s.state === 'ready') notes.push(`${some(s.houses.length, 'building')} within ${REACH} m, by the heights on OpenStreetMap.`)
  if (s.ridge && s.land) {
    const top = s.ridge.indexOf(Math.max(...s.ridge))
    const high = Math.round(s.ridge[top])
    notes.push(`Hills out to ${Math.floor(SIGHT / 1000)} km. ${high < 1 ? 'The land is level here.' : `The land stands highest in the ${compass((top / s.ridge.length) * 360)}, ${high}° up.`}${s.land.bare ? '' : ' It was measured from above here, so tall buildings far off can pass for hills.'}`)
  }
  if (green) {
    const kinds = [s.singles.length ? `${some(s.singles.length, 'tree')} within ${NEAR} m` : '', s.woods.length ? `woods within ${REACH} m` : ''].filter(Boolean)
    notes.push(`${first(and(kinds))}.${guessed || s.woods.length ? ` Where the map gives no height, a tree is taken to be ${USUAL} m tall and a wood ${WOOD} m.` : ''}`)
    const w = winter(lat)
    const on = (day: number) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(2027, 0, day))
    if (w && (s.singles.some((t) => t.drops) || (s.woods.length > 0 && sheds({}, lat)))) notes.push(`Trees that drop their leaves count as bare from about ${on(w[0])} to ${on(w[1])}. Bare branches let through nearly half of the sun, and leaves almost none.`)
  } else if (s.state === 'ready' && s.trees === 'ready') notes.push('No trees are on the map here.')
  if (missing) notes.push(`Not counted, because the data did not load: ${missing}.`)
  notes.push('Not known: trees nobody has mapped, hedges, awnings and new buildings. Check on site.')
  return { line, notes }
}
