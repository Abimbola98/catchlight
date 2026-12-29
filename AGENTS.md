# Catchlight Specialist Agents

Catchlight is developed with nine domain-specialist agents that work across both **Antigravity** (`.agents/skills/<name>/SKILL.md`) and **Claude Code** (`.claude/agents/<name>.md`). Antigravity loads only this file by itself, so read `CLAUDE.md` as well before you start: it has the repo-wide workflow, privacy, sync, and testing rules.

## Roster and Ownership

| Agent | Owns | Primary Files / Pipelines |
| --- | --- | --- |
| `light-science` | Photometry, radiometry, modifier falloff/grids, colorimetry, sky/atmosphere, tone mapping, meter ↔ shader parity | `src/engine/photometry.ts`, `gear.ts`, `emitter.ts`, `meter.ts`, `boards.ts`, `atmosphere.ts`, `outdoors.ts`, `color.ts`, `sun.ts`, `src/studio/field.ts`, `src/location/placeLight.ts`, `photoLook.ts`, lighting/exposure math in `src/render/shaders.ts` |
| `blender-people` | Headless Blender (`bpy`) human models, poses, hair/clothing, eye/cornea geometry, binary/glTF export, meter shadow proxy fit | `scripts/blender/people/*`, `scripts/blender/common.py`, `scripts/build-figure.ts`, `src/render/figure.bin`, `figure.ts`, `realFigure.ts`, `src/engine/body.ts`, `src/engine/body.test.ts` |
| `blender-landscape` | Headless Blender (`bpy`) terrain, foliage/trees, architectural & studio sets for **both** Location 3D (Three.js) and Photo preview (WebGL2 BVH) | `scripts/blender/landscape/*`, `scripts/blender/common.py`, `src/location/city.ts`, `lens.ts`, `plates.ts`, `plain.ts`, `country.ts`, `ground.ts`, outdoor/environment wiring in `src/render/assemble.ts` |
| `camera-optics` | Realistic aperture depth of field, stratified/polygonal bokeh, DoF-safe denoising, focus controls & overlays, sensor format & lens optics | `photoView`/`View` in `src/render/assemble.ts`, camera & `FILTER` DoF logic in `src/render/shaders.ts`, `CameraRig` in `src/engine/scene.ts`, `src/studio/Camera.tsx`, `PhotoView.tsx`, `PlanView.tsx`, `SideView.tsx`, `src/render/seen.ts`, `src/location/placeView.ts`, lens view in `src/location/city.ts` |
| `subjects-materials` | Physically based BRDFs (skin SSS, glass/eyewear, metals, fabrics, textured backdrops/floors) and varied portrait/product subjects & props | `M`, `surface()`, `shade()` in `src/render/shaders.ts`, material tables in `src/render/assemble.ts`, `src/render/gearMesh.ts`, subject/prop schema & UI in `src/engine/scene.ts`, `src/state.ts`, `src/studio/Inspector.tsx` |
| `webgl-renderer` | Core WebGL2 path-tracer architecture, BVH/TLAS+BLAS instancing, GPU texture/FBO budgets, progressive scheduling, Safari/mobile reliability | `src/render/pathtracer.ts`, `src/render/bvh.ts`, `src/render/inShot.ts`, `src/studio/tracer.ts`, core GLSL structure & `src/render/*.test.ts` |
| `geolocation` | The map, pin and place search, the day strip, sun and shade times at the pin, the forecast, and Google's 3D city, which is only looked at | `src/location/Location.tsx`, `MapView.tsx`, `DayStrip.tsx`, `PlacePanel.tsx`, `CityView.tsx`, `GoogleKey.tsx`, `google.ts`, `spot.ts`, `buildings.ts`, `land.ts`, `trees.ts`, `shade.ts`, `counted.ts`, `stance.ts`, `evenSun.ts`, `scripts/stand-in-city.ts` |
| `real-photos` | How close the app comes to the owner's own camera: both pictures in stops, at the same places | docs/real-photos/ and a script that reads raw files, neither made yet. The photos stay in `~/Pictures/Catchlight/` |
| `screens-and-shot-card` | Layout and wording of every screen, where a new control goes, the shot card, the mark in the top bar | `src/App.tsx`, `src/styles.css`, `src/ui/*`, `src/card/*`, `src/studio/Gear.tsx`, `SetView.tsx`, `reading.ts`, `silhouette.ts`, `README.md` |

## Starting a Specialist

The specialists build the features, so start the ones whose parts a job touches. The chat that the owner is in agrees the plan with them, shares out the work, and puts the pieces together.

- **In Claude Code,** start the agent with the specialist's name.
- **In Antigravity,** the specialists are skills, so start a subagent for each one, of the built-in type `self`. Tell it to read `.agents/skills/<name>/SKILL.md` first and follow it.
- **In both,** give each one its part of the job, the folder to work in, the files it may change, and what done looks like. No two change the same file at once. They leave the draft PR, the pushing and the notes to the chat that started them.

## Cross-Agent Contracts

Whenever a task crosses two domains, coordinate through these eight contracts rather than making unilateral breaking changes:

