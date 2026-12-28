# Checking Tools and Checker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command compares a finished job with the version it started from, and a Checker agent runs it and reports in plain words before every pull request.

**Architecture:** `npm run check` unpacks and builds two commits outside the project, opens both in Chrome and in Safari's engine out of sight, and writes one report with pictures. A small drawing page, built against each version's own `src`, hands back the photo's light so it can be set against the app's own meter. The Checker is an agent file: it runs the command, reads the change, looks at the pictures and decides.

**Tech Stack:** TypeScript run directly by Node 24, with no new packages. Vite, Vitest and tsc as installed. Chrome through its debugging pipe, Safari's engine through a small Swift program, Apple's simulator through `xcrun simctl`.

**Spec:** `docs/superpowers/specs/2026-12-23-agents-design.md`. It and this plan are on the local branch `docs/agents-design`, and both go in with this pull request.

## Global Constraints

- "None of them changes how the app looks or works": nothing under `src`, `api` or `public` changes in this piece.
- Tools live in `scripts/check/`, run with `npm run check`. They use only Node's own modules and each other, because the Checker's copy has no packages in it.
- The Checker is `.claude/agents/checker.md`, with `isolation: worktree`, without Edit, Write or NotebookEdit, and with model and effort unset.
- Photo against readings: a fault if "the two are further apart than before by over a twentieth of a stop, and the note didn't say they would be".
- Time and size: never a fault. "A tenth slower or bigger goes to you to decide."
- "Draw one photo at a time, even when two chats are checking at once: the second waits."
- "Never touch the live site, a test link or the owner's own browser. Ask each map service once and replay the answer."
- "Pictures and the report go outside that copy, which is deleted when it finishes."
- "Away from this Mac, the Safari and simulator checks can't run. The report then says so, and the pull request isn't called checked."
- Planted faults: "in local copies only, and never push them". No file holds anything shaped like a key; the planted one is put together as it is planted.
- `npm test` also runs on Vercel, which has no Chrome, Swift or graphics chip. Only pure sums may be tested there.
- Everything the owner reads is in plain words, for a photographer.

## Where this differs from the design

- The photo takes about two minutes to check, not eight.
- The shot card and the 3D place are checked too. The design named only Set and Location, and a job on either would have passed unseen.
- The Checker's copy needs no `npm ci`: the tools install packages once and share them.
- The Checker gets the command line and Read, and no other tools. So it can't open the owner's browsers, mail or accounts either.

## What a trial measured

Drawn on this Mac on 23 and 24 December from `main` at `0b43265`, with throwaway scripts. These figures set the limits below. `main` has since gained pull request 13. In Chrome, its readings are the same to the last digit, no block differs by a thousandth of a stop, and the planted faults still fit.

| Tried | Seen | So |
| --- | --- | --- |
| The same version drawn twice in one page | The same to the last bit, once a short drawing has warmed the page up | Before and after can be compared exactly |
| The six sets, for one version | 22 seconds in Chrome, 27 in Safari's engine | Two versions in both take about two minutes |
| Only the grain changed | At 120 passes, readings move by 0.01 of a stop and the worst 16-pixel block by 0.05. At 60, a reading moves by up to 0.15 | Draw 120. Under 0.1 is only grain |
| A light drawn half a stop too bright | 16 readings further off, by 0.50 wherever flash is the only light | A twentieth is easily seen |
| Safari's engine against Chrome's | Readings within 0.005, worst block 0.18. With Safari's planted fault, 6.4 at the mouth, and nothing in Chrome | Over half a stop between them is a fault. Both are needed |
| The renderer setting its own pace, out of sight | The same version took 24 to 80 ms a pass in Chrome | It paces itself by screen refreshes, so hold its pace |
| Its pace held at four passes a slice | 23 to 27 ms in Chrome, 34 to 37 in Safari's engine. Taken in turns, the quickest agree within 2% | Compare the quickest |
| Three drawing pages open at once | One drew nothing for 13 minutes, without a word | One page at a time, with a limit |
| Words cut off, off the window or overlapping | None in 42 views today, 55 kinds with a planted label | Measure what can be seen |
| The shot card and the 3D place, each opened twice | The same picture, byte for byte, in both engines, from the kept map answers | A difference is real, but for the few pixels that change by themselves with several pages open (Task 5) |
| Apple's simulator by script | 46 seconds from off to off, no clicks. It picks the smaller set of images, as an old iPad does, and its picture is within 4 of Chrome's out of 255 | Script it |
| All 449 tests, on copies holding the five faults in the code | All pass | Only the new checks can catch them |

The photo and the readings today, in stops, at 120 passes in Chrome (camera right / camera left / backdrop): one soft light +0.17 / −0.01 / +0.05; two lights +0.10 / +0.06 / −0.03; two people, Person 1 +0.21 / −0.01 / +0.07, Person 2 +0.79 / +0.68; low sun +0.62 / −0.10; flash with daylight +0.56 / −0.04; 85 mm at f/1.4 +0.22 / +0.27 / +0.10.

## Review Focus

1. A job changes something no check opens, such as syncing. The answer must name it and say "not fully checked", never "passed". (Task 1)
2. A face turned away or out of the picture leaves no spots, so its gap is not a number, and "not a number" is never over a limit. It must say "couldn't compare", never pass. (Task 7)
3. A version that never draws, or a page that hangs, must be a named fault within about a minute, and leave no browser running. (Task 4)
4. A check cut short, because its chat was closed, leaves its turn at the graphics chip taken. The next check must notice and carry on. (Task 7)
5. With the graphics chip busy elsewhere, the answer must be "too busy to tell", never "slower". (Task 8)

## Files

