/**
 * Turns a photo's lighting match (`Match`), backdrop/rim reading (`EdgeReading`),
 * built set (`SetScene`), and available kit into plain photographer English:
 * what was read (with confidence), what Catchlight chose itself, and any kit-shortfall warnings.
 */

import { allLights, lightSpec, modifierFor } from '../engine/gear.ts'
import { readSet } from '../engine/meter.ts'
import { type SetScene, isUp } from '../engine/scene.ts'
import { wrap180 } from '../engine/vec.ts'
import type { EdgeReading } from './edges.ts'
import type { Found } from './face.ts'
import type { Match, Sure } from './fit.ts'
import type { SubjectReading } from './subjectLight.ts'

export interface ReadingLine {
  label: string
  value: string
  sure: Sure
}

export interface PhotoSummary {
  headline: string
  read: ReadingLine[]
  choices: string[]
  warnings: string[]
}

const round5 = (deg: number): number => Math.round(deg / 5) * 5

function describeSide(worldAngle: number): string {
  const abs = Math.abs(worldAngle)
  if (abs < 10) return 'Dead ahead'
  if (abs > 165) return 'Straight behind'
  const rounded = Math.max(10, round5(abs))
  const side = worldAngle >= 0 ? 'Camera right' : 'Camera left'
  if (abs > 105) return `${side} from behind, about ${rounded}°`
  return `${side}, about ${rounded}°`
}

function describeHeight(rise: number): string {
  if (rise <= -8) return 'Below eye level'
  if (rise < 8) return 'Eye level'
  if (rise < 22) return 'Slightly above'
  return `High, about ${Math.max(25, round5(rise))}°`
}

function describeQuality(size: number): 'Hard' | 'Medium' | 'Soft' {
  if (size <= 12) return 'Hard'
  if (size <= 32) return 'Medium'
  return 'Soft'
}

function describeShadows(depth: number): string {
  const d = Math.max(0, depth)
  if (d < 0.5) return 'Even / flat'
  if (d < 1.5) return 'Open (about 1 stop)'
  if (d < 2.5) return 'Medium (about 2 stops)'
  if (d < 4.5) return `Deep (about ${Math.round(d)} stops)`
  return 'Near black'
}

function describeBackdrop(backdrop: EdgeReading['backdrop']): string {
  if (backdrop.sure === 'can’t tell') return 'Couldn’t tell'
  if (backdrop.tone === 'dark') return 'Dark'
  if (backdrop.tone === 'light') return 'Light'
  return 'Mid-tone'
}

function countOwnedHeads(kit: Record<string, number>): number {
  const known = new Set(allLights().map((s) => s.id))
  let total = 0
  for (const [specId, raw] of Object.entries(kit)) {
    if (!known.has(specId)) continue
    const c = Math.floor(raw)
    if (Number.isFinite(c) && c > 0) total += c
  }
  return total
}

function buildHeadline(
  quality: 'Hard' | 'Medium' | 'Soft',
  patternName: string | undefined,
  sideValue: string,
  hasRim: boolean,
): string {
  let core: string
  if (patternName) {
    if (patternName === 'Soft side front') core = `${quality} side-front light`
    else if (patternName.toLowerCase().endsWith('light')) core = `${quality} ${patternName.toLowerCase()}`
    else core = `${quality} ${patternName} light`
  } else {
    core = `${quality} light, ${sideValue.toLowerCase()}`
  }
  if (hasRim && patternName !== 'Rim light') return `${core} with a rim from behind`
  return core
}

/**
 * Summarises what Catchlight read from the photo, what it chose itself (distance, power,
 * modifier, reflector/fill), and any lights that had to be left out for the photographer's kit.
 */
