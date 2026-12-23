# Eleven agents for Catchlight

Design, approved by the owner on 23 December 2026. It gets built in three pieces, listed under "What gets built".

## What this is and why

Eleven agents, each looking after one part of Catchlight. You work with ten of them by naming one in a chat. The eleventh, the Checker, stays separate: it tests each finished job before you get a pull request.

You asked for agents that each focus on one thing: light, people, landscape, depth of field, materials, objects, and real places through Google's map tiles. You added one that compares the app with real photos, and agreed to three I suggested: Speed, Screens and shot card, and the Checker.

You chose the eleven agents, and how you'd work with them: a chat with each, plus a separate Checker. Everything else here is my proposal, so change whatever you like.

I think the aim behind it is a photo you can trust to look like the one you'll take. You haven't said so, so correct it if it's wrong. It settles close calls: where a truer photo and a prettier one differ, the truer one wins.

## What you'd see

You start a chat in Catchlight and name the agent:

> **You:** Materials: make their jacket satin
>
> **Claude:** I'm using the Materials guide. Here's the jacket under your two-light set, before and after. *(two pictures)*
>
> **You:** Less shiny.
>
> **Claude:** Here it is with half the shine. *(picture)*
>
> **You:** That's it.
>
> **Claude:** The Checker passed it. The photo still matches the readings and takes no longer to draw. It couldn't try a real older iPad. Here's the pull request.

- You don't need exact words or file names. If you don't name an agent, Claude picks the one that fits and says which.
- When a job crosses two areas, the same chat uses both guides.
- If an agent finds a problem in another area, it tells you and offers it as a separate chat. It doesn't fix it in passing.
- For several jobs at once, start a chat for each, or ask one chat to send jobs off.

## The agents

| Agent | Looks after | First job | Shows it worked by |
| --- | --- | --- | --- |
| Light science | Flashes, modifiers and gels, sun and sky, reflectors and flags, the meter. Finds measured figures too: 16 of the 24 lights have worked-out ones | Count the light one person throws on the other | Readings against sums done by hand, and against the photo |
| Camera and lens | Focus, depth of field, framing, exposure and the finished look of the photo | Let you choose where to focus, and show how deep the sharp part is | The sharp part in the photo against the lens formula |
| Materials | How skin, hair, cloth, metal, glass, wood and leaves reflect light | Satin and leather, then glass for Objects | Samples side by side under one light, none giving back more light than reaches it |
| People (Blender) | Face, hair, hands, clothes and poses, and the shadow they cast in the readings | A more lifelike person | Before and after at every framing, with a shadow that still fits |
| Objects (Blender) | Things to photograph that aren't people, how to meter and frame them, and the stands and softboxes on set | One object on a table with nobody on set | A grey ball and a white card, whose brightness can be worked out by hand |
| Landscape (Blender) | The ground, trees, walls and buildings around them, from open map data | Put your pin's surroundings into the photo | The photo beside the map from the same spot, with hills where the app already says they are |
| Geolocation | The map, your pin, sun and shade times, weather, and Google's 3D city | Google's city working with your key, within Google's rule on mixing its maps with others | Shade times where the real ones are known, and your own look at Google's city |
| Real photos | How close the app comes to your camera | One light, one person and a grey card | Both pictures in stops at the same places |
| Speed | How soon the photo finishes, and how much a phone downloads | Make the photo finish sooner | The same set timed before and after on the same Mac |
| Screens and shot card | The plan, gear list, dials, shot card, phone layout and wording | Decide where new controls such as focus and fabrics go, so they fit on a phone | Pictures at phone, tablet and desktop width |
| Checker | Every pull request | See "What gets built" | See "The Checker" |

## How a job runs

1. You start a chat, name the agent and say what you want. For anything bigger than a small change, it agrees with you what to build first.
2. The agent works on its own branch and shows you pictures as it goes.
3. When you're happy, it brings in anything merged since it started. It then hands the job to the Checker with a short note: what you asked for, what changed, and what should look different.
4. The Checker passes it or lists the faults. The chat fixes them and sends it back. If there are still faults the second time, the chat stops and asks you.
5. You get a pull request with the Checker's report in it. Merging is your decision, as now. If you ask the chat to do it and something else was merged in the meantime, it checks again first.

