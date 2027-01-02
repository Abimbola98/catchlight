# Catchlight

A photographer's planner: lay out a lighting set or an outdoor shoot and see the picture before setting up. The owner has two Godox AD200 Pro IIs, so those are on set by default. README.md explains the app from their side.

Live at https://catchlight-studio.vercel.app, private to the owner. Vercel deploys `main`, and gives each pull request a test link.

## Working here

- One improvement per chat, on its own branch from `main`, with a pull request of its own. Merging updates the live site, so merge only when the owner asks.
- The owner uses both Claude and Antigravity on this project, sometimes at once, so see what is under way before changing anything. `gh pr list --json number,title,body` gives every open pull request, drafts included, with the files it names. If one names a file you need, ask the owner which goes first. Then make a branch and a worktree of your own, and leave the main folder on `main`. In your own worktree, push an empty commit (`git commit --allow-empty`), then open a draft that says what the owner asked for and which files you expect to change.
- Either tool can run out partway, and the other carries on. So after each step, look through your changes for keys, photos of anyone and anything private, because the project is public and nothing else looks before a push. Then commit, push, and bring the draft up to date: what the owner asked for and has decided, the files, what is done, what comes next, and what hasn't been tried. Keep anything private out of that text as well: it is public, and GitHub keeps its earlier versions. Don't leave it to the end, as a limit stops a chat without warning. The owner has agreed to this on every job, so don't ask each time.
- On this Mac `gh pr edit` and a plain `gh pr view` are refused. To update a draft, send the whole of its text from a file, as that replaces what was there: `gh api -X PATCH repos/Abimbola98/catchlight/pulls/<number> -F body=@<file>`.
- To take over a draft, make sure its chat has stopped, and say in the draft that you have it now. Then carry on from what it says, in its own folder if that is still there (`git worktree list`), as it may hold work that was never pushed. Coming back to a draft of your own after a limit, read it again first, as the other tool may have carried on.
- The draft, the pushing and the notes are for the chat that the owner is in. A specialist it starts keeps to the folder and the files it is given.
- A new worktree needs `npm ci` first.
- Before a pull request leaves draft, `npm test` and `npm run build` must pass. Vercel runs both, and a failure leaves the live site as it was.
- Every job goes to the Checker before its pull request leaves draft. The owner has asked for this on every job, so don't ask again. Bring in anything merged since you started, commit, then start the `checker` agent with the commit, what the owner asked for, what changed and what should look different. If `checker` isn't among your agent types, start a `general-purpose` agent with `isolation: worktree` instead (the Claude app offers only the agents in the main folder on this Mac). Give it those four things, and the full path of `.claude/agents/checker.md` in your own folder, to follow word for word with only Bash and Read. Fix what it finds and send it back once. If faults remain, or it lists something for the owner to decide, ask them before marking it ready (`gh pr ready`). Put its answer in the pull request, and show the owner any picture that changed. If `main` moves on before a merge, bring it in and check again.
- Look at the result in a browser, on both Set and Location, and at phone width (390 px). A copy on this computer has a mark in the top bar that the live site does not. `VERCEL_ENV=production npm run dev` shows the bar as the live site has it, and `VERCEL_ENV=preview npm run dev` as a test link does.
- The site must stay private: never turn off Vercel Authentication, or make a share or bypass link, unless the owner asks. That sign-in is also all that guards their saved sets, at `/api/sync`.
- Write for a photographer in plain words. The subject is "they", and two of them are "Person 1" and "Person 2".

## Where things are

