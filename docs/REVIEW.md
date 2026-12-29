# Full repository review (review session, 28/10/2026)

*A dated journal of two reviews (28/10/2026 and 09/12/2026): file names, sizes and "Remaining to do" are
those of those days, and several points have been dealt with since. The current rules are in
`docs/ENGINEERING.md`, the current state in `docs/PLAN.md`.*

Goal: a clean, readable, safe and evolvable repository, **with no visible change of behaviour** (no
new feature, no change to the game rules). This document holds the initial state, the plan by
batches, the invariants, the bugs found and fixed, the refactorings, the security points and what
remains to be done.

## Initial state

- Branch `claude/great-cori-0k20w7` at commit `7fb21ea`. `npm run typecheck` green, `npm test`
  green (without ROMs: 38 ROM tests skipped; with the ROMs in `roms/`: all green too).
- npm monorepo, strict TypeScript (`noUncheckedIndexedAccess`), ≈ 32,600 lines of TS:
  `packages/engine` 4,635, `packages/ai` 1,550, `packages/rom` 7,522, `packages/online` 1,229,
  `apps/web` 17,486 (of which ≈ 4,550 of translations), `supabase/functions` 148.
- Dependencies between packages: `engine` ← `ai` ← `online` ← `web`; `rom` ← `web` (`rom` depends only
  on `engine`). The edge functions embed `online` + `ai` + `engine` (`npm run build:functions`). In
  `apps/web/src`, the import graph is layered (brand, i18n, render, game, editor, rom, ui, main) with
  no cycle spotted.
- Quality already good: 10 `any` in all, no `@ts-ignore`, no `eslint-disable`, little duplication (two repeated
  windows: `rom/m4a.ts`/`rom/sseq.ts` 605-612/573-581 and `rom/aw1.ts`/`rom/aw2.ts` 46-56/43-54).
- Weak points spotted:
  - **Files too big / mixed responsibilities**: `apps/web/src/ui/editor-ui.ts` (1,441 lines, one class;
    `key()` is ≈ 300 lines), `apps/web/src/main.ts` (1,112 lines: global state in `let`, two screen
    classes, ROM wiring, history, startup), `apps/web/src/render/battle-scene.ts` (1,073),
    `packages/ai/src/ai.ts` (846), `packages/engine/src/game.ts` (751, `doMove` ≈ 140 lines).
  - **Many non-null assertions** (`!`): `rom/sseq.ts` 44, `engine/game.ts` 32, `ai/ai.ts` 32,
    `rom/m4a.ts` 31… To be replaced where a guard already exists, without changing the flow.
  - **Exports never used elsewhere** (raw list by name, to be checked): `engine` `tagStars`, `combatRole`,
    `comTowers`, `dialogueCondHolds`, `structureCore`, `structureActsFor`, `spawnUnit`, `moveBudget`;
    `online` `setupMap`, `MAX_*`; `rom` `readDsBackdrop`, `blz`, `findTextBanks`, `dsFace`,
    `readDialogueScript`, `checkPlayable`; `web` `customValue`, `formatTime`, `touchFirst`, `pixelUrl`,
    `frameRows`, `buildEmblem`, `drawMap`, `pingPong`, `mapThumbnail`, `drawArrow`, `missionSource`,
    `clearMissions`, `pickFiles`, `droppedFiles`. Exported types are part of the API and stay.
  - **Security**: Supabase REST client without an SDK (`packages/online/src/supabase.ts`); complete RLS
    on `profiles`, `maps`, `ratings`, `runs`, `reports`; `security definer` SQL functions; edge functions
    (`publish-map`, `submit-run`) with the service_role key on the server side only; no secret in the
    repository (the anon key in `apps/web/.env.production` is public by design). To be checked in detail:
    input validation of the edge functions (`cleanMeta(body.meta as never)`), encoding of PostgREST URL
    parameters, unescaped `ilike` in `search_maps`, size limits, CORS.
  - **Costly paths**: AI (`distanceField`, `danger`, `rollout`); rendering (`board.ts`, `battle-scene.ts`);
    extraction (`art.ts`, `sseq.ts`, `m4a.ts`). No optimisation will be claimed without a measurement.

## Invariants (never to be broken)

