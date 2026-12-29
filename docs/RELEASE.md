# Towards the public release — assessment and plan (session 59, 03/12/2026)

*A dated journal: the statements below were true when written. The code was opened as open source on
08/12/2026 (§ 5); the current state is in `docs/PLAN.md`.*

The owner's request: "where do we stand before a public release? Everything feels messy, the menus
are complex, and there are quite a few bugs. What would you do? Give me a complete plan."

This document gives the assessment (what was examined, what was found) then the plan by batch. Nothing
is started on the evening of 03/12, pending the owner's decisions (§ 3). `docs/PLAN.md` points here.

## 1. Assessment

### 1.1 What was examined

Version examined: `production` (commit `9fe253a`, session 58 of 04/11/2026), the one on the site.

| Check | Result |
| --- | --- |
| `npm run typecheck` | no errors |
| `npm test` (5 packages) | 684 tests passed, 4 skipped |
| Scenario `scripts/e2e/run.cjs` (import of the 3 ROMs, title, menu, mission, undo, restart, editor) | passes, no console errors |
| All the missions of the 3 ROMs (655), computer against computer at Normal level, 8 days each | 124,714 actions, no exception, no inconsistent state |
| Manual walkthrough in Chromium, in French: phone held upright 393×852 (touch, screen ×3) and desktop 1280×800 | findings below |

**Limits of this examination**: no real iPhone (Safari, sound, installation as an app, HD-2D board
performance), no European or Japanese ROM, server not reachable from the test page (the online screens
were seen empty). Automated tests see neither late sound nor ugly animation: they find crashes, not
discomfort.

### 1.2 Verdict

The **foundation is solid and rare**: faithful rules of the three games, 655 missions read from the ROMs
with their dialogues, the original AI, ranks, a full editor, online maps, server-verified leaderboards,
cloud save, six languages, and a well-kept codebase (tests, golden references, written rules).

The **form is not ready for the public**. The game is a **technical alpha**: everything exists, but 58
sessions added features one by one without an overall pass on the experience. The impression of mess is
justified and has precise causes (§ 1.3). The bugs I could reproduce are few and mostly in the interface
(§ 1.4): those the owner runs into most likely come from real touch, Safari and the HD-2D board, which my
tests do not see. So **their list** is needed, along with a simple way to produce it (batch 1).

Estimated distance to a **public beta**: batches 1 to 6, i.e. **13 to 18 sessions** (estimate, at ≈
$25-30 a session). No new gameplay feature is needed before release.

### 1.3 Where the "mess" comes from

- **F1. Two interfaces in the same game.** The menus (title, main menu, campaigns, community maps,
  options, credits) are in pixel console style. But **the game itself** (top bar, "Menu" / "End turn"
  buttons, action menu, game menu, damage forecast, info sheet, dialogue window, victory screen) and
  **the whole editor** remained in the old "dark web app" style (system font, rounded buttons). The
  settings opened during a game are, for their part, in console style on top. 95% of the time is spent
  in the game: it is what gives the impression of a prototype.
- **F2. On a phone, the board is tiny.** A 19×12 map held upright is displayed with **16 px** tiles (≈
  2.5 mm) and takes up **≈ 22% of the screen**, between two large empty areas. Cause: the camera always
  shows the whole map at the start (`Camera.fit`) and rounds down to a multiple of 16 physical pixels.
  Aiming at a unit with a finger is difficult.
- **F3. Top bar in game, on a phone**: "Orange Star" cut off, "End turn" on two lines, an unnamed ▦
  button (top view), power gauge detached below the bar, camera orb at bottom right. Five controls of
  different styles around the board.
- **F4. Too many choices shown up front.**
  - Preparing a campaign mission: 7 rows (Human / Computer, CO, tag partner, difficulty, opposing CO,
    opposing partner) before "Play", including a tag partner offered for AW1 and AW2, which have none.
    "Rules", "Leaderboard", "Play" buttons lined up in a staircase.
  - Game menu: 9 entries (End turn, Undo, Power, Rules, Settings, Restart, Give up, Back to
    menu, Cancel).
  - Options: 14 settings, several of them technical (invert camera X / Y axis, frames per second,
    frame counter, "Music from", "Map graphics", "Board").
