# Set-ups from photos, first step: the reader and its test

> **For whoever builds this, in Claude or Antigravity:** start the specialist named in each task, as `AGENTS.md` says, and tick each step here when it is done. In Claude, superpowers:executing-plans suits it.

**Goal:** find out whether the app can read the light on a face in a photo, on the device, before any screen is built.

**Architecture:** A face finder marks points on the face. The brightness at those points, in stops, is matched against the app's own head, lit ahead of time from about 1,600 places. Then 200 drawn photos, with lights in known places, say whether it works.

**Tech stack:** TypeScript, `@mediapipe/tasks-vision` 1.5.0 (Apache 2.0), the app's own tracer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-setups-from-photos-design.md`. Read it first.

## Global constraints

- No screen changes in this step. The catchlights, the backdrop, light from behind and the library's tags come later too, unless the test shows that the reader needs them.
- The photo stays on the device. Nothing made from it is sent anywhere. No photo of anyone goes into the project, a test or the draft pull request.
- The face finder's files come from Catchlight's own address, and load behind `import()`.
- Side, height and depth of shadow are the meter's own: `fromNose` and `rise` in degrees, `ratio` in stops. Positive is camera right.
- Ask the owner before downloading, unless the draft says they have agreed: the package from npm (69 MB unpacked), and `face_landmarker.task` from storage.googleapis.com (3.6 MB).
- A quick run of the test takes about a minute.

## Review focus

Ways to be confidently wrong. Each has its test in the task named.

1. Dark skin with shine on it: the shine is taken for the direction of the light (task 1).
2. Shadows crushed to black, or contrast added, in editing (tasks 1 and 3).
3. A head in profile: it should say that it can't tell (task 3).
4. Light from behind only: there is no main light to name (task 3).
5. Several faces, or none (task 1).

## Task 1: Finding and measuring the face (`webgl-renderer`)

**Files:** create `src/match/face.ts`, `src/match/measure.ts`, `src/match/measure.test.ts`, `src/match/spots.json`, `src/match/face_landmarker.task`, `scripts/match/spots.ts`. Add the package.

**Produces:**

```ts
export interface Found { points: Float32Array; yaw: number; pitch: number; box: [x: number, y: number, w: number, h: number] } // 478 points of 3, in picture pixels
export interface Spot { point: number; at: Vec3; n: Vec3 } // which of the finder's points, and where it is on the app's head, in head space
export interface Falls { stops: Float32Array; use: Uint8Array } // stops below the brightest spot; use is 0 leave out, 1 measured, 2 black, so at least this far down
export function findFaces(picture: ImageBitmap): Promise<Found[]> // the largest first
export function measure(pixels: ImageData, face: Found): Falls
```

- [ ] Write `scripts/match/spots.ts`: run the finder on the app's own drawn head, cast a ray through each point with `rayHit`, and keep about 150 on bare skin in `spots.json`.
- [ ] Write the failing tests for `measure`, on made-up pixels: halving the whole picture's brightness moves no spot by more than 0.05 stops. A white patch on each of the eight skin tones is left out. Pure black is marked 2. A spot turned more than 70° from the lens is left out.
- [ ] Write `measure`: sRGB to light, then the middle value of a small patch round each spot.
- [ ] Try `findFaces` on drawn photos, through `visit` in `scripts/check/browsers.ts`, in Chrome and in Safari's engine: one face for every skin tone, turned within 6° of the set. Two people give two, the larger first. An empty set gives none.
- [ ] Commit, push, bring the draft up to date.

## Task 2: Light on the app's own head (`light-science`, with `webgl-renderer`)

**Files:** create `src/match/headLight.ts`, `src/match/headLight.bin`, `src/match/headLight.test.ts`, `scripts/build-head-light.ts`. Add `"head-light"` to the scripts in `package.json`.

**Takes:** `Spot` and `spots.json` from task 1. **Produces:**

```ts
export interface Place { side: number; rise: number; size: number } // degrees; size is how wide the light looks from the face
export function lightOnHead(spots: Spot[], p: Place, head: PosedFigure): Float32Array // 0 to 1 at each spot
export interface HeadLight { places: Place[]; share: Uint8Array } // share[place * spots + spot]
export function loadHeadLight(): Promise<HeadLight>
```

- [ ] Write the failing tests: from straight ahead and level, the two cheeks agree within 3%. `side` 40 and -40 mirror each other within 5%. At `side` 90, `size` 5, the far cheek gets under 0.02. At `side` 0, `rise` 45, just under the nose gets under 0.1 at `size` 5, and over 0.2 at `size` 60.
- [ ] Write `lightOnHead`: shadow rays with `blockedBetween` (`src/render/bvh.ts`) across a disc of that size, times the cosine.
- [ ] Write the script. Places: `side` every 10° all the way round, `rise` from -30 to 70 by 10, `size` 5, 20, 45 and 80. That is hard, medium, soft and soft.
- [ ] Hold it to the photo: in 12 places, with the rim light off, the stops between the cheeks agree within 0.2 with `scripts/check/drawing`.
- [ ] Commit, push, bring the draft up to date.