Ordinary chats, such as ones about saving and syncing, have no guide but still go through the Checker.

## The Checker

It starts fresh each time, so it hasn't seen how the work was done. It has no editing tools and works on its own copy, so nothing it does there reaches your pull request. It runs only the checks that the change could affect.

| Check | When | What counts as a fault |
| --- | --- | --- |
| What you asked for | Always | Some of it is missing, or something else changed too |
| The tests and the build | Always | Any failure |
| The working rules: no keys, no photos of people, no new outside address that isn't listed, plain wording | Always | Any one broken |
| The guides still match the app | Always | A guide names something that has gone |
| The photo against the readings, in Safari's engine and in Chrome | The change could alter the photo or a reading | The two are further apart than before by over a twentieth of a stop, and the note didn't say they would be |
| The photo before and after | The same | A difference the note doesn't explain |
| Set and Location at phone, tablet and desktop width | The change could alter a screen | Text cut off, parts overlapping, or something moved that the note doesn't mention |
| Older iPads, using Apple's iPhone simulator | The change touches how the photo is drawn | The photo doesn't appear |
| Old saved sets | The change touches what a set holds | One no longer opens |
| Time and download size | The change could alter the photo or add a file | None: a tenth slower or bigger goes to you to decide |

It answers in plain words: pass, or a list of faults and how to see each one. It always says what it couldn't check. That will always include Google's real city, a real phone and a real older iPad.

A change to the photo takes longest to check. Six sets drawn before and after in two browsers, at about 20 seconds each, come to about eight minutes. A change to wording needs only the first four checks.

## What gets built

Three pull requests, in this order, each in a chat of its own. None of them changes how the app looks or works.

1. **The checking tools and the Checker.** Earlier chats wrote scripts that open the app in Safari's engine and in Chrome out of sight, but nobody kept them with the app. They move in. The missing part gets written: comparing the drawn photo with the readings, which no test does today. The Checker is then tried on faults planted on purpose, in throwaway copies on this Mac.
2. **Splitting up the code that draws the photo.** It is one file now, and six of the agents would be working in it. It becomes six parts, one for each. The photo must come out the same, and this is the Checker's first real job.
3. **The ten guides,** with a short section in the working rules and the README on how to use them.

After that come the first jobs, each agreed with you in its own chat:

1. Real photos, which needs one test shot from you.
2. Whichever agent that shows is needed most. If nothing stands out, Landscape, because it puts something behind them in the photo and makes depth of field show.

## Rules the agents keep

- **The working rules still apply.** A guide adds to `CLAUDE.md` and never repeats it. A new lesson about one area goes in that agent's guide.
- **Google's city** may be shown on screen, but not saved, printed, measured, copied or studied by a computer. So no agent takes or studies pictures of it. The background of any photo you keep is Landscape's work, and it never uses Google's city, satellite pictures or Street View.
- **Your Google key** goes into the app by your hand only. No agent asks for it, reads it or writes it down. For both reasons, only you can check Google's real city.
- **Your photos** stay in a folder on this Mac, outside the project. A script measures them there, and only the measurements go into the project. Claude asks before looking at a photo itself, because that sends it to Anthropic.
- **Blender models** keep their Blender file as the master copy, so you can open one and change it by hand. Agents run Blender without opening its window. They ask before downloading a model, and use only ones whose licence allows it.
- **Landscape uses Blender for the pieces:** trees, walls and ground. The app puts them together itself from the map, because your pin can be anywhere.
- **Slower or bigger is your decision.** If a job makes the photo take a tenth longer, or the first download a tenth bigger, the chat shows you what you'd gain and asks.

## Not part of this

- Agents that work by themselves or on a schedule, or that merge.
- A lighting set-ups agent. One can be added once Objects works.
- A saving and syncing agent. Ordinary chats do that.
- The first jobs themselves.

## What would make it a failure, even if it works

- You have to remember commands or file names to use it.
- The Checker says all is well about something it didn't look at.
- A guide goes out of date and sends a chat the wrong way.
- One agent improves its own part and quietly spoils another's.
- The checks take so long, or use so much of your Claude plan, that you stop using them.

## Ways considered

