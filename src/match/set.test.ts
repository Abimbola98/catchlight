import { describe, expect, it } from 'vitest'
import { buildEmitter } from '../engine/emitter.ts'
import { metered, readSet } from '../engine/meter.ts'
import { RECIPES, buildRecipe } from '../engine/presets.ts'
import { type LightItem, type SetScene, cameraFrame, frameTangents } from '../engine/scene.ts'
import { DEG, RAD, dot, sub, wrap180 } from '../engine/vec.ts'
import { isScene } from '../state.ts'
import type { EdgeReading } from './edges.ts'
import type { Found } from './face.ts'
import type { Match } from './fit.ts'
import { setFrom, setFromSubject } from './set.ts'
import type { SubjectReading } from './subjectLight.ts'

const SURE = { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' } as const
const TABLE_SIZES = [5, 20, 45, 80] as const

/** Angular diameter (degrees) of a modifier's emitting area as seen from the head. */
function angularDiameter(scene: SetScene, light: LightItem, distance: number): number {
  const e = buildEmitter(light, scene, scene.camera)
  const area =
    e.shape === 'rect'
      ? 4 * e.hw * e.hh
      : e.shape === 'octa'
        ? 3.3137085 * e.hw * e.hh
        : Math.PI * e.hw * e.hh
  return 2 * Math.atan(Math.sqrt(area / Math.PI) / Math.max(distance, 0.05)) * DEG
}

function nearestTableSize(deg: number): number {
  let best: number = TABLE_SIZES[0]
  let bestD = Math.abs(best - deg)
  for (const s of TABLE_SIZES) {
    const d = Math.abs(s - deg)
    if (d < bestD) {
      best = s
      bestD = d
    }
  }
  return best
}

function makeFound(opts: { yaw?: number; pitch?: number; w?: number; h?: number; frac?: number; centerY?: number } = {}): {
  face: Found
  picture: { w: number; h: number }
} {
  const w = opts.w ?? 800
  const h = opts.h ?? 1200
  const frac = opts.frac ?? 0.29
  const bh = h * frac
  const bw = bh * 0.85
  const cy = h * (opts.centerY ?? 0.38)
  return {
    picture: { w, h },
    face: {
      points: new Float32Array(478 * 3),
      yaw: opts.yaw ?? 0,
      pitch: opts.pitch ?? 0,
      box: [(w - bw) / 2, Math.max(0, cy - bh / 2), bw, bh],
    },
  }
}

/** Projects Catchlight's forehead-to-chin MediaPipe face span into camera vertical fraction. */
function projectedFaceFraction(scene: SetScene): number {
  const { pos, fwd, up } = cameraFrame(scene.camera, scene.subject)
  const [, tv] = frameTangents(scene.camera)
  const totalYaw = (scene.subject.yaw + scene.subject.headYaw) * RAD
  const faceZ = 0.015 + 0.085 * Math.cos(totalYaw)
  const top: [number, number, number] = [scene.subject.x, 1.6904, scene.subject.z + faceZ]
  const bot: [number, number, number] = [scene.subject.x, 1.5225, scene.subject.z + faceZ]
  const projectY = (p: [number, number, number]) => {
    const rel = sub(p, pos)
    return dot(rel, up) / (dot(rel, fwd) * tv)
  }
  return Math.abs(projectY(top) - projectY(bot)) / 2
}

/** Ground-truth Match derived from a recipe's meter reading (`readSet`). */
function matchFromRecipe(id: string, snapToTable: boolean): { recipe: SetScene; truth: ReturnType<typeof readSet>; match: Match; face: Found; picture: { w: number; h: number } } {
  const recipe = buildRecipe(id)
  const truth = readSet(recipe)
  const key = truth.key!
  const keyItem = recipe.lights.find((l) => l.id === key.id)!
  const keyAng = angularDiameter(recipe, keyItem, key.distance)

  const lights: Match['lights'] = [
    {
      side: key.fromNose,
      rise: key.rise,
      size: snapToTable ? nearestTableSize(keyAng) : keyAng,
      share: 1,
    },
  ]

  for (const r of truth.lights) {
    if (r.id === key.id || r.role !== 'fill' || r.lux <= 0) continue
    const item = recipe.lights.find((l) => l.id === r.id)!
    const ang = angularDiameter(recipe, item, r.distance)
    lights.push({
      side: r.fromNose,
      rise: r.rise,
      size: snapToTable ? nearestTableSize(ang) : ang,
      share: r.lux / key.lux,
    })
  }

  const { face, picture } = makeFound({
    yaw: recipe.subject.yaw + recipe.subject.headYaw,
    pitch: recipe.subject.headPitch,
    w: recipe.camera.portrait ? 800 : 1200,
    h: recipe.camera.portrait ? 1200 : 800,
    frac: projectedFaceFraction(recipe),
  })

  return {
    recipe,
    truth,
    match: {
      lights,
      even: 0.05,
      contrast: 1,
      depth: Math.max(0, truth.ratio ?? 0),
      sure: SURE,
    },
    face,
    picture,
  }
}

const FRONT_RECIPES = RECIPES.filter((r) => readSet(buildRecipe(r.id)).key?.role === 'key')

describe('setFrom — ready-made RECIPES round-trip', () => {
  it('covers all front-lit recipes (excluding rim-only double-rim)', () => {
    expect(FRONT_RECIPES.map((r) => r.id)).not.toContain('double-rim')
    expect(FRONT_RECIPES.length).toBe(RECIPES.length - 1)
  })

  it.each(FRONT_RECIPES.map((r) => r.id))('%s: matches meter pattern, shadow depth (<= 0.3 stops), direction, and exposure', (id) => {
    const { truth, match, face, picture } = matchFromRecipe(id, false)
    const kit = { ad200proii: 2 }
    const built = setFrom(match, face, picture, kit)

    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBeLessThanOrEqual(2)
    expect(built.lights.every((l) => l.specId === 'ad200proii')).toBe(true)

    const got = readSet(built)
    expect(got.key).not.toBeNull()
    expect(got.key!.role).toBe('key')
    expect(got.pattern?.name).toBe(truth.pattern?.name)
    expect(Math.abs((got.ratio ?? 0) - match.depth)).toBeLessThanOrEqual(0.3)
    expect(Math.abs(wrap180(got.key!.fromNose - match.lights[0].side))).toBeLessThanOrEqual(5)
    expect(Math.abs(got.key!.rise - match.lights[0].rise)).toBeLessThanOrEqual(5)

    // Key exposure at the face should sit close to camera.aperture
    const keyStopsOff = Math.abs(2 * Math.log2(metered(got.key!.lux, built.camera) / built.camera.aperture))
    expect(keyStopsOff).toBeLessThanOrEqual(0.5)
  })

  it.each(FRONT_RECIPES.map((r) => r.id))('%s (quantised table sizes): matches meter pattern and depth within 0.3 stops', (id) => {
    const { truth, match, face, picture } = matchFromRecipe(id, true)
    const built = setFrom(match, face, picture, { ad200proii: 2 })
    const got = readSet(built)

    expect(isScene(built)).toBe(true)
    expect(got.pattern?.name).toBe(truth.pattern?.name)
    expect(Math.abs((got.ratio ?? 0) - match.depth)).toBeLessThanOrEqual(0.3)
  })
})

describe('setFrom — kit limits', () => {
  const threeLightMatch: Match = {
    lights: [
      { side: -48, rise: 26, size: 45, share: 1 },
      { side: 55, rise: 10, size: 45, share: 0.45 },
      { side: 140, rise: 10, size: 20, share: 0.25 },
    ],
    even: 0.1,
    contrast: 1,
    depth: 0.8,
    sure: SURE,
  }

  function countBySpec(scene: SetScene): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const l of scene.lights) counts[l.specId] = (counts[l.specId] ?? 0) + 1
    return counts
  }

  it('never exceeds 1 light with kit = { ad200proii: 1 }, even with 3 matched lights and shallow shadows', () => {
    const { face, picture } = makeFound()
    const kit = { ad200proii: 1 }
    const built = setFrom(threeLightMatch, face, picture, kit)

    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBeLessThanOrEqual(1)
    expect(countBySpec(built).ad200proii ?? 0).toBeLessThanOrEqual(1)
    expect(readSet(built).pattern?.name).toBe('Rembrandt')
  })

  it('uses at most 2 lights with kit = { ad200proii: 2 } and drops the weakest matched light', () => {
    const { face, picture } = makeFound()
    const kit = { ad200proii: 2 }
    const built = setFrom(threeLightMatch, face, picture, kit)

    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBeLessThanOrEqual(2)
    expect(countBySpec(built).ad200proii ?? 0).toBeLessThanOrEqual(2)
  })

  it('respects per-spec counts for mixed kits and assigns the stronger head as key', () => {
    const { face, picture } = makeFound()
    const kit = { ad600proii: 1, v1: 1 }
    const built = setFrom(threeLightMatch, face, picture, kit)
    const counts = countBySpec(built)

    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBeLessThanOrEqual(2)
    expect(counts.ad600proii ?? 0).toBeLessThanOrEqual(1)
    expect(counts.v1 ?? 0).toBeLessThanOrEqual(1)
    expect(built.lights[0].specId).toBe('ad600proii')
    expect(Math.abs((readSet(built).ratio ?? 0) - threeLightMatch.depth)).toBeLessThanOrEqual(0.3)
  })

  it('handles LED-only kits cleanly and keeps exposure matched to camera aperture', () => {
    const { face, picture } = makeFound()
    const m: Match = {
      lights: [{ side: -34, rise: 22, size: 45, share: 1 }],
      even: 0.08,
      contrast: 1,
      depth: 1.8,
      sure: SURE,
    }
    const built = setFrom(m, face, picture, { sl200iii: 1 })
    const got = readSet(built)

    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBe(1)
    expect(built.lights[0].specId).toBe('sl200iii')
    expect(got.pattern?.name).toBe('Loop')
    const stopsOff = Math.abs(2 * Math.log2(metered(got.key!.lux, built.camera) / built.camera.aperture))
    expect(stopsOff).toBeLessThanOrEqual(0.5)
  })

  it('uses 0 lights with an empty or unknown kit', () => {
    const { face, picture } = makeFound()
    for (const kit of [{}, { ad200proii: 0 }, { 'not-a-real-light': 3 }] as Record<string, number>[]) {
      const built = setFrom(threeLightMatch, face, picture, kit)
      expect(isScene(built)).toBe(true)
      expect(built.lights.length).toBe(0)
    }
  })
})

