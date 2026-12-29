# Engineering rules — Endless Wars

Reference document, **to be read before any code change** (CLAUDE.md requires it). It fixes the quality
level restored during the review of 28/10/2026 (`docs/REVIEW.md`) and the way to keep it through the
owner's requests. The rules are written for a demanding senior developer: they are not bypassed "to go
faster". When a request from the owner seems to contradict them, we tell them in one sentence and propose
the clean way to do it; we do not degrade the architecture silently.

## 1. Architecture (what goes where)

npm monorepo, strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`,
`noUnusedParameters`), ES modules, no `any`.

| Package | Role | Depends on | Key rule |
| --- | --- | --- | --- |
| `packages/engine` | game rules, state, actions, pure and deterministic engine; the games' end-of-battle score (`score.ts`, which the server recomputes) | nothing | no dependency on the DOM, the network, time or `Math.random` |
| `packages/ai` | computer opponent, action options shared with the interface | engine | deterministic: same state → same action, at every level |
| `packages/rom` | reading of GBA/DS ROMs (maps, scripts, graphics, sound, saves) | engine (types and rules) | pure on a `Uint8Array`; nothing is sent; robust to modified ROMs |
| `packages/online` | online service (`OnlineService` interface), checks shared by client/server, replay; online battles (`match/`: fog-redacted views, steps, turns, `MatchService`) and Web Push (`push/`: RFC 8291 encryption, VAPID) | engine, ai | everything the server accepts goes through `validate.ts` (battles: `match/setup.ts`); the client makes the same checks before sending; a battle's full state never leaves the server (`viewFor`, tested for indistinguishability) |
| `packages/mapgen` | the challenge of the day: maps generated from a seed, their coherence checks, the computer's trials of them and the order of the stock (`scripts/daily/`: trial run, contact sheet) | engine, ai, online | pure and deterministic (no DOM, time or `Math.random`; the trials' timing takes an injected clock); it changes no rule: every map passes the checks of a published one |
| `supabase/` | SQL schema, RLS, edge functions (Deno) | online (bundle `_shared/awm.js`) | sensitive writes only through edge functions; full RLS on every table |
| `apps/web` | PWA client (Pixi.js, DOM) | all | layers: `brand`, `i18n`, `render`, `audio`, `input`, `game`, `editor`, `saves`, `rom`, `online`, `ui`, `app` (screens and features wired together), `main.ts` |

In `apps/web/src`:

- `render/theme.ts` and `render/rom-theme.ts` are **the only** places that draw tiles and units. A ROM theme **mixes** the player's ROMs: what the chosen graphics lack (crystal, obelisk, Com Tower and Grand Bolt of Dual Strike on the GBA ones; laser, death ray and AW2 factory on the Dual Strike ones; pipes, labs, silos and AW2 structures on the AW1 ones) comes from the first other ROM that has it, drawn as in its game; the built-in drawings now show only what no imported ROM has. The choice is pure and tested (`render/kit-mix.ts`); `rom-theme.ts` makes the images from it.
- `render/diorama/` also draws the board, in 3D (HD-2D, three.js loaded on demand): it lifts the scene of the flat board (`BoardView.scene`), which keeps deciding and animating everything, without ever drawing a tile or a unit itself: the theme's standing scenery and the units and effects become cards of their own images facing the camera (`cards.ts` for the scenery, `billboard.ts`): seen from above, where the board starts, it is the image of the Classic board pixel for pixel (same scale, same place, almost no perspective: `rig.ts`, `topness`, tested); the pixel volumes (`voxels.ts`, pure and tested; `scenery.ts`) now serve only for the battle plinths (`billboard.ts`), the camera is a long-focal-length perspective (`rig.ts`, pure and tested), and the player rotates it, from the top view where it starts to the board seen from the side (`orbit.ts`, pure and tested; its orb `orb.ts`, drawn in the canvas of the mock-up, touched through a transparent button; units turn round when the camera passes to the other side and stand at the edge of their tile nearest to it, `facing.ts`, pure and tested). HD-2D is the default board; without ROM graphics or without WebGL, the Classic board takes its place. Its battles (`render/diorama/battle/`): the timeline of the DS battle screen (`render/battle-scene.ts`) plays without painting (`BattleScene.advance`) and says what it shows (`BattleScene.view`, which the 2D screen painter, `render/battle/paint.ts`, also reads); the mock-up makes two plinths from it (small cards drawn by the theme and lifted like the board: `Terrain`, `Scenery`, `Water`; pure and tested plan in `layout.ts`), painted backdrops of the battle backgrounds, panels for the figures, and paints the HP panels on top with the 2D painter; `choice.ts` (pure) chooses the screen (HD-2D or the DS one) without loading three.js.
- The computer is asked for one action at a time. AW1's alone keeps a memory: `Action.memo`, summed by the
  engine in `GameState` (`Player.gbaAiMemory`, `gbaDeadRides`, `Unit.slot` / `aiRide` / `aiReserved`; engine
  `gbaai.ts`, `slots.ts`; `ai/gba/memo.ts`), so that saves, online battles and replays carry it (optional fields).
- `game/` (selection, menus, possible actions) and `editor/` (document, commands, undo) are
  **graphics-free, DOM-free** logic, tested in Node. A game's turn flow is `game/turn-flow.ts` under the inputs of
  `game/controller.ts`; it plays a `Session` (refereed on the device), a `MatchSession` (an online battle refereed
  by the server, its state the seat's view) or a `DeviceSession` (an online battle between devices: the log is replayed and
  checked here, the seat's turn is played locally and sent whole at its end); all are a `GameSession` for the screen, the last
  two an `OnlineBattle` (`game/online-battle.ts`). What an applied action shows
  (animations, battle screens, sounds) is `app/step-player.ts`, whoever played it.
- `ui/` produces HTML ("state → html" functions, as pure as possible) and wires up the events; one screen
  = one module; `ui/boot.ts` holds the screens' state machine and the history.
- `app/` holds what joins the logic to the screens (game, match, editor and daily screens, mission end, history,
  notifications, updates); `input/` pointer, keyboard and gamepad; `saves/` the save slots, the cloud sync and the
  problem report; `rom/` ROM import and storage in the browser; `online/` the client side of the leaderboards and
  battles; `sw/` the service worker's push handling.
- `main.ts` only does **wiring**: creation of the screens, transitions, settings, ROMs. No business
  logic in it. Every new feature goes in a dedicated module, imported by `main.ts`.
- `changelog/`: what each version changed, one file per language (the types refuse a missing line), shown in the Credits
  and written as `changelog.json` beside `sw.js` for a page still on the version before (read as foreign data).
- Visible texts: only through `t('key')`; every key exists in the 6 languages (test `i18n.test.ts`).

Size: a file of more than **≈ 600 lines** or a function of more than **≈ 80 lines** is split
(internal modules named by responsibility, like `engine/turn.ts`, `engine/attack.ts`,
`rom/gbaart.ts`, `rom/dsart.ts`). A file does not mix two responsibilities.

## 2. Invariants (never broken, even on request)

1. **Engine + AI determinism.** The recorded ranked games are replayed on the server
   (`packages/online/src/validate.ts`): same order of calls to the generator (`rng.ts`), same integer
   roundings, same iteration order (arrays and `Map` in insertion order), same AI choices (order of
   candidates, ties, floats). Any deliberate change to the rules or the AI:
   - is an **owner's decision**, noted in `docs/PLAN.md` ("Decisions taken");
   - **invalidates the ranked games in progress** (to be told to the owner);
   - requires **redeploying the edge functions** (`CLAUDE.md`, "Production").
   A new replay reference also raises `RULES_REVISION` (`packages/online/src/rules-revision.ts`), which tells games of older clients apart.
   Before touching `engine`, `ai` or `online`: rerun the golden references (§
   4).
2. **Player data.** Formats stored on the device: `localStorage` `awm.settings` (optional field `capture` since 29/12/2026: the capture animation; absent: on), `awm.save` (`SavedGame`; optional
   field `scenes` since 04/12/2026: the dialogue scenes already shown; optional field `guide` since 15/12/2026: AW1 Field Training's guidance step; optional field `clock` since 16/12/2026: the milliseconds a real-time limit's clock has counted; optional field `charge` since 16/12/2026: the milliseconds the battle satellite's laser charge has counted), `awm-online-local`, `awm-online-session`, `awm-match-local` (online battles kept on the device by `LocalMatches` when no server is set up, since 16/12/2026; optional field `cancelled` on a battle since 19/12/2026), `awm-match-invites` (the invitation codes of the battles made on the device: the server keeps only their hash, since 16/12/2026; entries kept before 18/12/2026 hold the whole link, read as its token), `awm-match-notify` (the answer to the battle notifications' question, and the push subscription last given to the server: its endpoint and language, since 16/12/2026), `awm-dev-matches` (written by version 0.1.12 only: `?dev=matches` seen once on the device; no longer read since 0.2.0, when online battles came out from behind the flag),
   `awm-published`, `awm.missionRun` (ticket of a ranked mission game in progress; optional field `user`, the player it was handed to, since 24/12/2026), `awm-install-hint` (install tip
   already dismissed), `awm-old-records` (since 24/12/2026: mission id → `at` of each record from before 0.4.0 already sent to the leaderboards);
   since 24/12/2026 also the optional fields `setup.rulesRevision` and `ranked.user` / `ranked.device` in `awm.save`, `level` and `fixBugs` in an `awm.records` entry (absent: a record from before 0.4.0);
   since 0.4.2 `fixBugs` in `setup`, the ranked ticket, the kept mission ticket, a waiting run, `GameState` and `awm-online-local` is a list of fix ids (`BugFixId`, `engine/bug-fixes.ts`, never renamed) or the `true` of earlier versions, which stands for the first five fixes and never a later one (absent or empty: the original); read it with `fixesBug` / `normaliseBugFixes`, never as a boolean; on screen the fixes are switched by group (`BugFixGroup`: attacks, ghosts, landings, moves, army). The server keeps the list in `runs.bug_fixes` / `mission_runs.bug_fixes` (null: an older run);
   optional field `setup.customRules` in `awm.save` since 29/12/2026 (match rules changed before playing, written in
   `setup.map`: the game is not ranked);
   optional field `dailyOn` on a map of `awm-online-local` since 26/12/2026 (a challenge of the day kept on the device), and `ranked.dailyOn` in `awm.save` (the day of the challenge being played, which names it);
   IndexedDB `awm-runs` (store `waiting`, key `key`: won games waiting for their leaderboard, 40 at most, since 24/12/2026); IndexedDB `awm-maps`, `awm-rom` (`roms`, `romBytes`), `awm-match-seen` (`views`: the last view of each online battle presented to each player, keyed `<battle>/<player>`, the 30 most recent, since 17/12/2026); OPFS; `MapDef`/`.awm.json`
   (`formatVersion`); `GameState` (save and server resume point `runs.checkpoint`); ROM kits (`ArtKit`, `SoundKit`,
   `BattleKit`, `UiKit`, `RomMission`). No field is removed or renamed; an **optional** field is added with a default
   value on read; a format break goes through a version and a migration on read. If the extraction of the ROMs changes
   result: increment the version of the reader concerned (`ROM_READER_VERSION`, `ART_VERSION`, `SOUND_VERSION`,
   `BATTLE_VERSION`, `UI_VERSION`).
3. **Database.** Never any deletion of data; any schema change = a **new** migration
   `supabase/migrations/<horodatage>_<nom>.sql` (never modify an existing migration), RLS for every verb
   of every table, `security definer` functions with `set search_path = public`, explicit
   `grant`/`revoke`, test in `supabase/tests/tests.sql`. The migration is applied **before** publishing a
   client that depends on it; the client must work with both the old and the new schema during the
   transition.
4. **Security.** No secret in the repository or in the chat (the anon key is public, the
   service_role key never). The edge functions validate **every field** of the body (type, size,
   UUID, list length), answer with codes (`error`, `reason`) and never with a stack trace. Client
   side, every value inserted in a PostgREST URL goes through `encodeURIComponent`; all built HTML
   goes through `esc()`. No `innerHTML` with unescaped text.
5. **Test hooks** (Playwright and tests): `window.awm`, `window.awmEditor`,
   `window.awmOnline`, `window.awmDaily`, `window.awmBattles`, `window.awmMusic`, `.romfile`, `.ew-progress` (+ `busy`), `.mapcard`,
   `.battlecard`, `[data-cmd=…]`, `[data-entry=…]`, `?dev=norom`. They are not renamed.
6. **iOS**: no `accept` attribute on file fields (`acceptAttr`).
7. **Never** any ROM or extracted data (apart from the rules figures `packages/engine/data` and `packages/ai/data`) in a
   working branch, and never anything from the private branches of the original repository in the public repository
   (`CLAUDE.md`: the original repository stays private). No pull request, no push to `production` without the owner's
   request.
8. **No new dependency** without a solid reason written in `docs/PLAN.md`; never a heavy SDK where
   `fetch` suffices (the Supabase client is pure `fetch`).

## 3. Code quality (binding style rules)

- **Types**: no `any` (except the localised PostgREST `Row`), no `as unknown as` to get around a type, no
  `@ts-ignore`. `!` (non-null assertion) is tolerated only on typed arrays in a hot loop or when the guard
  exists two lines above; otherwise a guard, a helper (`tileAt`, `currentPlayer`) or `?? defaultValue`.
- **Purity**: the functions of `engine`, `ai`, `rom`, `online/validate` and `web/game`, `web/editor`
  touch neither the DOM, nor time, nor the network. Side effects (storage, audio, network) live in
  dedicated, injectable modules (`http: typeof fetch`, `clock`, `store`).
- **No duplication**: before writing a byte-reading loop, a tile traversal, a conversion, look for
  the existing helper (`bytes.ts`: `u16s`, `lz77Stream`, `longestRun`; `state.ts`: `tileAt`,
  `unitAt`, `unitById`; `query.ts`; `ui/dom.ts`; `ui/console.ts`). Two occurrences = we factor out,
  keeping a result proven identical.
- **Naming**: English, precise, consistent with the file (`readX` reads, `findX` searches by content,
  `checkX` returns a reason, `canX` answers true/false, `doX` applies an action). No new
  abbreviation.
- **Comments**: in English, they explain the **why** and the rule taken from the ROM (name of the
  decompiled function, address), never a paraphrase of the code; an outdated comment is deleted. A
  one-sentence module header for every new file.
- **Errors**: the engine throws `ActionError` for a refused move, `MapFileError` for a map file,
  `RomError` (code) for a ROM; `online` returns reasons (`Checked<T>`), and throws `OnlineError` only with
  a code known to the client. An unexpected exception is never swallowed without a comment saying why.
- **Performance**: no optimisation without a before/after measurement noted in the commit or `docs/PLAN.md`. The known
  hot paths: `render/board.ts` (every frame), `ai/ds/`, `ai/gba/` and `ai/search.ts` (every move), the synthesisers
  `sseq.ts`/`m4a.ts`, `art.ts` (import). No per-frame allocation in rendering.
- **Tests**: every fixed bug has a test that reproduces it (that failed before); every new pure
  function has a test; the ROM tests use `roms/` and skip without it. Tests stay fast (the AI arena
  is the only exception, ≈ 90 s).
- **Interface**: HTML produced by pure functions, events by `data-cmd` delegation, focus kept on
  re-render, existing ARIA roles kept, texts through `t()`, pixel art rules of
  `.claude/skills/pixel-art-ui/SKILL.md` for any drawing.

## 4. Mandatory checks before any commit

```sh
npm run typecheck                     # the whole monorepo and the scripts (`scripts/tsconfig.json`), zero errors
npm run check:code                    # the mechanical part of § 3 (sizes, `any`, casts, exports without a user): zero findings
npm test -w packages/<touched package>  # and apps/web if the client changes
```

Depending on the scope touched, in addition:

| Touched | In addition |
| --- | --- |
| `engine`, `ai`, `online` | **replay golden reference** `scripts/golden/replay.ts` (see below) identical to the reference; otherwise it is a regression, or a rules change decided by the owner (then: new reference, `RULES_REVISION` raised by one, note in `docs/PLAN.md`, redeployment of the edge functions) |
| `rom` | tests with the three ROMs (and, optionally, the three European ones `roms/AdvanceWars1-EU.gba`, `roms/AdvanceWars2-EU.gba`, `roms/AdvanceWars3-EU.nds`: the tests that need them skip without them); the ROMs are in no code repository: everyone places their own in `roms/` (ignored by git); **extraction golden reference** `scripts/golden/extract.ts` identical, otherwise reader version incremented |
| `supabase/` | `npm run test:sql` (local PostgreSQL 16); `npm run build:functions` |
| `apps/web` | `npm run build:single -w apps/web`, Playwright test (`scripts/e2e/run.cjs`, on both boards: without argument HD-2D, with `classic` the Classic board) with no console error; `scripts/e2e/daily.cjs` when the daily challenge or the pages it shares with the community maps are touched; when online battles are touched, `scripts/e2e/match.cjs` too (a 2-seat fog battle through `LocalMatches`, both boards) and, for battles between devices, `scripts/e2e/devices.cjs` (a 3-army map saved from the editor, two people and a computer army; both boards; the two scripts share `scripts/e2e/match-helpers.cjs`); screenshots in the scratchpad only |
| end of session | complete `npm test`, `npm run build`, republication of `awm-embed.html` to the artifact (CLAUDE.md) |
| publication to production | version of `apps/web/package.json` (and its line in `package-lock.json`) incremented: last figure for a fix, as `CLAUDE.md` says; its lines and date in `apps/web/src/changelog/` (the build fails without them); both repositories moved to the same commit; before the push, `npm test` once more in a fresh clone without `roms/`, as the public CI runs it (a suite left with no test fails only there) |

The golden references (`scripts/golden/*.ts`) hash the AI-vs-AI games and the result of `readRom`; their
references are in `scripts/golden/reference/` (text, no ROM data). Command: `npm run -s golden:replay >
/tmp/replay.txt && diff scripts/golden/reference/replay.txt /tmp/replay.txt` (same for `golden:extract`
/ `extract.txt`). Replay ≈ 15 min (the levels that search),
about 5 min in four parts side by side (`npm run -s golden:replay -- aw2` plays the maps whose name starts so; the
lines keep the reference's order, the TOTAL line is the sum), extraction ≈ 5 s.

## 5. Method for any request from the owner

1. Read `CLAUDE.md`, this document, `docs/PLAN.md` ("Decisions taken", "Suggested next step") and, if
   the subject requires it, `docs/research/README.md` and `docs/REVIEW.md` ("Remaining to do").
2. Place the request in the architecture (§ 1): which package, which module; if it does not exist,
   create it rather than growing an existing file.
3. Look for what exists before writing (`grep -rn`), reuse the helpers, do not duplicate.
4. Write the test (or golden reference) first when it is a bug; code; rerun § 4.
5. Reread your own diff like a hostile reviewer: determinism regression, data format, test hook, text
   without `t()`, added `!`, growing file, paraphrase comment.
6. Commit in English, clear message (what and why); `docs/PLAN.md` updated (status, decisions, log
   with estimated cost); summary in French to the owner: what changed, the risks, whether the edge
   functions must be redeployed or a migration applied, what they must test.

## 6. What we do not do

- No "quick fix" in `main.ts` or `editor-ui.ts` that adds a special case: we go through the responsible
  module.
- No `setTimeout` to hide a race; we fix the order or the state.
- No `console.log` left behind; `console.error` only in the guards for unexpected errors.
- No dead code kept "just in case"; no `export` without a user outside the file.
- No change to the game rules or the AI "because it seems better": it is an owner's decision,
  documented, with its consequences (§ 2.1).
- No refactoring of a module without its golden reference or its tests green before and after.