- `src/engine`: pure sums with no browser in them. Scene data, lights and modifiers (`gear.ts`), the meter, the shape of a person that shades the other (`body.ts`), exposure, sun and sky. `boards.ts` finds places for reflectors and flags, and works out what each one changes. `space.ts` knows what the picture takes in, and moves a reflector out of it.
- `src/render`: the picture. A path tracer in WebGL2 shaders, and the person (`figure.bin`, gzipped, made by `npm run figure`). `inShot.ts` tells which lights are in the picture and moves one out of it, going by the very shapes that the photo draws. A tracer made for a real place draws the same people and lights over pictures of it (`Place`), and leaves out its own ground and sky. `seen.ts` finds where a ray through the iris meets the place.
- `src/match`: reads lighting from a portrait on the device. `face.ts` finds faces with MediaPipe's Face Landmarker (hosted here, behind `import()`), `measure.ts` reads bare-skin stops across `spots.json`, `eyes.ts` reads eye catchlights, `edges.ts` reads backdrop tone, colour, gels and rear rim light, `subjectLight.ts` reads backlit silhouettes and body shading when no clear face is visible, `manual.ts` builds a face from 4 taps when none is found, `headLight.ts` holds light on the app's head (`headLight.bin`, made by `npm run head-light`), `fit.ts` and `read.ts` match the light, `set.ts` builds a set from it, `describe.ts` writes the plain-English summary, `runPhoto.ts` runs the lazy pipeline, and `reference.ts` keeps the active photo and device-only thumbnails off sync. `scripts/match` tests it with `npm run match`.
- `src/studio`: the Set side. Plan, side and 3D views, the gear list, camera dials, and lazy-loaded `FromPhoto.tsx` for comparing a reference portrait.
- `src/location`: the outdoor side. Map, day strip, 3D place, Google's city. What hides the sun is in `buildings.ts`, `land.ts` and `trees.ts`, put together for the pin in `spot.ts`. `counted.ts` says in words what was counted. Through the lens in 3D, `lens.ts` passes the one canvas between three.js, for the quick view while things move, and the photo's tracer once they are still. `plates.ts` takes the pictures of the place that the tracer draws over, `placeLight.ts` works out the place's light at the camera's settings, `photoLook.ts` gives three.js the photo's sky, skylight and tone curve, and `placeView.ts` turns the 3D eye into the photo's.
- `src/card`: the shot card. `src/ui`: shared controls. `src/state.ts`: everything the app remembers.
- `src/sync`: the same sets, kit, custom lights and plan on every device. `entries.ts` merges, `client.ts` runs in the browser, `answer.ts` and `blob.ts` run in the website's one function, `api/sync.ts`. `scripts/sync-here.ts` stands in for it locally, in memory. `place.ts` tells the live site from a test link and a copy on this computer, for the mark in the top bar.
- `src/offline/sw.js`: keeps a finished build in the browser so it opens with no signal.
- `scripts/stand-in-city.ts`: a street of our own in place of Google's city, to try that side without Google. `STAND_IN_CITY=1 npm run dev`, then any made-up key. It is never in a build.
- `scripts/check`: compares two versions of the app, with `npm run check`. Run it on part of a job by naming checks, such as `npm run check -- photo screens`. `sums` has no browser in it, and `drawing` is a page that hands back the photo's light. Reports and builds go in `~/Library/Caches/catchlight-check`. After a change there, also run `CHECK_MAC=1 npx vitest run scripts/check --no-file-parallelism`, in the background: it takes about 13 minutes, and neither `npm test` nor the Checker runs those.

Units are metres. On set, x runs to the camera's right, y up, z towards the camera. Yaw 0 faces the camera and turns positive towards camera right. Power is in stops below full, so 0 is full and -2 is 1/4. In the 3D place, x runs west and z north.

## Rules that keep it honest