describe('setFrom — camera orientation, framing, and face size', () => {
  const sampleMatch: Match = {
    lights: [{ side: -45, rise: 28, size: 45, share: 1 }],
    even: 0.08,
    contrast: 1,
    depth: 2.2,
    sure: SURE,
  }

  it('sets portrait true for vertical photos and false for landscape photos', () => {
    const port = makeFound({ w: 800, h: 1200, frac: 0.28 })
    const land = makeFound({ w: 1200, h: 800, frac: 0.28 })

    expect(setFrom(sampleMatch, port.face, port.picture, { ad200proii: 1 }).camera.portrait).toBe(true)
    expect(setFrom(sampleMatch, land.face, land.picture, { ad200proii: 1 }).camera.portrait).toBe(false)
  })

  it('matches projected face size within 10% across headshot, chest, half-length, and three-quarter framings', () => {
    const framings = [
      { label: 'headshot', frac: 0.45, centerY: 0.48 },
      { label: 'chest', frac: 0.29, centerY: 0.38 },
      { label: 'half-length', frac: 0.18, centerY: 0.29 },
      { label: 'three-quarter', frac: 0.12, centerY: 0.2 },
    ]
    const dists: number[] = []
    for (const { frac, centerY } of framings) {
      const { face, picture } = makeFound({ w: 800, h: 1200, frac, centerY })
      const built = setFrom(sampleMatch, face, picture, { ad200proii: 1 })
      expect(isScene(built)).toBe(true)
      const proj = projectedFaceFraction(built)
      expect(Math.abs(proj - frac) / frac).toBeLessThanOrEqual(0.1)
      dists.push(built.camera.z)
    }
    // Tighter face fraction must place the camera monotonically closer
    for (let i = 1; i < dists.length; i++) {
      expect(dists[i]).toBeGreaterThan(dists[i - 1])
    }
  })

  it('matches projected face size in landscape photos too', () => {
    for (const frac of [0.42, 0.24, 0.15]) {
      const { face, picture } = makeFound({ w: 1500, h: 1000, frac, centerY: 0.36 })
      const built = setFrom(sampleMatch, face, picture, { ad200proii: 1 })
      expect(built.camera.portrait).toBe(false)
      const proj = projectedFaceFraction(built)
      expect(Math.abs(proj - frac) / frac).toBeLessThanOrEqual(0.1)
    }
  })
})

