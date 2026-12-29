/**
 * Google's photographed city, streamed from the Map Tiles API with the user's own key.
 *
 * It is only ever looked at. Everything the app works out (shade, sun times) comes from OpenStreetMap
 * buildings instead, because Google's terms do not allow measuring its tiles.
 */

import { type BufferGeometry, type Camera, DoubleSide, type Material, Matrix4, type Mesh, type MeshBasicMaterial, MeshLambertMaterial, type Object3D } from 'three'
import dracoJs from 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url'
import dracoWasm from 'three/addons/libs/draco/gltf/draco_decoder.wasm?url'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { TilesRenderer } from '3d-tiles-renderer'
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, UpdateOnChangePlugin } from '3d-tiles-renderer/plugins'
import { RAD } from '../engine/vec.ts'
import type { Ground, Trouble } from './ground.ts'
import { evenSun } from './evenSun.ts'

const ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json'

/** The tiles arrive as plain photographs; this lets sun and shadow fall on them. */
function photographed(old: MeshBasicMaterial): Material {
  return evenSun(new MeshLambertMaterial({ map: old.map, color: old.color, vertexColors: old.vertexColors, flatShading: true, shadowSide: DoubleSide }))
}

export class GoogleCity implements Ground {
  readonly group: Object3D
  readonly haze: [number, number] = [1800, 16000]
  readonly solid = false
  // Google's terms: nothing may be worked out from its pictures. A flash on the ground takes the colour chosen in the plan
  readonly lookOnly = true
  changed = () => {}
  failed: (t: Trouble) => void = () => {}

  private readonly key: string
  private readonly tiles = new TilesRenderer()
  private lat = 0
  private lon = 0
  private height = 0
  private settled = false
  private fetching = false
  private refused = false

  constructor(key: string) {
    this.key = key
    this.group = this.tiles.group as unknown as Object3D
    this.tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }))
    this.tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath({ js: dracoJs, wasm: dracoWasm }), autoDispose: true }))
    this.tiles.registerPlugin(new UpdateOnChangePlugin())
    this.tiles.registerPlugin({
      name: 'SUNLIGHT',
      processTileModel: (model: Object3D) => {
        model.traverse((o) => {
          const m = o as Mesh<BufferGeometry, Material>
          if (!m.isMesh) return
          m.material = photographed(m.material as MeshBasicMaterial)
          m.castShadow = m.receiveShadow = true
        })
      },
    })
    this.tiles.errorTarget = 16
    this.tiles.addEventListener('load-error', (e: { tile: unknown }) => {
      if (e.tile) return
      this.refused = true
      void this.explain()
    })
    this.tiles.addEventListener('tile-visibility-change', () => this.changed())
    this.tiles.addEventListener('tiles-load-start', () => { this.fetching = true })
    this.tiles.addEventListener('tiles-load-end', () => {
      this.fetching = false
      this.settle()
    })
  }

  private settle() {
    this.settled = true
    this.changed()
  }

  goTo(lat: number, lon: number) {
    this.lat = lat
    this.lon = lon
    this.settled = false
    // Coming back after a refusal: ask again, in case the key has been put right
    if (this.refused) this.retry()
    this.raise(0)
    this.tiles.dispatchEvent({ type: 'needs-update' })
  }

  raise(by: number) {
    this.height += by
    const { group, ellipsoid } = this.tiles
    ellipsoid.getObjectFrame(this.lat * RAD, this.lon * RAD, this.height, 0, 0, 0, new Matrix4()).invert().decompose(group.position, group.quaternion, group.scale)
    group.updateMatrixWorld()
  }

  watch(camera: Camera, w: number, h: number) {
    this.tiles.setCamera(camera)
    this.tiles.setResolution(camera, w, h)
  }
  unwatch(camera: Camera) {
    this.tiles.deleteCamera(camera)
  }

  frame() {
    const open = !!this.tiles.root
    this.tiles.update()
    // After a short move everything can be here already, and then no loading event says so
    if (open && !this.fetching && !this.settled) this.settle()
    const credits = (this.tiles.getAttributions() as { type: string; value: string }[]).filter((a) => a.type === 'string').map((a) => a.value).join('; ')
    return { settled: this.settled, progress: this.settled ? 1 : this.tiles.loadProgress, credits }
  }

  /** Google only says no with a status and a sentence, so ask once more and read them. A refusal is not charged. */
  private async explain() {
    try {
      const r = await fetch(`${ROOT}?key=${encodeURIComponent(this.key)}`)
      const said = ((await r.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message
      if (r.ok) this.failed({ title: 'The city did not load.', detail: 'Google answered the second time, so try again.' })
      else if (r.status === 400) this.failed({ title: 'Google does not recognise this key.', detail: 'Check that you copied all of it.', said })
      else if (r.status === 429) this.failed({ title: 'This key has used up its limit.', detail: 'Wait for the limit to reset, or raise it in Google Cloud.', said })
      else this.failed({ title: 'Google turned this key down.', detail: 'Usually the Map Tiles API is not switched on, billing is not set up, or the key is limited to other sites. Google also blocks 3D tiles on newer accounts billed in the European Economic Area.', said })
    } catch {
      this.failed({ title: 'Could not reach Google.', detail: 'Check your internet connection, then try again.' })
    }
  }

  retry() {
    this.refused = false
    this.tiles.resetFailedTiles()
  }
  dispose() {
    this.tiles.dispose()
  }
}

let shared: { key: string; city: GoogleCity } | null = null

/** One Google city for as long as the app is open: Google counts every fresh start as a load. */
export function googleCity(key: string): GoogleCity {
  if (shared?.key !== key) {
    shared?.city.dispose()
    shared = { key, city: new GoogleCity(key) }
  }
  return shared.city
}
/** Takes down the city that used this key, and never one opened since with another. */
export function closeGoogle(key: string) {
  if (shared?.key !== key) return
  shared.city.dispose()
  shared = null
}
