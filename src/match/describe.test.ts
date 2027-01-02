import { describe, expect, it } from 'vitest'
import { describeReading, describeSubjectReading } from './describe.ts'
import type { EdgeReading } from './edges.ts'
import type { Found } from './face.ts'
import type { Match } from './fit.ts'
import { setFrom, setFromSubject } from './set.ts'
import type { SubjectReading } from './subjectLight.ts'

const JARGON = /\b(mediapipe|azimuth|elevation|angular|irls|landmarks?|albedo|bvh|brdf|shader|pixel|srgb|rgb|lut|iqr|specular|luminance)\b/i

function makeFace(yaw = 0, pitch = 0): Found {
  return {
    points: new Float32Array(478 * 3),
    yaw,
    pitch,
    box: [260, 220, 280, 340],
  }
}

const PIC = { w: 800, h: 1200 }

function allStrings(summary: ReturnType<typeof describeReading>): string[] {
  return [
    summary.headline,
    ...summary.read.flatMap((r) => [r.label, r.value, r.sure]),
    ...summary.choices,
    ...summary.warnings,
  ]
}

describe('describeReading', () => {
  it('describes all 6 reading lines, world-space side angle, confidence values, and plain-English choices', () => {
    const face = makeFace(15, 0)
    // Head-space +30° with face turned +15° -> world angle +45° (camera right, about 45°)
    const m: Match = {
      lights: [{ side: 30, rise: 38, size: 45, share: 1 }],
      even: 0.08,
      contrast: 1,
      depth: 2.1,
      sure: { side: 'sure', rise: 'fairly sure', size: 'sure', depth: 'fairly sure' },
    }
    const edges: EdgeReading = {
      backdrop: { tone: 'dark', color: '#1a1a1c', stopsFromFace: -2.9, sure: 'sure' },
      rim: { found: true, side: -140, rise: 30, strength: 0.72, sure: 'fairly sure' },
    }
    const kit = { ad200proii: 2 }
    const scene = setFrom(m, face, PIC, kit, edges)
    const summary = describeReading(m, edges, scene, kit, face)

    expect(summary.headline).toContain('Soft')
    expect(summary.headline).toContain('rim from behind')
    expect(summary.read).toHaveLength(6)

    expect(summary.read[0]).toEqual({
      label: 'Main light side',
      value: 'Camera right, about 45°',
      sure: 'sure',
    })
    expect(summary.read[1]).toEqual({
      label: 'Main light height',
      value: 'High, about 40°',
      sure: 'fairly sure',
    })
    expect(summary.read[2]).toEqual({
      label: 'Light quality',
      value: 'Soft',
      sure: 'sure',
    })
    expect(summary.read[3]).toEqual({
      label: 'Shadows',
      value: 'Medium (about 2 stops)',
      sure: 'fairly sure',
    })
    expect(summary.read[4]).toEqual({
      label: 'Backdrop',
      value: 'Dark',
      sure: 'sure',
    })
    expect(summary.read[5]).toEqual({
      label: 'Light from behind',
      value: 'From behind, camera left',
      sure: 'fairly sure',
    })

    // Choices cover distance/power and closest modifier with size in cm
    expect(summary.choices.some((c) => /working distance/i.test(c) && /flash power/i.test(c))).toBe(true)
    expect(summary.choices.some((c) => /closest match/i.test(c) && /\d+\s*(×\s*\d+\s*)?cm/i.test(c))).toBe(true)
    expect(summary.warnings).toEqual([])

    for (const line of allStrings(summary)) {
      expect(line).not.toMatch(JARGON)
    }
  })

  it('covers dead-ahead/left angles, all heights/qualities/shadow bands, couldn’t tell states, and reflector note', () => {
    const face = makeFace(0, 0)
    const cases: {
      side: number
      rise: number
      size: number
      depth: number
      backdrop: EdgeReading['backdrop']
      rim: EdgeReading['rim']
      expectSide: string
      expectRise: string
      expectQual: string
      expectShadow: string
      expectBg: string
      expectRim: string
    }[] = [
      {
        side: 4,
        rise: -15,
        size: 5,
        depth: 0.2,
        backdrop: { tone: 'light', color: '#e0e0de', stopsFromFace: 1.2, sure: 'sure' },
        rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
        expectSide: 'Dead ahead',
        expectRise: 'Below eye level',
        expectQual: 'Hard',
        expectShadow: 'Even / flat',
        expectBg: 'Light',
        expectRim: 'Couldn’t tell',
      },
      {
        side: -60,
        rise: 2,
        size: 20,
        depth: 1.0,
        backdrop: { tone: 'mid', color: '#787878', stopsFromFace: -0.1, sure: 'fairly sure' },
        rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
        expectSide: 'Camera left, about 60°',
        expectRise: 'Eye level',
        expectQual: 'Medium',
        expectShadow: 'Open (about 1 stop)',
        expectBg: 'Mid-tone',
        expectRim: 'None seen',
      },
      {
        side: -45,
        rise: 15,
        size: 45,
        depth: 3.1,
        backdrop: { tone: 'mid', color: null, stopsFromFace: null, sure: 'can’t tell' },
        rim: { found: true, side: 140, rise: 20, strength: 0.65, sure: 'sure' },
        expectSide: 'Camera left, about 45°',
        expectRise: 'Slightly above',
        expectQual: 'Soft',
        expectShadow: 'Deep (about 3 stops)',
        expectBg: 'Couldn’t tell',
        expectRim: 'From behind, camera right',
      },
      {
        side: 80,
        rise: 25,
        size: 80,
        depth: 5.4,
        backdrop: { tone: 'dark', color: '#141415', stopsFromFace: -4, sure: 'sure' },
        rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
        expectSide: 'Camera right, about 80°',
        expectRise: 'High, about 25°',
        expectQual: 'Soft',
        expectShadow: 'Near black',
        expectBg: 'Dark',
        expectRim: 'None seen',
      },
    ]

    for (const c of cases) {
      const m: Match = {
        lights: [{ side: c.side, rise: c.rise, size: c.size, share: 1 }],
        even: 0.05,
        contrast: 1,
        depth: c.depth,
        sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
      }
      const edges: EdgeReading = { backdrop: c.backdrop, rim: c.rim }
      const kit = { ad200proii: 2 }
      const scene = setFrom(m, face, PIC, kit, edges)
      const summary = describeReading(m, edges, scene, kit, face)

      expect(summary.read[0].value).toBe(c.expectSide)
      expect(summary.read[1].value).toBe(c.expectRise)
      expect(summary.read[2].value).toBe(c.expectQual)
      expect(summary.read[3].value).toBe(c.expectShadow)
      expect(summary.read[4].value).toBe(c.expectBg)
      expect(summary.read[5].value).toBe(c.expectRim)

      for (const line of allStrings(summary)) {
        expect(line).not.toMatch(JARGON)
      }
    }

    // Shallow Rembrandt shadows trigger a reflector or fill light -> must note reflector/fill ambiguity
    const openMatch: Match = {
      lights: [{ side: -48, rise: 24, size: 45, share: 1 }],
      even: 0.25,
      contrast: 1,
      depth: 0.7,
      sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
    }
    const noRim: EdgeReading = {
      backdrop: { tone: 'mid', color: '#808080', stopsFromFace: 0, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
    }
    const openScene = setFrom(openMatch, face, PIC, { ad200proii: 2 }, noRim)
    const openSummary = describeReading(openMatch, noRim, openScene, { ad200proii: 2 }, face)
    expect(openSummary.choices.some((c) => /reflector/i.test(c) && /fill light/i.test(c))).toBe(true)
  })

  it('warns clearly when kit has no lights or fewer lights than the photo needs', () => {
    const face = makeFace(0, 0)
    const oneKey: Match = {
      lights: [{ side: -45, rise: 28, size: 45, share: 1 }],
      even: 0.05,
      contrast: 1,
      depth: 2.4,
      sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
    }
    const withRim: EdgeReading = {
      backdrop: { tone: 'dark', color: '#18181a', stopsFromFace: -3, sure: 'sure' },
      rim: { found: true, side: 140, rise: 20, strength: 0.8, sure: 'sure' },
    }

    // Empty kit
    const emptyScene = setFrom(oneKey, face, PIC, {}, withRim)
    const emptySummary = describeReading(oneKey, withRim, emptyScene, {}, face)
    expect(emptySummary.warnings.length).toBeGreaterThan(0)
    expect(emptySummary.warnings[0]).toMatch(/no lights/i)

    // Kit has 1 light, photo needs 2 (key + rim from behind)
    const oneHeadScene = setFrom(oneKey, face, PIC, { ad200proii: 1 }, withRim)
    const oneHeadSummary = describeReading(oneKey, withRim, oneHeadScene, { ad200proii: 1 }, face)
    expect(oneHeadSummary.warnings).toHaveLength(1)
    expect(oneHeadSummary.warnings[0]).toContain('2 lights')
    expect(oneHeadSummary.warnings[0]).toContain('1 light')
    expect(oneHeadSummary.warnings[0]).toMatch(/rim light from behind/i)

    // Kit has 2 lights, photo needs 3 matched lights
    const threeLights: Match = {
      lights: [
        { side: -48, rise: 26, size: 45, share: 1 },
        { side: 55, rise: 10, size: 45, share: 0.45 },
        { side: 140, rise: 20, size: 20, share: 0.25 },
      ],
      even: 0.06,
      contrast: 1,
      depth: 1.0,
      sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
    }
    const noRim: EdgeReading = {
      backdrop: { tone: 'dark', color: '#18181a', stopsFromFace: -3, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
    }
    const twoHeadScene = setFrom(threeLights, face, PIC, { ad200proii: 2 }, noRim)
    const twoHeadSummary = describeReading(threeLights, noRim, twoHeadScene, { ad200proii: 2 }, face)
    expect(twoHeadSummary.warnings).toHaveLength(1)
    expect(twoHeadSummary.warnings[0]).toContain('3 lights')
    expect(twoHeadSummary.warnings[0]).toContain('2 lights')
    expect(twoHeadSummary.warnings[0]).toMatch(/weakest extra light/i)

    for (const s of [emptySummary, oneHeadSummary, twoHeadSummary]) {
      for (const line of allStrings(s)) expect(line).not.toMatch(JARGON)
    }
  })

  it('adds a Colour / gel reading line and honest choice note when a gel cast is detected', () => {
    const face = makeFace(0, 0)
    const m: Match = {
      lights: [{ side: -40, rise: 24, size: 45, share: 1 }],
      even: 0.06,
      contrast: 1,
      depth: 2.2,
      sure: { side: 'sure', rise: 'sure', size: 'sure', depth: 'sure' },
    }
    const edges: EdgeReading = {
      backdrop: { tone: 'dark', color: '#1a1a1c', stopsFromFace: -3, sure: 'sure' },
      rim: { found: false, side: null, rise: null, strength: 0, sure: 'sure' },
      gel: { id: 'amber', name: 'Amber', sure: 'fairly sure' },
    }
    const kit = { ad200proii: 2 }
    const scene = setFrom(m, face, PIC, kit, edges)
    const summary = describeReading(m, edges, scene, kit, face)

    expect(summary.read).toHaveLength(7)
    expect(summary.read[6]).toEqual({
      label: 'Colour / gel',
      value: 'Amber',
      sure: 'fairly sure',
    })
    expect(summary.choices.some((c) => /gel/i.test(c) && /light cast/i.test(c))).toBe(true)

    for (const line of allStrings(summary)) {
      expect(line).not.toMatch(JARGON)
    }
  })
})

describe('describeSubjectReading', () => {
  it('describes a backlit silhouette reading in plain photographer English with upfront no-face warning and gel line', () => {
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
        backdrop: { tone: 'light', color: '#d97c2b', stopsFromFace: 4.6, sure: 'fairly sure' },
        rim: { found: true, side: 140, rise: 20, strength: 0.72, sure: 'fairly sure' },
        gel: { id: 'amber', name: 'Amber', sure: 'fairly sure' },
      },
      framing: { box: [320, 140, 150, 190], yaw: 70, pitch: 0 },
      note: 'No clear face was visible, so the setup was read from the backlit silhouette and backdrop.',
    }

    const twoKit = { ad200proii: 2 }
    const twoScene = setFromSubject(reading, PIC, twoKit)
    const twoSummary = describeSubjectReading(reading, twoScene, twoKit)

    expect(twoSummary.headline).toMatch(/silhouette/i)
    expect(twoSummary.headline).toMatch(/amber/i)
    expect(twoSummary.read.some((r) => r.label === 'Colour / gel' && r.value === 'Amber')).toBe(true)
    expect(twoSummary.read.some((r) => r.label === 'Light from behind' && /camera right/i.test(r.value))).toBe(true)
    expect(twoSummary.warnings[0]).toMatch(/no clear face/i)
    expect(twoSummary.warnings[0]).toMatch(/silhouette/i)

    // 1-head kit should also warn about leaving out the rim light
    const oneKit = { ad200proii: 1 }
    const oneScene = setFromSubject(reading, PIC, oneKit)
    const oneSummary = describeSubjectReading(reading, oneScene, oneKit)
    expect(oneSummary.warnings.length).toBe(2)
    expect(oneSummary.warnings[1]).toMatch(/rim light/i)

    for (const s of [twoSummary, oneSummary]) {
      for (const line of allStrings(s)) expect(line).not.toMatch(JARGON)
    }
  })

  it('describes a directional shading reading with upfront no-face warning and zero jargon', () => {
    const reading: SubjectReading = {
      mode: 'shading',
      match: {
        lights: [{ side: -48, rise: 40, size: 5, share: 1 }],
        even: 0.03,
        contrast: 1,
        depth: 4.1,
        sure: { side: 'fairly sure', rise: 'fairly sure', size: 'can’t tell', depth: 'fairly sure' },
      },
      edges: {
        backdrop: { tone: 'dark', color: '#141415', stopsFromFace: -4.2, sure: 'fairly sure' },
        rim: { found: false, side: null, rise: null, strength: 0, sure: 'can’t tell' },
        gel: { id: 'red', name: 'Red', sure: 'fairly sure' },
      },
      framing: { box: [300, 180, 180, 220], yaw: 0, pitch: 0 },
      note: 'No clear face was visible, so the light was read from the highlights and shadows across the subject.',
    }

    const kit = { ad200proii: 2 }
    const scene = setFromSubject(reading, PIC, kit)
    const summary = describeSubjectReading(reading, scene, kit)

    expect(summary.warnings[0]).toMatch(/no clear face/i)
    expect(summary.warnings[0]).toMatch(/highlights and shadows/i)
    expect(summary.read.some((r) => r.label === 'Main light side' && /camera left/i.test(r.value))).toBe(true)
    expect(summary.read.some((r) => r.label === 'Colour / gel' && r.value === 'Red')).toBe(true)

    for (const line of allStrings(summary)) {
      expect(line).not.toMatch(JARGON)
    }
  })
})