1. **Determinism of the engine and the AI**: ranked games replayed and verified on the server
   (`packages/online/src/validate.ts`). Same order of calls to the random generator (`rng.ts`), same
   roundings, same AI choices. Golden references: `scratchpad/golden/replay.ts` (move-by-move hash of
   AI-vs-AI games on the demo maps and ≈ 30 missions of the three ROMs, 5 seeds/levels) and
   `scratchpad/golden/extract.ts` (hash of everything `readRom` returns). Any difference = regression.
2. **Player data**: save formats (`awm.settings`, `awm.save` in localStorage, `awm-online-local`,
   `awm-online-session`, `awm-published`), IndexedDB `awm-maps` and `awm-rom` (stores `roms`,
   `romBytes`), OPFS, `@awm/*` identifiers, `MapDef` / `.awm.json` format (`formatVersion`). If ROM
   extraction changes its result: increment the version of the reader concerned (`EXTRACT_VERSION`).
3. **Database**: never any deletion of data; any schema change = a new migration
   `supabase/migrations/<timestamp>_<name>.sql`.
4. **Test and tool hooks**: `window.awm` (and `awmMusic`, `awmOnline`, `awmEditor`), `.romfile`,
   `[data-cmd="play"]`, `[data-entry=…]`, `.ew-progress` (+ class `busy`), `.mapcard`, the 104
   `data-cmd` values, the `data-*` read by the tests; title, menu, import screen.
5. **iOS**: no `accept` attribute on file fields (`acceptAttr` in `ui/import-screen.ts`).
6. Never any ROM or extracted data in the repository; never anything from the private branches of the original repository.
7. No new heavy dependency; no pull request; no push to `production`.
8. If the engine, the AI or `packages/online` change: **redeploy the edge functions**.

## Batches (order), common instructions and acceptance criteria

Instructions common to every batch: bugs first, then structure, then style; visible behaviour unchanged;
no renaming of a public export without updating all the callers in the repository (`grep -rn` over the
whole monorepo); comments in English, precise, not paraphrasing the code; no dependency added; `npm run
typecheck` and the package tests green; report: changes and reasons, points seen but not fixed, results
of the checks.

| Batch | Scope | Own checks |
| --- | --- | --- |
| A | `packages/engine` | package tests; `replay.ts` golden reference identical |
| B | `packages/rom` | package tests with ROMs; `extract.ts` golden reference identical (otherwise reader version) |
| C | `packages/online` + `supabase/` (edge functions, migrations) | package tests; `npm run build:functions`; new migration only if necessary |
| D | `packages/ai` (after A) | package tests; `replay.ts` golden reference identical |
| E | `apps/web` rendering and audio (`render/`, `audio/`, `brand/`) | typecheck, web tests |
| F | `apps/web` interface and startup (`ui/` except editor, `main.ts`, `settings.ts`, `game/`, `rom/`, `online/`, `input/`) | typecheck, web tests, Playwright test |
| G | `apps/web` editor (`editor/`, `ui/editor-ui.ts`, `render/editor-board.ts`) | typecheck, web tests |
| H | End: full suite, builds, real-world test, documentation | `npm test`, `npm run build`, `build:single`, `build:functions`, Playwright |

Acceptance criteria for a batch: typecheck and tests green; golden references identical (A, B, D); diff
reviewed by the orchestrator (regressions, out-of-scope changes, debatable choices); one commit per
batch, pushed.

## Risks

- A "simplification" of the engine or the AI that changes the order of draws or a rounding: covered by
  the golden references and the replay tests, but only on the positions played; careful review of the
  diffs of `combat.ts`, `game.ts`, `powers.ts`, `ai.ts`.
- A rework of `main.ts` that breaks the browser history or the Playwright hooks: real-world test at
  the end of the session.
- The agents work in copies (worktrees): conflicts at integration limited by disjoint scopes.

## Bugs found and fixed

### Batch A — `packages/engine` (commit `cb8df07`, merge `599b51b`)

- **Minor, `applyAction`**: an unknown action type was silently ignored and an unknown `then` counted
  as "wait"; actions coming from the network (ranked games) therefore passed as null moves. Both now
  raise `ActionError` (test added).
