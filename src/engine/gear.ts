/**
 * Lights and modifiers.
 *
 * Output is anchored to two kinds of source:
 *  - the maker's guide number or lux figure where there is one for that exact head, and
 *  - a published meter test of one AD200 (Fstoppers, 2019): bare bulbs at GN 16.5 each, and
 *    f/5.6 + 1/10 at 10 ft through a 43 in diffused octabox.
 * The meter test puts a flash tube at about 42.5 lumen-seconds per watt-second, which is
 * what every light without a published figure uses.
 */

export const LUMENS_PER_WS = 42.5
const LUMENS_PER_LED_WATT = 100

export type Shape = 'rect' | 'round' | 'octa' | 'ring' | 'globe'

/** How the light spreads: a soft cosine-like lobe, a focused beam, or all round. */
export type Spread =
  | { type: 'lobe'; p: number }
  | { type: 'beam'; hx: number; hy: number; s: number }
  | { type: 'omni' }

export interface Modifier {
  id: string
  name: string
  short: string
  group: string
  shape: Shape
  /** metres */
  w: number
  h: number
  depth: number
  /** share of the bulb's light that leaves the front */
  eff: number
  /** overrides `eff` where the maker publishes on-axis output: candela-seconds (flash) or candela (LED) */
  onAxis?: number
  spread: Spread
  /** how much dimmer the rim is than the centre, 0 to 1 */
  edge: number
  /** brightness out of the back, relative to the front (shoot-through umbrellas) */
  back?: number
  /** fabric or honeycomb grid: cut-off half angle in degrees and light kept on axis */
  grid?: { half: number; pass: number }
  look: 'softbox' | 'umbrella' | 'umbrella-back' | 'dish' | 'reflector' | 'bulb' | 'fresnel' | 'globe' | 'snoot'
}

export interface LightSpec {
  id: string
  brand: string
  name: string
  short: string
  kind: 'flash' | 'led'
  /** watt-seconds or watts */
  power: number
  lumens: number
  cct: number
  /** adjustable colour temperature, if any */
  cctRange?: [number, number]
  /** lowest power, in stops below full */
  minStops: number
  /** t0.1 at full and at minimum power, in seconds */
  duration?: [number, number]
  /** seconds at full power */
  recycle?: number
  /** heads and reflectors that belong to this light */
  own: Modifier[]
  /** where the output figure comes from */
  basis: string
  custom?: boolean
}

const deg = Math.PI / 180

/** Effective solid angle of a spread: total light divided by on-axis intensity. */
export function solidAngle(s: Spread): number {
  if (s.type === 'omni') return 4 * Math.PI * 0.92
  if (s.type === 'lobe') return (2 * Math.PI) / (s.p + 1)
  // Integrate the elliptical beam numerically over the hemisphere.
  let sum = 0
  const nT = 90
  const nP = 24
  for (let i = 0; i < nT; i++) {
    const th = ((i + 0.5) / nT) * (Math.PI / 2)
    for (let j = 0; j < nP; j++) {
      const ph = ((j + 0.5) / nP) * 2 * Math.PI
      const r = Math.hypot((th * Math.cos(ph)) / (s.hx * deg), (th * Math.sin(ph)) / (s.hy * deg))
      sum += Math.exp(-Math.LN2 * r ** s.s) * Math.sin(th)
    }
  }
  return sum * (Math.PI / 2 / nT) * ((2 * Math.PI) / nP)
}

/** Half-angle (degrees, at half brightness) that carries `lumens * eff` at a given on-axis intensity. */
function beamFor(lumens: number, eff: number, onAxis: number): Spread {
  let lo = 2
  let hi = 80
  const want = (lumens * eff) / onAxis
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (solidAngle({ type: 'beam', hx: mid, hy: mid, s: 2.2 }) < want) lo = mid
    else hi = mid
  }
  return { type: 'beam', hx: lo, hy: lo, s: 2.2 }
}