describe('setFrom — shadow depth sweep, softness, and subject pose', () => {
  it('matches shadow depths across Rembrandt (0.6–2.8 stops) and Split (0.8–7.8 stops) within 0.3 stops', () => {
    const { face, picture } = makeFound()
    for (const depth of [0.6, 1.2, 2.0, 2.8]) {
      const m: Match = {
        lights: [{ side: -48, rise: 28, size: 45, share: 1 }],
        even: 0.05,
        contrast: 1,
        depth,
        sure: SURE,
      }
      const built = setFrom(m, face, picture, { ad200proii: 2 })
      const got = readSet(built)
      expect(isScene(built)).toBe(true)
      expect(got.pattern?.name).toBe('Rembrandt')
      expect(Math.abs((got.ratio ?? 0) - depth)).toBeLessThanOrEqual(0.3)
    }
    for (const depth of [0.8, 2.5, 4.5, 6.0, 7.8]) {
      const m: Match = {
        lights: [{ side: -82, rise: 10, size: 45, share: 1 }],
        even: 0.05,
        contrast: 1,
        depth,
        sure: SURE,
      }
      const built = setFrom(m, face, picture, { ad200proii: 2 })
      const got = readSet(built)
      expect(isScene(built)).toBe(true)
      expect(got.pattern?.name).toBe('Split')
      expect(Math.abs((got.ratio ?? 0) - depth)).toBeLessThanOrEqual(0.3)
    }
  })

  it('keeps every front-lit recipe within kit limit and accurate pattern even with only 1 light owned', () => {
    for (const r of FRONT_RECIPES) {
      const { truth, match, face, picture } = matchFromRecipe(r.id, true)
      const built = setFrom(match, face, picture, { ad200proii: 1 })
      const got = readSet(built)
      expect(isScene(built)).toBe(true)
      expect(built.lights.length).toBeLessThanOrEqual(1)
      expect(got.pattern?.name).toBe(truth.pattern?.name)
      expect(Math.abs((got.ratio ?? 0) - match.depth)).toBeLessThanOrEqual(0.3)
    }
  })

  it('picks hard, medium, soft, and very soft modifiers matching place.size', () => {
    const { face, picture } = makeFound()
    const sizes = [5, 20, 45, 80] as const
    const achieved = sizes.map((size) => {
      const m: Match = {
        lights: [{ side: -45, rise: 25, size, share: 1 }],
        even: 0.08,
        contrast: 1,
        depth: 2.5,
        sure: SURE,
      }
      const built = setFrom(m, face, picture, { ad200proii: 1 })
      const got = readSet(built)
      return angularDiameter(built, built.lights[0], got.key!.distance)
    })

    // Hard <= 12, medium 12..32, soft 32..62, very soft > 60
    expect(achieved[0]).toBeLessThanOrEqual(12)
    expect(achieved[1]).toBeGreaterThan(12)
    expect(achieved[1]).toBeLessThanOrEqual(32)
    expect(achieved[2]).toBeGreaterThan(32)
    expect(achieved[2]).toBeLessThanOrEqual(62)
    expect(achieved[3]).toBeGreaterThan(58)
  })

  it('preserves turned-head pose and fromNose angle accurately', () => {
    for (const [yaw, pitch] of [[-40, 5], [28, -8], [0, 12]] as const) {
      const { face, picture } = makeFound({ yaw, pitch })
      const m: Match = {
        lights: [{ side: -30, rise: 20, size: 45, share: 1 }],
        even: 0.08,
        contrast: 1,
        depth: 1.6,
        sure: SURE,
      }
      const built = setFrom(m, face, picture, { ad200proii: 1 })
      const got = readSet(built)
      expect(built.subject.yaw + built.subject.headYaw).toBe(yaw)
      expect(built.subject.headPitch).toBe(pitch)
      expect(Math.abs(wrap180(got.key!.fromNose - -30))).toBeLessThanOrEqual(2)
      expect(got.pattern?.name).toBe('Loop')
    }
  })
})

