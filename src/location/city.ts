/**
 * The place in 3D with the chosen sun on it: your people, your camera, the sun's path, and a city to stand in.
 * World axes run x west, y up, z north, in metres, with the pin on the ground at the origin.
 * The pin marks the subject, wherever they stand in the set. Two people stand either side of it.
 * What is different through the lens is in `lens.ts`.
 */

import {
  BackSide, BufferAttribute, BufferGeometry, Color, type ColorRepresentation, DirectionalLight, DoubleSide, Fog, Group, HemisphereLight, Line, LineBasicMaterial, LineSegments, type Material, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, type Object3D, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { type SkyKind, daylight, skyModel } from '../engine/atmosphere.ts'
import { type RGB, xyToRgb } from '../engine/color.ts'
import type { OutdoorPlan } from '../engine/outdoors.ts'
import { type CameraRig, type People, cameraFrame, frameTangents, middle, people } from '../engine/scene.ts'
import { RAD, type Vec3, clamp } from '../engine/vec.ts'
import { type FigureData, type Hair, loadFigure, standIn } from '../render/figure.ts'
import { MeshBuilder, addCamera } from '../render/gearMesh.ts'
import type { Now } from '../studio/reading.ts'
import { ownSun } from './evenSun.ts'
import type { Ground, Trouble } from './ground.ts'
import { Lens } from './lens.ts'
import { skylight } from './photoLook.ts'
import { PATH } from './plates.ts'
import { clock } from './spot.ts'
import { finder, footing, towards } from './stance.ts'

export type CityMode = 'round' | 'lens'

export interface CityState {
  phase: 'loading' | 'ready' | 'refused'
  /** 0 to 1 while pieces of the city are on their way */
  progress: number
  /** who supplied what is on screen */
  credits: string
  trouble: Trouble | null
  /** metres between the top surface at the pin and the ground beside it: a tree, a bridge, a roof */
  gap: number
  /** how far the photo of them has cleared, 0 to 1. Null while the quick view shows. */
  photo: number | null
  /** why the photo cannot be drawn here, so a plain figure stands in */
  why: string | null
}

export interface CityShot {
  lat: number
  lon: number
  heading: number
  sun: { altitude: number; azimuth: number }
  minutes: number
  sky: SkyKind
  path: { minutes: number; altitude: number; azimuth: number }[]
  camera: CameraRig
  who: People
  mode: CityMode
  /** stand on the top surface at the pin, or on the ground next to it */
  onTop: boolean
  /** trees that drop their leaves stand bare */
  bare: boolean
  /** the sun is behind a hill, too far off for a shadow to be drawn */
  hill: boolean
  /** the set as the photo would draw it outdoors, wherever it is */
  now: Now
  plan: OutdoorPlan
}

/** How long nothing may change, in milliseconds, before the photo is drawn. */
const STILL = 200
const START: CityState = { phase: 'loading', progress: 0, credits: '', trouble: null, gap: 0, photo: null, why: null }

const peak = (c: RGB): RGB => {
  const m = Math.max(...c, 1e-6)
  return [Math.max(0, c[0]) / m, Math.max(0, c[1]) / m, Math.max(0, c[2]) / m]
}
const soften = (c: RGB, by: number): RGB => [c[0] + (1 - c[0]) * by, c[1] + (1 - c[1]) * by, c[2] + (1 - c[2]) * by]

const SKY_VERT = 'varying vec3 vDir; void main(){ vDir = position; gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww; }'
const SKY_FRAG = `varying vec3 vDir;
uniform vec3 uSun, uZenith, uHorizon, uSunTint;
uniform vec3 uA; uniform vec2 uB; uniform float uGain, uTop, uDisc;
void main(){
  vec3 n = normalize(vDir);
  float up = max(n.y, 0.), cc = clamp(dot(n, uSun), -1., 1.), chi = acos(cc);
  float g = (1. + uA.x*exp(uA.y/max(up, .02)))*(1. + uA.z*(exp(uB.x*chi) - exp(uB.x*1.5707963)) + uB.y*cc*cc);
  // A real sky is over ten times brighter beside the sun; squeezed here so the sun can still be found in it
  vec3 c = mix(uZenith, uHorizon, exp(-up*4.5)*(.55 + .45*max(0., cc)))*pow(max(g*uGain, 0.), .5)*uTop;
  c += uSunTint*uDisc*exp(-chi*14.)*.45;
  vec3 seen = 1. - exp(-c);
  // Drawn at about twice its real size
  gl_FragColor = vec4(mix(seen, mix(vec3(1.), uSunTint, .55), uDisc*(1. - smoothstep(.0092, .0112, chi))), 1.);
  #include <colorspace_fragment>
}`

const line = (points: Vec3[]) => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points.flat()), 3))
const place = (o: Object3D, p: Vec3) => o.position.set(p[0], p[1], p[2])