const OWN = 'On the light itself'

const bareBulb = (): Modifier => ({
  id: 'bare', name: 'Bare bulb', short: 'bare bulb', group: OWN, shape: 'globe', w: 0.05, h: 0.05, depth: 0.05,
  eff: 1, spread: { type: 'omni' }, edge: 0, look: 'bulb',
})

const GRID_20 = { half: 22, pass: 0.7 }

const reflector = (lumens: number, gn?: number, name = 'Standard reflector'): Modifier => {
  const onAxis = gn ? 2.5 * gn * gn : undefined
  return {
    id: 'reflector', name, short: 'reflector', group: OWN, shape: 'round', w: 0.17, h: 0.17, depth: 0.12,
    eff: 0.85, onAxis, spread: onAxis ? beamFor(lumens, 0.85, onAxis) : { type: 'beam', hx: 33, hy: 33, s: 2.2 },
    edge: 0.2, grid: GRID_20, look: 'reflector',
  }
}

const speedHead = (gn?: number): Modifier => ({
  id: 'fresnel', name: 'Speedlite head', short: 'speedlite head', group: OWN, shape: 'rect', w: 0.075, h: 0.045,
  depth: 0.06, eff: 0.62, onAxis: gn ? 2.5 * gn * gn : undefined, spread: { type: 'beam', hx: 31, hy: 23, s: 3 },
  edge: 0.1, look: 'fresnel',
})

interface FlashOpts {
  short?: string
  cct?: number
  minStops?: number
  duration?: [number, number]
  recycle?: number
  reflectorGn?: number
  fresnelGn?: number
  speedlight?: boolean
  basis?: string
}

function flash(id: string, brand: string, name: string, ws: number, o: FlashOpts = {}): LightSpec {
  const lumens = ws * LUMENS_PER_WS
  const own: Modifier[] = []
  if (o.fresnelGn || o.speedlight) own.push(speedHead(o.fresnelGn))
  if (!o.speedlight) own.push(bareBulb(), reflector(lumens, o.reflectorGn))
  return {
    id, brand, name, short: o.short ?? name, kind: 'flash', power: ws, lumens, cct: o.cct ?? 5600,
    minStops: o.minStops ?? -8, duration: o.duration, recycle: o.recycle, own,
    basis: o.basis ?? `Worked out from ${ws} Ws. Expect to be within half a stop.`,
  }
}

interface LedOpts {
  short?: string
  lumens?: number
  bareLux?: number
  reflectorLux: number
  reflectorName?: string
  cctRange?: [number, number]
  basis?: string
}

function led(id: string, brand: string, name: string, watts: number, o: LedOpts): LightSpec {
  const lumens = o.lumens ?? watts * LUMENS_PER_LED_WATT
  return {
    id, brand, name, short: o.short ?? name, kind: 'led', power: watts, lumens, cct: 5600, cctRange: o.cctRange,
    minStops: -7,
    own: [
      {
        id: 'reflector', name: o.reflectorName ?? 'Supplied reflector', short: 'reflector', group: OWN, shape: 'round',
        w: 0.18, h: 0.18, depth: 0.12, eff: 0.85, onAxis: o.reflectorLux, spread: beamFor(lumens, 0.85, o.reflectorLux),
        edge: 0.2, grid: GRID_20, look: 'reflector',
      },
      {
        id: 'bare', name: 'No reflector', short: 'open face', group: OWN, shape: 'round', w: 0.06, h: 0.06, depth: 0.04,
        eff: 1, onAxis: o.bareLux, spread: { type: 'lobe', p: 1.36 }, edge: 0, look: 'bulb',
      },
    ],
    basis: o.basis ?? "Maker's lux figure at 1 m with the supplied reflector.",
  }
}