## Task 3: The match (`light-science`)

**Files:** create `src/match/fit.ts`, `src/match/fit.test.ts`, `src/match/read.ts`.

**Takes:** `Falls` from task 1 and `HeadLight` from task 2. **Produces:**

```ts
export type Sure = 'sure' | 'fairly sure' | 'can’t tell'
export interface Match {
  lights: (Place & { share: number })[] // the main light first, three at most
  even: number // light from all round, against the main light
  contrast: number // what editing did to the photo's contrast; 1 is none
  depth: number // stops between the lit side and the shadow side, as the meter's ratio
  sure: { side: Sure; rise: Sure; size: Sure; depth: Sure }
}
export function match(falls: Falls, light: HeadLight): Match | null // null when there is no main light to name
export function readPhoto(picture: ImageBitmap): Promise<{ face: Found; match: Match | null } | null> // in read.ts; null when there is no face
```

- [ ] Write the failing tests, with falls made from the table: one light at `side` 45, `rise` 30, `size` 20 comes back within 10° and the same size. With even light 1, 2 and 3 stops under it, `depth` is within 0.3. It stays within 15° and 1 stop with contrast at 0.7 and 1.4, with 0.15 stops of noise and a third of the spots left out, and with the darkest fifth marked black. Even light alone, light from `side` 170 alone, and fewer than 40 usable spots each give `null`.
- [ ] Write `match`: least squares with no negative lights, over all places, at each contrast from 0.6 to 1.6. A black spot counts against a mix only when the mix makes it brighter. `sure` comes from how much worse the best place 20° away fits.
- [ ] Write `readPhoto`, which puts the three together. With the head turned past 35° either way, its `match` is `null`. Try it on one drawn photo in Chrome.
- [ ] Commit, push, bring the draft up to date.

## Task 4: The test with known lights (`real-photos`)

**Files:** create `scripts/match/known.ts`, `scripts/match/score.ts`, `scripts/match/score.test.ts`, `scripts/match/run.ts`. Add `"match"` to `package.json`, and `scripts/match/*.test.ts` to the tests in `vite.config.ts`.

**Produces:**

```ts
export type Truth = Place & { depth: number }
export function knownSets(seed: number, n: number): { scene: SetScene; contrast: number; truth: Truth }[]
export function score(rows: { truth: Truth; got: Match | null; tone: number }[]): { passed: boolean; all: number; byTone: number[]; side: number; rise: number; depth: number; size: number } // shares from 0 to 1
```

- [ ] Write the failing tests for `score`: a row counts only when side and rise are each within 15°, depth is within 1 stop, and hard, medium or soft is right. It passes at 0.8 or more overall with no tone under 0.7. A `null` counts as a miss.
- [ ] Write `knownSets`: the eight tones in turn, heads turned -35 to 35, the main light at -100 to 100 and -10 to 65, from the smallest modifier to the largest, shadows from black to half a stop, contrast 0.8 to 1.4. The truth is the meter's, from `readSet`, and its size is how wide the modifier looks from the face, to the nearest of the four.
- [ ] Write the run: `npm run match -- --known 40` for a quick try, `--known 200` for the real thing, 40 at a time, since the graphics chip can't do two at once. The report goes in `~/Library/Caches/catchlight-match`, with the ten worst side by side (`sideBySide` in `scripts/check/pictures.ts`).
- [ ] Run all 200 once the quick one passes. Write the marks in the draft, whatever they are.
- [ ] Commit, push, bring the draft up to date.

## Task 5: Real photos, by eye (`real-photos`, with `camera-optics`)

**Files:** create `src/match/set.ts`, `src/match/set.test.ts`. Change `scripts/match/run.ts`, and add a line for `src/match` under "Where things are" in `CLAUDE.md`.

**Produces:** `export function setFrom(m: Match, face: Found, picture: { w: number; h: number }, kit: Record<string, number>): SetScene`

- [ ] Write the failing tests: from the truth of each ready-made set-up in `RECIPES`, the new set gives the same pattern by the meter, with its depth within 0.3 stops. It never uses more lights than the kit holds.
- [ ] Write `setFrom`: `lightAround` with the modifier whose size at a normal distance is nearest, power set through the meter, and the camera placed so that the face is as large in the picture as in the photo.
- [ ] Add `npm run match -- --photos <folder>`: each photo beside the app's, with what was read. The folder is outside the project, and the results stay in the cache folder.
- [ ] Ask the owner for ten photos, and run them.
- [ ] Commit, push, bring the draft up to date.

## Then stop

Show the owner the marks, the ten worst, and their own ten side by side. If it passed, plan the screens next. If it didn't, show what went wrong and ask them. Either way the Checker sees it before the pull request leaves draft.