export class City {
  readonly canvas = document.createElement('canvas')
  private readonly marks = Object.assign(document.createElement('div'), { className: 'city-marks' })
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly eye = new PerspectiveCamera(42, 1, 0.3, 20000)
  private readonly orbit: OrbitControls
  private ground: Ground | null = null

  private readonly sun = new DirectionalLight(0xffffff, 0)
  private readonly air = new HemisphereLight(0xffffff, 0x8a8478, 1)
  /** looks from the sun, so that whatever throws a shadow into view gets loaded too */
  private readonly sunEye = new OrthographicCamera(-1, 1, 1, -1, 1, 3500)
  /** looks straight down on the pin, so the ground there is always loaded */
  private readonly plumb = new OrthographicCamera(-16, 16, 16, -16, 0, 12000)
  private readonly dome: Mesh<SphereGeometry, ShaderMaterial>
  private readonly set = new Group()
  private readonly people = new Group()
  private readonly rig = new Group()
  private readonly compass = new Group()
  private readonly lens: Lens
  private readonly labels: { node: HTMLElement; at: Vector3; dial: boolean }[] = []

  private shot: CityShot | null = null
  private figure: FigureData | null = null
  private wearing: string[] = []
  private raf = 0
  private stale = true
  private looking = true
  private settled = false
  private measured = 0
  /** when the quick view was last drawn */
  private drawn = 0
  private pin = ''
  private wasLens = false
  private chasing = false
  private report: (s: CityState) => void = () => {}
  private state = START
  private readonly ray = new Raycaster()