const AD200_II: FlashOpts = {
  cct: 5800, minStops: -9, duration: [1 / 252, 1 / 16200], recycle: 1.8, reflectorGn: 60, fresnelGn: 52,
  basis: "Godox's guide numbers (52 speedlite head, 60 bare bulb with AD-S2 reflector) and a published meter test.",
}

export const LIGHTS: LightSpec[] = [
  flash('ad200proii', 'Godox', 'AD200 Pro II', 200, AD200_II),
  flash('ad200proii-pair', 'Godox', '2 × AD200 Pro II on AD-B2', 400, {
    ...AD200_II, short: '2 × AD200 Pro II', reflectorGn: 85, fresnelGn: undefined,
    basis: 'Both of your heads fired into one modifier: twice the light of one, so one stop more.',
  }),
  flash('ad100proii', 'Godox', 'AD100 Pro II', 100, { cct: 5800 }),
  flash('ad200pro', 'Godox', 'AD200 Pro', 200, { reflectorGn: 60, fresnelGn: 52, recycle: 1.8 }),
  flash('ad300proii', 'Godox', 'AD300 Pro II', 300, { minStops: -8 }),
  flash('ad400proii', 'Godox', 'AD400 Pro II', 400, { minStops: -9, reflectorGn: 72, basis: 'Guide number 72 with the standard reflector.' }),
  flash('ad600proii', 'Godox', 'AD600 Pro II', 600, { minStops: -9 }),
  flash('v1', 'Godox', 'V1 speedlight', 76, { short: 'V1', speedlight: true }),
  flash('v860iii', 'Godox', 'V860 III speedlight', 76, { short: 'V860 III', speedlight: true }),
  flash('a10', 'Profoto', 'A10', 76, { speedlight: true, minStops: -9 }),
  flash('b10x', 'Profoto', 'B10X', 250, { minStops: -10 }),
  flash('b10xplus', 'Profoto', 'B10X Plus', 500, { minStops: -10 }),
  flash('one', 'Elinchrom', 'ONE', 131),
  flash('three', 'Elinchrom', 'THREE', 261),
  flash('five', 'Elinchrom', 'FIVE', 522),
  flash('fj80', 'Westcott', 'FJ80 II speedlight', 80, { short: 'FJ80 II', speedlight: true }),
  flash('fj200', 'Westcott', 'FJ200', 200),
  flash('fj400', 'Westcott', 'FJ400 II', 400),
  flash('e640', 'Paul C. Buff', 'Einstein E640', 640, { minStops: -8 }),
  led('sl60iid', 'Godox', 'SL60II D', 70, { reflectorLux: 18600 }),
  led('sl150iii', 'Godox', 'SL150 III', 160, { reflectorLux: 73600 }),
  led('sl200iii', 'Godox', 'SL200 III', 215, { reflectorLux: 95600 }),
  led('200ds', 'amaran', '200d S', 200, {
    lumens: 20000, bareLux: 7890, reflectorLux: 55800, reflectorName: 'Hyper reflector (26°)',
    basis: "Maker's photometrics: 7,890 lux bare and 55,800 lux with the reflector at 1 m.",
  }),
  led('ls600d', 'Aputure', 'LS 600d Pro', 600, {
    lumens: 58900, bareLux: 22150, reflectorLux: 98500, reflectorName: 'Hyper reflector (55°)',
    basis: "Maker's photometrics: 22,150 lux bare and 98,500 lux with the reflector at 1 m.",
  }),
]

/* ---- Modifiers that fit any light ---- */

/** Bigger boxes lose more light inside; anchored to the metered 43 in octabox. */
const boxEff = (area: number) => Math.min(0.36, 0.3 - 0.035 * Math.log2(area / 0.5))
const FABRIC_GRID = { half: 50, pass: 0.6 }

