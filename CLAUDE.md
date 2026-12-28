# Catchlight

A photographer's planner: lay out a lighting set or an outdoor shoot and see the picture before setting up. The owner has two Godox AD200 Pro IIs, so those are on set by default. README.md explains the app from their side.

Live at https://catchlight-studio.vercel.app, private to the owner. Vercel deploys `main`, and gives each pull request a test link.

## Working here

- One improvement per chat, on its own branch from `main`, finished with a pull request. Merging updates the live site, so merge only when the owner asks.
- A new worktree needs `npm ci` first.
- Before a pull request, `npm test` and `npm run build` must pass. Vercel runs both, and a failure leaves the live site as it was.
- Look at the result in a browser, on both Set and Location, and at phone width (390 px). A copy on this computer has a mark in the top bar that the live site does not. `VERCEL_ENV=production npm run dev` shows the bar as the live site has it, and `VERCEL_ENV=preview npm run dev` as a test link does.
- The site must stay private: never turn off Vercel Authentication, or make a share or bypass link, unless the owner asks. That sign-in is also all that guards their saved sets, at `/api/sync`.
- Write for a photographer in plain words. The subject is "they", and two of them are "Person 1" and "Person 2".

## Where things are

- `src/engine`: pure sums with no browser in them. Scene data, lights and modifiers (`gear.ts`), the meter, the shape of a person that shades the other (`body.ts`), exposure, sun and sky. `boards.ts` finds places for reflectors and flags, and works out what each one changes. `space.ts` knows what the picture takes in, and moves a reflector out of it.
- `src/render`: the picture. A path tracer in WebGL2 shaders, and the person (`figure.bin`, gzipped, made by `npm run figure`). `inShot.ts` tells which lights are in the picture and moves one out of it, going by the very shapes that the photo draws.
- `src/studio`: the Set side. Plan, side and 3D views, the gear list, camera dials.
- `src/location`: the outdoor side. Map, day strip, 3D place, Google's city. What hides the sun is in `buildings.ts`, `land.ts` and `trees.ts`, put together for the pin in `spot.ts`. `counted.ts` says in words what was counted.
- `src/card`: the shot card. `src/ui`: shared controls. `src/state.ts`: everything the app remembers.
- `src/sync`: the same sets, kit, custom lights and plan on every device. `entries.ts` merges, `client.ts` runs in the browser, `answer.ts` and `blob.ts` run in the website's one function, `api/sync.ts`. `scripts/sync-here.ts` stands in for it locally, in memory. `place.ts` tells the live site from a test link and a copy on this computer, for the mark in the top bar.
- `src/offline/sw.js`: keeps a finished build in the browser so it opens with no signal.

Units are metres. On set, x runs to the camera's right, y up, z towards the camera. Yaw 0 faces the camera and turns positive towards camera right. Power is in stops below full, so 0 is full and -2 is 1/4. In the 3D place, x runs west and z north.

## Rules that keep it honest

- Every reading comes from `src/engine/meter.ts`. The shaders do the same sums from the same `emitter.ts` data, so the photo and the numbers must agree. Change both together. The plan's light map (`src/studio/field.ts`) does them too. Outdoors the meter uses the shader's own sky and ground, through `Ambient` in `outdoors.ts`.
- Readings are light falling on a surface, as a meter gives it. A rim light's shine on the skin shows in the photo only, so compare the two with the rim light off.
- A light only moves when they press a button for it. Where it stands is their choice and sets its exposure, and it may be in the picture on purpose, so the app says so and leaves it there.
- `body.ts` is fitted to the person in the photo, and `body.test.ts` holds the two together. Fit it again if `figure.bin` changes.
- A figure for a real light needs a source, named in that light's `basis` in `gear.ts`. Without one, say there that it is estimated.
- Shade comes from OpenStreetMap buildings, trees and woods, and from Mapterhorn's land heights. Google's city is only looked at: its terms do not allow working things out from it.
- Buildings, hills and single trees load and fail one by one, and buildings answer first. A part that did not load is named as missing, never taken for "none here".
- Anything guessed about trees (height, crown, bare dates, how much sun gets through) names its source beside the number in `trees.ts`, and `counted.ts` calls it an estimate.
- Saved sets must keep opening. After changing the scene's shape, teach `reopen` and `isScene` in `src/state.ts` about the old one, and test it.
- Everything that syncs carries the date it last changed, and the later change wins. A deletion is a dated change to nothing. Something merely missing is never a deletion. Change `saved`, `kit`, `custom` and `plan` through the store's own actions, which date them. What arrives goes through `receive`, which checks it with `isScene` and `reopen`.
- Test links share one file in the store, apart from the live one. Never let them reach the live one. The mark in the top bar goes by the same word from Vercel that picks the file, so keep the two together. The live site must never have a mark.
- The Google key stays in the visitor's browser. Never log it, send it anywhere but Google, or commit it.
- Place search runs only when they press Enter. Nominatim forbids searching as you type, and allows one request a second.
- Single trees come from Geofabrik's Postpass, which allows light use only and shuts out AI agents that send repeated questions on their own. Ask once for each place, and never in a loop: tests use made-up answers.