  constructor() {
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.autoUpdate = false

    this.dome = new Mesh(new SphereGeometry(1, 48, 24), new ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: BackSide, depthWrite: false,
      uniforms: { uSun: { value: new Vector3(0, 1, 0) }, uZenith: { value: new Vector3() }, uHorizon: { value: new Vector3() }, uSunTint: { value: new Vector3() }, uA: { value: new Vector3() }, uB: { value: [0, 0] }, uGain: { value: 0 }, uTop: { value: 1 }, uDisc: { value: 0 } },
    }))
    this.dome.frustumCulled = false
    this.dome.renderOrder = -1
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(4096, 4096)
    this.plumb.up.set(0, 0, 1)
    this.plumb.position.set(0, 10000, 0)
    this.plumb.lookAt(0, 0, 0)
    this.scene.fog = new Fog(0xffffff, 1800, 16000)
    this.set.add(this.people, this.rig)
    const { renderer, scene, eye, sun, air, dome, set, people, compass } = this
    const sky = skylight()
    this.scene.add(dome, sun, sun.target, air, sky, set, compass)
    const again = () => {
      this.stale = true
      renderer.shadowMap.needsUpdate = true
    }
    this.lens = new Lens({ renderer, scene, eye, sun, air, skylight: sky, dome, set, people, path: compass }, (p) => this.tell(p), again)
    // Three.js listens for this too, and got in first
    this.canvas.addEventListener('webglcontextrestored', () => this.lens.restored())

    this.orbit = new OrbitControls(this.eye, this.canvas)
    this.orbit.minDistance = 4
    this.orbit.maxDistance = 1600
    this.orbit.maxPolarAngle = 88 * RAD
    this.orbit.screenSpacePanning = false
    this.orbit.addEventListener('change', () => { this.stale = true })

    loadFigure().then((f) => {
      this.figure = f
      if (!this.shot) return
      this.dress(this.shot)
      this.stale = true
      this.renderer.shadowMap.needsUpdate = true
    }, () => {})
  }

  attach(box: HTMLElement, report: (s: CityState) => void) {
    box.prepend(this.canvas, this.marks)
    this.report = report
    report(this.state)
    this.stale = true
    this.raf = requestAnimationFrame(this.tick)
  }

  detach() {
    cancelAnimationFrame(this.raf)
    this.report = () => {}
    this.lens.rest()
    this.canvas.remove()
    this.marks.remove()
  }

  /** Swaps the city underfoot. The people, the camera, the sun and the view stay as they are. */
  use(ground: Ground) {
    const old = this.ground
    if (old === ground) return
    if (old) {
      old.changed = old.failed = () => {}
      for (const c of [this.eye, this.plumb, this.sunEye]) old.unwatch(c)
      this.scene.remove(old.group)
    }
    this.chasing = false
    this.ground = ground
    ground.changed = () => {
      this.stale = this.looking = true
      this.renderer.shadowMap.needsUpdate = true
      this.clearAir(ground)
    }
    ground.failed = (trouble) => this.tell({ phase: 'refused', trouble })
    ground.watch(this.plumb, 256, 256)
    this.watchEye()
    this.scene.add(ground.group)
    this.clearAir(ground)
    this.pin = ''
    this.state = START
    if (this.shot) this.show(this.shot)
  }

  /** Sets how far you can see. */
  private clearAir({ haze }: Ground) {
    ;[(this.scene.fog as Fog).near, (this.scene.fog as Fog).far] = haze
    this.eye.far = Math.max(20000, haze[1] * 1.3)
  }

  private watchEye() {
    const { width, height } = this.canvas
    this.ground?.watch(this.eye, width, height)
  }

  resize(w: number, h: number) {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    this.eye.aspect = w / h
    this.watchEye()
    if (this.shot) this.aim(this.shot)
    this.stale = true
  }

  show(s: CityShot) {
    const old = this.shot
    this.shot = s
    const pin = `${s.lat},${s.lon}`
    if (pin !== this.pin && this.ground) {
      this.pin = pin
      this.settled = false
      this.tell({ phase: 'loading', trouble: null, gap: 0, progress: 0 })
      this.ground.goTo(s.lat, s.lon)
    }
    if (old && old.onTop !== s.onTop) this.looking = true
    this.set.rotation.y = Math.PI - s.heading * RAD
    this.ground?.season?.(s.bare)
    this.dress(s)
    if (s.mode === 'lens') this.lens.show(s)
    else {
      this.lens.hide()
      this.daylight(s)
    }
    this.path(s)
    if (!old) this.home(s)
    this.aim(s)
    this.stale = true
    this.renderer.shadowMap.needsUpdate = true
  }

  /** Back to the starting view: over the photographer's shoulder. */
  home(s = this.shot) {
    if (!s) return
    const back = towards(s.heading + 180 + 28, 15)
    // Aimed over their head, so there is sky and city in view as well as ground
    this.orbit.target.set(0, 4.5, 0)
    this.eye.position.set(back[0] * 30, back[1] * 30 + 4.5, back[2] * 30)
    this.orbit.update()
    this.stale = true
  }

  private tell(p: Partial<CityState>) {
    if ((Object.keys(p) as (keyof CityState)[]).every((k) => p[k] === this.state[k])) return
    this.state = { ...this.state, ...p }
    this.report(this.state)
  }

  retry() {
    this.tell({ phase: 'loading', trouble: null })
    this.ground?.retry()
  }

  /** Heights of every surface over a point, in metres from the current ground. */
  private column(x: number, z: number): number[] {
    if (!this.ground) return []
    this.ray.set(new Vector3(x, 9500, z), new Vector3(0, -1, 0))
    return this.ray.intersectObject(this.ground.group, true).filter((h) => (h.object as Mesh).isMesh).map((h) => h.point.y)
  }

  private level() {
    const here = this.column(0, 0)
    // The neighbours are slower to sample, so leave them until the detail has arrived
    const round = this.settled && !this.ground!.solid ? Array.from({ length: 24 }, (_, i) => this.column(Math.sin((i * Math.PI) / 12) * (i % 2 ? 6 : 12), Math.cos((i * Math.PI) / 12) * (i % 2 ? 6 : 12))[0]).filter((y) => y !== undefined) : []
    const s = this.shot!
    const f = footing(here, round, s.onTop)
    if (!f) return
    if (Math.abs(f.y) > 0.03) {
      this.ground!.raise(f.y)
      this.stale = true
      this.renderer.shadowMap.needsUpdate = true
    }
    const was = this.eye.position.y
    this.aim(s)
    // Through the lens the camera may only now have found its own footing
    if (this.eye.position.y !== was) this.stale = true
    if (this.settled && Math.abs(f.gap - this.state.gap) > 0.2) this.tell({ gap: f.gap })
  }

  private dress(s: CityShot) {
    const mid = middle(s.who)
    const cast = people(s.who)
    const bodies = this.people.children as Group[]
    while (bodies.length < cast.length) this.people.add(new Group())
    while (bodies.length > cast.length) {
      const gone = bodies[bodies.length - 1]
      this.clear(gone)
      this.people.remove(gone)
      this.wearing.length = bodies.length
    }
    cast.forEach((p, i) => {
      const body = bodies[i]
      place(body, [p.x - mid.x, 0, p.z - mid.z])
      body.rotation.y = p.yaw * RAD
      body.scale.setScalar(p.tall / 1.75)
      const outfit = `${p.hair},${p.headYaw},${p.headPitch}`
      if (!this.figure || outfit === this.wearing[i]) return
      this.wearing[i] = outfit
      const f = standIn(this.figure, p.hair as Hair, p.headYaw, p.headPitch)
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(f.pos, 3))
      g.setAttribute('normal', new BufferAttribute(f.nrm, 3))
      g.setIndex(new BufferAttribute(f.idx, 1))
      this.clear(body)
      const skin = new Mesh(g, ownSun(new MeshLambertMaterial({ color: 0xc4c0b8, side: DoubleSide })))
      skin.castShadow = skin.receiveShadow = true
      body.add(skin)
    })

    this.clear(this.rig)
    if (s.mode === 'lens') return
    const c = cameraFrame(s.camera, mid)
    const b = new MeshBuilder()
    addCamera(b, c.pos, c.fwd, s.camera.focal)
    const soup = b.soup()
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(soup.pos, 3))
    g.setAttribute('normal', new BufferAttribute(soup.nrm, 3))
    const tripod = new Mesh(g, new MeshLambertMaterial({ color: 0x2b2b2d }))
    tripod.castShadow = true
    const [tx, ty] = frameTangents(s.camera)
    const far = Math.hypot(c.pos[0] - mid.x, c.pos[2] - mid.z)
    const corner = (x: number, y: number): Vec3 => [0, 1, 2].map((a) => c.pos[a] + (c.fwd[a] + c.right[a] * x * tx + c.up[a] * y * ty) * far) as Vec3
    const q = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    const frame = new LineSegments(line(q.flatMap((p, i) => [c.pos, p, p, q[(i + 1) % 4]])), new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, fog: false }))
    this.rig.add(tripod, frame)
    place(this.rig, [-mid.x, 0, -mid.z])
  }

  private daylight(s: CityShot) {
    const { altitude, azimuth } = s.sun
    const light = daylight(altitude, s.sky)
    const sky = skyModel(altitude, s.sky, light, 5600)
    const dir = towards(azimuth, altitude)
    const up = altitude > -0.5 && s.sky !== 'overcast'
    // Fades with the evening the way the map does, not all the way to black
    const day = clamp((altitude + 9) / 15, 0.07, 1)
    const tint = peak(xyToRgb(light.sunXy, 5600))
    const strength = up && !s.hill ? (s.sky === 'hazy' ? 0.42 : 0.74) * clamp((altitude + 0.8) / 5, 0.12, 1) : 0
    this.sun.color.setRGB(...soften(tint, 0.12))
    this.sun.intensity = Math.PI * strength
    this.sun.castShadow = strength > 0
    const cool = soften(peak(sky.zenith), s.sky === 'overcast' ? 0.9 : 0.55)
    this.air.color.setRGB(...cool)
    this.air.groundColor.setRGB(cool[0] * 0.72, cool[1] * 0.7, cool[2] * 0.66)
    this.air.intensity = Math.PI * (s.sky === 'overcast' ? 0.92 : s.sky === 'hazy' ? 0.66 : 0.42) * day

    const u = this.dome.material.uniforms
    u.uSun.value.set(...dir)
    u.uZenith.value.set(...sky.zenith)
    u.uHorizon.value.set(...sky.horizon)
    u.uSunTint.value.set(...tint)
    u.uA.value.set(sky.a, sky.b, sky.c)
    u.uB.value = [sky.d, sky.e]
    // Relative to the average of the whole sky, so every hour lands in the same range before it is dimmed
    u.uGain.value = (sky.scale * Math.PI) / Math.max(light.skyLux, 1e-6)
    u.uTop.value = 0.72 * day
    u.uDisc.value = up ? clamp((altitude + 0.8) / 1.5, 0, 1) * (s.sky === 'hazy' ? 0.35 : 1) : 0
    const haze = peak(sky.horizon).map((v) => v * (0.25 + 0.6 * day))
    ;(this.scene.fog as Fog).color.copy(new Color().setRGB(haze[0], haze[1], haze[2]))
  }

  /** The sun's path across the sky, north, and a dial on the ground; drawn at size 1 and scaled to the view. */
  private path(s: CityShot) {
    this.clear(this.compass)
    for (const l of this.labels.splice(0)) l.node.remove()
    const label = (text: string, at: Vec3, className = '', dial = false) => {
      const node = Object.assign(document.createElement('span'), { textContent: text, className })
      this.marks.append(node)
      this.labels.push({ node, at: new Vector3(...at), dial })
    }
    const arc = s.path.filter((p) => p.altitude > -0.6)
    const both = (points: Vec3[], color: ColorRepresentation) => {
      const g = line(points)
      // Its own colour whatever the camera's settings. Solid where you can see it and faint behind buildings
      const ink = { color, fog: false, toneMapped: false, transparent: true }
      this.compass.add(new Line(g, new LineBasicMaterial(ink)), new Line(g, new LineBasicMaterial({ ...ink, opacity: 0.3, depthTest: false })))
    }
    // The path can cross midnight in high summer far north, so draw each unbroken run by itself
    let run: Vec3[] = []
    arc.forEach((p, i) => {
      run.push(towards(p.azimuth, p.altitude))
      if (i === arc.length - 1 || arc[i + 1].minutes - p.minutes > 5) {
        if (run.length > 1) both(run, PATH)
        run = []
      }
    })
    for (const p of arc) if (p.minutes % 60 === 0 && p.minutes < 1440 && Math.abs(p.minutes - s.minutes) > 25) label(clock(p.minutes), towards(p.azimuth, p.altitude), 'hour')
    if (s.sun.altitude > -0.6) {
      const at = towards(s.sun.azimuth, s.sun.altitude)
      label(clock(s.minutes), at, 'now')
      if (s.mode === 'round') {
        both([[0, 0, 0], at], 0xffd23f)
        const ball = new Mesh(new SphereGeometry(0.028, 24, 12), new MeshBasicMaterial({ color: 0xffd23f, fog: false }))
        place(ball, at)
        this.compass.add(ball)
      }
    }
    if (s.mode === 'round') {
      const ring = Array.from({ length: 97 }, (_, i) => towards((i * 360) / 96, 0))
      this.compass.add(new Line(line(ring), new LineBasicMaterial({ color: 0xffffff, fog: false, transparent: true, opacity: 0.6, depthTest: false })))
      for (const [i, l] of ['N', 'E', 'S', 'W'].entries()) label(l, towards(i * 90, 0), i ? 'point' : 'point north', true)
    }
  }

  private clear(g: Group) {
    for (const o of [...g.children] as Mesh[]) {
      o.geometry.dispose()
      ;(o.material as Material).dispose()
      g.remove(o)
    }
  }

  /** Points the view, and looks after the sun's own view for shadows. */
  private aim(s: CityShot) {
    this.orbit.enabled = s.mode === 'round'
    if (s.mode === 'lens') {
      const mid = middle(s.who)
      const c = cameraFrame(s.camera, mid)
      const a = this.set.rotation.y
      const out = (v: Vec3): Vec3 => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)]
      const p = out([c.pos[0] - mid.x, c.pos[1], c.pos[2] - mid.z])
      // On a slope or steps the photographer stands higher or lower than the subject
      const under = this.settled ? this.column(p[0], p[2]).reduce((best, y) => (Math.abs(y) < Math.abs(best) ? y : best), Infinity) : 0
      if (Math.abs(under) < 2.5) p[1] += under
      place(this.eye, p)
      this.eye.up.set(0, 1, 0)
      this.eye.lookAt(0, s.camera.aimHeight, 0)
      const { high } = finder(frameTangents(s.camera), this.eye.aspect, 1)
      this.eye.fov = (2 * Math.atan(high)) / RAD
      this.wasLens = true
    } else {
      if (this.wasLens) {
        this.wasLens = false
        this.home(s)
      }
      this.eye.fov = 42
    }
    this.eye.updateProjectionMatrix()
  }

  /** Fits the shadow map to what is being looked at. */
  private shade(s: CityShot, reach: number) {
    const dir = towards(s.sun.azimuth, Math.max(s.sun.altitude, 0.5))
    const half = clamp(reach, 110, 900)
    const to = s.mode === 'lens' ? new Vector3() : this.orbit.target
    this.sun.target.position.copy(to)
    this.sun.position.set(to.x + dir[0] * 1500, to.y + dir[1] * 1500, to.z + dir[2] * 1500)
    this.sun.target.updateMatrixWorld()
    this.sun.updateMatrixWorld()
    const c = this.sun.shadow.camera
    if (Math.abs(c.right - half) > 1) {
      for (const k of [c, this.sunEye]) {
        k.left = k.bottom = -half
        k.right = k.top = half
        k.near = 1
        k.far = 3500
        k.updateProjectionMatrix()
      }
      this.renderer.shadowMap.needsUpdate = true
    }
    // Level ground falls away from a low sun quickly within one shadow pixel; without this much slack it shadows itself in stripes
    this.sun.shadow.bias = (-((half * 2) / 4096) * (1 + 1.7 / Math.tan(clamp(s.sun.altitude, 4, 80) * RAD))) / 3500
    this.sunEye.position.copy(this.sun.position)
    this.sunEye.lookAt(to)
    this.sunEye.updateMatrixWorld()
    if (this.sun.castShadow !== this.chasing) {
      this.chasing = this.sun.castShadow
      if (this.chasing) this.ground?.watch(this.sunEye, 1024, 1024)
      else this.ground?.unwatch(this.sunEye)
    }
  }

  private readonly tick = () => {
    this.raf = requestAnimationFrame(this.tick)
    const s = this.shot
    if (!s) return
    if (s.mode === 'round') this.orbit.update()
    const away = this.eye.position.distanceTo(this.orbit.target)
    if (this.stale) {
      this.eye.near = s.mode === 'lens' ? 0.2 : clamp(away * 0.02, 0.2, 12)
      this.eye.updateProjectionMatrix()
      this.eye.updateMatrixWorld()
      this.shade(s, s.mode === 'lens' ? 150 : away * 1.1)
    }
    const f = this.ground?.frame()
    if (f) {
      if (f.settled && !this.settled) {
        this.settled = this.looking = true
        if (this.state.phase === 'loading') this.tell({ phase: 'ready' })
      }
      if (f.credits !== this.state.credits || Math.abs(f.progress - this.state.progress) > 0.04) this.tell({ credits: f.credits, progress: f.progress })
    }
    const now = performance.now()
    if (this.looking && now - this.measured > (this.settled ? 120 : 350)) {
      this.looking = false
      this.level()
      this.measured = performance.now()
    }
    if (this.stale) this.draw(s, away)
    else if (s.mode === 'lens' && this.figure && this.settled && !this.looking && now - this.drawn > STILL) this.lens.photograph(s, this.figure, this.ground?.lookOnly)
  }

  private draw(s: CityShot, away: number) {
    this.lens.rest()
    this.stale = false
    const lens = s.mode === 'lens'
    // From behind the camera the path belongs in the sky; from outside it is a dome round the pin
    this.compass.scale.setScalar(lens ? this.eye.far * 0.45 : away * 0.42)
    this.compass.position.copy(lens ? this.eye.position : new Vector3(0, 0.05, 0))
    this.compass.updateMatrixWorld(true)
    this.renderer.render(this.scene, this.eye)
    this.drawn = performance.now()
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    for (const l of this.labels) {
      const p = l.at.clone().multiplyScalar(l.dial ? 1.07 : 1.045).applyMatrix4(this.compass.matrixWorld).project(this.eye)
      const on = p.z < 1 && Math.abs(p.x) < 0.98 && Math.abs(p.y) < 0.97
      l.node.style.display = on ? '' : 'none'
      if (on) l.node.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, -50%)`
    }
  }
}

let shared: City | null = null
/** One 3D view for as long as the app is open, kept warm while you look at the map. */
export const theCity = () => (shared ??= new City())