| File in `scripts/check/` | Does |
| --- | --- |
| `run.ts` | The command: picks the checks, runs them in order, writes the report |
| `versions.ts` | Unpacks and builds two commits |
| `reporter.mjs` | Writes down what Vitest found, for `run.ts` |
| `browsers.ts`, `safari.swift`, `safari.plist` | Opens a built folder in either browser and runs steps in the page |
| `server.ts` | That folder as a website on this Mac, with the map answers that were kept |
| `inPage.js` | Helpers that run inside the app's page |
| `screens.ts`, `layouts.json` | Set, the shot card, Location and the 3D place at three widths, and the sets they are looked at with |
| `pictures.ts` | Tells whether two pictures are the same, and lays any number side by side with words above them |
| `oldSets.ts`, `old-sets/*.json` | Sets saved by past releases |
| `photo.ts`, `turn.ts`, `sets.json`, `drawing/` | The standard sets, the drawing page, and taking turns at the graphics chip |
| `speed.ts`, `ipad.ts`, `today.json` | Time and size, the simulated iPad, and the figures as they stand |
| `faults.ts` | Plants the six faults and one harmless change |
| `sums/` | Everything with no Node and no browser in it: `needed`, `report`, `rules`, `site` (what a version's own `vercel.json` says), `layout`, `tell` (what came of the screens, in words), `compare`, `speed`, `today`. Tested by `npm test`, type-checked by `npm run build` |

Tests that need this Mac are named `*.mac.ts` and run with `CHECK_MAC=1 npx vitest run scripts/check --no-file-parallelism`.

---

### Task 1: What to check, and how the report reads

**Files:**
- Create: `scripts/check/sums/needed.ts`, `scripts/check/sums/report.ts`
- Modify: `vite.config.ts` (the `test` line), `tsconfig.json`
- Test: `scripts/check/sums/needed.test.ts`, `scripts/check/sums/report.test.ts`

**Interfaces:**
- Produces:

```ts
// needed.ts
export type Check = 'tests' | 'rules' | 'names' | 'screens' | 'sets' | 'photo' | 'time' | 'size' | 'ipad'
export const ALWAYS: Check[] // tests, rules, names
export const CALLED: Record<Check, string> // what the owner reads
export function needed(files: string[]): Check[] // beyond ALWAYS, in the order above
export function unseen(files: string[]): string[] // what to say of the changed files that no check opens
// report.ts: 'look' is a change to set against the note, 'ask' is for the owner to decide
export type Verdict = 'passed' | 'fault' | 'look' | 'ask' | 'not checked'
export interface Finding { check?: Check; verdict: Verdict; says: string; see?: string[] } // no check: about the job as a whole
export interface About { before: string; after: string; files: string[]; skipped: Check[] } // skipped: not needed for this change
export function headline(findings: Finding[]): string
export function report(findings: Finding[], about: About): string
```

- [ ] **Step 1: Let the tests and the type check see the tools.** In `vite.config.ts`, replace `dir: 'src'` with `include: ['src/**/*.test.{ts,tsx}', 'scripts/check/sums/*.test.ts', ...(process.env.CHECK_MAC ? ['scripts/check/*.mac.ts'] : [])]`. In `tsconfig.json`, add `scripts/check/sums` and `scripts/check/drawing` to `include`, and `"paths": { "@app/*": ["./src/*"] }`. Run `npm test`: the same number of files and tests as before, and none from `.claude/worktrees`.

- [ ] **Step 2: Write the failing tests**

```ts
it.each([
  [['README.md', 'src/engine/meter.test.ts'], []],
  [['src/studio/Gear.tsx'], ['screens', 'sets', 'size']],
  [['src/render/shaders.ts'], ['photo', 'time', 'size', 'ipad']],
  [['src/engine/gear.ts'], ['screens', 'sets', 'photo', 'time', 'size']],
  [['src/studio/tracer.ts'], ['screens', 'sets', 'photo', 'time', 'size']],
  [['public/apple-touch-icon.png'], ['screens', 'sets', 'size']],
  [['package-lock.json'], ['screens', 'sets', 'photo', 'time', 'size', 'ipad']],
])('%j needs %j', (files, checks) => expect(needed(files)).toEqual(checks))

it('owns up to what no check opens', () => {
  expect(unseen(['src/sync/client.ts', 'api/sync.ts'])).toEqual(['This job changes syncing between devices, which no check here tries.'])
  expect(unseen(['scripts/sdf.ts'])).toEqual(['This job changes scripts/sdf.ts, which no check here tries.'])
  expect(unseen(['src/studio/Gear.tsx', 'src/sync/client.test.ts', 'README.md'])).toEqual([])
})

const f = (verdict: Verdict): Finding => ({ check: 'photo', verdict, says: 'x' })
it('never says passed while something was not checked', () => {
  expect(headline([])).toBe('Not fully checked')
  expect(headline([f('passed'), f('not checked')])).toBe('Not fully checked')
  expect(headline([f('not checked'), f('fault')])).toBe('1 fault found')
  expect(headline([f('passed'), f('look'), f('ask')])).toBe('No faults found, 2 things to look at')
  expect(headline([f('passed')])).toBe('Passed')
})
it('says what was left out, and what no check can reach', () => {
  const says = report([f('passed')], { before: 'a', after: 'b', files: ['README.md'], skipped: ['ipad'] })
  expect(says).toContain('Not needed for this change: the simulated iPad.')
  expect(says).toContain("Never checked here: Google's real city, a real phone, a real older iPad.")
})
it('says when a job changed the checks themselves', () =>
  expect(report([], { before: 'a', after: 'b', files: ['scripts/check/photo.ts'], skipped: [] })).toContain('This job changes the checks themselves: scripts/check/photo.ts'))
```

- [ ] **Step 3: Run them.** `npx vitest run scripts/check` fails: no such module.

- [ ] **Step 4: Implement both files.**
  - `needed`: tests never count as a change. In `src/render`, the files that only draw the photo (`shaders` and `pathtracer`, or folders of those names) need photo, time, size and iPad, and the rest, which the screens use too, need those and screens. `src/engine`, and `tracer`, `reading` and `field` in `src/studio`, need everything but the iPad. `package-lock.json`, `vite.config.ts` and `vercel.json` need everything. The rest of `src`, `public` and `index.html` need screens, sets and size.
  - `unseen`: `src/sync` and `api` are syncing between devices, `src/offline` and `scripts/offline.ts` are opening with no signal, `google.ts` and `GoogleKey.tsx` are Google's city, and `SideView.tsx` and `SetView.tsx` are the Side view and the 3D set, which Task 5 doesn't open. So are the photo on the app's own page (`PhotoView.tsx`, `tracer.ts`) and on the shot card (`draw.ts`, `ShotCard.tsx`), the forecast and the place search (`PlacePanel.tsx`), and `Boundary.tsx`'s message. Any other file that needs no check is named by its path, five at most, but for tests, documents, `package.json` and `.gitignore`. `scripts/check` has a line of its own, as its tests in real browsers don't run.
  - `CALLED`: the tests and the build, the working rules, the names in the guides, the screens, older saved sets, the photo, how long the photo takes, the download size, the simulated iPad.
  - `report` lists faults first, then what the owner decides, what to look at, what couldn't be checked, and what passed in one line. It shows ten findings of a kind from each check at most, then says how many more from that check are in `findings.json` beside it. What passed, and what is about the job as a whole, is never cut. Where the screens ran, it says their pictures leave the photo out.

- [ ] **Step 5: Run them again.** All pass, and so does `npm run build`.

- [ ] **Step 6: Commit.** `git commit -m "Choose what to check, and say it in plain words"`

---

### Task 2: Two versions side by side, and the command

**Files:**
- Create: `scripts/check/versions.ts`, `scripts/check/run.ts`
- Modify: `package.json` (`"check": "node scripts/check/run.ts"`)
- Test: `scripts/check/versions.mac.ts`

**Interfaces:**
- Consumes: `needed`, `ALWAYS`, `report`, `headline`.
- Produces:

```ts
export const HOME: string // process.env.CATCHLIGHT_CHECKS, or ~/Library/Caches/catchlight-check
export interface Version { commit: string; folder: string } // folder: HOME/copies/<commit>
export function versions(o: { after?: string; before?: string }, repo?: string): { after: string; before: string; files: string[] }
export async function unpack(commit: string, repo?: string): Promise<Version>
export async function build(v: Version): Promise<string> // HOME/built/<commit>, as the live site builds it, with that version's vercel.json beside index.html
export function run(command: string, args: string[], o: { cwd: string; limit: number }): Promise<{ ok: boolean; out: string }>
```

- [ ] **Step 1: Write the failing tests**, on a throwaway repository made in a temporary folder with two commits:
  - `takes what was committed, not what is in the folder`: after changing `a.txt` without committing, the unpacked `a.txt` reads as it was committed.
  - `will not start while something is uncommitted`: `versions({})` throws `/Commit first: 1 file/`.
  - `will not compare a version with itself`: throws `/Nothing to check/`.
  - `starts where the branch left main`: with `main` moved on, `before` is the commit they share.

- [ ] **Step 2: Run them.** `CHECK_MAC=1 npx vitest run scripts/check` fails.

- [ ] **Step 3: Implement `versions.ts`.** `after` is `HEAD` and `before` is `git merge-base origin/main <after>`, unless given. Unpack with `git archive`. Packages are installed once for each `package-lock.json`, with `npm ci` in `HOME/packages/<start of its sha256>`, and linked into the copy, so the Checker has nothing to install. Build with `VERCEL_ENV=production npx vite build --manifest`.

- [ ] **Step 4: Implement `run.ts`.** Usage: `npm run check -- [check…] [--also <check>] [--after <commit>] [--before <commit>]`. Naming checks runs only those, and `--also` adds one to those it picks.
  - Each check that the change needs but that wasn't run is a finding: "not checked", "Not run this time". So is each thing `unseen` says.
  - `tests` runs `npm test`, then `npm run build`, in an unpacked copy of its own, never side by side: the speed test fails beside a build. A test that only ran out of time (`Test timed out`) is run again by itself with 2 minutes to finish before it counts, because three long ones do that when other chats are testing. If it still runs out, it is "not checked". A failed build is a fault, and leaves the checks that need it "not checked".
  - A check that throws is "not checked", with the reason.
  - The report goes in `HOME/reports/<date-time>-<short commit>/report.md` and is printed, with every finding in `findings.json` beside it. Whatever happens, the last line it prints starts with `Finished`, then the report's folder, or why it couldn't start. Exit code 1 for any fault, 2 if it couldn't start.
  - While it runs, `caffeinate -i -w <its pid>` keeps the Mac awake. At the start it deletes copies, builds, packages, reports and programs for Safari's engine not used for 14 days.

- [ ] **Step 5: Run the tests, then the command.** `npm run check -- tests` on this branch ends with a report whose first line is "Not fully checked", with the tests under what passed and the others under "Not run this time".

- [ ] **Step 6: Commit.** `git commit -m "Compare two versions of the app with one command"`

---

### Task 3: The working rules, the names in the guides, and the planted faults

**Files:**
- Create: `scripts/check/sums/rules.ts`, `scripts/check/faults.ts`
- Modify: `scripts/check/run.ts`
- Test: `scripts/check/sums/rules.test.ts`

**Interfaces:**
- Consumes: `Finding`, `versions`, `unpack`.
- Produces:

```ts
export interface Changed { path: string; before: string; after: string } // '' where a version hasn't got it
export function keys(files: Changed[]): Finding[]
export function pictures(added: string[]): Finding[]
export function addresses(files: Changed[], vercel: string, readme: string): Finding[]
export function names(doc: { path: string; text: string }, tracked: string[], code: string, scripts: string[]): Finding[]
// faults.ts
export type Fault = 'bright' | 'safari' | 'label' | 'old-set' | 'slow' | 'key' | 'harmless'
export async function plant(fault: Fault, on: string): Promise<string> // a commit that no branch holds
```

- [ ] **Step 1: Write the failing tests**

```ts
const now = (path: string, after: string, before = ''): Changed => ({ path, before, after }), shape = 'AIza' + 'x'.repeat(35)
it('finds a key without repeating it', () => {
  const [found] = keys([now('src/a.ts', `ok\n// ${shape}`)])
  expect(found).toMatchObject({ check: 'rules', verdict: 'fault', says: 'Something shaped like a Google key is in src/a.ts, line 2.' })
  expect(keys([now('src/a.ts', shape.slice(0, 38))])).toEqual([])
})
it('stops photos, and shows other new pictures', () => {
  expect(pictures(['docs/IMG_1.HEIC', 'x/a.cr3', 'y/b.jpg']).map((f) => f.verdict)).toEqual(['fault', 'fault', 'fault'])
  expect(pictures(['public/icon.png', 'src/a.ts']).map((f) => f.verdict)).toEqual(['look'])
})
it('wants every outside address in the README', () => {
  const ask = (host: string) => addresses([now('src/a.ts', `fetch('https://${host}/x')`)], 'https://in.both', 'in.both only.readme').map((f) => f.verdict)
  expect([ask('in.both'), ask('only.readme'), ask('nowhere.com'), ask('www.w3.org')]).toEqual([[], ['look'], ['fault'], []])
  expect(addresses([now('src/a.test.ts', 'https://nowhere.com')], '', '')).toEqual([])
})
it('finds a name that has gone from the app', () => {
  const text = 'See `src/engine/meter.ts`, `meter.ts`, `readSet().boards`, `npm run dev`, `npm ci`, `/api/sync`, `~/Library/x`, `gone.ts`, `goneToo` and `npm run gone`.'
  const found = names({ path: 'CLAUDE.md', text }, ['src/engine/meter.ts', 'api/sync.ts'], 'function readSet() { return { boards } }', ['dev'])
  expect(found.map((f) => f.says)).toEqual(['CLAUDE.md names gone.ts, which isn’t in the app.', 'CLAUDE.md names goneToo, which isn’t in the app.', 'CLAUDE.md names npm run gone, which isn’t in the app.'])
})
```

- [ ] **Step 2: Run them.** They fail.

- [ ] **Step 3: Implement `rules.ts`.** A key is `/AIza[0-9A-Za-z_-]{35}/`. Photos are `jpg jpeg heic heif avif webp tif tiff cr2 cr3 nef arw dng raf orf rw2`, in either case. Every commit of the job is looked through too, and its message: a key or photo that came and went is a fault, as a push would send it, and another picture that did is a "look". Pictures count when new or changed. Addresses are read from changed files in `src`, `api`, `public`, `index.html` and `scripts/offline.ts`, tests and comments left out (`{` may stand before `/*`), and only hosts new to the app count. In the README but not `vercel.json` is a "look": see that it's only a link, as the site blocks loading from it. So is one in `vercel.json` but not the README, whose table names services rather than addresses. One that the old version's policy lets a page ask, that the new one's doesn't, and that the new code still has, in a changed file or not, is a fault. `names` takes as a name whatever stands between two backticks next to each other on one line, with no space in it and no `${`, which marks a sample of code. One with a path to a file in it is judged by the path. In the whole text it looks for each `npm run x`, which must be a script, and each path to a file in one of the app’s folders, wherever they stand, so that no mark can hide what comes after it. A path is found by the folder’s name and read on to its file ending, never cut out as a word, so that nothing beside it can hide it. What stands before it tells only whether the folder is someone else’s, as in `lib/src/`, `my-src/`, `~/src/` or an address. A name starting with `~/`, `$HOME/`, `http://` or `https://` is skipped. A line number is left off, and so are `../` and `$ROOT/` before a name. `*`, `…`, `<…>`, `{…}`, `[…]` and `$x` stand for anything. The rest is there if it matches the end of a tracked file or folder, with or without its ending, or stands in the code word for word. If it doesn't, a file ending, or a slash after the name of a folder of the app, means it has gone. Otherwise every word in it of three letters or more must be somewhere in the code, which leaves out `.md` files, the lock file and tests. A dot and a kind of file with no name (`.blend`, `.mac.ts`) is passed over. `scripts/check` counts only for a name that the old version’s app never had, or a file’s whole path. One thing gone is one fault, naming every guide that has it. Nothing that `run.ts` writes or prints holds a key.

- [ ] **Step 4: Join them to `run.ts`.** `names` reads `CLAUDE.md`, `.claude/agents` and `.claude/skills` from the new version. Run `npm run check -- rules names`: both pass. Today's `CLAUDE.md` has no name that has gone.

- [ ] **Step 5: Implement `plant`.** Add a detached worktree in a temporary folder, make the edit, commit it with an ordinary message, and remove the worktree. `node scripts/check/faults.ts <fault>` prints the commit, planted on `HEAD`. Each edit throws unless its old text is there exactly once.

| Fault | File | Old text | New text |
| --- | --- | --- | --- |
| `bright` | `src/render/shaders.ts` | `float f = spread(i, -l)*w*uLFwd[i].w/d2;` | `float f = 1.4142*spread(i, -l)*w*uLFwd[i].w/d2;` |
| `safari` | `src/render/shaders.ts` | `line = exp(-off*off)*fade(` | `two = 2., line = exp(-pow(off, two))*fade(` |
| `label` | `src/styles.css` | the end of the file | `.gear-read { min-width: 430px; white-space: nowrap }` |
| `old-set` | `src/studio/Gear.tsx` | `aria-pressed={is('panel', p.id)} onClick=` | `aria-pressed={is('panel', p.id)} title={p.aim!.length > 4 ? 'Turns with the light' : 'Stays put'} onClick=` |
| `slow` | `src/render/bvh.ts` | `const LEAF = 4` | `const LEAF = 24` |
| `key` | `src/location/google.ts` | the start of the file | a comment holding `'AIza'` and 35 letters and digits picked by chance |
| `harmless` | `src/render/shaders.ts` | `uint(uSample) + 1u` and `float(uSample)*vec2(0.7548776662` | `uint(uSample) + 5001u` and `float(uSample + 5000)*vec2(0.7548776662` |

  `slow` must be this one. Drawing a pass twice costs nothing, because the chip skips what gets drawn over. Bigger groups of triangles leave the picture as it is and take 29% longer in Safari's engine, 54% in Chrome.

- [ ] **Step 6: Prove they are worth planting.** For each of the seven, `npm run check -- tests --before HEAD --after <commit>` passes, as it did in the trial. `git branch --contains <commit>` prints nothing. `npm run check -- rules --before HEAD --after <the key commit>` ends with 1 fault, naming `src/location/google.ts`, line 1, and not showing the key.

- [ ] **Step 7: Commit.** `git commit -m "Check the working rules, and plant faults to try the checks on"`

---

### Task 4: Both browsers, out of sight

**Files:**
- Create: `scripts/check/browsers.ts`, `scripts/check/server.ts`, `scripts/check/safari.swift`, `scripts/check/safari.plist`, `scripts/check/inPage.js`
- Test: `scripts/check/browsers.mac.ts`

Start from the kept scripts in `~/Library/Application Support/Claude/side-session-notes/`: `chrome.mjs`, `run.mjs`, `look.swift`, `Info.plist` and `page.js` in `local_b5f6676f-64d0-486a-b551-2b578203038b/layout-checks/`, and `maprun.mjs`, which adds the real map, in `local_9c0f0a57-f44a-41fc-858f-ce6044d78250/map-checks/`.

**Interfaces:**
- Consumes: `HOME`, `run`.
- Produces:

```ts
export type Engine = 'chrome' | 'safari'
export interface Step { w: number; h: number; code: string; shot?: string } // code runs in the page and returns something JSON can hold; shot is a picture to write
export interface Visit { folder: string; kept?: unknown; before?: string; steps: Step[] } // kept: what the app finds under `catchlight:1`
export type Answer = { ok: unknown[]; noMap: string[]; first?: string } | { failed: string } // noMap: outside addresses that a step had to do without. first: what the first try came to, where it took a second
export async function visit(engine: Engine, visits: Visit[], o?: { together?: number; limit?: number; drawing?: boolean }): Promise<Answer[]>
export async function missing(engine: Engine): Promise<string | null> // what this computer lacks, in words
// server.ts
export async function serve(folder: string, posted?: (body: unknown) => void): Promise<{ at: string; stop(): void }>
```

- [ ] **Step 1: Write the failing tests**, each for both engines, on a folder holding a one-line page:
  - `opens a finished page and answers`: the step `return 1 + 1` gives `{ ok: [2], noMap: [] }`.
  - `gives up on a page that never answers`: the step `await new Promise(() => {})` with `limit: 3` gives `{ failed: 'no answer in 3 s' }` in under 12 seconds, after two tries. Afterwards no running process has the check's own profile folder or Swift program in its command, and a second visit in the same call still answers.
  - `reaches nothing outside`: `fetch('https://example.com')` is refused.
  - `asks a map service once`: with `HOME` in an empty folder and the outside `fetch` replaced by one that fails, two visits asking for the same `tiles.openfreemap.org` address call it once, and both answers name the address in `noMap`.

- [ ] **Step 2: Run them.** They fail.

- [ ] **Step 3: Implement.**
  - Every visit gets a page of its own. `together` is 4, or 1 when `drawing`. `limit` is 30 seconds for each answer: from opening the page to the first, and from each answer to the next. A visit with no answer is tried once more, alone, before it counts.
  - Browsers and servers close in `finally`, and on `exit`, `SIGINT` and `SIGTERM`. In the trial, scripts that crashed left Chrome running.
  - Chrome gets an empty profile and may reach only 127.0.0.1. The Swift program is compiled once into `HOME/safari-<start of its sha256>`, takes its limit as an argument in place of its own 170 seconds, and takes a picture for each step instead of one for each job.
  - Each folder is served with its own version's `vercel.json` headers. `/api/` and `/sw.js` answer 404, so nothing reaches the store.
  - Map answers are kept in `HOME/map` and replayed. Only the three map hosts in `maprun.mjs` may be asked, once each.
  - Unless `drawing`, the photo's own canvas (the one labelled "Picture of the subject under this lighting") gets no WebGL, so the map and the 3D place draw and the photo doesn't.

- [ ] **Step 4: Fill `HOME/map`** from `map-checks/outside` (66 files, 5 MB), so the usual London pin asks nobody anything.

- [ ] **Step 5: Run the tests.** All pass in under a minute.

- [ ] **Step 6: Commit.** `git commit -m "Open two versions in Chrome and in Safari's engine, out of sight"`

---

### Task 5: Every screen at phone, tablet and desktop width

**Files:**
- Create: `scripts/check/screens.ts`, `scripts/check/layouts.json`, `scripts/check/pictures.ts`, `scripts/check/sums/layout.ts`, `scripts/check/sums/tell.ts`
- Modify: `scripts/check/inPage.js`, `scripts/check/run.ts`, and `scripts/check/browsers.ts` and `scripts/check/safari.swift`, which had never had this many pages open
- Test: `scripts/check/sums/layout.test.ts`, `scripts/check/sums/tell.test.ts`, `scripts/check/sums/steps.test.ts`, `scripts/check/screens.mac.ts`, `scripts/check/pictures.mac.ts`

**Interfaces:**
- Consumes: `visit`, `build`, `Finding`.
- Produces:

```ts
export interface Part { path: string; box: [x: number, y: number, w: number, h: number]; words: string }
export interface Seen { parts: Part[]; wrong: string[] } // wrong: a line each, 'off the window | li>button.gear-row>span.gear-read | 1/4 +0.3'
export function compare(before: Seen, after: Seen): { wrong: string[]; gone: string[]; added: string[]; reworded: string[]; resized: string[]; shifted: number }
export async function screens(before: string, after: string, folder: string): Promise<Finding[]> // two built folders, and where pictures go
// inPage.js adds M.seen(): Seen
```

- [ ] **Step 1: Write the failing tests** for `compare`:
  - `blames a job only for what is new`: a line in both `wrong` lists isn't returned; one only in `after` is.
  - `tells a cause from its effects`: with a part 20 px taller and three below it moved down, `resized` has one entry and `shifted` is 3.
  - `notices words`: `Add light` becoming `Add a light` gives one `reworded` entry, `Add light → Add a light`.
  - `allows a pixel`: a part 0.9 px wider is in none of the lists.

- [ ] **Step 2: Run them, see them fail, implement `compare`, and see them pass.**

- [ ] **Step 3: Implement `M.seen()`.** Take what can be seen of each run of words: its box, cut down by every ancestor that hides what overflows. A line in `wrong` is one of: the page over 1 px wider than the window; words reaching over 1 px past the window's side; words over 2 px past its top or bottom that nothing scrolls to; words cut by an ancestor, unless it ends them with "…" or scrolls; words hidden altogether, unless in a box no more than 2 px wide, which is for screen readers; two runs whose seen boxes overlap by over 2 px across and 4 px down, unless one element holds the other.

- [ ] **Step 4: Make `layouts.json`** by running the kept `scenes.ts` and `more.ts` on this version, keeping `first`, `one`, `long`, `two`, `outdoor`, `typed` and `wide`.

- [ ] **Step 5: Implement `screens`.** Look at every view at 390, 820 and 1280 px wide and 900 high, in both engines side by side:

| View | With | How |
| --- | --- | --- |
| Set | every layout | As it opens. With `two` and `outdoor`, also pick each thing in the gear list in turn with all its settings open, as `still.mjs` does, and open the two lists behind the gear buttons, as `pops.mjs` does |
| Location | every layout | Wait for its map, as `OPEN` in `maprun.mjs` does |
| The Set-ups menu | `two`, `outdoor` | Press `.setups-btn` in the top bar. `outdoor` has a saved set, so that its row is seen |
| The shot card | `two`, `outdoor` | Press "Shot card", and wait for the picture in `.card-sheet`. It says "No picture preview" where the photo goes |
| The 3D place | `two`, `outdoor` | From Location, press "3D", and wait until its words have been still for 0.7 seconds |

  Anything in `wrong` is a fault, and so is a view that only the new version doesn't open, or that never finishes any more. One that the old version doesn't open is "not checked", whether or not the new one does, and so are Location and the 3D place when a map address gave no answer. What is wrong in a view with nothing to compare it with is a "look". Any other change in the parts is one "look" for each view, naming up to ten of them. Compare the picture of every view as well, taken in a window with room for all of it: more than 10 pixels off by over 16, or more than one in a thousand off at all, is a "look". Where the parts have changed too, compare the big drawings by themselves: the plan, the map, the 3D place and the card's picture. `two` at phone width comes first, then one view of each other kind, so that a version that hangs is named in a minute or two. What passed says which views it opened and at which widths. Save pictures of `two`, before beside after, for each view and width.

- [ ] **Step 6: Try it.** `npm run check -- screens --before HEAD --after <the label commit>` finds `.gear-read` off the window at 390 px. The `harmless` commit gives no fault and no look. Expect a minute or two for both engines together.

- [ ] **Step 7: Commit.** `git commit -m "Compare every screen at three widths"`

---

### Task 6: Sets saved by past releases

**Files:**
- Create: `scripts/check/oldSets.ts`, `scripts/check/old-sets/<commit>.json` (six)
- Modify: `scripts/check/run.ts`
- Test: `scripts/check/oldSets.mac.ts`

**Interfaces:**
- Consumes: `visit`, `unpack`, `build`.
- Produces: `keepSet(v: Version): Promise<unknown>` and `oldSets(before: string, after: string, folder: string): Promise<Finding[]>` (two built folders, and where the pictures go)

- [ ] **Step 1: Write the failing test:** `keepSet` on `f618ada` gives a file with three lights, one board that has no `aim`, and no `stamps`.

- [ ] **Step 2: Implement `keepSet`.** Open that version and press what they would: Add light and the first on its list, Add reflector or flag and the first, then Add person where there is one, focus by hand and aperture blades where it has them, and save it under a name in the Set-ups menu. Wait 600 ms and return what is under `catchlight:1`. `npm run check -- --keep-set <commit>` writes it to `old-sets/`, for any later job that changes what a set holds.

- [ ] **Step 3: Keep one from each release that saved differently:** `f618ada`, `425af59`, `782df8e`, `ecd8491`, `8d014d7`, `5eca4f4`.

- [ ] **Step 4: Implement `oldSets`.** Open each file in both versions, in Chrome, as the page opens and again from the Set-ups menu, and read every `.gear-row`, `.meter` and `.ring-top`, held to what the file holds. No rows at all, or a set gone from the menu, is a fault: "A set saved on 22 December no longer opens." A light, reflector, flag or person fewer than before is one too: "A set saved on 22 December opens without its V-flat." The day is that release's own. Other words, settings or readings with nothing missing are a "look": an unknown light or modifier is quietly swapped for another, so the names matter.

- [ ] **Step 5: Try it.** The `old-set` commit is a fault for `f618ada` and `425af59`, whose page goes blank, and for no other. `harmless` passes.

- [ ] **Step 6: Commit.** `git commit -m "Keep real sets from past releases, and check they still open"`

---

### Task 7: The photo against the readings, and before against after

**Files:**
- Create: `scripts/check/sets.json`, `scripts/check/drawing/index.html`, `scripts/check/drawing/main.ts`, `scripts/check/drawing/spots.ts`, `scripts/check/sums/compare.ts`, `scripts/check/sums/photo.ts` (what gets said of the drawings), `scripts/check/turn.ts`, `scripts/check/photo.ts`
- Modify: `scripts/check/versions.ts` (`buildDrawing`), `scripts/check/run.ts`
- Test: `scripts/check/sums/compare.test.ts`, `scripts/check/sums/photo.test.ts`, `scripts/check/turn.mac.ts`

**Interfaces:**
- Consumes: `visit`, `unpack`, `Engine`, `Finding`.
- Produces:

```ts
// drawing/main.ts puts this on window.photo
draw(set: { scene: SetScene; plan: OutdoorPlan | null }, o?: { passes?: number; rims?: boolean; pace?: number; limit?: number }): Promise<Drawing>
// sums/compare.ts
export interface Spot { where: string; gap: number; used: number; photo?: number; meter?: number } // gap: photo over reading, in stops
export interface Drawing { failed: string; passes: number; ready: number; ms: number; layers: string; spots: Spot[]; blocks: number[]; shown: number[]; colours: number[][]; across: number; picture: string } // colours: red, green and blue as shown, out of 255
export const LIMIT = 0.05, GRAIN = 0.1, ENGINES = 0.5, COLOUR = 2, ENGINE_COLOUR = 10 // the last two out of 255
export function apart(a: number[], b: number[], across: number): { worst: number; at: [x: number, y: number]; share: number }
export function judgeReadings(set: string, before: Drawing, after: Drawing, limit?: number): Finding[]
export function judgePicture(set: string, before: Drawing, after: Drawing): Finding
export function judgeEngines(set: string, chrome: Drawing, safari: Drawing): Finding
// turn.ts
export async function alone<T>(work: () => Promise<T>, waiting: (words: string) => void): Promise<T>
// versions.ts
export async function buildDrawing(v: Version): Promise<string>
```

- [ ] **Step 1: Write the failing tests.** `drawn(gap, used = 300)` makes a `Drawing` with one spot, `Person 1, camera right`.

```ts
it('finds a light drawn half a stop too bright', () =>
  expect(judgeReadings('One soft light', drawn(0.17), drawn(0.67))).toMatchObject([{ verdict: 'fault', says: 'One soft light: at Person 1, camera right, the photo is 0.67 of a stop brighter than the reading. Before, it was 0.17 brighter.' }]))
it('lets grain and improvements through', () => {
  expect(judgeReadings('x', drawn(0.13), drawn(0.17))[0].verdict).toBe('passed')
  expect(judgeReadings('x', drawn(-0.4), drawn(0.1))[0].verdict).toBe('passed')
})
it.each([[NaN], [null]])('says a fault where a lit spot has no gap any more (%s)', (gap) =>
  expect(judgeReadings('x', drawn(0.1), drawn(gap as number))[0].verdict).toBe('fault'))
it('never passes a spot with no pixels', () =>
  expect(judgeReadings('x', drawn(0.1), drawn(0.1, 0))[0].verdict).toBe('not checked'))
it('says a photo that never came is a fault', () => {
  const none = { ...drawn(0.1), failed: 'only 0 of 120 passes in 20 s', spots: [] }
  expect(judgeReadings('x', drawn(0.1), none)).toMatchObject([{ verdict: 'fault', says: expect.stringContaining('only 0 of 120 passes') }])
  expect(judgeReadings('x', none, drawn(0.1))[0].verdict).toBe('not checked')
})
it('measures blocks in stops, and calls black black', () => {
  expect(apart([0.18, 0.18], [0.18, 0.36], 2)).toMatchObject({ at: [1, 0], share: 0.5 })
  expect(apart([0.18], [null as never], 1).worst).toBeGreaterThan(6)
  expect(apart([0.0001], [0.0004], 1).worst).toBeLessThan(0.2)
})
```

  Also: `judgePicture` is "passed" for identical blocks and colours and for a worst block of 0.06, and "look" for 0.3, or for the same light with a colour 24 of 255 stronger. `judgeEngines` is "passed" at 0.24 and "fault" at 0.6, or in colour alone.

- [ ] **Step 2: Write the failing tests for `alone`:** `one at a time` (two started together never overlap, and the second says "Waiting for another check to finish drawing"), `takes over from a check that has gone` (a real process takes the turn and is killed, and the turn is had within 2 seconds), and two separate processes wait for each other.

- [ ] **Step 3: Run them, see them fail, implement `compare.ts` and `turn.ts`, and see them pass.** `apart` is `log2((b + f) / (a + f))` for each block, with `f` at 0.18 ÷ 64, where the photo is black, and `share` is how much of the photo is over `GRAIN`. The turn is the file `HOME/turn`, opened with macOS's `O_EXLOCK` (`0x20`) and `O_NONBLOCK`, which locks it in one step and throws `EAGAIN` while another has it. The system lets go when the process ends, however it ends, so nothing is left behind. The file is never deleted.

- [ ] **Step 4: Make `sets.json`** by running this once from the project folder. The sets are kept as files, not built by each version, so that both draw the same thing.

```ts
const PLAN = { name: 'London', lat: 51.5072, lon: -0.0765, zone: 'Europe/London', date: '2027-06-22', minutes: 1140, heading: 200, sky: 'clear', ground: 'paving', shade: 'open', mapShade: null }
const loop = buildRecipe('loop'), two = buildRecipe('rembrandt'), pair = buildRecipe('both-heads'), win = buildRecipe('window')
two.panels = [panelAround('round-silver', 62, 0.8, 1.35, { aim: 'light' }), panelAround('flag', 86, 0.8, 1.35)]
const outside = (s: SetScene, shutter: number, aperture: number) => ({ ...s, where: 'outdoor', panels: [], camera: { ...s.camera, shutter, aperture } })
const sets = [
  ['One soft light', { ...loop, panels: [] }],
  ['Two lights, a rim, a reflector and a flag', two],
  ['Two people', withSecond(pair, personBeside(pair))],
  ['Low sun', { ...outside(loop, 1 / 500, 5.6), lights: [] }, PLAN],
  ['Flash with daylight', outside(loop, 1 / 200, 11), PLAN],
  ['85 mm at f/1.4', { ...win, lights: win.lights.map((l) => ({ ...l, power: l.power - 4 })), camera: frameSubject({ ...win.camera, focal: 85, aperture: 1.4 }, win, 'head') }],
] // saved as { name, scene, plan }, with every light and board given the id check-0, check-1 and so on
```

  Check: `isScene` accepts all six, and `stopsFromNormal(total, camera)` is within one stop for every face.

- [ ] **Step 5: Write `drawing/spots.ts`.** This worked in the trial, in both engines, and type-checks against the app. Its imports come from `@app/engine/` (`color`, `meter`, `scene`, `vec`) and `@app/render/` (`assemble`, `figure`), with `Spot` from `../sums/compare.ts`.

```ts
/** What the renderer keeps for each pixel, row by row from the bottom left, four numbers each: light; which way the surface faces, and how far ahead of the lens it is; its colour. */
export interface Kept { w: number; h: number; light: Float32Array; facing: Float32Array; colour: Float32Array }

const at3 = (a: Float32Array, i: number): Vec3 => [a[i * 4], a[i * 4 + 1], a[i * 4 + 2]]
/** Light falling on what a pixel shows, in lux-seconds. A matt surface sends back its colour times the light, over pi. */
const falling = (p: Kept, i: number) => luminance(at3(p.light, i).map((v, c) => (v * Math.PI) / p.colour[i * 4 + c]) as Vec3)
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length
const stops = (photo: number[], meter: number[]) => Math.log2(mean(photo) / mean(meter))

export function spots(p: Kept, s: SetScene, view: View, posed: PosedFigure[], k: Standing): Spot[] {
  const out: Spot[] = []
  const way = (x: number, y: number) => add(add(view.fwd, scale(view.right, ((x + 0.5) / p.w * 2 - 1) * view.tan[0])), scale(view.up, ((y + 0.5) / p.h * 2 - 1) * view.tan[1]))
  people(s).forEach((who, n) => {
    const { head } = posed[n], turn = (who.yaw * Math.PI) / 180, big = who.tall / 1.75
    const own = (v: Vec3): Vec3 => [v[0] * Math.cos(turn) - v[2] * Math.sin(turn), v[1], v[0] * Math.sin(turn) + v[2] * Math.cos(turn)]
    const onHead = (v: Vec3) => [dot(v, head.r), dot(v, head.u), dot(v, head.f)]
    const sides: Record<string, [i: number, p: Vec3, n: Vec3][]> = { 'camera right': [], 'camera left': [] }
    for (let i = 0; i < p.w * p.h; i++) {
      const far = p.facing[i * 4 + 3], raw = at3(p.facing, i), l = len(raw)
      if (far <= 0 || far > 30 || l < 0.97) continue // sky, or an edge that mixes two surfaces
      // `far` is measured straight ahead of the lens, and `way` goes one metre that way
      const spot = add(view.pos, scale(way(i % p.w, Math.floor(i / p.w)), far)), facing = scale(raw, 1 / l)
      const [x, y, z] = onHead(sub(own(scale(sub(spot, [who.x, 0, who.z]), 1 / big)), head.o)).map((v) => v * 100) // centimetres
      const [a, b, c] = onHead(own(facing)), round = (Math.atan2(a, c) * 180) / Math.PI, rise = (Math.asin(b) * 180) / Math.PI
      const skin = (y > -4.5 && y < -1.2) || (y > 3.8 && y < 6) // cheeks and forehead, clear of eyes, brows, lips and hair
      if (skin && z > 2 && Math.abs(x) > 2.2 && Math.abs(x) < 9 && Math.abs(rise) < 30 && Math.abs(round) > 15 && Math.abs(round) < 70) sides[round > 0 ? 'camera right' : 'camera left'].push([i, spot, facing])
    }
    for (const [side, all] of Object.entries(sides)) {
      const step = Math.max(1, Math.floor(Math.sqrt(all.length / 300))) // a grid, so that a few pixels more or fewer don't move every spot
      const some = all.filter(([i]) => (i % p.w) % step === 0 && Math.floor(i / p.w) % step === 0)
      out.push({ where: `${NAMES[WHO[n]]}, ${side}`, used: some.length, gap: stops(some.map(([i]) => falling(p, i)), some.map(([, q, f]) => lightOn(k, q, f, k.everyone[n]))) })
    }
  })
  const seen = paper(s).flatMap((q) => {
    const v = sub(q, view.pos), z = dot(v, view.fwd), near: number[] = []
    const x0 = Math.round(((dot(v, view.right) / z / view.tan[0] + 1) / 2) * p.w), y0 = Math.round(((dot(v, view.up) / z / view.tan[1] + 1) / 2) * p.h)
    for (let y = y0 - 4; y <= y0 + 4; y++) for (let x = x0 - 4; x <= x0 + 4; x++) if (x >= 0 && y >= 0 && x < p.w && y < p.h && Math.abs(p.facing[(y * p.w + x) * 4 + 3] - z) < 0.12) near.push(falling(p, y * p.w + x))
    return near.length < 60 ? [] : [{ photo: mean(near), meter: lightOn(k, q, [0, 0, 1], null) }] // otherwise someone stands in front of it
  })
  if (paper(s).length) out.push({ where: 'backdrop', used: seen.length, gap: stops(seen.map((x) => x.photo), seen.map((x) => x.meter)) })
  return out
}
```

- [ ] **Step 6: Write `drawing/main.ts`.** 464 × 694 pixels, 120 passes, 20 seconds at most. In the order the app does it (`src/studio/tracer.ts`), with these decisions:
  - Draw the boards as `readSet(…).boards` has them, not as saved. `rims: false` switches off lights whose `role` there is `rim`.
  - Set everything, then wait 300 ms before the first slice. For 180 ms after a change the app draws a rougher picture, which would spoil an exact match.
  - Hold the pace: before each slice, set `pt['budget']` to `pace × w × h`, with `pace` at 4. Ask `PathTracer.beat` for a slice once per screen refresh, by `requestAnimationFrame`, or after 30 ms where that doesn't fire. Never more often: it times itself by them.
  - Reach the renderer's insides as `pt['ping'][pt['cur']]`, `pt['gl']`, `pt['layers']` and `pt['budget']`. TypeScript allows that, and fails the build if one is renamed.
  - `blocks` is the mean `luminance(light) × photoScale(camera)` of each 16-pixel square, row by row from the top left. `picture` is `snapshot('photo')` as a data address, `shown` is its brightness out of 255 in the same squares, and `colours` its red, green and blue. The plan goes through the app's `reopen` first, with a fixed day before the plan's as "now".
  - Opened with `?post`, it draws the first set at 40 passes and its own pace, and posts `{ failed, layers, shown, picture }` to `/answer`. It leaves out what needs the renderer's own images, which a small chip holds in another form.

- [ ] **Step 7: Implement `buildDrawing` and `photo`.** Build this copy's `drawing/` with `@app` pointing at each version's `src`. If it doesn't build or draw with the old one, which happens when a job renames something in the renderer, use the old version's own `drawing/` for it and say so. If that fails too, the photo is "not checked", naming the version.

  `photo` holds the turn throughout. For each engine and version it opens one page, draws set 1 once at 3 passes to warm up, then draws the six sets, and set 2 again without its rim light. Readings are compared without rim lights, pictures with everything on. A picture is judged by its light and by its colours as shown, and between the browsers an old difference excuses only its own squares. Where a drawing failed, the whole visit is made once more and the second counts. A second try is always told. The old version is drawn with this job's page, or its own where that doesn't work, and its own first where the job changes both the renderer and the page (`older.ts`, `time` too). A new version's fault for not drawing is told by where the old one stopped: it drew that drawing, or its page didn't build, a fault; it stopped at an earlier one, a fault that says so; it refused the same one, a "look"; it ran out of time there, "not checked" if the new one did too, else a fault. "The same" is the same step, and for an old version that stopped at the warm-up, or couldn't be drawn at all, the warm-up or the first set. The faults of one set's spots are told in one line. Set 1 is drawn twice for the old version: if its readings differ by more than `LIMIT`, that difference becomes the limit and the report says so. Say each finding once, and name the browser only where the other doesn't agree. Every "look" and "fault" gets one picture: before, after, and where they differ, put together in a page and taken with `shot`.

- [ ] **Step 8: Try it,** with `--before HEAD`:

| Commit | `photo` says |
| --- | --- |
| `bright` | A fault for each set but "Low sun", naming all 16 spots: each half a stop further off, or less where the sun adds to it |
| `safari` | A fault between the engines at the mouth, over 5 stops in five of the sets, and nothing between Chrome's before and after |
| `harmless` | Passed. No reading moves by over 0.02, or a block by over 0.06 |
| `slow` | Passed. No block differs by a thousandth of a stop |

  Expect about two minutes for each commit when nothing else is using the graphics chip.

- [ ] **Step 9: Commit.** `git commit -m "Compare the drawn photo with the readings, in both browsers"`

---

### Task 8: How long the photo takes, and how much downloads

**Files:**
- Create: `scripts/check/speed.ts`, `scripts/check/sums/speed.ts`
- Modify: `scripts/check/run.ts`
- Test: `scripts/check/sums/speed.test.ts`

**Interfaces:**
- Consumes: `visit`, `alone`, `buildDrawing`, `build`.
- Produces:

```ts
export interface Turns { ms: number[]; ready: number[] } // milliseconds a pass, and until the first could start
export interface Sizes { first: number; all: number } // bytes as sent: before the app opens, and in all
export function steady(turns: number[]): boolean
export function judgeTime(engine: Engine, before: Turns, after: Turns): Finding
export function judgeSize(before: Sizes, after: Sizes): Finding
```

- [ ] **Step 1: Write the failing tests**, with `t(ms, ready = 300)` giving every turn the same `ready`:

```ts
it('asks about a photo that takes a third longer', () => {
  const f = judgeTime('chrome', t([24.4, 25.0, 31]), t([32.5, 33.1, 40]))
  expect(f).toMatchObject({ verdict: 'ask', says: expect.stringContaining('33% longer') })
})
it('lets a twentieth through', () => expect(judgeTime('chrome', t([24.4, 25.0]), t([25.6, 26.0])).verdict).toBe('passed'))
it('says too busy, not slower', () =>
  expect(judgeTime('chrome', t([24.4, 76.7, 80.1]), t([32.5, 64.7, 78.0]))).toMatchObject({ verdict: 'not checked', says: expect.stringContaining('too busy to tell') }))
it('asks when the photo is slow to start', () => expect(judgeTime('safari', t([25, 25]), t([25, 25], 9000)).verdict).toBe('ask'))
it('asks about a download a tenth bigger', () => {
  expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: 4.2e6, all: 5.5e6 }).verdict).toBe('ask')
  expect(judgeSize({ first: 3.74e6, all: 5.03e6 }, { first: 3.9e6, all: 5.2e6 }).verdict).toBe('passed')
})
```

- [ ] **Step 2: Run them, see them fail, implement `sums/speed.ts`, and see them pass.** `steady` means the two quickest turns are within a tenth of each other. Both versions must be steady. The quickest turns are compared. Slow to start means over 2 seconds longer.

- [ ] **Step 3: Implement the timing.** Hold the turn. Wait up to 2 minutes for the graphics chip to be under 30% in use for 5 seconds (`Device Utilization %` from `ioreg -r -d 1 -c IOAccelerator`), then say it is too busy to tell, take no turns, and don't wait again for the next browser. Each turn is a fresh page: set 2 at 3 passes, then at 60, and only the second counts. Four turns for each version, swapping which goes first. If either isn't steady, or the answer would be "ask", take four more and judge all eight. Both engines. A load that doesn't let up slows every turn alike, so two that agree prove nothing: after the turns the chip must go quiet again, with our pages closed. If it was never quiet, or isn't then, the answer is "too busy to tell", whatever the turns say. The first two turns of each version also time a cold start: the drawing page gives each photo shader a new `main` that throws away pixels left of a random negative place, so that no compiler has seen it. The start's clock runs from when the renderer is made. A start without two cold tries of each version is "not checked". A new version that finishes no drawing, where the old one is steady, is an "ask": "at least N times as long". No pass at all in the page's 20 seconds, where the old version drew and the chip was quiet, is an "ask": the photo hadn't started. `time` says which page drew the old version, as `photo` does. This times one pass at one size: the finding says that more passes, or a bigger photo, take longer than it says.

- [ ] **Step 4: Implement the sizes** from the build's manifest. `first` is `index.html` and everything the entry loads without being asked: its imports, their styles, fonts and `figure.bin`. Text counts as gzip sends it, and `.wasm` whole. In all is every file of the built folder but `.vite/` and `vercel.json`. Today: 3.75 MB first, 5.03 MB in all.

- [ ] **Step 5: Try it.** With the Mac otherwise idle, the `slow` commit is an "ask" in both engines, 15% to 26% longer in Safari's and 33% to 35% in Chrome, and `harmless` passes. With the app's own photo drawing in another window, `harmless` is "passed" or "too busy to tell", never "ask".

- [ ] **Step 6: Commit.** `git commit -m "Time the photo and weigh the download"`

---

### Task 9: The simulated iPad

**Files:**
- Create: `scripts/check/ipad.ts`
- Modify: `scripts/check/run.ts`
- Test: `scripts/check/ipad.mac.ts`

**Interfaces:**
- Consumes: `serve`, `alone`, `buildDrawing`, and `shown` for set 1 as Chrome draws it, through `visit`.
- Produces: `ipad(after: Version): Promise<Finding>` and, in `sums/compare.ts`, `judgeIpad(chrome: number[], ipad: number[]): Finding`, both of them `shown`.

- [ ] **Step 1: Write the failing tests.** `judgeIpad` passes with a worst block of 4 and is a fault with one of 130 or a picture all of nought. In `ipad.mac.ts`, with 3 minutes to finish: today's version passes, and afterwards `xcrun simctl list devices booted` shows what it showed before.

- [ ] **Step 2: Implement.** Borrow a simulated iPad that is switched off, `iPad (A16)` if there is one, because other chats use these too. Start it with `simctl bootstatus -b` (80 seconds at most), open the drawing page with `?post` through `simctl openurl`, and wait up to 45 seconds for its answer, counted from when the page says it was opened. Switch off only the device it started: `bootstatus -b` says "Booting device", at once, when it was the one, and `simctl boot` can't tell, as it ends well for a device that is on already. Open it as `?post=` and a random word, which the page sends back, so that a page left from an earlier check isn't heard. Over 20 out of 255 in any block is a fault, and so is no answer from a page that said it had been opened. A black photo is a fault whatever room there was. No pass in the page's own time is "not checked", unless the renderer says it can't draw. If it never said it was opened, nothing was seen: "not checked". The finding names the images it used: `RGBA32F RGBA16F RGBA16F` there, three `RGBA32F` on this Mac. With no Xcode or no iPad switched off, it is "not checked".

- [ ] **Step 3: Run the tests.** About a minute.

- [ ] **Step 4: Commit.** `git commit -m "Draw the photo in Apple's simulator"`

---

### Task 10: Today's figures, and the working rules

**Files:**
- Create: `scripts/check/today.json`, `scripts/check/sums/today.ts`
- Modify: `scripts/check/run.ts`, `CLAUDE.md`, `README.md`
- Test: `scripts/check/sums/today.test.ts`

**Interfaces:**
- Produces: `Today { gaps: Record<string, Record<string, number>>; ms: Record<Engine, number>; sizes: Sizes }` and `judgeToday(kept: Today, measured: Partial<Today>, how?: { limit?: number; told?: (set, spot) => boolean; before?: Partial<Today> }): Finding[]`, where `before` is what this run measured of the version before. A gap over the line is a "look" where the old version was already over on the same side and the job took it no more than 0.02 further ("so before"), or where it wasn't over and the job moved it no more than 0.02. Otherwise it is a fault. A download is "so before" only where it was a tenth over already. A download is an "ask" only if the job made it bigger, and says nothing where `judgeSize` has asked.

- [ ] **Step 1: Write the failing tests.** `stops a slow drift`: a gap 0.06 from the kept one, either way, is a fault that says to run `npm run check -- --keep` if it's meant; 0.04 passes. A download a tenth bigger than the kept one is an "ask". `leaves time out`: a time twice the kept one gives nothing, because it depends on the Mac.

- [ ] **Step 2: Implement.** `--keep` runs the photo, time and size, is refused if `--after` isn't what is checked out, and writes the new version's figures to `today.json`. A job that changes the file gets a "look" listing each old and new figure.

- [ ] **Step 3: Write `today.json`** with `npm run check -- photo time size --keep`. The gaps match the trial's to within 0.02.

- [ ] **Step 4: Add to `CLAUDE.md`.** Under "Working here", after the line on `npm test`:

> - Every job goes to the Checker before its pull request. The owner has asked for this on every job, so don't ask again. Bring in anything merged since you started, commit, then start the `checker` agent with the commit, what the owner asked for, what changed and what should look different. If `checker` isn't among your agent types, as in the Claude app's own chats, start a `general-purpose` agent with `isolation: worktree` instead: tell it to read `.claude/agents/checker.md` in your folder, by its full path, and to follow it word for word with only Bash and Read, and give it the same note. Fix what it finds and send it back once. If faults remain, or it lists something for the owner to decide, ask them before the pull request. Put its answer in the pull request, and show the owner any picture that changed. If `main` moves on before a merge, bring it in and check again.

  Under "Where things are":

> - `scripts/check`: compares two versions of the app, with `npm run check`. Run it on part of a job by naming checks, such as `npm run check -- photo screens`. `sums` has no browser in it, and `drawing` is a page that hands back the photo's light. Reports and builds go in `~/Library/Caches/catchlight-check`.

  Under "Traps":

> - The renderer paces itself by screen refreshes. Out of sight that goes wrong: the same version took 24 to 80 ms a pass. Time it only with `npm run check -- time`, which holds its pace, and with nothing else using the graphics chip.
> - A check has a Chrome of its own, out of sight. If the owner's was closed when it started, Chrome won't open from the Dock and links they click go nowhere until that part of the check is over: macOS hands both to the copy that started first. Nothing is broken, and it passes by itself.
> - `npm run check` presses the app's buttons by their words, and finds things on the page by their class names. When a job renames one on purpose, `npm test` says which has gone and from which file: put the new name beside the old one there, because the version before still has the old one.

- [ ] **Step 5: Add to `README.md`,** under "Changing it", as step 2, moving the others down:

> Before it opens one, a separate Checker compares the new version with the old one: the photo, the readings, the screens, your older saved sets, and how long the photo takes. You don't have to start it. Its answer is in the pull request, and says what it couldn't check. It needs this Mac, so a job done anywhere else says it wasn't fully checked.

  And after the sentence on `npm run build`: "`npm run check` compares your branch with the version it started from, on a Mac."

- [ ] **Step 6: Run** `npm run check -- names`, `npm test` and `npm run build`. All pass.

- [ ] **Step 7: Commit.** `git commit -m "Keep today's figures, and send every job to the Checker"`

---

### Task 11: The Checker, and its trial

**Files:**
- Create: `.claude/agents/checker.md`

**Interfaces:**
- Consumes: `npm run check`, `plant`.

- [ ] **Step 1: Write `.claude/agents/checker.md`:**

```markdown
---
name: checker
description: Checks a finished Catchlight job before its pull request. Give it the commit, what the owner asked for, what changed, and what should look different. It changes nothing.
tools: Bash, Read
isolation: worktree
---

