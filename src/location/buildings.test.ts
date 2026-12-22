import { describe, expect, it } from 'vitest'
import { type Building, floorAt, fromMercator, metreAt, skyline, skylineAt, toMercator, traceShadows } from './buildings.ts'

const LAT = 51.5
const [X, Y] = toMercator(-0.1, LAT)
const M = metreAt(LAT)

/** A box building; east and north in metres from the origin. */
function block(e0: number, n0: number, e1: number, n1: number, top: number, base = 0, court?: [number, number, number, number]): Building {
  const ring = (a: number, b: number, c: number, d: number) => Float64Array.from([X + a * M, Y - b * M, X + c * M, Y - b * M, X + c * M, Y - d * M, X + a * M, Y - d * M])
  return { rings: [ring(e0, n0, e1, n1), ...(court ? [ring(...court)] : [])], top, base, box: [X + e0 * M, Y - n1 * M, X + e1 * M, Y - n0 * M] }
}

/** Collects a traced shape and answers whether a point (metres east, north) is in shadow. */
function shade(list: Building[], sun: { azimuth: number; altitude: number }) {
  const loops: [number, number][][] = []
  const view = { x: X, y: Y, scale: 1 / M }
  traceShadows({ moveTo: (x, y) => loops.push([[x, y]]), lineTo: (x, y) => loops[loops.length - 1].push([x, y]) }, list, sun, LAT, view)
  return (e: number, n: number) => {
    let winding = 0
    for (const l of loops) {
      for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        const [x0, y0] = l[j], [x1, y1] = l[i]
        const side = (x1 - x0) * (-n - y0) - (e - x0) * (y1 - y0)
        if (y0 <= -n && y1 > -n && side > 0) winding++
        if (y0 > -n && y1 <= -n && side < 0) winding--
      }
    }
    return winding !== 0
  }
}

describe('map positions', () => {
  it('go there and back', () => {
    const [lon, lat] = fromMercator(toMercator(-0.0754, 51.5055))
    expect(lon).toBeCloseTo(-0.0754, 9)
    expect(lat).toBeCloseTo(51.5055, 9)
  })
  it('knows how long a metre is', () => {
    // One degree of latitude is 111.3 km on the sphere the map uses
    expect((toMercator(0, 51)[1] - toMercator(0, 52)[1]) / metreAt(51.5) / 1000).toBeCloseTo(111.3, 0)
  })
})

describe('skyline', () => {
  const list = [block(-20, 10, 20, 30, 21.6)]
  const line = skyline([X, Y], LAT, list)
  it('gives the angle to the near edge of a roof', () => {
    // 20 m above the eye, 10 m away
    expect(skylineAt(line, 0)).toBeCloseTo(63.43, 1)
  })
  it('is lower towards the corner and clear past it', () => {
    expect(skylineAt(line, 60)).toBeCloseTo((Math.atan2(20, 20) * 180) / Math.PI, 0)
    expect(skylineAt(line, 70)).toBe(0)
    expect(skylineAt(line, 180)).toBe(0)
  })
  it('looks over low roofs from a high one', () => {
    const roofs = [block(-5, -5, 5, 5, 30), block(-20, 10, 20, 30, 21.6)]
    expect(floorAt([X, Y], roofs)).toBe(30)
    expect(Math.max(...skyline([X, Y], LAT, roofs))).toBe(0)
  })
  it('sees out of a courtyard only above its walls', () => {
    const court = [block(-30, -30, 30, 30, 11.6, 0, [-10, -10, 10, 10])]
    expect(floorAt([X, Y], court)).toBe(0)
    expect(skylineAt(skyline([X, Y], LAT, court), 90)).toBeCloseTo(45, 1)
  })
})

describe('shadows', () => {
  it('stretch away from the sun by height over the tangent of its altitude', () => {
    // Sun due south at 45°, so a 20 m block throws 20 m of shadow north
    const at = shade([block(-10, -10, 10, 0, 20)], { azimuth: 180, altitude: 45 })
    expect(at(0, 19)).toBe(true)
    expect(at(0, 21)).toBe(false)
    expect(at(0, -11)).toBe(false)
    expect(at(12, 10)).toBe(false)
  })
  it('slant with the sun', () => {
    const at = shade([block(-10, -10, 10, 0, 20)], { azimuth: 225, altitude: 45 })
    expect(at(20, 10)).toBe(true)
    expect(at(-9, 10)).toBe(false)
  })
  it('leave light in a wide courtyard', () => {
    const at = shade([block(-30, -30, 30, 30, 10, 0, [-20, -20, 20, 20])], { azimuth: 180, altitude: 45 })
    expect(at(0, -15)).toBe(true)
    expect(at(0, 0)).toBe(false)
  })
  it('start clear of a raised part', () => {
    const at = shade([block(-5, -5, 5, 0, 20, 10)], { azimuth: 180, altitude: 45 })
    expect(at(0, 3)).toBe(false)
    expect(at(0, 12)).toBe(true)
  })
  it('agree with the skyline', () => {
    const list = [block(15, -25, 40, -8, 18), block(-40, -30, -12, -14, 26), block(-6, -60, 9, -45, 40), block(5, 8, 25, 22, 12)]
    const line = skyline([X, Y], LAT, list, 7200, 0)
    let checked = 0
    for (let azimuth = 3; azimuth < 360; azimuth += 7) {
      for (const altitude of [8, 17, 29, 44]) {
        const high = skylineAt(line, azimuth)
        if (Math.abs(high - altitude) < 0.4) continue
        checked++
        expect(shade(list, { azimuth, altitude })(0, 0), `${azimuth}° ${altitude}°`).toBe(high > altitude)
      }
    }
    expect(checked).toBeGreaterThan(190)
  })
})