- **Minor, `validateCustomRules`**: a `null` in `custom.units.X` or `custom.cos.X` made `parseMapFile`
  crash (`TypeError` instead of `MapFileError`, hence a crash of the import in the editor). Now
  reported as a "must be an object" error (test added).
- Seen, not fixed (decisions on rules or format, outside the scope of a review): `parseMapFile` keeps
  `objectives` and `structures.targets` almost as they are (a `capture` objective without `tiles` makes
  `mapIssues` throw a `TypeError`); rout is checked only after a combat or a swallowing (a last unit
  lost to fuel, Black Bomb or merge does not cause a loss); attacking a pipe seam emits no event; an
  unknown unit type throws `Error` and not `ActionError`.

### Batch B — `packages/rom` (commit `4d19274`, merge `d07d572`)

No extraction result changes (`extract.ts` golden references and client helper rendering
identical, `EXTRACT_VERSION` unchanged): the fixes concern only damaged or modified ROMs.

- **Major, `sound.ts` `Sdat`**: the archive's entry counters were taken on trust; a damaged counter
  built an array of 4 billion entries (memory crash that the `try/catch` of `readRom` does not catch).
  Counters bounded to what the archive can hold.
- **Major, `sseq.ts`**: a track that jumps or loops without ever waiting ran endlessly within a single
  tick (synthesiser freeze). Guard of 10,000 commands per tick (like `renderM4a`).
- **Minor**: `nds.ts` `arm9()` (inconsistent end address → negative slice or 16 MB buffer); `bytes.ts`
  `u16/u32` with a negative offset (`RangeError` instead of 0, like `u8`); `ui.ts` `resParts`
  (truncated LZ77 stream filled with zeros → `null`); `thumb.ts` (`mov pc, rm` treated as a register
  write and not as a return); `m4a.ts` `SparseMemory` sorted the stored kit's `segments` array in
  place (sorted copy).
- 8 robustness tests added (`test/robustness.test.ts`), all failing on the old code.
- Seen, not fixed: AW1 custom maps read from a save receive `aw2:*` COs (fixing it changes the result
  of `readSave` → reader version to increment, and loss of the maps already imported); US addresses
  hard-coded in `sound.ts`; possible `"…:undefined"` key in `dsart.ts` for owner bits 4-7; `* 8.226`
  rounding of `paintBattleFrame` differs depending on the array type; arrays shared between AW1
  normal/hard variants.

### Batch D — `packages/ai` (commits `0e54cb9`, `901a1c4`, `44381fe`, merge `e725ca9`)

No decision changes (replay golden reference identical; new test that pins the first moves of each
level on the test map: any drift would break the verification of ranked games).

- **Minor**: wrong header comment ("no randomness": the weak levels' mistakes and the luck of the
  searches come from generators derived from the state); `Context` comment on the wrong field;
  parameters never passed (`danger(ignore)`, `aiRandom(salt)`); `fogSafe` crashed on an unknown unit
  (now left to the engine); `objectiveUnits[i]!`.
- Seen, not fixed (would change the decisions): `quickTurn` keeps a single context for a whole simulated
  turn (dead enemies still targeted); FNV 32-bit cache key of `distanceField` (theoretical collision);
  `rollout` swallows any exception; the cargo of visible enemy transports is counted in the fog;
  `visibleUnitAt` linear per tile (`options.ts`, shared with the interface).

### Batch G — map editor (commits `b6656e5`, `d2bfdfb`, `d2e4501`, `f1b4240`, merge `b432461`)

- **Major**: the brush could designate a vanished player (player removed, addition undone); painting
  a property wrote that owner and `parseMapFile` then refused the exported file. `Editor.fitToMap()`
  after every change: owners, event layer, targeted objective, cursor brought back inside the map.
- **Major**: new or loaded map with the HQ brush → neutral HQ (the brush offers no neutral HQ); owner
  0 now.
