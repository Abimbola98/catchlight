# Catchlight Specialist Agents

Catchlight is developed with six domain-specialist agents that work across both **Antigravity** (`.agents/skills/<name>/SKILL.md`) and **Claude Code** (`.claude/agents/<name>.md`). Read `CLAUDE.md` alongside this file for repo-wide workflow, privacy, sync, and testing rules.

## Roster and Ownership

| Agent | Owns | Primary Files / Pipelines |
| --- | --- | --- |
| `light-science` | Photometry, radiometry, modifier falloff/grids, colorimetry, sky/atmosphere, tone mapping, meter ↔ shader parity | `src/engine/photometry.ts`, `gear.ts`, `emitter.ts`, `meter.ts`, `boards.ts`, `atmosphere.ts`, `outdoors.ts`, `color.ts`, `sun.ts`, `src/studio/field.ts`, lighting/exposure math in `src/render/shaders.ts` |
| `blender-people` | Headless Blender (`bpy`) human models, poses, hair/clothing, eye/cornea geometry, binary/glTF export, meter shadow proxy fit | `scripts/blender/people/*`, `scripts/blender/common.py`, `scripts/build-figure.ts`, `src/render/figure.bin`, `figure.ts`, `realFigure.ts`, `src/engine/body.ts`, `src/engine/body.test.ts` |
| `blender-landscape` | Headless Blender (`bpy`) terrain, foliage/trees, architectural & studio sets for **both** Location 3D (Three.js) and Photo preview (WebGL2 BVH) | `scripts/blender/landscape/*`, `scripts/blender/common.py`, `src/location/city.ts`, `plain.ts`, `country.ts`, `ground.ts`, outdoor/environment wiring in `src/render/assemble.ts` |
| `camera-optics` | Realistic aperture depth of field, stratified/polygonal bokeh, DoF-safe denoising, focus controls & overlays, sensor format & lens optics | `photoView`/`View` in `src/render/assemble.ts`, camera & `FILTER` DoF logic in `src/render/shaders.ts`, `CameraRig` in `src/engine/scene.ts`, `src/studio/Camera.tsx`, `PhotoView.tsx`, `PlanView.tsx`, `SideView.tsx`, lens view in `src/location/city.ts` |
| `subjects-materials` | Physically based BRDFs (skin SSS, glass/eyewear, metals, fabrics, textured backdrops/floors) and varied portrait/product subjects & props | `M`, `surface()`, `shade()` in `src/render/shaders.ts`, material tables in `src/render/assemble.ts`, `src/render/gearMesh.ts`, subject/prop schema & UI in `src/engine/scene.ts`, `src/state.ts`, `src/studio/Inspector.tsx` |
| `webgl-renderer` | Core WebGL2 path-tracer architecture, BVH/TLAS+BLAS instancing, GPU texture/FBO budgets, progressive scheduling, Safari/mobile reliability | `src/render/pathtracer.ts`, `src/render/bvh.ts`, `src/render/inShot.ts`, `src/studio/tracer.ts`, core GLSL structure & `src/render/*.test.ts` |

## Cross-Agent Contracts

Whenever a task crosses two domains, coordinate through these six contracts rather than making unilateral breaking changes:

1. **Engine & Shader Gatekeeping (`webgl-renderer`):** `webgl-renderer` is the architectural gatekeeper for `src/render/shaders.ts`, `pathtracer.ts`, and `bvh.ts`. Before adding new textures, uniforms, G-buffer channels, bounce loops, or mesh/instance formats, align on memory and frame-time budgets with `webgl-renderer`.
2. **Meter ↔ Shader Parity (`light-science` ↔ `subjects-materials` ↔ `webgl-renderer`):** Every incident reading comes from `src/engine/meter.ts`, and both `meter.ts` and `shaders.ts` consume `src/engine/emitter.ts` and `Ambient` (`outdoors.ts`). Change them together. BRDFs must conserve energy so an 18% grey card metered normally renders at linear `0.18`.
3. **Human Mesh ↔ Proxy Sync (`blender-people` ↔ `light-science`):** Any change to the exported human silhouette (`figure.bin` or replacement person assets) must re-fit `src/engine/body.ts` and pass `src/engine/body.test.ts` (full-body agreement > 96%, head agreement > 94%, face spots within 17 mm of skin).
4. **Optics ↔ Denoiser & FBO Budget (`camera-optics` ↔ `webgl-renderer`):** Older Apple GPUs and the iOS Simulator cap MRT output at **256 bits/pixel** (`LAYERS` in `pathtracer.ts`: `RGBA32F + RGBA16F + RGBA16F`). DoF sampling and `FILTER` improvements must fit inside that budget and never break Safari WebGL2.
5. **Outdoor Shade Honesty (`blender-landscape` ↔ `light-science`):** Shade calculations use OpenStreetMap (`buildings.ts`, `trees.ts`) and Mapterhorn (`land.ts`) only — never derive measurements from Google 3D Tiles. Estimated tree heights/transmissions must cite their source in `trees.ts` and be labeled as estimates in `counted.ts`.
6. **Saved-Set & Sync Compatibility (all agents):** Any change to `SetScene`, `Subject`, `CameraRig`, `LightItem`, or `PanelItem` in `src/engine/scene.ts` must keep old saved sets opening cleanly via `reopen` and `isScene` in `src/state.ts`, with coverage in `src/state.test.ts`.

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
- **Verification before PR:** work on a branch from `main`, run `npm test` and `npm run build`, inspect Set and Location in a browser (including 390 px phone width), and open a PR without merging unless asked.
- **The Checker, before every PR:** the owner wants every finished job checked, whichever tool did it. `CLAUDE.md` has the rule, under "Working here". In Antigravity, start a subagent with a git worktree of its own. Give it the commit, what the owner asked for, what changed and what should look different, and the full path of `.claude/agents/checker.md` in your own folder, to follow word for word. That one guide serves every tool, so it has no copy in `.agents/skills/`. It runs `npm run check`, which opens browsers out of sight and writes in `~/Library/Caches`. If the sandbox stops that, ask the owner to approve running it outside. It needs the owner's Mac: a job done anywhere else says in its PR that it wasn't checked.
- **Keep paired specs in sync:** when updating an agent's scope or rules, update both `.agents/skills/<name>/SKILL.md` and `.claude/agents/<name>.md`.