- **F5. Screens that overflow on a phone.** Options tabs cut off ("Sauvegar…", the ROMs tab off screen
  with no indication), truncated labels ("Graphismes d…", "Animations de c…"), settings in game on three
  lines per label with the help text cut off at the bottom, game menu where "Back to menu" slides under
  "Cancel". On every page, the top window takes ≈ 40% of the screen for two lines of help.
- **F6. Uneven voice and texts.** Informal "tu" online ("Indique ton adresse e-mail", "Connecte-toi"),
  formal "vous" elsewhere ("vos ROMs", "Votre progression"); "8 jour(s)"; mission dialogues in English in
  a French interface (text from the US ROMs).
- **F7. Editor.** On a phone, the ☰ button opens a sheet that mixes tools, a list of the 19 terrains in
  words, and panels (File, Map, Players…); the palettes are words rather than tile images; the panels are
  long forms. Functional, but from another product.
- **F8. "Community maps" screen**: the top window shows the filters as text ("Sort: Best rated"), the
  search appears twice, the empty state does not explain what to do.

### 1.4 Bugs and risks found

| # | Finding | Severity |
| --- | --- | --- |
| B1 | **Browser Back button**: after a Back from a page ("Community maps", Options…), the menu is displayed but its history entry carries the name of the page that was left (`history.state` read during the test; probable cause in `app/history.ts`, which rewrites the entry before the menu is open). After a pass through Campaigns, a Back from another page led to the title screen instead of the menu. Back from mission preparation jumps straight to the menu, whereas the on-screen ◀ button goes up one level. | annoying (Android, Safari gesture) |
| B2 | **Action refused by the engine: nothing on screen.** `onError` only writes a `console.warn`. For the player, their order disappears without explanation; for the computer, the same action may be proposed again endlessly. Seen on the 28/10 version: unloading onto an enemy hidden by the fog ("drop tile occupied", 3 AW1 missions), computer turn blocked. Not reproduced with the current AI, but the engine still refuses this unload and nothing protects the loop. | blocking when it happens |
| B3 | The victory screen is displayed **at the same time** as the end-of-mission dialogue (seen on the 28/10 version, to be rechecked). | minor |
| B4 | Overflows from F5 (game menu, tabs, labels, cut-off help). | annoying on a phone |
| B5 | **No automated test touches the screen**: the e2e scenario plays with the keyboard and through `ctrl.tap()`. Touch, the HD-2D board and the phone are covered by nothing, yet that is where the owner plays. | risk |
| B6 | **ROMs**: any `AWR*` / `AW2*` game code is accepted, but only the US ROMs are tested, and several readers use US addresses (`rom/sound.ts`, scenes on the game state, GBA AI data). Result unknown with a European or Japanese cartridge. | launch risk |
| B7 | **Repository**: GitHub's default branch and `CLAUDE.md` named `claude/great-cori-0k20w7`, 117 commits behind `production`. This session started on the old version. `CLAUDE.md` is fixed; GitHub's default branch remains to be changed (repository setting). | risk of lost work |
| B8 | Leftovers from `docs/REVIEW.md` ("Remaining to do"): full validation of `objectives` / `structures.targets` in `parseMapFile`, maximum size of a published map, browser `confirm()` still used in 3 places, update limits of a map, throwaway accounts and reports. | to handle before opening |

### 1.5 What is missing to open to the public (outside the interface)

- **First visit.** Without a ROM, the site shows only the import screen: a visitor cannot try anything
  and no page explains how to get a copy of one's cartridge. No proper tutorial (AW1's training stands
  in for it, only with that ROM, in English).
- **Personal data (GDPR)**: email accounts exist, but there is no privacy page, no account deletion, no
  terms for published maps.
- **Moderation**: 5 reports hide a map, but there is no tool for the owner (see the reports,
  restore, ban).