- **Minor**: `removePlayer` ignored the `of` player of the meter/CO Power scenes; Ctrl+Z during a drag
  lost the stroke in progress; reading an event layer added `units: []` outside any undo step; `putMap`
  copied the map when IndexedDB was opened and not at the call; focus lost when a `select` changed by
  keyboard/gamepad; removing an objective while pointing moved on to the next; empty size field → map
  reduced to the minimum; event day > 999 lost on export (bounded 1-99); Dialogues panel indices after
  deletion/move; `accept` hard-coded on the map file field (→ `acceptAttr`, iOS rule); toast timer not
  cleared by `destroy()`.
- 12 tests added (32 in `editor.test.ts`). Temporary fake-DOM harness: 135 states (HTML,
  map, state) identical before/after the rework.
- Seen, not fixed: Esc does not reach a focused panel field (`input/keyboard.ts` ignores keys in
  INPUT/SELECT/TEXTAREA); undo can change the targeted objective; bounds of the objective/event
  fields not enforced (the format accepts them); `mirrorMap` leaves objectives, reinforcements and
  dialogues in place (documented).

### Batch E — client: `render/`, `audio/`, `brand/`, `scripts/` (merge `2fd7d9c`)

- **Major, `audio/music.ts` `load()`**: a reload (ROM import, new load at startup while a render was in
  progress) killed the old worker but kept its waiting list; every later request for the same track or
  sound effect joined that list and stayed silent until the page was reloaded. The waits are settled
  (`null`) and cleared when the worker is replaced.
- **Minor, `audio/music.ts`**: wrong sound when a structure fires (`s.structures[e.structure]` whereas
  `e.structure` is an identifier = index + 1: sound of the next structure, or `cannon` for the last).
  Logic moved into `audio/effects.ts` (pure, tested). **Only audible change of the batch.**
- **Minor, `brand/logo-view.ts`**: tab hidden during the logo entrance → shine on a half-drawn logo;
  hidden between the entrance and the first shine → no shines at all. Logo redrawn once per animation
  step (83 ms) instead of every frame (60-144 per s).
- Seen, not fixed: the `rom-theme.ts` textures are not destroyed when the theme changes (GPU leak at every
  change of the graphics setting; needs a `destroy` on `BoardTheme` called by `main.ts`); `BoardView`
  without `destroy()` (the Pixi `root` is destroyed with its children); `Music.load()` restarts only the
  named track, not the one of the game in progress.

### Batch F — client: `main.ts`, `ui/`, `game/`, `rom/`, `online/`, `input/`, `settings.ts` (merge `8917c37`)

- **Minor (known)**: the single page registered a nonexistent `sw.js` service worker (404 error in the
  console at every load); now registered only outside `single` mode.
- **Major**: a late response of the "Online" screen (Back during the loading of the list) redrew into
  the shared root and erased the menu; `closed` guard on `OnlineScreen`, the import screen (import
  still in progress) and `GameUI` (late ranked result).
- **Major**: a damaged stored setting (`aiSpeed: "toString"`, test by `in`) gave a function as the AI's
  pause: the computer never played again; same defect for `lang`. `loadSettings` validates each field;
  `loadGame` refuses a save that does not have the shape of a game (before: "Continue" displayed then a
  crash); a damaged `awm-published` no longer throws a `TypeError`.
- **Major**: a damaged zip archive could leave a truncated ROM on the device (entry cut off, outside
  the archive, that does not decompress or has a wrong size → `RomError('unknown')` now).
- **Minor**: dialogue scene whose lines all fail their conditions → empty window that blocked the game
  until a touch (now passes as seen); IndexedDB connections left open in `rom/store.ts` after a failed
  transaction (blocked the next version upgrade) → `rom/db.ts` shared by `files.ts` and `store.ts`,
  `transact()` always closes, no more hidden registration "import store.ts first"; races between
  screens (asynchronous title/menu appearing over a screen opened in the meantime; import "Continue"
  waits for the kits to reload); unreadable save: the menu stays and the error is logged; late save of
  the editor overwriting the map opened afterwards; promises without `catch` (storage errors shown on
  the ROM status line); long-press timer not cleared on screen change; leaderboard `rank` not escaped;
  focus selector via `CSS.escape`.
- 15 tests added (`settings.test.ts`, `rom-db.test.ts`, `history.test.ts`, damaged zips, empty scene);
  Playwright tests: full scenario with no console error, Back game → menu → title, Continue,
  `?dev=norom`, setting kept after reload, Online page.
