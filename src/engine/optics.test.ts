import { describe, expect, it } from 'vitest'
import { apertureForBoth, apertureProfile, circleOfConfusion, depthOfField, entrancePupilRadius, focusDistanceOf, minFocus } from './optics.ts'
import { BASE_CAMERA } from './presets.ts'
import { type CameraRig, type Subject, cameraFrame, facePoint, middle } from './scene.ts'
import { dot, sub } from './vec.ts'

const subject: Subject = { x: 0, z: 0, yaw: 0, headYaw: 0, headPitch: 0, tall: 1.75, skin: 3, hair: 'short', hairColor: '#222222', top: '#444444' }
const cam = (o: Partial<CameraRig> = {}): CameraRig => ({ ...BASE_CAMERA, x: 0, z: 2.1, height: 1.608, aimHeight: 1.608, ...o })

describe('circle of confusion and sensor equivalence', () => {
  it('scales linearly across all five supported sensors', () => {
    const cases: [sensor: number, mm: number][] = [
      [43.8, 0.0365],
      [36, 0.03],
      [23.5, 23.5 / 1200],
      [22.3, 22.3 / 1200],
      [17.3, 17.3 / 1200],
    ]
    for (const [sensor, mm] of cases) expect(circleOfConfusion(sensor) * 1000).toBeCloseTo(mm, 6)
  })

  it('keeps equivalent focal length and aperture matched across sensor sizes', () => {
    const kApsc = 36 / 23.5
    const apsc = depthOfField({ focal: 50, aperture: 2, sensor: 23.5 }, 3)
    const ffApsc = depthOfField({ focal: 50 * kApsc, aperture: 2 * kApsc, sensor: 36 }, 3)
    // Hyperfocal distance minus f is algebraically identical under crop scaling; thin-lens s-f causes <1% bellows difference
    expect(ffApsc.hyperfocal - (50 * kApsc) / 1000).toBeCloseTo(apsc.hyperfocal - 0.05, 8)
    expect(ffApsc.total / apsc.total).toBeCloseTo(1, 1)
    expect(Math.abs(ffApsc.near - apsc.near)).toBeLessThan(0.005)
    expect(Math.abs(ffApsc.far - apsc.far)).toBeLessThan(0.005)

    const kMft = 36 / 17.3
    const mft = depthOfField({ focal: 42.5, aperture: 1.4, sensor: 17.3 }, 3)
    const ffMft = depthOfField({ focal: 42.5 * kMft, aperture: 1.4 * kMft, sensor: 36 }, 3)
    expect(ffMft.hyperfocal - (42.5 * kMft) / 1000).toBeCloseTo(mft.hyperfocal - 0.0425, 8)
    expect(ffMft.total / mft.total).toBeCloseTo(1, 1)
  })
})

describe('depth of field', () => {
  it('matches textbook thin-lens values on full frame', () => {
    const d50 = depthOfField({ focal: 50, aperture: 1.4, sensor: 36 }, 2)
    expect(d50.hyperfocal).toBeCloseTo(59.5738, 3)
    expect(d50.near).toBeCloseTo(1.9366, 3)
    expect(d50.far).toBeCloseTo(2.0677, 3)
    expect(d50.total).toBeCloseTo(0.1312, 3)
    expect(d50.inFront).toBeCloseTo(2 - d50.near, 8)
    expect(d50.behind).toBeCloseTo(d50.far - 2, 8)
    expect(d50.behind).toBeGreaterThan(d50.inFront)

    const d85 = depthOfField({ focal: 85, aperture: 2, sensor: 36 }, 2)
    expect(d85.hyperfocal).toBeCloseTo(120.5017, 3)
    expect(d85.near).toBeCloseTo(1.9687, 3)
    expect(d85.far).toBeCloseTo(2.0323, 3)
    expect(d85.total).toBeCloseTo(0.0636, 3)
  })

  it('reaches infinity at and beyond hyperfocal distance, with near = H / 2', () => {
    const base = { focal: 35, aperture: 8, sensor: 36 }
    const H = (0.035 * 0.035) / (8 * 0.00003) + 0.035
    const atH = depthOfField(base, H)
    expect(atH.hyperfocal).toBeCloseTo(H, 6)
    expect(atH.far).toBe(Infinity)
    expect(atH.total).toBe(Infinity)
    expect(atH.behind).toBe(Infinity)
    expect(atH.near).toBeCloseTo(H / 2, 6)

    const pastH = depthOfField(base, H * 1.5)
    expect(pastH.far).toBe(Infinity)
    expect(pastH.near).toBeGreaterThan(H / 2)
  })

  it('is monotonic in aperture, focal length, and focus distance', () => {
    const fStops = [1.2, 2, 4, 8, 16].map((aperture) => depthOfField({ focal: 85, aperture, sensor: 36 }, 2.5).total)
    for (let i = 1; i < fStops.length; i++) expect(fStops[i]).toBeGreaterThan(fStops[i - 1])

    const focals = [24, 50, 85, 135, 200].map((focal) => depthOfField({ focal, aperture: 2.8, sensor: 36 }, 3).total)
    for (let i = 1; i < focals.length; i++) expect(focals[i]).toBeLessThan(focals[i - 1])

    const dists = [1, 2, 4, 8].map((s) => depthOfField({ focal: 85, aperture: 2.8, sensor: 36 }, s).total)
    for (let i = 1; i < dists.length; i++) expect(dists[i]).toBeGreaterThan(dists[i - 1])
  })
})

