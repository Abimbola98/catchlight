/**
 * Device-only reference photo store for "Set-ups from photos".
 *
 * Privacy boundary: reference photos NEVER enter `SetScene`, `src/state.ts`, `src/sync/`,
 * or any network request. Saved-set thumbnails live solely in a separate device-local
 * `localStorage` key (`catchlight:refs:1`, capped at 6 sets).
 *
 * Bundle boundary: this module is statically imported by `TopBar`, `PhotoView`, and `App`,
 * so it MUST NOT statically import runtime code from `read.ts`, `face.ts`, `headLight.ts`,
 * `subjectLight.ts`, `set.ts`, `describe.ts`, `manual.ts`, or `runPhoto.ts`. The photo-reading
 * pipeline is loaded strictly on demand via `import('./runPhoto.ts')`.
 */

import { create } from 'zustand'
import type { SetScene } from '../engine/scene.ts'
import { useApp } from '../state.ts'
import type { PhotoSummary } from './describe.ts'
import type { Found } from './face.ts'
import type { BuiltPhoto, ReadSource } from './runPhoto.ts'

export const REF_STORAGE_KEY = 'catchlight:refs:1'
export const MAX_STORED_REFS = 6

const ANALYSIS_MAX_DIM = 1600
const PREVIEW_MAX_DIM = 720
const PREVIEW_QUALITY = 0.85
const STORAGE_MAX_DIM = 480
const STORAGE_QUALITY = 0.76

const MSG_TOO_TURNED = 'Their head is turned too far to read the light reliably (past 70°).'
const MSG_NO_MATCH = 'Couldn’t read a clear main light on this face — the light may be very flat, or too much of the face is hidden.'
const MSG_BAD_TAPS = 'Those four taps didn’t form a face — tap their left eye, right eye, nose tip, and chin again.'
const MSG_MANUAL_CANCELLED = 'No face was found automatically. You can mark the face by hand or try another photo.'
const MSG_READ_ERROR = 'Couldn’t read that photo. Try another JPEG, PNG, or WebP portrait.'

export type ReferenceStatus = 'idle' | 'reading' | 'ready' | 'manual' | 'unmatched' | 'error'

export interface StoredRef {
  dataUrl: string
  w: number
  h: number
  summary: PhotoSummary | null
  savedAt: number
}

export interface ReferenceState {
  active: boolean
  status: ReferenceStatus
  source: ReadSource | null
  photoUrl: string | null
  size: { w: number; h: number } | null
  faces: Found[]
  faceIndex: number
  manualTaps: [number, number][]
  summary: PhotoSummary | null
  message: string | null
  showing: 'app' | 'photo'
  savedId: string | null
  hasPixels: boolean

  openFile: (file: File) => Promise<void>
  pickFace: (index: number) => Promise<void>
  startManual: () => void
  addManualTap: (x: number, y: number) => Promise<void>
  undoManualTap: () => void
  cancelManual: () => void
  setShowing: (v: 'app' | 'photo') => void
  swapShowing: () => void
  rememberForSaved: (id: string) => void
  openSaved: (id: string) => void
  forgetSaved: (id: string) => void
  clear: () => void
}

type ReferenceData = Pick<
  ReferenceState,
  'active' | 'status' | 'source' | 'photoUrl' | 'size' | 'faces' | 'faceIndex' | 'manualTaps' | 'summary' | 'message' | 'showing' | 'savedId' | 'hasPixels'
>

const EMPTY: ReferenceData = {
  active: false,
  status: 'idle',
  source: null,
  photoUrl: null,
  size: null,
  faces: [],
  faceIndex: 0,
  manualTaps: [],
  summary: null,
  message: null,
  showing: 'app',
  savedId: null,
  hasPixels: false,
}