export function describeReading(
  m: Match,
  edges: EdgeReading,
  scene: SetScene,
  kit: Record<string, number>,
  face: Found,
): PhotoSummary {
  const rawMain = m.lights[0]
  const main =
    rawMain && rawMain.rise > 75 && Math.abs(rawMain.side) > 90
      ? { ...rawMain, side: wrap180(180 - rawMain.side), rise: 72 }
      : rawMain
  const yaw = Number.isFinite(face.yaw) ? face.yaw : 0
  const reading = scene.lights.length > 0 ? readSet(scene) : null

  // 1. Main light side (world angle so it matches the photo & plan view)
  const sideValue = main ? describeSide(wrap180(yaw + main.side)) : 'Couldn’t tell'
  const sideLine: ReadingLine = {
    label: 'Main light side',
    value: sideValue,
    sure: main ? m.sure.side : 'can’t tell',
  }

  // 2. Main light height
  const heightLine: ReadingLine = {
    label: 'Main light height',
    value: main ? describeHeight(main.rise) : 'Couldn’t tell',
    sure: main ? m.sure.rise : 'can’t tell',
  }

  // 3. Light quality / hardness
  const quality = main ? describeQuality(main.size) : 'Soft'
  const qualityLine: ReadingLine = {
    label: 'Light quality',
    value: main ? quality : 'Couldn’t tell',
    sure: main ? m.sure.size : 'can’t tell',
  }

  // 4. Shadow depth
  const shadowLine: ReadingLine = {
    label: 'Shadows',
    value: main ? describeShadows(m.depth) : 'Couldn’t tell',
    sure: main ? m.sure.depth : 'can’t tell',
  }

  // 5. Backdrop tone
  const backdropLine: ReadingLine = {
    label: 'Backdrop',
    value: describeBackdrop(edges.backdrop),
    sure: edges.backdrop.sure,
  }

  // 6. Light from behind (edge-detected rim or matched rear light)
  const matchedRear = m.lights.find((l, i) => i > 0 && Math.abs(l.side) > 105)
  const hasEdgeRim = edges.rim.found && edges.rim.side !== null && edges.rim.sure !== 'can’t tell'
  let rimLine: ReadingLine
  if (hasEdgeRim && edges.rim.side !== null) {
    const rimWorld = wrap180(yaw + edges.rim.side)
    rimLine = {
      label: 'Light from behind',
      value: rimWorld >= 0 ? 'From behind, camera right' : 'From behind, camera left',
      sure: edges.rim.sure,
    }
  } else if (matchedRear) {
    const rimWorld = wrap180(yaw + matchedRear.side)
    rimLine = {
      label: 'Light from behind',
      value: rimWorld >= 0 ? 'From behind, camera right' : 'From behind, camera left',
      sure: m.sure.side,
    }
  } else if (edges.rim.sure === 'can’t tell') {
    rimLine = { label: 'Light from behind', value: 'Couldn’t tell', sure: 'can’t tell' }
  } else {
    rimLine = { label: 'Light from behind', value: 'None seen', sure: edges.rim.sure }
  }

  const read: ReadingLine[] = [sideLine, heightLine, qualityLine, shadowLine, backdropLine, rimLine]
  const hasGel = Boolean(edges.gel && edges.gel.id !== 'none')
  if (hasGel && edges.gel) {
    read.push({
      label: 'Colour / gel',
      value: edges.gel.name,
      sure: edges.gel.sure,
    })
  }

  const headline = buildHeadline(quality, reading?.pattern?.name, sideValue, hasEdgeRim || Boolean(matchedRear))

  // Honest list of choices Catchlight made itself
  const choices: string[] = []
  const keyLight = scene.lights[0]
  if (keyLight) {
    const spec = lightSpec(keyLight.specId)
    const mod = modifierFor(spec, keyLight.modifierId)
    const powerWord = spec.kind === 'led' ? 'lamp power' : 'flash power'
    choices.push(
      `Working distance and ${powerWord} were set by the meter — a photo can’t show how bright or far away a light was.`,
    )

    const wCm = Math.round(mod.w * 100)
    const hCm = Math.round(mod.h * 100)
    const sizeText = mod.shape === 'rect' && wCm !== hCm ? `${wCm} × ${hCm} cm` : `${wCm} cm`
    const gridText = keyLight.grid ? ' with a grid' : ''
    choices.push(
      `Picked ${mod.name}${gridText} as the closest match — any modifier around ${sizeText} wide at this distance gives similar softness.`,
    )

    const hasReflector = scene.panels.some((p) => isUp(p) && p.surface !== 'black')
    const hasFillLight = reading ? reading.lights.some((l, i) => i > 0 && l.role === 'fill') : false
    if (hasReflector && hasFillLight) {
      choices.push(
        'Placed a reflector and a fill light to open their shadows — a reflector and a weak fill light can’t be told apart in a photo.',
      )
    } else if (hasReflector) {
      choices.push(
        'Placed a reflector to open their shadows — a reflector and a weak fill light can’t be told apart in a photo.',
      )
    } else if (hasFillLight) {
      choices.push(
        'Placed a second light to open their shadows — a weak fill light and a reflector can’t be told apart in a photo.',
      )
    }
  } else {
    choices.push(
      'Working distance and flash power can’t be read from a photo and will be set by the meter once a light is in your kit.',
    )
  }

  if (hasGel) {
    choices.push(
      'Estimated the gel from the coloured light cast on them — white balance and editing can shift how strong a colour looks.',
    )
  }

  // Warnings for empty kit or needing more lights than the kit holds
  const warnings: string[] = []
  const ownedHeads = countOwnedHeads(kit)
  const hasAnyMatchedRear = m.lights.some((l) => Math.abs(l.side) > 105)
  const wantsEdgeRim = hasEdgeRim && !hasAnyMatchedRear
  const placedRim = reading ? reading.lights.some((l) => l.role === 'rim') : false
  const rimOmitted = wantsEdgeRim && !placedRim
  const wantedLights = Math.max(m.lights.length + (wantsEdgeRim ? 1 : 0), scene.lights.length + (rimOmitted ? 1 : 0))

  if (ownedHeads === 0) {
    warnings.push('Your kit has no lights, so no lights were placed on set.')
  } else if (wantedLights > ownedHeads) {
    const extraDropped = Math.max(0, m.lights.length - ownedHeads)
    let omitted: string
    if (extraDropped > 0 && rimOmitted) {
      const extraLabel = extraDropped === 1 ? 'the weakest extra light' : `the ${extraDropped} weakest extra lights`
      omitted = `${extraLabel} and the rim light from behind`
    } else if (rimOmitted) {
      omitted = 'the rim light from behind'
    } else if (extraDropped === 1) {
      omitted = 'the weakest extra light'
    } else {
      omitted = `the ${Math.max(1, wantedLights - ownedHeads)} weakest extra lights`
    }
    const ownedText = ownedHeads === 1 ? '1 light' : `${ownedHeads} lights`
    warnings.push(`This photo needs ${wantedLights} lights, and your kit has ${ownedText} — left out ${omitted}.`)
  }

  return { headline, read, choices, warnings }
}

