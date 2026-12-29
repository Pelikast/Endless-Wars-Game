# Known and fixed bugs ("Public release" workstream)

This is a journal: it stops with the bugs found before the public release (early December 2026), all fixed
or decided. For the current state and later bugs, see `docs/PLAN.md`.

List kept during the work of 03/12 to 04/12/2026 (`docs/RELEASE.md`, batch 1). The owner does not provide a
list: bugs are looked for by automated testers (real touches on a phone screen, entire games) and by the
`scripts/e2e/` scenarios. Severity: **blocking** (the game cannot continue, or data is lost), **major**
(wrong result or unusable function), **minor**.

A fixed bug keeps its row, with the test that reproduced it.

## Found by the assessment (docs/RELEASE.md § 1.4)

| No. | Severity | Bug | Status |
|---|---|---|---|
| B1 | major | The browser's Back sent to the title screen or to the wrong page (the menu's history entry took the name of the page that was left). | **Fixed**: one level at a time by every means; `apps/web/test/history.test.ts` (3 tests). |
| B2 | blocking (risk) | An action refused by the engine shows nothing; a refused computer move could repeat endlessly. | **Fixed**: a refused action says why (`game/refusals.ts`, six languages); a refused computer move is noted and it passes its turn instead of starting again; `apps/web/test/refusals.test.ts`, `scripts/golden/soak.ts` (all missions played by the computer). |
| B3 | major | Victory screen displayed at the same time as the end dialogue. | Verified on the current version: no longer happens (the result waits for the end of the dialogue). |
| B4 | minor | Overflows on a phone (game menu, Options tabs, cut-off labels). | **Fixed** by the new screens (game menu with 5 entries, tabs with a scroll marker, labels measured in the 6 languages). |
| B5 | major | No automated test really touched the screen. | **Fixed**: `scripts/e2e/touch.cjs` (real touches, two boards, two orientations: move, attack, build, end turn, computer turn), to be run before each publication. |
| B6 | minor | Only the US ROMs are tested; the others were accepted without any guarantee. | **Fixed**: a European or Japanese ROM is refused with "This version of the game is not yet supported: use the North American version" (`apps/web/test/roms.test.ts`, `packages/rom/test/rom.test.ts`). Reading these versions: later. Since 09/12/2026 the European versions are read (`docs/EUROPE.md`); only the Japanese ones are still refused. |
| B7 | minor | The repository's default branch was 117 commits behind `production`. | **Fixed**: advanced at each publication. |
| B8 | major | `parseMapFile` did not validate the objectives or the volcano targets (a malformed map made `checkPublish` crash); size of a published map not bounded; three `confirm()`. | **Fixed**: `packages/engine/test/mapfile.test.ts`, `PUBLISH_LIMITS`; two-step confirmations in the editor. Limit on the number of publications: done (migration `20261203130000_publication_limit.sql`). |

## Found by the first tester (03/12/2026, 2 h 30 of touch play)

| No. | Severity | Bug | Status |
|---|---|---|---|
| Q1 | **blocking** (Android / touch Chromium) | A touch on a square opened the action menu, then the click from the same touch landed on the menu's backdrop and closed it: impossible to give an order. Present in the online version of 03/12. Probably invisible on iPhone (Safari picks the click target when the finger lands): not verified. | **Fixed** twice: the canvas cancels the synthesised click (`apps/web/test/input.test.ts`), and the game interface accepts only a click whose press began on it. |
| Q3 | major (data lost) | Launching another game, or "Try" in the editor, replaced the game in progress behind "Continue" without warning. | **Fixed**: the editor's test no longer takes the save slot or the cloud; "Play" first asks "A game is in progress: <map>, day N. Replace it?" (cursor on No, ranked attempt flagged); `apps/web/test/setup.test.ts`, `scripts/e2e/run.cjs` (the test does not touch the save). |
| Q2 | minor | "Once only" mission scenes (selection, capture, build, wounded unit, full gauge…) come back after a reload and "Continue". | **Fixed**: the scenes already shown are kept with the game (`SavedGame.scenes`, optional field: old saves resume as before); `apps/web/test/dialogue.test.ts`, `saves.test.ts`. |
| Q4 | minor | The editor's undo / redo history is lost after "Try". | **Fixed**: leaving the test reopens the same editor, undo / redo included; verified by `scripts/e2e/run.cjs`. |
| — | minor | Resizing or rotating a map moves neither the "held" squares of an event nor a volcano's targets (maps copied from a ROM mission). | **Fixed**: held squares and targets moved like the rest, those that fall off the map removed (`editor/reshape.ts`, `apps/web/test/editor.test.ts`). |
| — | decided | A tag partner added to a Dual Strike mission that had none: is the game still ranked? | **Yes: allowed (owner's decision, 08/12/2026).** The Dual Strike campaign lets one choose a second CO in many missions and the data read from the ROM do not say which. Nothing changes in the code; the behaviour is fixed by a test (`packages/online/test/missions.test.ts`, "keeps a Dual Strike mission ranked when the player adds a tag partner"). The fix that downgraded these games is abandoned. |

Verified without bugs by this tester: touch games (move, attack, capture over two turns, resupply, merge, load
and unload, power, end turn), victory with rank and record kept, defeat; reload during a power animation, the
computer's turn, a battle, after an undo; phone rotation; ambush in the fog; tag swap; editor (paint,
transports, test, export then identical import); online with the local service (login, publication, rating,
ranked game, leaderboard); save export and import; keyboard and mouse on desktop.