describe('focus distance resolution', () => {
  const second: Subject = { ...subject, x: 0.4, z: -0.6 }
  const scene = (camera: CameraRig, two = true) => ({ camera, subject, ...(two ? { second } : {}) })
  const axial = (s: { camera: CameraRig; subject: Subject; second?: Subject }, p: Subject) => {
    const f = cameraFrame(s.camera, middle(s))
    return dot(sub(facePoint(p), f.pos), f.fwd)
  }

  it('supports default (nearest), subject, second, both (harmonic mean), and manual modes', () => {
    const base = cam({ z: 2.4 })
    const s = scene(base)
    const d1 = axial(s, subject)
    const d2 = axial(s, second)
    expect(d1).toBeLessThan(d2)

    expect(focusDistanceOf(scene(base))).toBeCloseTo(d1, 6)
    expect(focusDistanceOf(scene({ ...base, focus: 'subject' }))).toBeCloseTo(d1, 6)
    expect(focusDistanceOf(scene({ ...base, focus: 'second' }))).toBeCloseTo(d2, 6)
    expect(focusDistanceOf(scene({ ...base, focus: 'both' }))).toBeCloseTo((2 * d1 * d2) / (d1 + d2), 6)
    expect(focusDistanceOf(scene({ ...base, focus: 'manual', focusDistance: 3.25 }))).toBeCloseTo(3.25, 6)

    // Falls back gracefully when second person is absent or manual distance missing
    expect(focusDistanceOf(scene({ ...base, focus: 'second' }, false))).toBeCloseTo(axial(scene(base, false), subject), 6)
    expect(focusDistanceOf(scene({ ...base, focus: 'manual' }))).toBeCloseTo(d1, 6)
  })

  it('picks Person 2 as default when they stand nearer to the lens', () => {
    const nearSecond: Subject = { ...subject, x: 0.3, z: 0.5 }
    const s = { camera: cam({ z: 2.4 }), subject, second: nearSecond }
    const d2 = axial(s, nearSecond)
    expect(focusDistanceOf(s)).toBeCloseTo(d2, 6)
  })

  it('clamps degenerate close focus past focal length (400 mm at 0.35 m)', () => {
    const tight = { camera: cam({ focal: 400, z: 0.35, focus: 'manual', focusDistance: 0.35 }), subject }
    expect(minFocus(400)).toBeCloseTo(0.5, 6)
    expect(focusDistanceOf(tight)).toBeCloseTo(0.5, 6)
  })
})

describe('apertureForBoth', () => {
  it('places both faces exactly on the near and far sharp limits at the harmonic-mean focus plane', () => {
    const lens = { focal: 85, sensor: 36 }
    const d1 = 1.8
    const d2 = 2.4
    const s = (2 * d1 * d2) / (d1 + d2)
    const n = apertureForBoth(lens, d1, d2)
    const dof = depthOfField({ ...lens, aperture: n }, s)
    expect(dof.near).toBeCloseTo(d1, 6)
    expect(dof.far).toBeCloseTo(d2, 6)
    // Order independent
    expect(apertureForBoth(lens, d2, d1)).toBeCloseTo(n, 6)
    // Same depth needs no stopping down
    expect(apertureForBoth(lens, 2, 2)).toBe(0)
  })
})

describe('entrance pupil radius and aperture profile', () => {
  it('applies close-focus bellows magnification and stays bounded at extreme macro', () => {
    const nominal = 0.085 / (2 * 1.4)
    const portrait = entrancePupilRadius({ focal: 85, aperture: 1.4 }, 1.5)
    expect(portrait).toBeGreaterThan(nominal)
    expect(portrait).toBeCloseTo(nominal * (1.5 / (1.5 - 0.085)), 8)

    const distant = entrancePupilRadius({ focal: 85, aperture: 1.4 }, 50)
    expect(distant / nominal).toBeCloseTo(1, 2)

    const nominal400 = 0.4 / (2 * 2.8)
    const extreme = entrancePupilRadius({ focal: 400, aperture: 2.8 }, 0.35)
    expect(Number.isFinite(extreme)).toBe(true)
    expect(extreme).toBeLessThanOrEqual(nominal400 * 3 + 1e-9)
    expect(extreme).toBeGreaterThan(nominal400)
  })

  it('scales iris roundness and cat-eye vignetting smoothly from f/1.2 to f/8', () => {
    const round = apertureProfile({ aperture: 1.4 })
    expect(round.blades).toBe(0)
    expect(round.roundness).toBe(1)
    expect(round.rot).toBe(0)
    expect(round.catEye).toBeCloseTo(0.35, 6)

    const wide = apertureProfile({ aperture: 1.2, blades: 9 })
    const mid = apertureProfile({ aperture: 2.8, blades: 9 })
    const stopped = apertureProfile({ aperture: 4, blades: 9 })
    const deep = apertureProfile({ aperture: 8, blades: 9 })

    expect(wide.blades).toBe(9)
    expect(wide.rot).toBeCloseTo(Math.PI / 18, 6)
    expect(wide.roundness).toBeCloseTo(0.45, 6)
    expect(mid.roundness).toBeLessThan(wide.roundness)
    expect(mid.roundness).toBeGreaterThan(stopped.roundness)
    expect(stopped.roundness).toBeCloseTo(0.22, 6)
    expect(deep.roundness).toBeCloseTo(0.22, 6)

    expect(wide.catEye).toBeCloseTo(0.35, 6)
    expect(mid.catEye).toBeGreaterThan(0)
    expect(mid.catEye).toBeLessThan(wide.catEye)
    expect(stopped.catEye).toBe(0)
    expect(deep.catEye).toBe(0)

    // Out-of-range blade counts fall back to round
    expect(apertureProfile({ aperture: 2.8, blades: 3 }).blades).toBe(0)
  })
})