## Traps

- A reflector that follows the light is saved where it was put, with an old turn and tilt. It is turned, and moved out of the picture, each time the set is read. Read boards from `useNow().scene`, or `readSet().boards`, which have them as they stand. To hold one still, save `asItStands` of that. Boards that are switched off stay in the list: leave them out with `isUp`.
- Shaders have to work in Safari as well as Chrome. Safari painted a black band over the mouth because `pow` was given a negative number. Never swap `smoothstep`'s edges, and square by multiplying. `shaders.test.ts` catches the usual cases.
- A graphics chip has only so much room per pixel for all the images drawn into at once: 256 bits up to the A10, which means older iPads and Apple's iPhone simulator whichever phone it shows, and 512 from the A11. Past that it refuses the drawing without a word and leaves black. The photo wants 384, so `LAYERS` in `pathtracer.ts` keeps a smaller set that fills the 256 exactly. Look in the simulator before adding an image or a channel.
- That simulator also cannot compare depths, which real chips can from the A9, so in the 3D place it puts everything near the pin in shade. Judge shade in the Mac's own Safari.
- `vercel.json` holds a Content-Security-Policy that blocks any address not listed. `npm run dev` does not apply it, but `npm run build && npm run preview` does. Add any new outside address there and to the README's table.
- The photo keeps the graphics chip busy for several seconds. Two running at once look stuck when they are only slow.
- Map, 3D place and Google load when first opened. Keep them behind `import()`, inside a `Boundary`, so the first screen stays small and a failed download shows a message.
- `scene.subject` is only the first of two people. Go through `people`, `middle` and `faces`, which count the second when there is one. Whose face a light or a reflector is for comes from `aim` and `boardAim`.
- Every script in `api/` becomes an address on the website, so keep tests and helpers out of it.
- After `npm run preview`, that address opens from the kept copy even with the server stopped. Clear the site's data to be rid of it.
- The Claude app's own browser pane never runs `sw.js`, on any site. Test opening with no signal in Chrome or the iPhone simulator.
- The live site and every test link share one store and its 2,000 free writes a month. Going over closes it for 30 days. Keep the pauses in `src/sync/client.ts`, and never save to a test link in a loop.

## Known limits

- One or two standing adults, with heads that turn. They cannot sit, touch or hold anything.
- The numbers leave out light that one person throws on the other. At the edge of one person's shadow they can be about a stop from the photo.
- Shade knows only mapped trees, and most of their heights are estimated. It ignores hedges and awnings.
- Shadows of buildings and trees on the map are drawn as if the ground were level. The times at the pin do count the slope.
- Google's city has only been tested against a stand-in server, never with a real key.
- The set being worked on and the units stay on each device. The outdoor plan syncs as one thing, so the later change replaces all of it.
- Opening with no signal has been tried in Chrome and the iPhone simulator, not yet on a real phone.
- The photo on a chip with little room has been tried in the iPhone simulator, not yet on a real older iPad.

## Specialist agents

Six domain specialists live in `.claude/agents/` (and mirrored as Antigravity skills in `.agents/skills/`), with shared ownership boundaries, cross-agent contracts, and headless Blender conventions in `AGENTS.md`:

- `light-science` — photometry, modifiers, atmosphere/sky, colorimetry, tone curve, meter ↔ shader parity.
- `blender-people` — headless Blender (`bpy`) human models, poses, hair/clothing, eye/cornea geometry, export pipeline, and `body.ts` proxy fit.
- `blender-landscape` — headless Blender (`bpy`) terrain, foliage, and environments for both Location 3D (Three.js) and the path-traced Photo preview.
- `camera-optics` — realistic aperture depth of field, bokeh sampling, DoF-safe denoising, focus controls/overlays, and lens optics.
- `subjects-materials` — physically based BRDFs (skin, glass, metals, fabrics, backdrops) and varied portrait/product subjects and props.
- `webgl-renderer` — core WebGL2 path-tracer architecture, BVH/instancing, GPU texture & 256-bit FBO budgets, and Safari/mobile reliability.