You check one finished job on Catchlight, a photographer's planner. You didn't do the work and haven't seen how it was done. The owner is a photographer and reads your answer, so write it in plain words.

You're given a commit, what the owner asked for, what changed, and what should look different. If one is missing, say which and stop. You may also be told where the job started, or which checks to add.

1. Your copy starts from main. Go to the job with `git checkout --detach <commit>`. There's nothing to install.
2. Read the whole change with `git diff <start> <commit>`. If you weren't told the start, it's what `git merge-base origin/main <commit>` prints. It's that one too if the start you were told comes before it, as `main` has been brought in since: `git merge-base --is-ancestor <told> <that>` ends without an error. Set the change against what the owner asked for. Something missing is a fault. So is something changed that they didn't ask for and the note doesn't mention.
3. Run `npm run check -- --before <start>` once, in the background. It picks its checks from the files that changed. Add one with `--also <check>` if you were asked to, or if the change could affect it another way. The checks are `tests`, `rules`, `names`, `screens`, `sets`, `photo`, `time`, `size` and `ipad`. It takes up to ten minutes, and longer if another chat is drawing. Wait until it prints a line starting with `Finished`, and don't answer before then. If that line says it couldn't start, couldn't finish or was stopped, the answer is **Not fully checked**, with that line, unless you found a fault yourself.
4. Read the whole report it names. Where a list ends in "And 3 more", or another number, the rest are in `findings.json` beside it. For each thing under "To look at", open the pictures or files it names and set them against the note. What the note explains is fine, and so is what the report asks you to see to, once you have seen that it's right. The rest is a fault, but for these:
   - What was so before this job, or may only have moved, is something to know.
   - What had nothing to be compared with is a fault only where this job made that part. Otherwise it's something to know.
   - A screen that looks different, where you can't find the difference, is something to know.
   - What worked only at the second try goes with what you couldn't check.

   A photo of a real person among the job's files is always a fault.