- **Operations**: login codes sent from a Gmail account (daily quota); rate limits exist for ranked games
  and saves, not for map publication; no reporting of players' errors; a new version replaces the old one
  without warning (the service worker takes over by itself); version frozen at 0.1.0.
- **Bug report**: a game is already "map + seed + list of actions", but nothing lets the player send
  that file.

## 2. Plan

Principle: **freeze on new features** until the beta. Each batch takes one or two sessions, ends
with the checks of `docs/ENGINEERING.md` § 4, screenshots in 393×852, 852×393 and 1280×800, and a
publication to `production` only at the owner's request.

### Batch 1 — Stabilise and make bugs visible (2 to 3 sessions)

1. **The owner's bug list** in `docs/BUGS.md` (one per line: where, what, device, status).
2. **"Report a problem"** in the game menu and Options: exports a file (version, device, settings, map,
   seed, action log, last error) that the owner sends me; I replay the game identically. No ROM in it.
3. **Visible errors** (B2): a refused action shows a message; a refused computer action ends its turn
   instead of looping; unexpected errors kept for the report.
4. **Touch tests** (B5): e2e scenario on a phone (real touch on the HD-2D and classic boards, action
   menu, combat, end turn, Back); the test of the 655 missions added to the golden references.
5. Fixes: B1 (history), B3, B4, then the owner's list, each with its test.
6. Leftovers from the review (B8) that affect the security of published maps.

*Done when*: the owner's list is empty or triaged, the touch tests pass on the three formats.

### Batch 2 — Simplify (2 sessions)

1. **Mission preparation**: for a campaign mission, a "mission, rank obtained, difficulty, Play" screen;
   the rest (who plays each army, COs, partners) behind "Advanced options", and only what the mission's
   game allows (no tag outside DS).
2. **Game menu** with 5 entries: End turn, Power, Undo action, Options, Quit; "Quit" opens Restart / Give
   up / Back to menu; "Rules of this map" moves into the info sheet.
3. **Options**: the essentials (music, sound effects, language, computer speed, animations, dialogues)
   and an "Advanced" tab for the rest; **the same list** in game and in the menu; tabs that fit on a
   phone.
4. **Back**: a single rule everywhere (one level at a time, on screen as in the browser).
5. **Texts**: a single voice (to be decided: tu or vous), plurals, glossary of game terms, proofreading
   of the six languages on the changed screens.

*Done when*: a new player launches their first mission in 3 touches from the menu, without reading.

### Batch 3 — A single interface, designed for the phone (4 to 5 sessions)

The biggest batch, and the one that changes the impression most. To be done with the `pixel-art-ui` skill.

1. **Board** (F2): on a touch screen, tiles of at least ≈ 40 px at the start, a map that scrolls and
   follows the action, a "see the whole map" button; no more empty bands; landscape and notches
   checked.
2. **Game bar in console style** (F1, F3): army, CO, day, funds, power gauge in a top plate; tile + unit
   sheet at the bottom as in the games; "End turn" and "Menu" as plates.
3. **Action menus, purchase menus and damage forecast** in console windows, with the unit's drawing and
   its price in the purchase menu.
4. **Dialogue window, victory screen and rank, messages** in console style; victory after the end
   dialogue.
5. **Editor** (F7): same style, palettes as tile and unit images, short toolbar, panels split into short
   pages. May come after the beta if time runs short (the editor is used by fewer players than the game).

*Done when*: no screen is left in the old style; an entire game can be played one-handed on a
phone held upright.

### Batch 4 — The first visit (2 to 3 sessions)

1. **Import screen**: an explanation in three sentences, a link to a "How to copy my cartridge"
   page, clear messages per case (wrong file, unsupported version, ROM already there).
2. **Try without a ROM** (depending on decision D2): a few trial maps with our own drawings and our
   sounds, to see the game before importing.
3. **Proper tutorial**: 3 or 4 small maps with our dialogues, in the player's language (move, attack,
   capture, build), playable with or without a ROM.