1. **Engine & Shader Gatekeeping (`webgl-renderer`):** `webgl-renderer` is the architectural gatekeeper for `src/render/shaders.ts`, `pathtracer.ts`, and `bvh.ts`. Before adding new textures, uniforms, G-buffer channels, bounce loops, or mesh/instance formats, align on memory and frame-time budgets with `webgl-renderer`.
2. **Meter ↔ Shader Parity (`light-science` ↔ `subjects-materials` ↔ `webgl-renderer`):** Every incident reading comes from `src/engine/meter.ts`, and both `meter.ts` and `shaders.ts` consume `src/engine/emitter.ts` and `Ambient` (`outdoors.ts`). Change them together. BRDFs must conserve energy so an 18% grey card metered normally renders at linear `0.18`.
3. **Human Mesh ↔ Proxy Sync (`blender-people` ↔ `light-science`):** Any change to the exported human silhouette (`figure.bin` or replacement person assets) must re-fit `src/engine/body.ts` and pass `src/engine/body.test.ts` (full-body agreement > 96%, head agreement > 94%, face spots within 17 mm of skin).
4. **Optics ↔ Denoiser & FBO Budget (`camera-optics` ↔ `webgl-renderer`):** Older Apple GPUs and the iOS Simulator cap MRT output at **256 bits/pixel** (`LAYERS` in `pathtracer.ts`: `RGBA32F + RGBA16F + RGBA16F`). DoF sampling and `FILTER` improvements must fit inside that budget and never break Safari WebGL2.
5. **Outdoor Shade Honesty (`geolocation` ↔ `blender-landscape` ↔ `light-science`):** `geolocation` has the files that work out shade. Shade calculations use OpenStreetMap (`buildings.ts`, `trees.ts`) and Mapterhorn (`land.ts`) only — never derive measurements from Google 3D Tiles. Estimated tree heights/transmissions must cite their source in `trees.ts` and be labeled as estimates in `counted.ts`.
6. **Saved-Set & Sync Compatibility (all agents):** Any change to `SetScene`, `Subject`, `CameraRig`, `LightItem`, or `PanelItem` in `src/engine/scene.ts` must keep old saved sets opening cleanly via `reopen` and `isScene` in `src/state.ts`, with coverage in `src/state.test.ts`.
7. **Where a New Control Goes (whoever adds it ↔ `screens-and-shot-card`):** Agree its place and its words with `screens-and-shot-card` before building it. It goes beside what it changes, and has to fit at 390 px.
8. **A Difference from a Real Photo (`real-photos` ↔ `light-science` / `camera-optics`):** `real-photos` hands over the set, the spots and the stops at each: to `light-science` for light, to `camera-optics` for focus and corners. They decide what changes, and never bend a number to fit one photo.

## Coordinate Systems & Headless Blender

All distances are in **metres**.

- **Catchlight Set:** `+X` camera right, `+Y` up, `+Z` toward camera. Yaw `0°` faces the camera (`+Z`) and turns positive toward camera right (`+X`).
- **Catchlight Location 3D:** `+X` west, `+Y` up, `+Z` north, origin on the ground at the pin.
- **Blender:** `+X` right, `+Y` depth/back, `+Z` up (a character facing Front View faces `-Y`).
  - **Blender → Catchlight Set:** `(x, y, z) -> (x, z, -y)` (standard right-handed glTF `+Y Up` transform; preserves triangle winding and faces `-Y` toward `+Z`).
  - **Blender → Catchlight Location 3D:** apply the same `+Y Up` transform, then rotate around `Y` by `180°` if orienting from south-facing to north-facing (`+Z` north, `+X` west).

Run headless Blender scripts reproducibly with:

```bash
blender --background --factory-startup --python-exit-code 1 --python scripts/blender/<path>.py -- <args>
```

Shared headless utilities (scene reset, transform application, triangulation, triangle-budget checks, coordinate conversion, glTF/GLB export) live in `scripts/blender/common.py`.

## Non-Negotiable Guardrails

- **TypeScript config:** `strict`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions` (`tsconfig.json`). Use explicit `.ts`/`.tsx` extensions in imports.
- **Safari GLSL rules (`src/render/shaders.test.ts`):** never call `pow(x, 2)` (multiply instead), never call `pow(1.0 - x, ...)` (use `fifth()` or clamp base >= 0), and never swap `smoothstep(a, b, x)` edges.
- **Photographer-first copy:** write UI labels in plain photography terms ("they", "Person 1", "Person 2") — avoid CG/rendering jargon.
- **Lazy loading:** keep heavy 3D/map views behind dynamic `import()` inside a `Boundary`, and never add external origins without updating `vercel.json` CSP and `README.md`.
- **Working side by side:** Claude and Antigravity may both be at work. See what is under way before you start, open a draft PR that names your files, and after each step push and update it, so that either can carry on from it. The owner has agreed to this on every job, so don't ask each time. `CLAUDE.md` has the full rules, under "Working here".
- **Verification before a PR leaves draft:** work on a branch from `main`, run `npm test` and `npm run build`, inspect Set and Location in a browser (including 390 px phone width), and mark the PR ready without merging unless asked.
- **The Checker, before a PR leaves draft:** the owner wants every finished job checked, whichever tool did it. `CLAUDE.md` has the rule, under "Working here". In Antigravity, start a subagent with a git worktree of its own. Give it the commit, what the owner asked for, what changed and what should look different, and the full path of `.claude/agents/checker.md` in your own folder, to follow word for word. That one guide serves every tool, so it has no copy in `.agents/skills/`. It runs `npm run check`, which opens browsers out of sight and writes in `~/Library/Caches`. If the sandbox stops that, ask the owner to approve running it outside. It needs the owner's Mac: a job done anywhere else says in its PR that it wasn't checked.
- **Keep paired specs in sync:** when updating an agent's scope or rules, update both `.agents/skills/<name>/SKILL.md` and `.claude/agents/<name>.md`.