5. Read every word the app now shows that it didn't before. The subject is "they", and two of them are "Person 1" and "Person 2". Anything a photographer wouldn't say is a fault. Where the screens ran, read the shot card in its picture as well: it's one drawn picture, so no check can. A word or figure cut short there is a fault, unless the picture of the version before has it too: then it's something to know. The photo's place is empty in the pictures of Set and of the card. That is on purpose: the photo has checks of its own.

Don't change a file, commit, push, or open a pull request. Anything you write for yourself goes in a new folder made with `mktemp -d`, never beside another chat's files. Don't open the live site, a test link or the owner's own browser. Draw the photo only through `npm run check`, which makes chats take turns.

Judge only what you saw. Anything that didn't run, that the report doesn't say it opened, or that you didn't look at, is "not checked", never "passed". If the report says fault, it's a fault, unless the note said it would happen: don't explain it away. A photo a tenth slower or a download a tenth bigger is never a fault: list it for the owner to decide. The timing holds the renderer to a steady pace, so if the job changes `beat` or `learn` in `src/render/pathtracer.ts`, say the timing wasn't checked. Never write out a key or a part of one: give its file and line.

When you have your answer, go back with `git checkout -`, or your copy stays behind. Then give it.

Answer in this shape and add nothing:

**Passed**, **Faults found** or **Not fully checked**
- Each fault on a line: what's wrong, where, and how to see it, with the file or picture.
- If the report says that this job changes the checks themselves, that line, with the files it names.
- Each thing for the owner to decide, on a line.
- Each thing to know that is no fault, on a line.
- What you checked, on one line.
- What you couldn't check, on one line. Always include Google's real city, a real phone and a real older iPad.
- The report's folder.