4. **Campaign progress**: "Continue the campaign" on the menu, next mission offered after a victory,
   percentage and ranks per series.
5. **ROM compatibility** (B6): tests with the European and Japanese versions if the owner provides them;
   otherwise, a clear "unsupported version" message instead of a half-read game.

### Batch 5 — Prerequisites for opening (2 to 3 sessions)

1. **Legal**: privacy page, account deletion (edge function + migration), rules for published maps, "fan
   game, not affiliated" notices, contact address. The legal text is to be validated by the owner.
2. **Moderation**: a page reserved for the owner (reports, hide / restore, block an account), filter on
   names and descriptions.
3. **Server**: rate limit on map publication, sending emails through a service meant for it (instead of
   Gmail), database backups, anonymous error reporting, minimal dashboard.
4. **Updates**: real version number, in-game changelog, "new version, reload" notice, automatic
   re-reading of the ROMs already in place.
5. **Devices**: iPhone Safari (installation, storage, sound), Android Chrome, desktop Chrome /
   Firefox / Safari; automatic fallback to the classic board if HD-2D lags.
6. **Repository** (B7): an up-to-date default branch, a single working branch named in `CLAUDE.md`.

### Batch 6 — Closed beta, then public (1 to 2 sessions, plus feedback)

1. Closed beta: 5 to 10 players chosen by the owner, two weeks, feedback through "Report a problem".
2. Fixes, then **green light** if: no blocking bug open; first mission launched without help by each
   tester; a complete game on iPhone and Android without errors; batch 5 finished.
3. Opening: announcement, error monitoring during the first week.

### After release (deliberately postponed)

Online games between players, amphibious AI on island maps, AW1 / AW2's own battle screen, DS Survival
and Combat modes, AW1 / AW2 frames and font, animation leftovers (step 6 of the "Console interface"
workstream), public profiles and comments.

## 3. The owner's decisions (03/12/2026, 16:20)

- **D1. Scope**: accepted as proposed (ROM campaigns, editor, community maps, leaderboards, phone
  first; freeze on new features until the beta).
- **D2. Without a ROM: nothing.** The import screen remains the only entry; the tutorial (batch 4)
  requires a ROM but has our own texts, in the player's language.
- **D3. The whole interface moves to console style** (game and editor).
- **D4. European and Japanese ROMs: later.** For release, a clear "unsupported version" message rather
  than a half-read game.
- **D5. Voice of the texts: "tu"** everywhere.
- **D6. Order**: free; the owner asks to do everything autonomously with agents, until noon on 04/12,
  and if possible a beta ready to ship.
- **D7. No bug list provided**: it is up to us to find them (exploratory tests, `docs/BUGS.md`).
- **Permissions given for this workstream**: publish to `production` at each verified batch; apply new
  migrations (additions only) and redeploy the edge functions on the Supabase project; advance GitHub's
  default branch to `production` and keep it up to date.
- **Account deletion (GDPR)**: exception decided to the rule "never delete players' data": at the
  player's own request, their account, email, cloud saves, scores and ratings are erased; their
  published maps remain playable under the name "deleted player".
- **Remaining with the owner**: validate the legal texts, choose an email-sending service to replace
  Gmail, invite the beta testers.

## 4. Progress (autonomous work from 03/12 to 04/12/2026)

Work done by agents in parallel, each in its own copy of the repository, merged and verified one by one
(typecheck, tests, golden references, end-to-end scenario, screenshots looked at on a phone).

### Done and merged