describe('setFrom — edges (backdrop colour & rim light)', () => {
  const baseMatch: Match = {
    lights: [{ side: -48, rise: 26, size: 45, share: 1 }],
    even: 0.06,
    contrast: 1,
    depth: 2.2,
    sure: SURE,
  }

  it('applies dark and light backdrop colours cleanly while keeping shadow depth accurate and passing isScene()', () => {
    const { face, picture } = makeFound()
    const darkEdges: EdgeReading = {
      backdrop: { tone: 'dark', color: '#1a1a1c', stopsFromFace: -3.2, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
    }
    const lightEdges: EdgeReading = {
      backdrop: { tone: 'light', color: '#deded9', stopsFromFace: 1.4, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    }
    const unsureEdges: EdgeReading = {
      backdrop: { tone: 'mid', color: '#222222', stopsFromFace: null, sure: 'can’t tell' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
    }

    const darkScene = setFrom(baseMatch, face, picture, { ad200proii: 2 }, darkEdges)
    expect(isScene(darkScene)).toBe(true)
    expect(darkScene.backdrop.color).toBe('#1a1a1c')
    expect(Math.abs((readSet(darkScene).ratio ?? 0) - baseMatch.depth)).toBeLessThanOrEqual(0.3)

    const lightScene = setFrom(baseMatch, face, picture, { ad200proii: 2 }, lightEdges)
    expect(isScene(lightScene)).toBe(true)
    expect(lightScene.backdrop.color).toBe('#deded9')
    expect(Math.abs((readSet(lightScene).ratio ?? 0) - baseMatch.depth)).toBeLessThanOrEqual(0.3)

    const withoutEdges = setFrom(baseMatch, face, picture, { ad200proii: 2 })
    const unsureScene = setFrom(baseMatch, face, picture, { ad200proii: 2 }, unsureEdges)
    expect(unsureScene.backdrop.color).toBe(withoutEdges.backdrop.color)
  })

  it('adds a gridded rear rim light when a spare head exists, never steals key role, and omits it on a 1-head kit', () => {
    const { face, picture } = makeFound({ yaw: 18, pitch: 0 })
    const rimEdges: EdgeReading = {
      backdrop: { tone: 'dark', color: '#18181a', stopsFromFace: -2.8, sure: 'sure' },
      rim: { found: true, side: 140, rise: 25, strength: 0.75, sure: 'sure' },
    }

    // 2 heads in kit -> key + gridded rim
    const twoHeads = setFrom(baseMatch, face, picture, { ad200proii: 2 }, rimEdges)
    expect(isScene(twoHeads)).toBe(true)
    expect(twoHeads.lights.length).toBe(2)
    const rimLight = twoHeads.lights[1]
    expect(rimLight.grid).toBe(true)
    expect(['box-30x120', 'reflector']).toContain(rimLight.modifierId)
    expect(twoHeads.backdrop.distance).toBeGreaterThan(-rimLight.z)

    const got = readSet(twoHeads)
    expect(got.key?.id).toBe(twoHeads.lights[0].id)
    expect(got.key?.role).toBe('key')
    expect(got.lights[1].role).toBe('rim')
    expect(Math.abs(wrap180(got.lights[1].fromNose - 140))).toBeLessThanOrEqual(3)
    expect(Math.abs(got.lights[1].rise - 25)).toBeLessThanOrEqual(3)

    // 1 head in kit -> omits rim light cleanly
    const oneHead = setFrom(baseMatch, face, picture, { ad200proii: 1 }, rimEdges)
    expect(isScene(oneHead)).toBe(true)
    expect(oneHead.lights.length).toBe(1)
    expect(readSet(oneHead).key?.id).toBe(oneHead.lights[0].id)

    // Does not duplicate if m.lights already includes a rear light (|side| > 105)
    const matchWithBack: Match = {
      ...baseMatch,
      lights: [...baseMatch.lights, { side: 135, rise: 20, size: 20, share: 0.5 }],
    }
    const alreadyHasBack = setFrom(matchWithBack, face, picture, { ad200proii: 3 }, rimEdges)
    expect(isScene(alreadyHasBack)).toBe(true)
    expect(alreadyHasBack.lights.length).toBe(2)
  })
})

describe('setFrom — zenith overhead safety & gel compensation', () => {
  it('folds zenith-crossed overhead lights (side -179, rise 89) back onto the front overhead side', () => {
    const { face, picture } = makeFound({ yaw: 0, pitch: 18 })
    const zenithMatch: Match = {
      lights: [{ side: -179, rise: 89, size: 45, share: 1 }],
      even: 0.1,
      contrast: 1,
      depth: 0.4,
      sure: SURE,
    }
    const built = setFrom(zenithMatch, face, picture, { ad200proii: 1 })
    expect(isScene(built)).toBe(true)
    expect(built.lights).toHaveLength(1)
    expect(built.lights[0].z).toBeGreaterThan(0)

    const got = readSet(built)
    expect(got.key?.role).toBe('key')
    expect(Math.abs(got.key!.fromNose)).toBeLessThanOrEqual(5)
    expect(got.key!.rise).toBeGreaterThanOrEqual(65)
    expect(got.key!.rise).toBeLessThanOrEqual(75)
  })

  it('applies detected gel to light A and compensates gel light loss via meter re-calibration', () => {
    const { face, picture } = makeFound()
    const baseMatch: Match = {
      lights: [{ side: -42, rise: 24, size: 45, share: 1 }],
      even: 0.08,
      contrast: 1,
      depth: 2.0,
      sure: SURE,
    }
    const plainEdges: EdgeReading = {
      backdrop: { tone: 'dark', color: '#1a1a1c', stopsFromFace: -3, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
      gel: null,
    }
    const redEdges: EdgeReading = {
      ...plainEdges,
      gel: { id: 'red', name: 'Red', sure: 'sure' },
    }

    const plain = setFrom(baseMatch, face, picture, { ad200proii: 2 }, plainEdges)
    const gelled = setFrom(baseMatch, face, picture, { ad200proii: 2 }, redEdges)

    expect(isScene(gelled)).toBe(true)
    expect(plain.lights[0].gel).toBe('none')
    expect(gelled.lights[0].gel).toBe('red')
    // Red gel loses 2.8 stops, so meter must boost power or camera exposure to stay near normal
    expect(gelled.lights[0].power).toBeGreaterThan(plain.lights[0].power)
    const got = readSet(gelled)
    expect(got.key?.role).toBe('key')
    const stopsOff = Math.abs(2 * Math.log2(metered(got.key!.lux, gelled.camera) / gelled.camera.aperture))
    expect(stopsOff).toBeLessThanOrEqual(0.5)
  })
})

describe('setFromSubject — silhouette & directional shading fallback sets', () => {
  const PIC = { w: 800, h: 1200 }

  it('builds a glowing amber silhouette set with room off, backdrop light, and gridded rim within kit limits', () => {
    const reading: SubjectReading = {
      mode: 'silhouette',
      match: {
        lights: [{ side: 140, rise: 20, size: 20, share: 1 }],
        even: 0.01,
        contrast: 1,
        depth: 6,
        sure: { side: 'fairly sure', rise: 'can’t tell', size: 'can’t tell', depth: 'fairly sure' },
      },
      edges: {
        backdrop: { tone: 'light', color: '#d97c2b', stopsFromFace: 4.5, sure: 'fairly sure' },
        rim: { found: true, side: 140, rise: 20, strength: 0.7, sure: 'fairly sure' },
        gel: { id: 'amber', name: 'Amber', sure: 'fairly sure' },
      },
      framing: { box: [320, 140, 150, 190], yaw: 70, pitch: 0 },
      note: 'No clear face was visible, so the setup was read from the backlit silhouette and backdrop.',
    }

    // 2 heads: backdrop reflector + gridded rear strip rim, both gelled amber
    const two = setFromSubject(reading, PIC, { ad200proii: 2 })
    expect(isScene(two)).toBe(true)
    expect(two.room.on).toBe(false)
    expect(two.room.color).toBe('#101012')
    expect(two.backdrop.color).toBe('#d97c2b')
    expect(two.subject.yaw + two.subject.headYaw).toBe(70)
    expect(two.lights).toHaveLength(2)
    expect(two.lights[0].aim).toBe('free')
    expect(two.lights[0].yaw).toBe(180)
    expect(two.lights[0].gel).toBe('amber')
    expect(two.lights[0].modifierId).toBe('reflector')
    expect(two.lights[1].modifierId).toBe('box-30x120')
    expect(two.lights[1].grid).toBe(true)
    expect(two.lights[1].gel).toBe('amber')
    expect(two.lights[1].z).toBeLessThan(0)

    const meteredSet = readSet(two)
    expect(meteredSet.background).not.toBeNull()
    const bgStopsOff = Math.abs(2 * Math.log2(metered(meteredSet.background!, two.camera) / two.camera.aperture))
    expect(bgStopsOff).toBeLessThanOrEqual(0.7)

    // 1 head: backdrop light only
    const one = setFromSubject(reading, PIC, { ad200proii: 1 })
    expect(isScene(one)).toBe(true)
    expect(one.lights).toHaveLength(1)
    expect(one.lights[0].aim).toBe('free')
    expect(one.lights[0].gel).toBe('amber')

    // 0 heads: empty kit respected
    const zero = setFromSubject(reading, PIC, {})
    expect(isScene(zero)).toBe(true)
    expect(zero.lights).toHaveLength(0)
  })

  it('builds a valid dark-studio overhead-left key set in shading mode', () => {
    const reading: SubjectReading = {
      mode: 'shading',
      match: {
        lights: [{ side: -46, rise: 42, size: 5, share: 1 }],
        even: 0.03,
        contrast: 1,
        depth: 4.2,
        sure: { side: 'fairly sure', rise: 'fairly sure', size: 'can’t tell', depth: 'fairly sure' },
      },
      edges: {
        backdrop: { tone: 'dark', color: '#141415', stopsFromFace: -4.1, sure: 'fairly sure' },
        rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
        gel: null,
      },
      framing: { box: [310, 180, 170, 210], yaw: 0, pitch: 0 },
      note: 'No clear face was visible, so the light was read from the highlights and shadows across the subject.',
    }

    const built = setFromSubject(reading, PIC, { ad200proii: 2 })
    expect(isScene(built)).toBe(true)
    expect(built.lights.length).toBeGreaterThanOrEqual(1)
    expect(built.lights.length).toBeLessThanOrEqual(2)
    expect(built.backdrop.color).toBe('#141415')

    const got = readSet(built)
    expect(got.key?.role).toBe('key')
    expect(got.key!.fromNose).toBeLessThan(-35)
    expect(got.key!.rise).toBeGreaterThan(35)
  })
})