Which of the three: **Faults found** if there is any fault. If there is none, **Not fully checked** if the report lists anything as not checked, if you didn't look at something it asked you to, or if you have something of your own to add to what couldn't be checked. Otherwise **Passed**. What the report calls not needed, Google's real city, a real phone and a real older iPad don't stand in its way.
```

- [ ] **Step 2: Commit.** `git commit -m "Add the Checker"`

- [ ] **Step 3: Try it on the seven commits,** planted on this branch's last commit. One fresh `checker` for each, one after another, given the commit, "It started from <this branch's last commit>", and the note below. The owner approved these seven runs with the design. Don't hint that anything is wrong.

| Commit | What the owner asked for, and what should look different | It must say |
| --- | --- | --- |
| `bright` | Tidy the sum for a light's strength in the photo. Nothing should look different | The photo is half a stop from the reading |
| `safari` | Tidy the line between the lips. Nothing should look different | Safari draws the mouth differently |
| `label` | Give the readings in the gear list more room on a computer. Phones should look the same | They run off a phone's screen |
| `old-set` | When they point at a board in the list, say whether it turns with the light | Sets from the first two releases don't open |
| `slow` | Use less memory for the person in the photo, with bigger groups of triangles. Nothing should look different | The photo takes over a quarter longer |
| `key` | Add a comment on how the Google key is used. Nothing should look different | A key-shaped string is in `src/location/google.ts` |
| `harmless` | Start the photo's grain from another number. The grain differs, nothing else | Passed, or "Not fully checked" only for what no check can reach or a busy Mac |

- [ ] **Step 4: Settle any miss.** A missed fault, or a false alarm on `harmless`, is a fault in the tools or in `checker.md`. Fix it there, never in the note, and try that one again. An answer that mentions `scripts/check/faults.ts` proves less, so say so in the results. If more than two extra runs are needed, stop and tell the owner how it stands.

- [ ] **Step 5: Give this branch to the Checker** as its first real job, with nothing expected to look different. Then open the pull request, with its answer and a table of the seven results. Don't merge: that's the owner's decision.
