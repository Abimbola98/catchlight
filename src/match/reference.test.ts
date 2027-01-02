import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRecipe } from '../engine/presets.ts'
import type { PhotoSummary } from './describe.ts'
import type { Found } from './face.ts'
import type { BuiltPhoto, InspectedPhoto } from './runPhoto.ts'

const mockRunInspectPhoto = vi.fn<() => Promise<InspectedPhoto>>()
const mockRunReadFace = vi.fn<() => Promise<BuiltPhoto>>()
const mockRunManualTaps = vi.fn<() => Promise<BuiltPhoto | null>>()

vi.mock('./runPhoto.ts', () => ({
  runInspectPhoto: (...args: unknown[]) => mockRunInspectPhoto(...(args as [])),
  runReadFace: (...args: unknown[]) => mockRunReadFace(...(args as [])),
  runManualTaps: (...args: unknown[]) => mockRunManualTaps(...(args as [])),
}))

function makeStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => { map.clear() },
  }
}

const SAMPLE_SUMMARY: PhotoSummary = {
  headline: 'Soft Rembrandt light',
  read: [
    { label: 'Main light side', value: 'Camera right, about 45°', sure: 'sure' },
    { label: 'Main light height', value: 'High, about 35°', sure: 'sure' },
    { label: 'Light quality', value: 'Soft', sure: 'fairly sure' },
    { label: 'Shadows', value: 'Deep (about 3 stops)', sure: 'sure' },
    { label: 'Backdrop', value: 'Dark', sure: 'sure' },
    { label: 'Light from behind', value: 'None seen', sure: 'fairly sure' },
  ],
  choices: ['Working distance and flash power were set by the meter — a photo can’t show how bright or far away a light was.'],
  warnings: [],
}

function fakeFace(x = 100): Found {
  return { points: new Float32Array(478 * 3), yaw: 5, pitch: 0, box: [x, 80, 120, 150] }
}

function fakePixels(w = 400, h = 600): ImageData {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: 'srgb' } as ImageData
}

function fakeBitmap(w = 400, h = 600): ImageBitmap {
  return { width: w, height: h, close: vi.fn() } as unknown as ImageBitmap
}