- Seen, not fixed: `confirm()` to remove a ROM or delete a map (blocked by some host pages);
  `Session.apply` copies the whole state at every action (not measured); any setting change reloads all
  the graphics kits; `querySelector(...)!` on markup built two lines above (title, menu, dialogue).

### Batch C — `packages/online`, `supabase/` (commits `47b1415`, `d8b91b6`, `848b83c`, `4e01cc7`)

- **Major, SQL**: a player could rate their own map (the insert rule forbade it, but the update rule
  checked only `user_id`: rate another map then move the rating onto one's own). Migration
  `20261028200000_review_fixes.sql`: the update rule also refuses one's own map.
- **Minor, SQL**: stale averages when a rating changed map (`refresh_map_ratings` refreshed only one
  map); `search_maps`: `%` and `_` typed by the user acted as wildcards, unbounded text (now cut to
  200 characters).
- **Major, `validate.ts`**: a malformed action (`move` without `then`, path that is not an array) made
  `verifyRun` crash (500 on the server side, game left `started`, `verify:pending` batch interrupted);
  now returns `illegal`.
- **Minor, `validate.ts`**: inherited keys (`constructor`, `toString`) accepted as COs.
- **Major, `submit-run`**: races between parallel calls (actions overwritten after a resume point), write
  errors ignored (response `ok:true` with nothing recorded if the 4 MiB limit was exceeded). The first
  request takes the game in one conditional write (`started → pending`), the following ones write only
  while it is `pending`, every error is raised.
- **Minor, edge functions**: `runId`/`id` must be UUIDs (before: a non-text `id` silently created a new map),
  CO lists bounded (16), JSON body must be an object, body > 16 MiB refused (413), map too big →
  `invalid/size` instead of a 500, daily counter before the costly checks.
- **Minor, `verify-pending.ts`**: write conditional on `status=pending` (no more race with the
  function), `finished_at` filled in (the leaderboard displayed a null `at`), a broken game no longer
  stops the batch, typed rows, encoded ids, script included in the typecheck.
- **Minor, `SupabaseService`**: token refresh shared between concurrent calls (a refresh token can be
  spent only once), a network/server outage during the refresh no longer logs out, stored session
  validated on read, `verifyCode` no longer leaves a half-connected state, ids encoded in all requests,
  second report of a map ignored (409) instead of a raw "duplicate key" message. Decision of the
  orchestrator: the client does not use `on_conflict` (which would have required the new policy before any
  publication); it ignores the 409.

## Refactorings

- **Batch A**: `game.ts` 751 → 443 lines; internal modules `turn.ts` (start/end of turn: fuel, income,
  repairs, resupply, events), `outcome.ts` (rout, defeat, objectives, limits), `attack.ts`, `units.ts`,
  `errors.ts`; the continuations of `doMove` in named functions; duplicates removed (`fuelRateFor` =
  `fuelRate`, `unitOn` = `unitAt`, "inert target" of pipe seams and structures → `objectTarget`);
  `tileAt`; `export` removed from nine names used in their own file only; most of the `!` in `game.ts`
  replaced by existing guards.
- **Batch D**: `ai.ts` 846 lines → `levels.ts`, `context.ts`, `goals.ts`, `moves.ts`, `build.ts`,
  `ai.ts` (evaluation, rollouts, decision); pure move (only imports and `export` differ).
- **Batch G**: `ui/editor-ui.ts` 1,441 → ≈ 520 lines (facade); `ui/editor/view.ts`, `bars.ts`,
  `panels.ts`, `goals-panel.ts`, `rules-panel.ts`, `talk-panel.ts` (pure "state → html" functions,
  `RulesPanel` and `TalkPanel` classes); click handling by zone with a `Handled` result.
- **Batch E**: `render/battle-scene.ts` 1,073 → 805 lines, `render/battle/{spec,script,co,pictures,
  background,panel,screen}.ts`; pixels written directly into the `ImageData` (no more per-pixel array);
  `music.ts`: one audio graph object instead of three nullable fields, typed worker messages
  (`MusicRequest`/`MusicReply`), dead code removed; `board.ts`: no more string or array built per
  frame; `title-scene.ts`: one working canvas per size instead of one per tile; `inline.mjs` fails
  clearly if a tag is not inlined (output identical byte for byte); temporary harness (234 battle
  scenes, faces, title scenes of the 3 ROMs) identical before/after.
- **Batch F**: `main.ts` 1,112 → 96 lines (Pixi, frame loop, layout, first screen, service worker);
  `apps/web/src/app/`: `context.ts` (roots, `music`, typed `app` state, `Window` declaration of the hooks),
  `history.ts` (`enter`, `followHistory`, identical logic), `screens.ts` (all the `show…`), `game-screen.ts`,
  `editor-screen.ts` (with hook interfaces), `roms.ts`, `apply-settings.ts`; dead `ROM_GUARD` removed, unused
  `HomeScreen` commands removed, `!` and `as unknown as` removed from the files in scope, `export` removed
  from ten names.
- **Batch B**: `art.ts` 692 → ≈255 lines, readers moved into `gbaart.ts` and `dsart.ts`; shared
  helpers `bytes.ts` (`longestRun`, `lz77Stream`, `u16s`, `u16le`) and `gba.ts` (`validArmies`,
  `mapTileIds`); `finishRender` common to both synthesisers; `unitSprites` common to AW1/AW2;
  `DS_COS` defined once; ARM9 decompressed once (7 times before), `gCoGraphics` row and AW2 scenes
  read once; 22 `!` of `thumb.ts` replaced by `reg()`; `export` removed from nine names.
- **Batch C**: `isEmail` and `MAX_REPORT` shared by `local.ts` and `supabase.ts` (`service.ts`);
  `export` removed from `setupMap`, `MAX_DESCRIPTION`, `MAX_TAGS`, `MAX_TAG_LENGTH`, `MAX_DAYS`,
  `MAX_NAME` (used in their own file only); `RATING_KEYS` reused; PostgREST 409 → `invalid/duplicate`.

## Security

- **Verified (batch C)**: RLS on the five tables, `security definer` functions with `search_path`,
  `start_run` reserved to signed-in users and rate-limited (60/h), service_role key only on the
  edge-function side, no secret in the repository, CORS `*` justified (bearer token, never a cookie).
- **Fixed**: see batch C above (rating one's own map, input validation, races).
- **Seen, not fixed (product decisions)**: updates to the same map are not limited (each version resets its
  leaderboard); possible race on a map's version number; map size bounded only by the body (16 MiB) and the
  column (1 MiB compressed); the seed of a ranked game is known to the client before playing (luck
  recognisable offline, inherent to the model); 5 disposable accounts hide any map, ratings can be inflated
  likewise; `count_play` can count twice under a race; public leaderboard of hidden maps; `LocalService`
  does not hide a map at 5 reports.

## Final state (28/10/2026, end-of-session commit)

| Measurement | Before | After |
| --- | --- | --- |
| TS lines (excluding `i18n`) | ≈ 28,100 | ≈ 30,000 (split modules, tests, golden references) |
| Largest source file | `ui/editor-ui.ts` 1,441 | `render/battle-scene.ts` 802 |
| Files > 1,000 lines | 3 | 0 |
| Lines with a non-null assertion `!` (sources) | 111 | 53 |
| `as unknown as` (sources) | 9 | 6 (non-standard browser interfaces) |
| `any` | 10 | 9 (PostgREST `Row` lines and Deno types) |
| Test cases | 56 | 211 (236 tests run with the ROMs) |
| Non-regression golden references | none | `scripts/golden/` (AI replay, ROM extraction) + `scripts/e2e/` |

`npm run typecheck`, `npm test` (236 tests, 3 scripts skipped), `npm run build`, `build:single`,
`build:functions`, `test:sql` and the Playwright scenario are green; replay and extraction golden
references identical to the starting version.

## Measurements

- **Batch E**: update loop of the battle screen (Node, fake canvases, 60 scenes, 18,800 frames)
  440-445 µs → 403-410 µs per frame (≈ 8 %); elsewhere only allocations drop.
- **Batch D** (bench `aw2:28`, day 15, 20 moves per level, loaded machine): Extreme 3.9-4.5 s → 2.8-3.4
  s; Impossible 11.4-12.2 s → 7.8-7.9 s (threat maps built on demand, `bestBuild` inputs computed once
  per decision); Hard: no measurable gain.
- **Batch B**: Dual Strike `readRom` 0.72-0.99 s → 0.55-0.63 s (median of 5, warm) thanks to
  memoisation of the ARM9; AW1 and AW2 unchanged within noise.

## Deployment done at the end of the session

- Migration `20261028200000_review_fixes.sql` applied in production and recorded.
- Edge functions `publish-map` and `submit-run` redeployed (version 7) with the bundle of the reviewed packages.
- claude.ai artifact republished (`awm-embed.html`). The Netlify site (`production`) was **not**
  updated (only at the owner's request): `git push origin claude/great-cori-0k20w7:production`.

## Remaining to do

Points seen during the review and left (product, rules or format decisions):

1. **Map format**: `parseMapFile` does not fully validate `objectives` or `structures.targets` (a
   `capture` objective without `tiles` makes `mapIssues`, hence `checkPublish`, throw a `TypeError`);
   bound the size of a published map (today: body 16 MiB, column 1 MiB).
2. **Rules**: rout checked only after combat/swallowing; pipe seam attack without an event; AW1
   custom maps read from a save with `aw2:*` COs (reader version to increment); US addresses
   hard-coded in `rom/sound.ts`.
3. **Online**: limit on updates to the same map; race on the version number; disposable accounts (5
   reports hide a map); `LocalService` does not hide a map reported 5 times.
4. **Client**: `rom-theme.ts` textures not destroyed on theme change; `Session.apply` copies the whole
   state; `confirm()`; Esc does not reach a focused editor panel field; `Music.load()` does not restart
   the track of the game in progress; `online.reasons.size` to add in the 6 languages (new `size` reason
   of the edge functions, shown by the generic fallback).
5. **AI**: `quickTurn` keeps one context for a whole simulated turn; `visibleUnitAt` linear per tile.

---

# Second review: tidy-up before the open-source release (09/12/2026)

Request of the owner (09/12/2026): "clean up the repository" so that the shared code is very clean,
understandable, well secured and well factored. Same contract as the first review: **no visible change
of behaviour, no rule or number modified**; replay and extraction golden references identical. Work
split across five agents (separate copies of the repository, from `15c92cf`), reviewed and merged by
the orchestrator.

## What keeps this level from now on: `npm run check:code`

`scripts/check-code.ts` checks the mechanical part of `docs/ENGINEERING.md` § 3 on the sources of the
packages and the client (language files excluded: they are data): file of more than 600 lines, function of
more than 80 lines, `any` type, `as unknown as`, `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`,
`console.log|debug|info`, exported function, class or constant that no other file uses (the `index.ts` and
`server.ts` entry files are a package's public surface). It exits with an error at the first finding; the
GitHub CI check runs it on every pull request. On the day it was created: 54 findings; at the end of the
review: **399 files, zero findings, no exception**.

## Refactorings (result proven identical)

- **`packages/rom`** (17 commits): synthesisers split into driver, sequencer and mixer (`renderM4a` 393
  lines → 25, `renderSequence` 384 → 24; `m4a.ts` 698 → 214, `sseq.ts` 612 → 164; `synth.ts` holds what
  they share; hashed sound output identical for the three games, no slower), battle kit reader split by
  what it reads (`battle.ts` 706 → 336; `readDsBattle` 255 → 22), map entry readers, dialogue readers
  (`dialogue.ts` common to GBA and DS), map image readers and the Thumb walker split; `GbaRom.findAll`
  replaces 17 hand-written search loops, `lz77File(null)` about twenty copied guards, `lz77StreamAt` /
  `lz77HeaderSize` four hand-decoded LZ77 headers; the AW2 portrait reader no longer decompresses each
  image twice; `!` without a guard replaced by real guards (`aw1.ts`, `arm.ts`, `save.ts`).
- **`packages/engine`, `ai`, `online`** (11 commits): rules tables loaded by a verified reader (no more
  double cast), `playerAt` / `tileAt` in place of unchecked indices, `parseMapFile` split into one reader
  per part of the map (112 lines → 37; 200,000 altered maps compared with the old reader: no difference),
  `activateEffects` and `doMove` split, a single `damageArea` for CO Power strikes, the Black Bomb and the
  silo, `supplyAdjacent`, `objectiveStructures` shared with the AI; Supabase responses typed
  (`supabase-rows.ts`, no `any` left), `signedIn` / `validOrThrow` common to both services; threat map
  passes and Black Boat zones factored in the AI.
- **`apps/web`** (18 commits): game controller lightened (`game/modes.ts`, `game/cursor.ts`,
  `game/tile-modes.ts`; 655 lines → 581), `romTheme` (218 lines) split into a texture cache and named
  steps, board pointer (155-line closure) turned into a gesture class, editor dialogues panel split
  (`editor/dialogues.ts`), logo composition split (images identical to the pixel), typed access to rules
  fields (no more `as unknown as`); a single helper for each repeated thing: `Toast`, IndexedDB opening
  (`idb.ts`), scene clock (`render/scene-clock.ts`), pixel readback (`render/readback.ts`), opening a menu
  page (`enterPage`, 8 copies), `isObject` guard of the save readers; 16 exports without users removed,
  dead CSS deleted; what the editor form fields change in the map leaves `ui/editor/` for `editor/form.ts`
  and `editor/dialogues.ts` (logic without graphics, as the architecture requires).
- **Compiler**: `noUnusedLocals` and `noUnusedParameters` enabled for all packages; `npm run typecheck`
  also compiles `scripts/` and `packages/ai/scripts`, which nothing checked (the ROM probing tool passed
  a language without its code since the European workstream: fixed).
- **Tooling**: `vitest` 2 → 5 and `vite` 5 → 7 (`npm audit`: 6 alerts → 0; the shipped game was not
  affected), `vite-node` declared (vitest 5 no longer brings it); Node 22.12 minimum.

## Security (audit of 09/12/2026)

**Fixed** (each fix has its test):

1. **Privacy (medium)**: the "profiles are public" rule let anyone list all the profiles (identifier,
   sign-up date, name), and an account's default name is the start of its e-mail address. Migration
   `20261209180000_profile_reads.sql`: a profile is read only by its owner, or when it is the author of
   a visible map; the leaderboards still name their players (`security definer` functions). No row
   modified.
2. **Booby-trapped zip archive**: `apps/web/src/rom/zip.ts` stops decompressing an entry beyond the
   size it announces.
3. **CO lists of a ranked game** bounded and verified before being kept (`isCoList`,
   `submit-run` and `submit-mission-run`).
4. **BLZ footer of a DS ROM** refused if it announces more than it can decompress (`nds.ts`).
5. **Maintainer tools** (`scripts/moderate.sh`, `scripts/replay-report.ts`): player texts are displayed
   without their control characters (terminal sequences).
6. **CI check**: GitHub actions pinned to a commit, repository token not left in `.git/config`.
7. **Site**: security headers in `netlify.toml` (content policy limited to the site and Supabase,
   `X-Content-Type-Options`, `Referrer-Policy`, no display in a frame). `'unsafe-eval'` is kept for the
   rendering engine (Pixi compiles its programs).

**Decided by the owner on 10/12/2026**: a new account is named "Player" followed by six characters
of its identifier, and no longer the start of its address (migration
`20261210090000_default_player_name.sql`); no CAPTCHA on the sign-in code request (sign-in must
stay simple: the risk of mass e-mail sending is accepted).

**Seen, left to the owner (product decisions)**: game duration (`timeMs`) declared by the client and used to break ties between two equal scores;
unlimited resumption of a pending verification and anonymous problem reports (functions quota); actions kept from refused games; five disposable accounts
still hide a map (original choice).

## Measurements

| Measurement | Before (`15c92cf`) | After |
| --- | --- | --- |
| `check:code` findings | 54 | 0 |
| Largest source file | `rom/battle.ts` 706 | `game/controller.ts` 581 |
| Longest function | `renderM4a` 393 lines | 80 at most, everywhere |
| `as unknown as` (sources) | 6 | 0 |
| `any` type (sources) | 3 | 0 |
| Lines with a non-null assertion `!` (sources) | ≈ 635 | ≈ 533 |
| `npm audit` alerts | 6 (tools only) | 0 |
