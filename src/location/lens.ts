/**
 * What the 3D place only has through the lens: the light the photo would record it by, and the photo itself. Three.js
 * and the photo's tracer take turns on the one canvas. Three.js has it while anything changes, for the quick view, and
 * the tracer once nothing does, drawing over pictures that three.js has just taken of the place.
 */

import { CustomToneMapping, type Fog, NoToneMapping, type PerspectiveCamera, Vector3 } from 'three'
import { people } from '../engine/scene.ts'
import { RAD, type Vec3 } from '../engine/vec.ts'
import { assemble, buildProps, photoScale } from '../render/assemble.ts'
import type { FigureData } from '../render/figure.ts'
import { PathTracer } from '../render/pathtracer.ts'
import { posed, watch } from '../studio/tracer.ts'
import type { CityShot, CityState } from './city.ts'
import { throughLens } from './evenSun.ts'
import { photoSky, usePhotoTone } from './photoLook.ts'
import { type PlaceLight, placeLight, tone } from './placeLight.ts'
import { type Eye, placeView } from './placeView.ts'
import { type Plates, type Stage, prepare, takePlates } from './plates.ts'

/** Where three.js's camera is, which way it points and how much it takes in. */
function eyeOf(c: PerspectiveCamera): Eye {
  const m = c.matrixWorld.elements
  const column = (i: number, by = 1): Vec3 => [m[i] * by, m[i + 1] * by, m[i + 2] * by]
  const high = Math.tan((c.fov * RAD) / 2)
  return { pos: column(12), right: column(0), up: column(4), fwd: column(8, -1), tan: [high * c.aspect, high] }
}

export class Lens {
  private readonly on: Stage
  private readonly tell: (p: Partial<CityState>) => void
  /** has the quick view drawn again */
  private readonly again: () => void
  private readonly sky = photoSky()
  private readonly roundSky: Stage['dome']['material']
  private light: PlaceLight | null = null
  private who: Vector3[] = []
  private tracer: PathTracer | null = null
  /** why there will be no photo here */
  private why: string | null = null
  /** whether three.js can take pictures of the place as it is now, null until they are wanted */
  private shaders: { built: boolean } | null = null
  /** what the photo is being drawn over, null while the quick view shows */
  private plates: Plates | null = null
  private stop = () => {}

  constructor(on: Stage, tell: Lens['tell'], again: Lens['again']) {
    this.on = on
    this.tell = tell
    this.again = again
    this.roundSky = on.dome.material
    on.skylight.visible = false
    usePhotoTone()
  }

  /** Lights the place for the quick view, once the people are where they stand. */
  show(s: CityShot) {
    const { renderer, scene, sun, air, skylight, dome } = this.on
    renderer.toneMapping = CustomToneMapping
    dome.material = this.sky
    air.visible = false
    skylight.visible = true
    const light = (this.light = placeLight(s.plan, s.now.scene.camera, s.hill))
    sun.color.setRGB(...light.sun)
    sun.intensity = Math.PI
    sun.castShadow = Math.max(...light.sun) > 0
    skylight.set(light)
    this.sky.set(light)
    // On the screen, three.js mixes haze in after the tone curve
    ;(scene.fog as Fog).color.setRGB(tone(light.haze[0]), tone(light.haze[1]), tone(light.haze[2]))
    this.who = this.on.people.children.map((p) => p.getWorldPosition(new Vector3()))
    throughLens.on(this.who, 0, light.share)
  }

  /** Back to looking round. The sun and the haze are set for that each time, so they need no putting back. */
  hide() {
    const { renderer, air, skylight, dome } = this.on
    renderer.toneMapping = NoToneMapping
    dome.material = this.roundSky
    air.visible = true
    skylight.visible = false
    throughLens.off()
    this.tell({ photo: null, why: null })
  }

  /**
   * Hands the canvas to the photo as soon as all is ready for it. To be called for as long as nothing changes. With
   * `lookOnly`, no colour is read from the pictures of the place.
   */
  photograph(s: CityShot, figure: FigureData, lookOnly = false) {
    if (this.plates) return
    if (!this.why) this.tracer ??= this.open()
    if (!this.tracer) return this.tell({ why: this.why })
    if (!this.shaders) {
      const these = { built: false }
      this.shaders = these
      void prepare(this.on).then(() => { these.built = true })
    }
    if (!this.shaders.built) return
    const set = s.now.scene
    const drawn = assemble(set, s.now.outdoors)
    this.plates = takePlates(this.on, this.sky, this.light!, this.who)
    this.tracer.setQuality((devicePixelRatio || 1) > 1.3 ? 0.72 : 1)
    this.tracer.setFigures(people(set).map((p, i) => posed(figure, p, i)))
    this.tracer.setProps(buildProps(set, drawn, false))
    this.tracer.setScene(drawn, placeView(set, eyeOf(this.on.eye), s.heading), photoScale(set.camera))
    this.tracer.setPlace(lookOnly ? { ...this.plates, flat: [0, 0, 0] } : this.plates)
    this.stop = watch()
  }

  private open(): PathTracer | null {
    const { renderer } = this.on
    try {
      const t = new PathTracer(renderer.domElement, { gl: renderer.getContext() as WebGL2RenderingContext, tidy: () => renderer.resetState() })
      t.onProgress = (n, of) => this.tell({ photo: Math.floor((n / of) * 50) / 50 })
      t.onError = (message) => this.giveUp(message)
      return t
    } catch (e) {
      this.giveUp((e as Error).message)
      return null
    }
  }

  /** Stays with the quick view from here on. */
  private giveUp(why: string) {
    this.why = why || 'This device could not draw the photo here.'
    this.rest()
    this.tracer?.dispose()
    this.tracer = null
    this.on.renderer.resetState()
    this.again()
  }

  /** Takes the canvas back for the quick view. */
  rest() {
    this.shaders = null
    if (!this.plates) return
    this.stop()
    this.tracer?.rest()
    this.plates.letGo()
    this.plates = null
    this.tell({ photo: null })
  }

  /** The browser had taken the graphics card away, and has given it back with nothing left on it. */
  restored() {
    this.rest()
    this.tracer?.dispose()
    this.tracer = null
    this.why = null
    this.tell({ why: null })
    this.again()
  }
}