describe('device-only photo reference store', () => {
  let storage: ReturnType<typeof makeStorage>

  beforeEach(async () => {
    vi.clearAllMocks()
    storage = makeStorage()
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('createImageBitmap', vi.fn(async () => fakeBitmap(400, 600)))
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('remembers, recalls, forgets, and caps saved-set thumbnails at 6 in catchlight:refs:1 without leaking to catchlight:1', async () => {
    const { useApp } = await import('../state.ts')
    const { MAX_STORED_REFS, REF_STORAGE_KEY, useReference } = await import('./reference.ts')

    // Simulate an active reference photo
    useReference.setState({
      active: true,
      status: 'ready',
      photoUrl: 'data:image/jpeg;base64,AAA',
      size: { w: 400, h: 600 },
      summary: SAMPLE_SUMMARY,
      showing: 'app',
    })

    // Save 8 sets in sequence to test the 6-entry cap
    for (let i = 1; i <= 8; i++) {
      useReference.setState({ photoUrl: `data:image/jpeg;base64,IMG${i}` })
      useReference.getState().rememberForSaved(`set-${i}`)
    }

    const stored = JSON.parse(storage.getItem(REF_STORAGE_KEY)!) as Record<string, { dataUrl: string; w: number; h: number }>
    expect(Object.keys(stored)).toHaveLength(MAX_STORED_REFS)
    expect(stored['set-1']).toBeUndefined()
    expect(stored['set-2']).toBeUndefined()
    expect(stored['set-8'].dataUrl).toBe('data:image/jpeg;base64,IMG8')

    // Recalling a stored id restores thumbnail + summary in read-only comparison mode
    useReference.getState().clear()
    expect(useReference.getState().active).toBe(false)
    useReference.getState().openSaved('set-5')
    expect(useReference.getState().active).toBe(true)
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().photoUrl).toBe('data:image/jpeg;base64,IMG5')
    expect(useReference.getState().summary?.headline).toBe('Soft Rembrandt light')
    expect(useReference.getState().savedId).toBe('set-5')
    expect(useReference.getState().hasPixels).toBe(false)

    // Forgetting deletes from localStorage and clears savedId
    useReference.getState().forgetSaved('set-5')
    const afterForget = JSON.parse(storage.getItem(REF_STORAGE_KEY)!) as Record<string, unknown>
    expect(afterForget['set-5']).toBeUndefined()
    expect(useReference.getState().savedId).toBeNull()

    // Opening a set with no stored thumbnail clears active reference
    useReference.getState().openSaved('set-1')
    expect(useReference.getState().active).toBe(false)
    expect(useReference.getState().photoUrl).toBeNull()

    // Zero leakage into SetScene or catchlight:1
    useApp.getState().save('Portrait match')
    expect(JSON.stringify(useApp.getState().scene)).not.toContain('data:image/jpeg')
    expect(storage.getItem('catchlight:1') ?? '').not.toContain('data:image/jpeg')
  })

  it('hides the reference on Undo back to the prior set, restores it on Redo, and keeps it open during edits', async () => {
    const { useApp } = await import('../state.ts')
    const { useReference } = await import('./reference.ts')

    const priorScene = useApp.getState().scene
    const matchedScene = { ...buildRecipe('butterfly'), name: 'From a photo' }
    const face = fakeFace()

    useApp.getState().setMode('location')
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [face],
      result: { kind: 'ready', source: 'face', face, scene: matchedScene, summary: SAMPLE_SUMMARY },
    })

    await useReference.getState().openFile(new File(['x'], 'portrait.jpg', { type: 'image/jpeg' }))

    expect(useApp.getState().mode).toBe('studio')
    expect(useApp.getState().scene.name).toBe('From a photo')
    expect(useReference.getState().active).toBe(true)
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('face')

    // Editing a light keeps the reference photo open for side-by-side tweaking
    useApp.getState().edit((s) => ({ ...s, name: 'Tweaked portrait' }))
    expect(useReference.getState().active).toBe(true)

    // First Undo returns to the loaded photo scene -> still active
    useApp.getState().undo()
    expect(useApp.getState().scene.name).toBe('From a photo')
    expect(useReference.getState().active).toBe(true)

    // Second Undo returns to priorScene -> reference hides
    useApp.getState().undo()
    expect(useApp.getState().scene).toBe(priorScene)
    expect(useReference.getState().active).toBe(false)

    // Redo returns to the photo scene -> reference restores
    useApp.getState().redo()
    expect(useApp.getState().scene.name).toBe('From a photo')
    expect(useReference.getState().active).toBe(true)

    // Undo and branch with a brand-new edit -> discards stashed reference cleanly
    useApp.getState().undo()
    expect(useReference.getState().active).toBe(false)
    useApp.getState().edit((s) => ({ ...s, name: 'Different direction' }))
    expect(useReference.getState().active).toBe(false)
    expect(useReference.getState().status).toBe('idle')
    expect(useReference.getState().source).toBeNull()

    // Recall a saved set with a remembered reference -> Undo hides it and Redo restores it
    useReference.setState({
      active: true,
      status: 'ready',
      source: 'face',
      photoUrl: 'data:image/jpeg;base64,RECALL',
      size: { w: 200, h: 300 },
      summary: SAMPLE_SUMMARY,
    })
    useReference.getState().rememberForSaved('saved-recall')
    useReference.getState().clear()

    const beforeRecall = useApp.getState().scene
    useApp.getState().load({ ...buildRecipe('loop'), name: 'Saved recall' })
    useReference.getState().openSaved('saved-recall')
    expect(useReference.getState().active).toBe(true)
    expect(useReference.getState().source).toBeNull()
    expect(useReference.getState().savedId).toBe('saved-recall')

    useApp.getState().undo()
    expect(useApp.getState().scene).toBe(beforeRecall)
    expect(useReference.getState().active).toBe(false)

    useApp.getState().redo()
    expect(useApp.getState().scene.name).toBe('Saved recall')
    expect(useReference.getState().active).toBe(true)
  })

  it('supports switching faces from cached pixels, 4-tap manual fallback, unmatched messages, and race guards', async () => {
    const { useReference } = await import('./reference.ts')
    const f1 = fakeFace(80)
    const f2 = fakeFace(220)
    const scene1 = { ...buildRecipe('rembrandt'), name: 'Face 1' }
    const scene2 = { ...buildRecipe('loop'), name: 'Face 2' }

    // Multi-face photo -> pickFace switches without re-running runInspectPhoto
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [f1, f2],
      result: { kind: 'ready', source: 'face', face: f1, scene: scene1, summary: SAMPLE_SUMMARY },
    })
    await useReference.getState().openFile(new File(['a'], 'two.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().faces).toHaveLength(2)
    expect(useReference.getState().faceIndex).toBe(0)
    expect(useReference.getState().source).toBe('face')

    mockRunReadFace.mockResolvedValueOnce({
      kind: 'ready',
      source: 'face',
      face: f2,
      scene: scene2,
      summary: { ...SAMPLE_SUMMARY, headline: 'Loop light' },
    })
    await useReference.getState().pickFace(1)
    expect(mockRunInspectPhoto).toHaveBeenCalledTimes(1)
    expect(mockRunReadFace).toHaveBeenCalledTimes(1)
    expect(useReference.getState().faceIndex).toBe(1)
    expect(useReference.getState().source).toBe('face')
    expect(useReference.getState().summary?.headline).toBe('Loop light')

    // Zero faces and no subject fallback -> enters manual mode; 4 taps build a set; undoManualTap works
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [],
      result: null,
    })
    await useReference.getState().openFile(new File(['b'], 'dark.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().status).toBe('manual')
    expect(useReference.getState().source).toBeNull()
    expect(useReference.getState().manualTaps).toEqual([])

    await useReference.getState().addManualTap(150, 200)
    await useReference.getState().addManualTap(250, 200)
    expect(useReference.getState().manualTaps).toHaveLength(2)
    useReference.getState().undoManualTap()
    expect(useReference.getState().manualTaps).toHaveLength(1)

    // Degenerate 4 taps return to manual mode with friendly error
    mockRunManualTaps.mockResolvedValueOnce(null)
    await useReference.getState().addManualTap(250, 200)
    await useReference.getState().addManualTap(200, 150)
    await useReference.getState().addManualTap(200, 120)
    expect(useReference.getState().status).toBe('manual')
    expect(useReference.getState().manualTaps).toEqual([])
    expect(useReference.getState().message).toContain('four taps')

    // Valid 4 taps succeed
    mockRunManualTaps.mockResolvedValueOnce({
      kind: 'ready',
      source: 'face',
      face: f1,
      scene: scene1,
      summary: SAMPLE_SUMMARY,
    })
    await useReference.getState().addManualTap(150, 200)
    await useReference.getState().addManualTap(250, 200)
    await useReference.getState().addManualTap(200, 260)
    await useReference.getState().addManualTap(200, 340)
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('face')

    // Too turned & no-match produce plain-English unmatched messages
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [f1],
      result: { kind: 'too-turned', face: f1 },
    })
    await useReference.getState().openFile(new File(['c'], 'profile.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().status).toBe('unmatched')
    expect(useReference.getState().source).toBeNull()
    expect(useReference.getState().message).toContain('70°')

    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [f1],
      result: { kind: 'no-match', face: f1 },
    })
    await useReference.getState().openFile(new File(['d'], 'flat.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().status).toBe('unmatched')
    expect(useReference.getState().source).toBeNull()
    expect(useReference.getState().message).toContain('clear main light')

    // Race guard: a newer openFile ignores an earlier slow runInspectPhoto completion
    let resolveSlow!: (v: InspectedPhoto) => void
    let slowStarted!: () => void
    const started = new Promise<void>((r) => { slowStarted = r })
    mockRunInspectPhoto.mockImplementationOnce(() => {
      slowStarted()
      return new Promise((r) => { resolveSlow = r })
    })
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [f2],
      result: { kind: 'ready', source: 'face', face: f2, scene: scene2, summary: { ...SAMPLE_SUMMARY, headline: 'Second photo' } },
    })

    const slow = useReference.getState().openFile(new File(['1'], 'first.jpg', { type: 'image/jpeg' }))
    await started
    const fast = useReference.getState().openFile(new File(['2'], 'second.jpg', { type: 'image/jpeg' }))
    await fast
    resolveSlow({
      pixels: fakePixels(),
      faces: [f1],
      result: { kind: 'ready', source: 'face', face: f1, scene: scene1, summary: { ...SAMPLE_SUMMARY, headline: 'Stale first photo' } },
    })
    await slow

    expect(useReference.getState().summary?.headline).toBe('Second photo')

    // clear() resets everything cleanly
    useReference.getState().clear()
    expect(useReference.getState().active).toBe(false)
    expect(useReference.getState().status).toBe('idle')
    expect(useReference.getState().source).toBeNull()
    expect(useReference.getState().photoUrl).toBeNull()
    expect(useReference.getState().faces).toEqual([])
    expect(useReference.getState().hasPixels).toBe(false)
  })

  it('accepts silhouette and shading fallback results with zero detected faces and restores them when manual marking is cancelled', async () => {
    const { useReference } = await import('./reference.ts')
    const silhouetteScene = { ...buildRecipe('rembrandt'), name: 'From a photo' }
    const shadingScene = { ...buildRecipe('split'), name: 'From a photo' }
    const manualScene = { ...buildRecipe('loop'), name: 'Manual face' }
    const silhouetteSummary: PhotoSummary = {
      ...SAMPLE_SUMMARY,
      headline: 'Backlit silhouette with amber light',
      warnings: ['No clear face was visible — Catchlight read this set-up from the backlit silhouette and backdrop.'],
    }
    const shadingSummary: PhotoSummary = {
      ...SAMPLE_SUMMARY,
      headline: 'Hard split light',
      warnings: ['No clear face was visible — Catchlight read the light from the highlights and shadows across the subject.'],
    }

    // Silhouette fallback succeeds with faces: [] -> status is 'ready', not 'manual'
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [],
      result: { kind: 'ready', source: 'silhouette', face: null, scene: silhouetteScene, summary: silhouetteSummary },
    })
    await useReference.getState().openFile(new File(['s'], 'silhouette.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('silhouette')
    expect(useReference.getState().faces).toEqual([])
    expect(useReference.getState().hasPixels).toBe(true)
    expect(useReference.getState().showing).toBe('app')
    expect(useReference.getState().summary?.headline).toBe('Backlit silhouette with amber light')

    // User clicks "Mark face by hand", then clicks "Cancel" -> restores silhouette result cleanly
    useReference.getState().startManual()
    expect(useReference.getState().status).toBe('manual')
    expect(useReference.getState().showing).toBe('photo')

    useReference.getState().cancelManual()
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('silhouette')
    expect(useReference.getState().showing).toBe('app')
    expect(useReference.getState().summary?.headline).toBe('Backlit silhouette with amber light')

    // Shading fallback with faces: [] also lands in 'ready' and can be overridden via 4 manual taps
    mockRunInspectPhoto.mockResolvedValueOnce({
      pixels: fakePixels(),
      faces: [],
      result: { kind: 'ready', source: 'shading', face: null, scene: shadingScene, summary: shadingSummary },
    })
    await useReference.getState().openFile(new File(['b'], 'cap.jpg', { type: 'image/jpeg' }))
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('shading')

    const tappedFace = fakeFace(120)
    mockRunManualTaps.mockResolvedValueOnce({
      kind: 'ready',
      source: 'face',
      face: tappedFace,
      scene: manualScene,
      summary: SAMPLE_SUMMARY,
    })
    useReference.getState().startManual()
    await useReference.getState().addManualTap(150, 200)
    await useReference.getState().addManualTap(250, 200)
    await useReference.getState().addManualTap(200, 260)
    await useReference.getState().addManualTap(200, 340)
    expect(useReference.getState().status).toBe('ready')
    expect(useReference.getState().source).toBe('face')
    expect(useReference.getState().faces).toHaveLength(1)
  })
})