const box = (w: number, h: number, short?: string): Modifier => {
  const cw = Math.round(w * 100)
  const ch = Math.round(h * 100)
  const strip = h / w > 2.5
  return {
    id: `box-${cw}x${ch}`, name: `${strip ? 'Strip box' : 'Softbox'} ${cw} × ${ch} cm`, short: short ?? `${cw}×${ch} ${strip ? 'strip' : 'softbox'}`,
    group: strip ? 'Strip boxes' : 'Softboxes', shape: 'rect', w, h, depth: Math.min(0.45, Math.max(w, h) * 0.42),
    eff: boxEff(w * h), spread: { type: 'lobe', p: 1.2 }, edge: 0.4, grid: FABRIC_GRID, look: 'softbox',
  }
}

const octa = (d: number, name?: string): Modifier => ({
  id: `octa-${Math.round(d * 100)}`, name: name ?? `Octabox ${Math.round(d * 100)} cm`, short: `${Math.round(d * 100)} cm octa`,
  group: 'Octaboxes', shape: 'octa', w: d, h: d, depth: d * 0.4, eff: boxEff(0.828 * d * d), spread: { type: 'lobe', p: 1.2 },
  edge: 0.4, grid: FABRIC_GRID, look: 'softbox',
})

const umbrella = (id: string, name: string, short: string, d: number, eff: number, p: number, o: Partial<Modifier> = {}): Modifier => ({
  id, name, short, group: 'Umbrellas', shape: 'round', w: d, h: d, depth: d * 0.25, eff, spread: { type: 'lobe', p }, edge: 0.45,
  look: 'umbrella-back', ...o,
})

export const MODIFIERS: Modifier[] = [
  octa(0.48, 'Octabox 48 cm (Godox AD-S7 size)'),
  octa(0.65),
  octa(0.85),
  octa(0.95),
  octa(1.2),
  octa(1.5),
  box(0.6, 0.6),
  box(0.6, 0.9),
  box(0.8, 1.2),
  box(1.2, 0.8, '120×80 softbox'),
  box(0.3, 1.2),
  box(0.35, 1.6),
  umbrella('shoot-85', 'Shoot-through umbrella 85 cm', '85 cm shoot-through', 0.85, 0.4, 0.8, { look: 'umbrella', back: 0.5 }),
  umbrella('shoot-105', 'Shoot-through umbrella 105 cm', '105 cm shoot-through', 1.05, 0.38, 0.8, { look: 'umbrella', back: 0.5 }),
  umbrella('silver-105', 'Silver umbrella 105 cm', '105 cm silver umbrella', 1.05, 0.5, 2.2),
  umbrella('white-105', 'White bounce umbrella 105 cm', '105 cm white umbrella', 1.05, 0.45, 1.2),
  umbrella('para-130', 'Deep parabolic silver 130 cm', '130 cm parabolic', 1.3, 0.52, 4.5, { depth: 0.6 }),
  umbrella('para-165-diff', 'Parabolic 165 cm with diffuser', '165 cm diffused para', 1.65, 0.24, 1.3, { depth: 0.6, look: 'softbox' }),
  {
    id: 'dish-55', name: 'Beauty dish 55 cm, white', short: 'beauty dish', group: 'Dishes and hard light', shape: 'ring', w: 0.55, h: 0.55,
    depth: 0.18, eff: 0.42, spread: { type: 'lobe', p: 2 }, edge: 0.1, grid: { half: 32, pass: 0.65 }, look: 'dish',
  },
  {
    id: 'globe-65', name: 'Lantern 65 cm', short: 'lantern', group: 'Dishes and hard light', shape: 'globe', w: 0.65, h: 0.65, depth: 0.6,
    eff: 0.5, spread: { type: 'omni' }, edge: 0.2, look: 'globe',
  },
  {
    id: 'snoot', name: 'Snoot', short: 'snoot', group: 'Dishes and hard light', shape: 'round', w: 0.07, h: 0.07, depth: 0.2, eff: 0.06,
    spread: { type: 'beam', hx: 11, hy: 11, s: 4 }, edge: 0, look: 'snoot',
  },
]