- Every reading comes from `src/engine/meter.ts`. The shaders do the same sums from the same `emitter.ts` data, so the photo and the numbers must agree. Change both together. The plan's light map (`src/studio/field.ts`) does them too. Outdoors the meter uses the shader's own sky and ground, through `Ambient` in `outdoors.ts`.
- Readings are light falling on a surface, as a meter gives it. A rim light's shine on the skin shows in the photo only, so compare the two with the rim light off.
- A light only moves when they press a button for it. Where it stands is their choice and sets its exposure, and it may be in the picture on purpose, so the app says so and leaves it there.
- `body.ts` is fitted to the person in the photo, and `body.test.ts` holds the two together. Fit it again if `figure.bin` changes.
- A figure for a real light needs a source, named in that light's `basis` in `gear.ts`. Without one, say there that it is estimated.
- Shade comes from OpenStreetMap buildings, trees and woods, and from Mapterhorn's land heights. Google's city is only looked at: its terms do not allow working things out from it. So a flash on the ground there takes the ground colour chosen in the plan, and not one from its pictures (`lookOnly`).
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
- In the 3D place, three.js and the photo's tracer draw with one graphics context. Whatever else touches it has to call three.js's `renderer.resetState()` on the way in and on the way out, or the other one draws with the wrong settings.
- three.js 0.188 ignores `LightProbe` without a word. Skylight through the lens goes in as a grid of probes with a single cell, and `photoLook.test.ts` fails if an upgrade drops that.
- Vite runs only one dev server from a folder at a time.
- `vercel.json` holds a Content-Security-Policy that blocks any address not listed. `npm run dev` does not apply it, but `npm run build && npm run preview` does. Add any new outside address there and to the README's table.
- The photo keeps the graphics chip busy for several seconds. Two running at once look stuck when they are only slow.
- Map, 3D place and Google load when first opened. Keep them behind `import()`, inside a `Boundary`, so the first screen stays small and a failed download shows a message.
- `scene.subject` is only the first of two people. Go through `people`, `middle` and `faces`, which count the second when there is one. Whose face a light or a reflector is for comes from `aim` and `boardAim`.
- Every script in `api/` becomes an address on the website, so keep tests and helpers out of it.
- After `npm run preview`, that address opens from the kept copy even with the server stopped. Clear the site's data to be rid of it.
- The Claude app's own browser pane never runs `sw.js`, on any site. Test opening with no signal in Chrome or the iPhone simulator.
- The live site and every test link share one store and its 2,000 free writes a month. Going over closes it for 30 days. Keep the pauses in `src/sync/client.ts`, and never save to a test link in a loop.
- The renderer paces itself by screen refreshes. Out of sight that goes wrong: the same version took 24 to 80 ms a pass. Time it only with `npm run check -- time`, which holds its pace, and with nothing else using the graphics chip.
- A check has a Chrome of its own, out of sight. If the owner's was closed when it started, Chrome won't open from the Dock and links they click go nowhere until that part of the check is over: macOS hands both to the copy that started first. Nothing is broken, and it passes by itself.
- `npm run check` presses the app's buttons by their words, and finds things on the page by their class names. When a job renames one on purpose, `npm test` says which has gone and from which file: put the new name beside the old one there, because the version before still has the old one.

## Known limits

- One or two standing adults, with heads that turn. They cannot sit, touch or hold anything.
- The numbers leave out light that one person throws on the other. At the edge of one person's shadow they can be about a stop from the photo.
- Shade knows only mapped trees, and most of their heights are estimated. It ignores hedges and awnings.
- Shadows of buildings and trees on the map are drawn as if the ground were level. The times at the pin do count the slope.
- Through the lens, a flash lights the ground of the place but not its walls. The quick view, while things move, has no flash in it.
- When they stand in shade, the whole place through the lens gets their share of the sky. So other spots that only the sky lights can come out up to 0.7 stops too dark.
- Google's city has only been tried against our own stand-in, never with a real key.
- The set being worked on and the units stay on each device. The outdoor plan syncs as one thing, so the later change replaces all of it.
- Opening with no signal has been tried in Chrome and the iPhone simulator, not yet on a real phone.
- The photo on a chip with little room has been tried in the iPhone simulator, not yet on a real older iPad.

## Specialist agents

Features are built by the specialists below, so start the ones whose parts a job touches. `AGENTS.md` says how, in Claude and in Antigravity.

Nine domain specialists live in `.claude/agents/` (and mirrored as Antigravity skills in `.agents/skills/`), with shared ownership boundaries, cross-agent contracts, and headless Blender conventions in `AGENTS.md`:

- `light-science` — photometry, modifiers, atmosphere/sky, colorimetry, tone curve, meter ↔ shader parity.
- `blender-people` — headless Blender (`bpy`) human models, poses, hair/clothing, eye/cornea geometry, export pipeline, and `body.ts` proxy fit.
- `blender-landscape` — headless Blender (`bpy`) terrain, foliage, and environments for both Location 3D (Three.js) and the path-traced Photo preview.
- `camera-optics` — realistic aperture depth of field, bokeh sampling, DoF-safe denoising, focus controls/overlays, and lens optics.
- `subjects-materials` — physically based BRDFs (skin, glass, metals, fabrics, backdrops) and varied portrait/product subjects and props.
- `webgl-renderer` — core WebGL2 path-tracer architecture, BVH/instancing, GPU texture & 256-bit FBO budgets, and Safari/mobile reliability.
- `geolocation` — the map, pin and place search, sun and shade times at the pin, the forecast, and Google's 3D city, which is only looked at.
- `real-photos` — how close the app comes to the owner's own camera, in stops, from test shots that stay on their Mac.
- `screens-and-shot-card` — layout and wording of every screen, where a new control goes, the shot card, and the mark in the top bar.

