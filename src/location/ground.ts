import type { Camera, Object3D } from 'three'

export interface Trouble {
  title: string
  detail: string
  /** the supplier's own words */
  said?: string
}

/** A city to stand in: world axes x west, y up, z north, metres, with the pin at the origin. */
export interface Ground {
  readonly group: Object3D
  /** metres at which distance haze starts and ends; may change with what is drawn */
  readonly haze: [near: number, far: number]
  /** nothing in it can be stood under, so a pin on a building is on its roof */
  readonly solid: boolean
  /** its pictures may be looked at and nothing more, so no colour is read from them */
  readonly lookOnly?: boolean
  /** called when there is something new to draw */
  changed: () => void
  /** called when it cannot be shown */
  failed: (t: Trouble) => void
  goTo: (lat: number, lon: number) => void
  /** lowers the city so that this height becomes zero */
  raise: (by: number) => void
  /** whether trees that drop their leaves stand bare */
  season?: (bare: boolean) => void
  /** load whatever this camera can see */
  watch: (camera: Camera, w: number, h: number) => void
  unwatch: (camera: Camera) => void
  /** once per drawn frame */
  frame: () => { settled: boolean; progress: number; credits: string }
  retry: () => void
  dispose: () => void
}