1. **A chat with each specialist.** You see the work and steer it. The agent that did the work also judges it.
2. **One lead chat that sends them off.** Good for big jobs across several areas. You mostly see results, and every agent starts from scratch, so it uses the most of your Claude plan.
3. **A chat with each specialist, plus a separate Checker.** You picked this one. Most jobs need your eye, and the judge isn't the one who did the work. Each job takes longer and uses more of your plan than the first way.

## How we'll know it works

- The Checker finds all six planted faults, and passes a change that does no harm.
- After the split, the photo is the same on all six standard sets, in both browsers.
- Ten plain questions, one for each guide and none naming an agent, pick the right guide and get the right answer. For example, "With two people on set, who's in focus?" goes to Camera and lens, and the answer is whoever is nearer the camera.

That takes about 17 runs by fresh agents: six faults, one harmless change and ten questions. The ones that draw the photo take several minutes each. They all count towards your Claude plan, and approving this design approves them.

## For whoever builds it

"The owner" is the person who approves this.

### Where things go

- **Guides:** `.claude/skills/<name>/SKILL.md`, named `light-science`, `camera-and-lens`, `materials`, `people`, `objects`, `landscape`, `geolocation`, `real-photos`, `speed` and `screens-and-shot-card`. The description opens with the agent's name and the words a photographer would use. Longer reference goes in the same folder.
- **Checker:** `.claude/agents/checker.md`, with `isolation: worktree` and without Edit, Write or NotebookEdit. Leave its model and effort unset. It still has the command line, so its instructions must forbid changing files.
- **Checking tools:** `scripts/check/`, run with `npm run check`. Speed looks after them.
- **Results of real shoots:** `docs/real-photos/`, with the set, the spots compared and the difference at each. Leave out people's names. The photos go in `~/Pictures/Catchlight/`.
- **Blender files:** `models/`, each with the script that turns it into what the app loads. The app never downloads the Blender file. Keep each under 50 MB: GitHub warns above that, and refuses anything over 100 MB.
- **Working rules:** about a dozen lines in `CLAUDE.md`. They name the ten guides and what each is for, because Claude Code drops some descriptions when many skills are installed, as they are here. They say that a Catchlight guide comes before a general skill on the same subject, and that every job goes to the Checker before its pull request. `README.md` tells the owner how to use the agents, under "Changing it".
- **This document:** goes in with the first pull request.

### What each guide covers

Start from the code, `CLAUDE.md` and the notes Claude keeps for this project on this Mac, leaving out anything about the owner's accounts. Keep each guide to 150 lines, because only the start of one comes back after a long chat is summarised. Every guide has the same six parts: what it looks after and who has the rest; how that part works today, by file; the facts it relies on, each with a source; the traps of its area that `CLAUDE.md` doesn't have; how to prove a change, and which pictures to show; and when to ask the owner first. No to-do list and no history. A chat that learns something the next one needs adds it in the same pull request.

| Guide | Main files | Must cover |
| --- | --- | --- |
| `light-science` | `src/engine`: `gear`, `emitter`, `meter`, `photometry`, `color`, `atmosphere`, `outdoors`, `boards`, `space`, `presets`. `src/studio`: `field`, `reading` | The meter and the drawing code do the same sums, so both change together. Every figure has a source |
| `camera-and-lens` | `src/studio/Camera.tsx`, framing in `src/engine/scene.ts`, `photoView` in `src/render/assemble.ts`, `src/location/stance.ts` | Focus is always on the nearest face. The photo has depth of field (about 2 cm sharp at 85 mm, f/1.4, 1.36 m). "Through the lens" in Location has none |
| `materials` | Colours and roughness in `src/render/assemble.ts`, `SURFACE` and `glint` in `src/engine/meter.ts` | Boards are worked out in both the meter and the drawing code. Nothing lets light through yet, so glass is new work |
| `people` | `scripts/person.ts`, `scripts/sdf.ts`, `scripts/build-figure.ts`, `src/render/figure.ts`, `src/engine/body.ts` | Brows, lips, hairline and eyes are painted by measurements on the face, so a new face needs new ones. `body.ts` must be fitted again. Only the head turns. The person is 3.1 MB, most of the first download |
| `objects` | `src/render/gearMesh.ts`, `src/studio/silhouette.ts`, new files | A set can't exist without a person, and 26 of the app's 68 files assume one. Old sets must still open |
| `landscape` | `src/location/plain.ts`, `src/location/country.ts`, new files | The photo draws only flat ground and sky. A saved photo that shows map data carries its credit, as the shot card does |
| `geolocation` | The rest of `src/location`, `src/engine/sun.ts` | Google's rules, with links, including that no agent studies pictures of its city. The stand-in for Google's server wasn't kept, so it has to be made again. Viganella's known dates |
| `real-photos` | `docs/real-photos/`, a script to read raw files | macOS reads raw files by itself; turn off the contrast it adds. What to note at a shoot. Compare light, not likeness |
| `speed` | `src/render/pathtracer.ts`, `src/render/bvh.ts`, `src/studio/tracer.ts`, `scripts/check/` | Time the photo in Safari's engine off screen, never in a hidden Browser pane. Older iPads have no room left per pixel |
| `screens-and-shot-card` | The rest of `src/studio`, `src/card`, `src/ui`, `src/App.tsx`, `src/styles.css`, `README.md` | Plain words and "they". 390 px. The longest names. One person and two. The mark in the top bar |