/**
 * Plain-English summary for a face-less or heavily occluded portrait read via `readSubjectLight`,
 * always stating upfront that no clear frontal face was visible.
 */
export function describeSubjectReading(
  reading: SubjectReading,
  scene: SetScene,
  kit: Record<string, number>,
): PhotoSummary {
  if (reading.mode === 'shading') {
    const syntheticFace: Found = {
      points: new Float32Array(0),
      yaw: reading.framing.yaw,
      pitch: reading.framing.pitch,
      box: reading.framing.box,
    }
    const base = describeReading(reading.match, reading.edges, scene, kit, syntheticFace)
    return {
      ...base,
      warnings: [
        'No clear face was visible — Catchlight read the light from the highlights and shadows across the subject.',
        ...base.warnings,
      ],
    }
  }

  // Silhouette mode
  const { edges, match } = reading
  const hasGel = Boolean(edges.gel && edges.gel.id !== 'none')
  const rimSide = edges.rim.found && edges.rim.side !== null ? edges.rim.side : null
  const hasRim = rimSide !== null && edges.rim.sure !== 'can’t tell'

  const headline = hasGel && edges.gel
    ? hasRim
      ? `Backlit silhouette with ${edges.gel.name.toLowerCase()} light and a rim from behind`
      : `Backlit silhouette with ${edges.gel.name.toLowerCase()} light`
    : hasRim
      ? 'Backlit silhouette against a bright backdrop with a rim from behind'
      : 'Backlit silhouette against a bright backdrop'

  const read: ReadingLine[] = [
    {
      label: 'Main light',
      value: 'Behind them, lighting the backdrop',
      sure: match.sure.depth,
    },
    {
      label: 'Shadows',
      value: describeShadows(match.depth),
      sure: match.sure.depth,
    },
    {
      label: 'Backdrop',
      value: describeBackdrop(edges.backdrop),
      sure: edges.backdrop.sure,
    },
    hasRim
      ? {
          label: 'Light from behind',
          value: rimSide >= 0 ? 'From behind, camera right' : 'From behind, camera left',
          sure: edges.rim.sure,
        }
      : {
          label: 'Light from behind',
          value: 'Couldn’t tell',
          sure: 'can’t tell',
        },
  ]

  if (hasGel && edges.gel) {
    read.push({
      label: 'Colour / gel',
      value: edges.gel.name,
      sure: edges.gel.sure,
    })
  }

  const choices: string[] = []
  const bgLight = scene.lights[0]
  if (bgLight) {
    const spec = lightSpec(bgLight.specId)
    const powerWord = spec.kind === 'led' ? 'lamp power' : 'flash power'
    choices.push(
      `Working distance and ${powerWord} were set by the meter for the backdrop — a photo can’t show how bright or far away a light was.`,
    )
    choices.push('Switched off room bounce so they stay a dark silhouette against the backdrop.')
    if (scene.lights.length >= 2) {
      choices.push('Placed a gridded strip box behind them to trace their edge.')
    }
  } else {
    choices.push(
      'Working distance and flash power can’t be read from a photo and will be set by the meter once a light is in your kit.',
    )
  }

  if (hasGel) {
    choices.push(
      'Estimated the gel from the coloured light cast on the backdrop and edge — white balance and editing can shift how strong a colour looks.',
    )
  }

  const warnings: string[] = [
    'No clear face was visible — Catchlight read this set-up from the backlit silhouette and backdrop.',
  ]
  const ownedHeads = countOwnedHeads(kit)
  if (ownedHeads === 0) {
    warnings.push('Your kit has no lights, so no lights were placed on set.')
  } else if (hasRim && ownedHeads < 2) {
    warnings.push('This photo needs 2 lights, and your kit has 1 light — left out the rim light from behind.')
  }

  return { headline, read, choices, warnings }
}