/** A light the user has typed in. */
export interface CustomLight {
  id: string
  name: string
  kind: 'flash' | 'led'
  /** watt-seconds or watts */
  power: number
  /** guide number in metres at ISO 100, or lux at 1 m, with the supplied reflector */
  figure?: number
}

export function customSpec(c: CustomLight): LightSpec {
  const spec =
    c.kind === 'flash'
      ? flash(c.id, 'My lights', c.name, c.power, { reflectorGn: c.figure, basis: c.figure ? `Your guide number, ${c.figure} m.` : undefined })
      : led(c.id, 'My lights', c.name, c.power, { reflectorLux: c.figure ?? c.power * 380, basis: c.figure ? `Your figure, ${c.figure} lux at 1 m.` : `Worked out from ${c.power} W. Expect to be within a stop.` })
  return { ...spec, custom: true }
}

let custom: LightSpec[] = []
export const setCustomLights = (list: CustomLight[]) => (custom = list.map(customSpec))
export const allLights = () => [...LIGHTS, ...custom]

export const lightSpec = (id: string): LightSpec => LIGHTS.find((l) => l.id === id) ?? custom.find((l) => l.id === id) ?? LIGHTS[0]

export function modifierFor(spec: LightSpec, id: string): Modifier {
  return spec.own.find((m) => m.id === id) ?? MODIFIERS.find((m) => m.id === id) ?? spec.own[0]
}

/** On-axis intensity at full power: candela-seconds for flash, candela for LED. */
export function onAxisIntensity(spec: LightSpec, mod: Modifier): number {
  return mod.onAxis ?? (spec.lumens * mod.eff) / solidAngle(mod.spread)
}

/** Flash duration (t0.1) at a power setting, interpolated between the maker's two figures. */
export function flashDuration(spec: LightSpec, stops: number): number | null {
  if (!spec.duration) return null
  const [full, min] = spec.duration
  return full * (min / full) ** (stops / spec.minStops)
}

/* ---- Gels ---- */

export interface Gel {
  id: string
  name: string
  mired?: number
  /** linear RGB for theatrical colours */
  rgb?: [number, number, number]
  /** light lost, in stops */
  loss: number
}

export const GELS: Gel[] = [
  { id: 'none', name: 'No gel', loss: 0 },
  { id: 'cto8', name: '⅛ CTO (hint of warm)', mired: 20, loss: 0.1 },
  { id: 'cto4', name: '¼ CTO', mired: 42, loss: 0.3 },
  { id: 'cto2', name: '½ CTO', mired: 81, loss: 0.5 },
  { id: 'cto', name: 'Full CTO (tungsten)', mired: 159, loss: 0.9 },
  { id: 'ctb4', name: '¼ CTB', mired: -30, loss: 0.5 },
  { id: 'ctb2', name: '½ CTB', mired: -68, loss: 0.9 },
  { id: 'ctb', name: 'Full CTB (cold)', mired: -131, loss: 1.5 },
  { id: 'red', name: 'Red', rgb: [1, 0.02, 0.02], loss: 2.8 },
  { id: 'amber', name: 'Amber', rgb: [1, 0.35, 0.02], loss: 1.2 },
  { id: 'magenta', name: 'Magenta', rgb: [1, 0.05, 0.55], loss: 2.4 },
  { id: 'purple', name: 'Purple', rgb: [0.4, 0.05, 1], loss: 3 },
  { id: 'blue', name: 'Blue', rgb: [0.02, 0.1, 1], loss: 3.2 },
  { id: 'teal', name: 'Teal', rgb: [0.02, 0.75, 0.65], loss: 1.9 },
  { id: 'green', name: 'Green', rgb: [0.05, 1, 0.1], loss: 1.9 },
]

export const gelById = (id: string): Gel => GELS.find((g) => g.id === id) ?? GELS[0]