Any agent may change `src/engine/scene.ts`, `src/engine/vec.ts`, `src/render/assemble.ts` and `src/styles.css`, by as little as the job needs. `src/state.ts`, `src/sync`, `src/offline` and `api` belong to ordinary chats, with one exception: an agent that adds something to a set also teaches `src/state.ts` to open the older ones.

### The checking tools

- Start from `layout-checks/` in `~/Library/Application Support/Claude/side-session-notes/local_b5f6676f-64d0-486a-b551-2b578203038b/`. It serves finished builds with the site's own security rules, opens them in both engines, replays saved map answers, and compares two builds part by part. `safari-look.swift`, in `local_c68e3e30-d903-4bb5-8c09-ad71ba9ed002/` beside it, reads the drawn photo back.
- The Checker is given a commit, the note, and any extra checks. "Before" is the point where the branch left `main`. Its copy starts from `main`, so it checks out the commit it was given and runs `npm ci`.
- Pictures and the report go outside that copy, which is deleted when it finishes.
- The tools serve the builds themselves. The app's own preview would show the chat's folder, not the Checker's copy.
- **A page for drawing:** a finished build doesn't let a script get at the photo's light. So the tools have a small page of their own, made from the app's own code, that draws a standard set and gives back the photo's light and the app's readings at the same spots. It is built from each version in turn, and never goes on the site.
- **Photo against readings:** the photo holds light coming off a surface, and the meter gives light falling on it. Divide out the surface's own colour, which the renderer keeps beside the light. Compare the lit and shadow side of each face, and the backdrop, with rim lights off.
- Keep today's gaps, times and sizes in the project. A job that changes one on purpose updates it, and the Checker's report says so. If two runs of the same version differ by over a twentieth of a stop, use that difference as the limit.
- **Six standard sets:** one soft light; two lights with a rim, a reflector and a flag; two people; daylight alone with a low sun; flash with daylight; 85 mm at f/1.4. Objects adds a seventh with nobody on set.
- Draw one photo at a time, even when two chats are checking at once: the second waits. Never touch the live site, a test link or the owner's own browser. Ask each map service once and replay the answer.
- Away from this Mac, the Safari and simulator checks can't run. The report then says so, and the pull request isn't called checked.

**Planted faults:** a light drawn half a stop brighter than its reading; a sum that Safari and Chrome do differently; a label running off a phone screen; an old set that won't open; a photo that takes a quarter longer; and something shaped like a Google key left in the code. Plant them in local copies only, and never push them.

### Splitting the drawing code

`src/render/shaders.ts` becomes `src/render/shaders/`: `lens` (where rays start, focus, exposure and tone) for Camera and lens; `lights` (lights, sun, sky and boards) for Light science; `surfaces` for Materials; `person` (painted brows, lips, hairline, eyes and hair) for People; `place` (the ground) for Landscape; and `trace` (what a ray hits, the main loop and the noise filter) for Speed. An index puts them together and holds the shared numbers.

The long `surface` function mixes People's work with Materials', so break it into one function for each. The photo must match pixel for pixel on the standard sets. If a graphics chip rounds differently, what's left must be no more than grain, and under a hundredth of a stop at any spot. Do it when no other open branch touches `src/render`.