| Batch | Finding | What changed |
|---|---|---|
| 3.5 | F7 | **Editor in console style**: short bar at the top, tools and palettes as images at the bottom, ☰ menu without duplicates, panels as windows with pages, two-step confirmations in place of the three `confirm()` (`ui/editor/`, `editor.css`, `render/palette-art.ts`). |
| 2 | F4, F5, F6, F8, B1 | **Simplified menus**: a ROM mission shows only the difficulty and "Play" (armies and COs under "Advanced options", tag partner only on DS); Campaigns opens on the next mission to win (first mission in 3 touches); Options in Essential / Advanced, same list during the game; **Back = one level at a time** by every means (B1 fixed, tests); French in "tu", plurals `{n:jour|jours}` in `t()`; community map filters as value rows (`ui/menus.css`). |
| 3.2 to 3.4 | F1, F3, F4, B3, B4 | **Game screen in console style** (`ui/game/`, `game.css`): top plate, tile and unit plate, action windows, build windows (unit drawing and price), forecast, dialogue, info sheet, rules, result. **Game menu: End turn, Power, Undo, Options, Quit** (→ Restart / Give up / Back to menu); the map's rules are read from the info sheet (touch the tile plate, then "Rules"). B3 verified: the result comes after the end dialogue. |
| 3.1 | F2 | **Finger-sized board on a touch screen**: tiles of ≈ 43 px instead of 16 on a phone (smallest integer scale ≥ 40 px), view centred on the player's army, the camera follows the computer's visible moves, "Whole map / Close view" button above the orb (M key, gamepad Back button), pinch retained. With the mouse: unchanged. |
| 1 | (new) | **Touch bug fixed**: a touch on the board opened the action menu, then the click from the same touch landed on the menu's backdrop and closed it. Present in the online version of 03/12; invisible to the automated scenario, which did not really touch the screen. Two protections: the canvas cancels the synthesised click, and the game interface accepts only a click whose press began on it. |
| 5 | GDPR, B8 | **Account deletion** (migration `20261203120000_account_deletion.sql`, edge function `delete-account`, Account tab: confirmation by typing one's name): account, email, cloud saves, scores, ratings and reports erased; published maps kept under "deleted player". **"Privacy and rules" page** in the six languages (Credits, Account tab, login window). **B8**: `parseMapFile` validates objectives and volcano targets; size of a published map bounded (`PUBLISH_LIMITS`, reason `size`). |
| 4 | F9, F10, B7 | **First visit**: import screen that says what to do (one's own cartridge, read with a cartridge reader), **explained refusal** of unsupported ROMs (European and Japanese versions: "only the US version is read for now"), welcome on first launch, **"Next mission"** on the result screen, **install tip** on the home screen (iPhone: Share → Add to Home Screen; closes for good), **version number** (0.1.0 and build day, in Credits and in the reports) and **update notice** on the main menu (never during a game). |
| 5 | (new) | **Publication limit** (5 new maps per hour and 15 per day, 10 versions per hour and 30 per day, server-side), **moderation** through the script `scripts/moderate.sh` (reports, hide, restore, remove a map, view a player, read the problem reports), **problem reports** received by the server (function `report-problem`, 256 KiB at most, per-person and global limits, erased after 90 days or with the account). |
| 1 | B2, B5, B6 | **Errors are no longer silent**: a refused action says why ("This unit has already acted", "The transport is full"…, six languages); **a computer turn that gets stuck no longer freezes the game** (its refused action is noted, it passes its turn); log of the last 50 errors kept for the reports. |
| 1 | (new) | **"Report a problem"**: Options > Save, and at the bottom of the options during a game. "Send" deposits the report on the server and shows its number (to quote to us); "Save a file" opens the phone's share sheet or downloads the file. The report describes the device, the settings, the errors and the game (preparation and moves, **never any ROM data**): `npm run replay:report -- <fichier>` replays the game identically. Nothing leaves without one of these two presses. |
| 1 | (new) | **Automated touch scenario** (`scripts/e2e/touch.cjs`): real touches, on both boards and in both orientations (move, attack, build, end turn, computer turn). **Run of all the missions** by the computer against itself (`npm run golden:soak`) to spot a mission that crashes or does not finish. |
| 1 | (new) | **Update without breakage**: after a publication, a page left open on the old version lost its lazily loaded files (HD-2D board, ROM reading) because the new offline cache erased the old one. The previous version's cache is now kept until the next one. Found while testing report sending. |
| 3 | (new) | **Result screen in landscape**: the three buttons fit on one line on a phone held sideways. |
| 1 | Q2, Q3, Q4 | **No more game lost without warning**: trying a map in the editor no longer takes the place of the game in progress; "Play" on a mission first asks "A game is in progress: <map>, day N. Replace it?"; mission scenes already seen no longer come back after "Continue"; the editor's undo / redo survives a test; resizing or rotating a map also moves the event squares and the volcano targets. |
| 1 | R3, R5 | A mission record is kept only if the mission is played as its game sets it up (no more "victory" by making the enemy, played by hand, give up); the buttons of the "Delete my account" window are no longer cut off on a phone. |
| 1 | R1 | **Bottom-right corner of the board**: in close view, the squares under the camera orb and the "Whole map" button could not be touched; the board is now pulled far enough to clear them (two boards). |

### Server (database and production functions)

- **Four migrations applied and recorded**, each tried first with `npm run test:sql`: `20261203120000_account_deletion.sql` (map author optional, `delete_account` reserved to the service role), `20261203130000_publication_limit.sql` (publication limits), `20261203140000_moderation.sql` (`moderation` schema, `reports.handled_at`), `20261203150000_problem_reports.sql` (`problem_reports` table, limits, 90 days). Nothing was deleted.
- **Edge functions in service**: `submit-run` (15), `publish-map` (14), `submit-mission-run` (3), `delete-account` (2), `report-problem` (1). Verified on production: `delete-account` answers 401 without login and 400 without confirmation; a problem report sent from the client arrives and receives its number (the test reports were erased).
- `golden:replay` golden reference identical to the reference after each merge that touched `engine`, `ai` or `online`; `golden:extract` identical. The game rules and the AI have not changed.
- `scripts/moderate.sh` (token `SUPABASE_ACCESS_TOKEN`): `reports`, `show`, `hide`, `restore`, `remove`, `player`, `problems`, `problem`. The read commands were tried on production.

### Published

- 03/12/2026 in the evening: `production` = `42f8ecf` (editor, menus, game screen, finger-sized board, account deletion).
- 04/12/2026 in the afternoon: all the rest of the table above. GitHub's default branch is advanced at each publication.

### To be tried by the owner on a real iPhone (never done: no Safari in the working environment)

1. Touch a unit: the action menu opens and stays open; give a complete order (move, attack, capture).
2. "Whole map / Close view" button, pinch, drag to the bottom-right corner and touch a square under the orb.
3. Phone held sideways: nothing under the notch or under the home bar; result screen legible.
4. First visit in Safari: import screen, install tip, then the game launched from the home screen.
5. Win a mission: "Next mission". Launch another during a game: the "Replace it?" question.
6. Options > Save > "Report a problem": "Send" shows a number; "Save a file" opens the share sheet.
7. Editor with the thumb: paint, palettes, "Try" then back (undo still works, "Continue" still opens the previous game).
8. Account: create, then delete the account (type one's name): published maps remain under "deleted player".
9. After a new publication: the update notice on the main menu.

### The owner's decisions (08/12/2026)

- **Tag partner and leaderboard** (Dual Strike): **allowed**. A Dual Strike mission stays ranked when the player adds a partner (`docs/BUGS.md`, test in `packages/online/test/missions.test.ts`).
- **"Privacy and rules" page** and contact address `endlesswars.thegame@gmail.com`: validated.
- **Emails**: the Gmail SMTP is kept (niche game, rare sends). To be revisited only if login codes stop arriving.
- **No closed beta**: the project is opened directly, as open source, and announced on Reddit; contributions are welcome (§ 5).
- **Version number**: 0.1.0 (`package.json`), unchanged.

### Remaining (small, not urgent)

- The "replace the game in progress?" question is not yet asked on a community map's page ("Play freely", "Play ranked").
- The editor has no "Whole map" button (pinch works).
- Old pre-console-style CSS still present in `style.css` (`.hud`, `.screen`, `.toast`…), with no effect.
- The editor's Dialogues panel is not split into pages like the others.
- Empty band at the bottom of the menus on a touch screen (the place of the key hints).
- The browser's Back during a game returns to the menu (the game is kept, "Continue" reopens it).
- A Japanese ROM of AW1 or AW2 gets the message "not one of the three games" instead of "unsupported version".
- The edge functions are not checked by a compiler (no Deno in the environment): they are tried through their responses.
- Two minor open bugs from the second tester (`docs/BUGS.md`, R2 and R4): the browser's Back on the import help page and on the Privacy page opened from the Account tab.

## 5. Opening as open source (owner's decision, 08/12/2026)

### Choices

- **GPL-3.0 licence** (owner's choice): anyone may use, modify and redistribute the code, and any redistributed version stays open source. The decompilation excerpts in `docs/research/awds/` remain CC0 (sturmds project).
- **New public repository `pelikast/endless-wars-game`** (owner's choice) rather than making the original repository public: the latter keeps private working branches that must never be published. Even a deleted branch leaves its commits downloadable on GitHub by their identifier, and the public push log reveals them for 90 days. The original repository therefore stays private, as an archive.
- **Branches of the public repository**: `main` (default, target of pull requests) and `production` (built by Netlify). Publishing is done by advancing `production` to `main` after verification with the ROMs.

### History check (08/12/2026)

All the files of all the commits of the branches to be published (330 commits) were reviewed:

- **no ROM**, no binary file other than the two fonts under the OFL licence, the project's icon and logo;
- **no secret**: only Supabase's `anon` key (public by nature, protected by the access rules); no token, no `service_role` key, no password;
- **no personal address**: the commits are signed "Claude"; the only address in the project is the contact one;
- data taken from the games: only the rules figures (`packages/engine/data`, `packages/ai/data`), the golden reference fingerprints and eighteen map names in `scripts/golden/reference/replay.txt`.

To know before opening: `CLAUDE.md`, `docs/PLAN.md` and the history show that the game was written with an AI, and contain session budget notes. The `README.md` says so openly; nothing in it is sensitive.

### Added for the opening

- `LICENSE` (GPL-3.0), `README.md` (English: what the game is, the ROM to bring, status, structure, development, credits, legal notices), `CONTRIBUTING.md` (code rules on one page, checks before a pull request, what is decided with the owner), `SECURITY.md` (private reporting of vulnerabilities), issue and pull request templates, and a **CI check** (`.github/workflows/ci.yml`: types, tests without ROMs, golden reference of the demo maps, client build) on every pull request.
- In the game: a **"Source code"** line in the Credits (six languages), which opens the repository.

### Done on 08/12/2026

- The owner created `pelikast/endless-wars-game`, **directly as public**. The session pushed `main` and `production` to it (commit `4aa8074`, 333 commits), after a last check of what was leaving: no commit of the private branches in the ancestry, no ROM file, no secret, no personal address. GitHub recognises the GPL-3.0 licence there.

### What remains for the owner

1. **Netlify**: link the site to the public repository (production branch: `production`). **Done by the owner on 13/12/2026.**
2. **Public repository settings** (the session has no access to them; **done by the owner on 12/12/2026**, branch rule included): description and site address in "About"; protect `main` and `production` (pull request required, no direct push by third parties); enable "Private vulnerability reporting"; check that Actions are enabled and require approval for outside contributors.
3. Publish the message on Reddit.

The original repository `pelikast/endless-wars` must never become public.

### Known risks of the opening

- **Nintendo**: a fan game that ships none of the games' content and requires the player's own ROMs is the most prudent form, but the name "Advance Wars" remains a trademark and a takedown remains possible. Never accept a ROM, a link to a ROM or an extracted item in issues and pull requests.
- **Leaderboards**: since the engine and the AI are public, someone can write a program that plays in their place; the server only guarantees that a ranked game was truly played according to the rules.
- **Server**: the access rules and limits are in place, but the code that describes them becomes readable by everyone; `SECURITY.md` asks for private reporting.