/** Monotonic job counter so an older async read never overwrites a newer photo or a `clear()`. */
let jobId = 0
/** Full decoded analysis pixels kept in memory only for face switching and 4-tap fallback. */
let cachedPixels: ImageData | null = null
/** Small (<= 480 px) JPEG data URL kept alongside the sharper preview for `localStorage` saves. */
let cachedStorageUrl: string | null = null
/** State to restore if the user cancels manual tapping after entering it from another state. */
let beforeManual: { status: ReferenceStatus; source: ReadSource | null; summary: PhotoSummary | null; message: string | null } | null = null
/** Tracks the exact scenes before and after loading from a photo so Undo hides and Redo restores it. */
let undoLink: { previousScene: SetScene; loadedScene: SetScene } | null = null
/** Prevents our `useApp` subscriber from reacting while we ourselves call `useApp.getState().load()`. */
let loadingFromPhoto = false
/** Registered file-input trigger from `TopBar` so "New photo" reuses the persistent `<input type="file">`. */
let photoPicker: (() => void) | null = null

export function registerPhotoPicker(fn: (() => void) | null): void {
  photoPicker = fn
}

export function pickNewPhoto(): void {
  photoPicker?.()
}

function isSummary(v: unknown): v is PhotoSummary {
  if (!v || typeof v !== 'object') return false
  const s = v as Partial<PhotoSummary>
  return (
    typeof s.headline === 'string' &&
    Array.isArray(s.read) &&
    Array.isArray(s.choices) &&
    Array.isArray(s.warnings)
  )
}

function isStoredRef(v: unknown): v is StoredRef {
  if (!v || typeof v !== 'object') return false
  const r = v as Partial<StoredRef>
  return (
    typeof r.dataUrl === 'string' &&
    typeof r.w === 'number' && Number.isFinite(r.w) && r.w > 0 &&
    typeof r.h === 'number' && Number.isFinite(r.h) && r.h > 0 &&
    typeof r.savedAt === 'number' && Number.isFinite(r.savedAt) &&
    (r.summary === null || isSummary(r.summary))
  )
}

function readStored(): Record<string, StoredRef> {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') return {}
    const raw = localStorage.getItem(REF_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, StoredRef> = {}
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (isStoredRef(entry)) out[id] = entry
    }
    return out
  } catch {
    return {}
  }
}

function writeStored(entries: Record<string, StoredRef>): void {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.setItem !== 'function') return
    const ordered = Object.entries(entries).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, MAX_STORED_REFS)
    if (ordered.length === 0 && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(REF_STORAGE_KEY)
      return
    }
    // If localStorage is tight on a phone, drop oldest thumbnails until it fits
    for (let keep = ordered.length; keep >= 0; keep--) {
      try {
        if (keep === 0) {
          if (typeof localStorage.removeItem === 'function') localStorage.removeItem(REF_STORAGE_KEY)
          else localStorage.setItem(REF_STORAGE_KEY, '{}')
          return
        }
        localStorage.setItem(REF_STORAGE_KEY, JSON.stringify(Object.fromEntries(ordered.slice(0, keep))))
        return
      } catch {
        // Quota exceeded: retry with one fewer entry
      }
    }
  } catch {
    // Private browsing or blocked storage: keep working in memory only
  }
}