Not yet covered: naval maps, cannons and pipes, silos, weather, Tag Power; AW2 and DS missions played over
several days by touch; mirror, rotation and resizing in the editor; **a real iPhone**. A second tester goes
over the reworked version again (report to follow below).

## Found while wiring up report sending (04/12/2026)

| No. | Severity | Bug | Status |
|---|---|---|---|
| U1 | major | After a publication, a page left open (or reopened from the cache) on the old version no longer found its lazily loaded files (HD-2D board, ROM reading): the new offline cache erased the old one and the server no longer has them. The board fell back to the classic display, with an error. | **Fixed** (`apps/web/vite.config.ts`): the previous version's cache is kept, and the current version answers first (a reload does bring the new one). Verified in a browser over two updates in a row. Applies from the publication following this one. |

## Found by the second tester (03/12 and 04/12/2026, reworked version, real touches)

Q1 confirmed fixed: all the touches of this pass opened the action menu without any workaround.

| No. | Severity | Bug | Status |
|---|---|---|---|
| R1 | major | In close view on a phone, the squares in the bottom-right corner of the map stayed under the camera orb and the "Whole map" button: the board could not be pulled further, a unit or a property there could not be chosen. | **Fixed**: a map wider than the screen can be pulled by the width of these buttons beyond the right edge, on both boards (`Camera.cornerReach`, `render/diorama/rig.ts`); `apps/web/test/camera.test.ts`, `diorama.test.ts`; replayed with the tester's scenario (6 corner squares out of 6 touched, HD-2D and classic). |
| R3 | minor | A campaign mission could be "won" by setting the enemy to "Human" in the advanced options then giving up in its place: rank, "New record!" and record kept on the device (the online leaderboard, for its part, already refused). | **Fixed**: a record is kept only if the game is the mission as its game sets it up (`recordable`, the same check as for the leaderboard); otherwise the score is displayed without being kept; `apps/web/test/score.test.ts`. |
| R5 | minor | "Delete my account" window on a phone held upright: the two bottom buttons were cut off ("Supprimer pour tou", "Confidentialité et"). | **Fixed**: a window's buttons take at least the width of their label and go onto two lines (`ui/menus.css`); verified on a screenshot. Remaining: changing tab leaves this window open on top. |
| R2 | minor | First visit: on the "How to get my game's file?" page, the browser's Back leaves the site (the page adds no history entry). The page's Back button and Escape work. | **Fixed**: the page is a level of its own (`howto`, one below `import` in `ui/boot.ts`), with its history entry: the browser's Back closes it and Forward opens it again, the ticked games kept; `apps/web/test/history.test.ts`. |
| R4 | minor | The Privacy page opened from the Account tab (Options; Community maps before lot N5) adds no history entry: the browser's Back jumps to the main menu. From Credits, everything works. | **Fixed**: Privacy is also one level below Options (`ALSO_OPENED_FROM`), and leaving it by the history goes where its ◀ goes, the sign-in window included; `apps/web/test/history.test.ts`. |

Verified without bugs by this tester, by touch and at finger size, upright and sideways: dive, surface, resupply, load, unload
onto a chosen square, attack, capture, explode, merge; end turn and computer turn; defeat then "Retry", victory then "Next
mission"; undo, info sheet, rules, options (language change in game); quit then "Continue" (identical game); "Report a
problem" (complete file); first visit (wrong file, any `.gba` and European AW2 refused with a clear message; menu and campaign
with AW2 alone); Back one level at a time in Campaigns, Options and Credits; account deletion with the local service.

Not covered: silo, Black Boat repair, CO Powers and Tag Powers, last item of a long build menu, weather, missions with
cannons, lasers or volcano, long computer-vs-computer game, orders on the classic board other than the corner, camera
rotated by the orb, editor by touch, publication, desktop computer, German and Portuguese on all screens, **a real
iPhone**.