function scaledDimensions(w: number, h: number, maxDim: number): { w: number; h: number } {
  const longest = Math.max(w, h)
  if (longest <= maxDim) return { w, h }
  const scale = maxDim / longest
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

function encodeJpeg(source: CanvasImageSource, srcW: number, srcH: number, maxDim: number, quality: number): string | null {
  if (typeof document === 'undefined') return null
  const { w, h } = scaledDimensions(srcW, srcH, maxDim)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(source, 0, 0, w, h)
  try {
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    return null
  }
}

function loadHtmlImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    const clean = () => URL.revokeObjectURL(url)
    img.onload = () => {
      clean()
      resolve(img)
    }
    img.onerror = () => {
      clean()
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

async function decodePhoto(file: File): Promise<{
  bitmap: ImageBitmap
  w: number
  h: number
  previewUrl: string | null
  storageUrl: string | null
}> {
  let rawBitmap: ImageBitmap | null = null
  let fallbackImg: HTMLImageElement | null = null
  let rawW = 0
  let rawH = 0

  if (typeof createImageBitmap === 'function') {
    try {
      rawBitmap = await createImageBitmap(file)
      rawW = rawBitmap.width
      rawH = rawBitmap.height
    } catch {
      rawBitmap = null
    }
  }

  if (!rawBitmap) {
    fallbackImg = await loadHtmlImage(file)
    rawW = fallbackImg.naturalWidth || fallbackImg.width
    rawH = fallbackImg.naturalHeight || fallbackImg.height
  }

  if (rawW <= 0 || rawH <= 0) {
    rawBitmap?.close()
    throw new Error('Empty image')
  }

  const source: CanvasImageSource = rawBitmap ?? fallbackImg!
  const previewUrl = encodeJpeg(source, rawW, rawH, PREVIEW_MAX_DIM, PREVIEW_QUALITY)
  const storageUrl = encodeJpeg(source, rawW, rawH, STORAGE_MAX_DIM, STORAGE_QUALITY) ?? previewUrl

  const analysis = scaledDimensions(rawW, rawH, ANALYSIS_MAX_DIM)
  let bitmap: ImageBitmap
  if (rawBitmap && analysis.w === rawW && analysis.h === rawH) {
    bitmap = rawBitmap
  } else {
    if (typeof createImageBitmap !== 'function') {
      rawBitmap?.close()
      throw new Error('Image decoding is not supported in this browser')
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(analysis.w, analysis.h)
      const ctx = c.getContext('2d')
      if (!ctx) {
        rawBitmap?.close()
        throw new Error('Could not prepare photo canvas')
      }
      ctx.drawImage(source, 0, 0, analysis.w, analysis.h)
      bitmap = await createImageBitmap(c)
    } else if (typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      c.width = analysis.w
      c.height = analysis.h
      const ctx = c.getContext('2d')
      if (!ctx) {
        rawBitmap?.close()
        throw new Error('Could not prepare photo canvas')
      }
      ctx.drawImage(source, 0, 0, analysis.w, analysis.h)
      bitmap = await createImageBitmap(c)
    } else {
      bitmap = rawBitmap!
    }
    if (rawBitmap && bitmap !== rawBitmap) rawBitmap.close()
  }

  return { bitmap, w: bitmap.width, h: bitmap.height, previewUrl, storageUrl }
}

/** Loads a photo-derived scene into `useApp` while preserving Undo back to the prior set. */
function loadPhotoScene(scene: SetScene): void {
  const prev = useApp.getState().scene
  loadingFromPhoto = true
  try {
    useApp.getState().load(scene)
  } finally {
    loadingFromPhoto = false
  }
  const loaded = useApp.getState().scene
  // Keep the earliest pre-photo scene when switching faces on the same photo so Undo steps all the way back cleanly
  if (!undoLink) undoLink = { previousScene: prev, loadedScene: loaded }
}

function applyBuilt(
  result: BuiltPhoto,
  faces: Found[],
  faceIndex: number,
  set: (partial: Partial<ReferenceData>) => void,
): void {
  if (result.kind === 'ready') {
    loadPhotoScene(result.scene)
    beforeManual = null
    set({
      active: true,
      status: 'ready',
      source: result.source,
      faces,
      faceIndex,
      manualTaps: [],
      summary: result.summary,
      message: null,
      showing: 'app',
      savedId: null,
      hasPixels: cachedPixels !== null,
    })
  } else if (result.kind === 'too-turned') {
    beforeManual = null
    set({
      active: true,
      status: 'unmatched',
      source: null,
      faces,
      faceIndex,
      manualTaps: [],
      summary: null,
      message: MSG_TOO_TURNED,
      showing: 'photo',
      savedId: null,
      hasPixels: cachedPixels !== null,
    })
  } else {
    beforeManual = null
    set({
      active: true,
      status: 'unmatched',
      source: null,
      faces,
      faceIndex,
      manualTaps: [],
      summary: null,
      message: MSG_NO_MATCH,
      showing: 'photo',
      savedId: null,
      hasPixels: cachedPixels !== null,
    })
  }
}

export const useReference = create<ReferenceState>()((set, get) => ({
  ...EMPTY,

  openFile: async (file) => {
    const myJob = ++jobId
    cachedPixels = null
    cachedStorageUrl = null
    beforeManual = null
    undoLink = null

    if (useApp.getState().mode !== 'studio') useApp.getState().setMode('studio')
    set({
      ...EMPTY,
      active: true,
      status: 'reading',
      showing: 'photo',
    })

    let bitmap: ImageBitmap | null = null
    try {
      const decoded = await decodePhoto(file)
      if (myJob !== jobId) {
        decoded.bitmap.close()
        return
      }
      bitmap = decoded.bitmap
      cachedStorageUrl = decoded.storageUrl
      set({
        photoUrl: decoded.previewUrl,
        size: { w: decoded.w, h: decoded.h },
      })

      const { runInspectPhoto } = await import('./runPhoto.ts')
      if (myJob !== jobId) return

      const inspected = await runInspectPhoto(bitmap, useApp.getState().kit)
      if (myJob !== jobId) return

      cachedPixels = inspected.pixels
      if (!inspected.result) {
        set({
          active: true,
          status: 'manual',
          source: null,
          faces: inspected.faces,
          faceIndex: 0,
          manualTaps: [],
          summary: null,
          message: null,
          showing: 'photo',
          savedId: null,
          hasPixels: true,
        })
        return
      }

      applyBuilt(inspected.result, inspected.faces, 0, set)
    } catch {
      if (myJob !== jobId) return
      set({
        active: true,
        status: 'error',
        source: null,
        faces: [],
        faceIndex: 0,
        manualTaps: [],
        summary: null,
        message: MSG_READ_ERROR,
        showing: 'photo',
        hasPixels: cachedPixels !== null,
      })
    } finally {
      bitmap?.close()
    }
  },

  pickFace: async (index) => {
    const state = get()
    if (!cachedPixels || index < 0 || index >= state.faces.length) return
    if (index === state.faceIndex && state.status === 'ready') return

    const myJob = ++jobId
    const face = state.faces[index]
    set({ status: 'reading', source: null, faceIndex: index, manualTaps: [], message: null })

    try {
      const { runReadFace } = await import('./runPhoto.ts')
      if (myJob !== jobId || !cachedPixels) return

      const res = await runReadFace(cachedPixels, face, useApp.getState().kit)
      if (myJob !== jobId) return

      applyBuilt(res, state.faces, index, set)
    } catch {
      if (myJob !== jobId) return
      set({ status: 'error', source: null, message: MSG_READ_ERROR })
    }
  },

  startManual: () => {
    const state = get()
    if (!cachedPixels || !state.size) return
    beforeManual =
      state.status === 'ready' || state.status === 'unmatched'
        ? { status: state.status, source: state.source, summary: state.summary, message: state.message }
        : null
    set({ status: 'manual', manualTaps: [], message: null, showing: 'photo' })
  },

  addManualTap: async (x, y) => {
    const state = get()
    if (state.status !== 'manual' || !state.size) return
    const cx = Math.max(0, Math.min(state.size.w, x))
    const cy = Math.max(0, Math.min(state.size.h, y))
    const nextTaps: [number, number][] = [...state.manualTaps, [cx, cy]]

    if (nextTaps.length < 4) {
      set({ manualTaps: nextTaps, message: null })
      return
    }
    if (!cachedPixels) return

    const myJob = ++jobId
    set({ manualTaps: nextTaps, status: 'reading', message: null })

    try {
      const { runManualTaps } = await import('./runPhoto.ts')
      if (myJob !== jobId || !cachedPixels) return

      const res = await runManualTaps(
        cachedPixels,
        {
          leftEye: nextTaps[0],
          rightEye: nextTaps[1],
          noseTip: nextTaps[2],
          chin: nextTaps[3],
        },
        useApp.getState().kit,
      )
      if (myJob !== jobId) return

      if (!res) {
        set({
          status: 'manual',
          manualTaps: [],
          message: MSG_BAD_TAPS,
          showing: 'photo',
        })
        return
      }

      applyBuilt(res, res.face ? [res.face] : [], 0, set)
    } catch {
      if (myJob !== jobId) return
      set({ status: 'error', source: null, manualTaps: [], message: MSG_READ_ERROR })
    }
  },

  undoManualTap: () => {
    const state = get()
    if (state.status !== 'manual' || state.manualTaps.length === 0) return
    set({ manualTaps: state.manualTaps.slice(0, -1), message: null })
  },

  cancelManual: () => {
    const state = get()
    if (state.status !== 'manual') return
    if (beforeManual) {
      const prev = beforeManual
      beforeManual = null
      set({
        status: prev.status,
        source: prev.source,
        summary: prev.summary,
        message: prev.message,
        manualTaps: [],
        showing: prev.status === 'ready' ? 'app' : 'photo',
      })
      return
    }
    set({
      status: 'unmatched',
      source: null,
      manualTaps: [],
      summary: null,
      message: MSG_MANUAL_CANCELLED,
      showing: 'photo',
    })
  },

  setShowing: (showing) => set({ showing }),
  swapShowing: () => set((s) => ({ showing: s.showing === 'app' ? 'photo' : 'app' })),

  rememberForSaved: (id) => {
    const state = get()
    const dataUrl = cachedStorageUrl ?? state.photoUrl
    if (!state.active || !dataUrl || !state.size) return
    const stored = readStored()
    const latestAt = Object.values(stored).reduce((m, e) => Math.max(m, e.savedAt), 0)
    stored[id] = {
      dataUrl,
      w: state.size.w,
      h: state.size.h,
      summary: state.summary,
      savedAt: Math.max(Date.now(), latestAt + 1),
    }
    writeStored(stored)
    set({ savedId: id })
  },

  openSaved: (id) => {
    const entry = readStored()[id]
    if (!entry) {
      get().clear()
      return
    }
    jobId++
    cachedPixels = null
    cachedStorageUrl = entry.dataUrl
    beforeManual = null
    const app = useApp.getState()
    const prev = app.past[app.past.length - 1]
    undoLink = prev ? { previousScene: prev, loadedScene: app.scene } : null
    set({
      active: true,
      status: 'ready',
      source: null,
      photoUrl: entry.dataUrl,
      size: { w: entry.w, h: entry.h },
      faces: [],
      faceIndex: 0,
      manualTaps: [],
      summary: entry.summary,
      message: null,
      showing: 'app',
      savedId: id,
      hasPixels: false,
    })
  },

  forgetSaved: (id) => {
    const stored = readStored()
    if (id in stored) {
      delete stored[id]
      writeStored(stored)
    }
    if (get().savedId === id) set({ savedId: null })
  },

  clear: () => {
    jobId++
    cachedPixels = null
    cachedStorageUrl = null
    beforeManual = null
    undoLink = null
    set({ ...EMPTY })
  },
}))

/**
 * Syncs reference visibility with `useApp` Undo/Redo:
 * - Pressing Undo back to the set before the photo was loaded stashes the reference (`active: false`).
 * - Pressing Redo back to the photo-derived set restores it (`active: true`).
 * - Normal `edit()` calls while active leave the reference open so the photographer can adjust lights.
 */
useApp.subscribe((s, old) => {
  if (loadingFromPhoto || s.scene === old.scene || !undoLink) return
  const ref = useReference.getState()
  if (s.scene === undoLink.previousScene && ref.active) {
    useReference.setState({ active: false })
  } else if (s.scene === undoLink.loadedScene && !ref.active) {
    useReference.setState({ active: true })
  } else if (!ref.active && s.future.length === 0) {
    // User undid past the photo setup and branched off with a new edit: drop the stashed reference
    undoLink = null
    cachedPixels = null
    cachedStorageUrl = null
    beforeManual = null
    useReference.setState({ ...EMPTY })
  }
})
