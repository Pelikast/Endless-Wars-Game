# Player feedback after the public release (December 2026): work plan

Written on 18/12/2026 (session 95) from the owner's summary of the Reddit comments (r/decomps), the owner's
own tests of 0.2.0 and a long exchange with an AW1 AI researcher of the Advance Wars community
("FidelWars"). Order of the lots **decided by the owner on 18/12/2026: A, B, C, G, D, E, F, then H and I later.**
Each lot is **published to production when done, with version + 1** (owner, 18/12/2026; the online design of lot G confirmed the same day). Each lot is one orchestrated session (`CLAUDE.md`, « Orchestration »); tick the lot and its tasks here as
they land, so the next session starts from this file and `docs/PLAN.md` alone.

## 1. Findings already read in AW1's ROM (US `AWRE`, capstone, 18/12/2026)

Read once; do not read again, build on them. Addresses are AW1's.

| Report | Finding |
| --- | --- |
| AW1 Infantry/Mech never attack | **Confirmed, a sign error in the game.** Soldier phase 9 (`0x08064C44`): `0x08064C66 cmp row[0], roll; blo → attack`, i.e. attack when `row[0] < roll` (roll = unit byte `+0x0A` % 100). The indirect phase (`0x08064874`) uses `bhi` (`row[0] > roll`), as AW2 does everywhere. With `row[0] = 100` soldiers never attack (unless a power runs); with 90 they attack on rolls 91-99. Our port (`gba/foot.ts` `soldierStep` → `fires`, `gba/context.ts`) uses AW2's test for both games. |
| "Luck lock" (fixed +5 % damage from a given day) | **Confirmed and located.** Flag = byte `0x03004316` (`0x03004310 + 6`). Damage roll `0x0802329C`: at `0x08023304`, flag ≠ 0 → damage = base + 5, no RNG draw. Set by `0x08018C40` (script op `0x00` calling `0x08018C41`, 532 times in the script data, 530 of them right after op `0x12` "wait for A" at the end of a dialogue scene, followed by op `0x39`); cleared by `0x08018C34` (script op `0x00` calling `0x08018C35`, in 46 map setup scripts, right after the deploy) and by the game init `0x08034B7C`. Nothing else writes it. To do: per map, which scenes hold the call (check against the researcher's rules: time-limit maps never lock; last scene in the player's turn locks right after it; last scene in the AI turn locks when the player takes over; Tank Ops locks only through its secret capture scene). The script reader is `packages/rom/src/aw1guide.ts` / the AW1 script engine notes in `docs/research/scripts-audit.md` § 2. |
| AW1 attack priorities | Our multipliers match the researcher's table (`10 × (class + 9) × (10 if max range 1 else 15)`, transports ×2 **before** `>> 4`: APC 187, T-Copter 243, Lander 121). **New:** the scan `0x0805F7AC` stores each score with `strh` (`0x0805F8C6`) and the pick `0x0805F744` compares them with `ldrh`: **the score wraps modulo 65536, unsigned** (the researcher's "T-Copter overflow": 270 × 243 = 65610 → 74). Our port (`gba/attack.ts`) does not wrap. Check AW2's `sub_080587FC` / `sub_0805878C` the same way. **To verify:** `dealt` is field `+0x12` of the defender's combat struct (`0x03000D50`), raised to 50 on a kill; the researcher's example (270 %) suggests raw damage, not capped to the HP left, while our port uses `e.hp − hp left` (`max(50, e.hp)` on a kill). The researcher's APC 186 was a slip in their post: 187 confirmed by them (18/12/2026). |
| AW1 Lander purchases | **Confirmed.** Transport step `0x080670FC`: port on the map (`0x08067758(6)`), `landers × 100 / land` with `land` = units whose type byte `+0x14 & 7` (soldiers included), bought when `land > profile[0x22]` and the ratio `< profile[0x07]`, **not halved**. Our port (`gba/build.ts` `transport`) halves the quota for both games. AW2: the researcher says soldiers are excluded there; check `sub_08057F54(7)` and AW2's move bits. |
| AW1 "ghost city" (the researcher's priority glitch) | **Strong lead, to confirm with an emulator watchpoint.** The capture formula is chosen from the property-index grid (`0x020157F8 + 0x193A` = `0x02017132`, signed byte per tile, −1 none) through the row offsets at `0x02019E7A`. The map loader `0x0801F48C` selects that grid as the "current grid" (`0x0801D11C`: row pointers at `0x03003600` = base + row offset), fills it with 0xFF (`0x0801D01C`) and writes the indices. The AI's action issue `0x08064488`, for a Sub (type 0x18) in state 2, fills **the current grid, without selecting one**, with 0xFF and draws a radius-6 diamond of 0 (`0x0801D1BC`) around the Sub: when the current grid is still the property grid, city indices become 0xFF and the diamond's tiles become property 0, which matches the researcher's memory dumps. After a cold boot `0x03003600` is zero, so the same writes go to the read-only BIOS and nothing breaks. (Our earlier Reddit lead, two disagreeing row tables, was wrong: `0x0801D11C` builds the pointers from `0x02019E7A`.) Recommendation: document, do not reproduce (it depends on the console's history across maps). **Update 18/12/2026 (the researcher's second video, Max Strikes):** the only Sub on the map is the player's, so the Sub-dive lead is weakened. In the video the grid is intact at Olaf's turn start; right after his dialogue, during his first actions, the bytes past the end of the map's grid (the map's 252 tiles end at `0x0201722D`; `0x0201722E` on is unused) fill with a pattern repeating every 8 bytes, then the first map row loses its indices `0x11`, `0x12` (several bytes become `00`). An 8-byte period suggests a list of 8-byte records written over the grid rather than a grid fill; the AI's candidate lists use 8-byte entries (`0x0805F7AC`: `u16 unit, u16 score, u16 x, u16 y`) in the buffer pointed to by `0x030035F0` (set once to `0x02015340` by `0x08034C74`, just below the map struct). Next: an emulator write watchpoint on `0x02017214` (PC, LR, and `0x030035F0` / `0x03003600` at that moment), lot D2. **Savestate read on 18/12/2026** (`saves/fidel/AW1_Max_strikes-01_ghost-city_after-Air-Ace.sgm`, saved right after Air Ace, a larger map): Max Strikes is 19 × 12, and its row-offset table at `0x02019E7A` is right for rows 0-11 (0, 19 … 209), but rows 12 and 13 still hold **Air Ace's offsets (216, 234: an 18-wide map)**. Two property indices, `0x13` and `0x14`, sit at grid offsets 246 and 247, past Max Strikes' 228 tiles, where Air Ace's row 13 (234 + x) puts them, and offsets 228-232 are `00`. So a routine walks more rows than the new map has (Air Ace's height, kept somewhere) through the stale offsets. Its row 12 (216-233) overlaps the real last row (209-227), which is the row the researcher watches. Earlier map lead revived; the Sub-dive lead dropped. To find: which routine reads a height of 14 (the copies at `*(0x08285A30) + 0x20 / + 0x21` written by `0x0801D11C`, the property table at `0x03004500`, 8 bytes each). |
| Random weather (Drake's AW1 maps, versus "random") | **Not in the engine** (fixed and scripted weather only, `engine/turn.ts`). Researcher's figures: Drake maps snow when the last 4 digits of the draw are 0000-0399 (4 %), else a second draw snows on 0000-1099 (11 %); a versus map with random weather rains at 4 %. Find the routine (callers of the RNG `0x08010A58` near the turn start) and the exact draw (the researcher reads the RNG value in decimal and assumes `% 10000`). |
| City guard ("three steps") | Already the game's reversed test (`gba/service.ts` `guard`: flood from the city as an Infantry, budget 3, visible enemy Infantry only). Researcher's test (18/12/2026): a line mountain 1, mountain 2, city, an enemy Infantry on mountain 1: the original does **not** guard (from the city: 2 + 2 = 4 > 3), the Infantry's own view would (2 + 1 = 3). Our flood from the city gives the original's answer; add it as a test (lot E4) and check the flood's blocking by units against `0x0806515C`. |
| `docs/research/gba-ai/aw1.md` § 3 | Mission names shifted (an Eagle mission named as Grit's, a Sonja mission as Kanbei's; "Captain Drake!" on a Sonja line). Rebuild the names from the ROM's map entries, the CO column stays. |
| Levels | "Normal" is the faithful GBA port (Olaf's recklessness comes from his profile); Easy is Normal with deliberate mistakes (`ai/levels.ts`). |

Tools used (scratch, not committed): capstone (`pip install capstone`), a literal-pool finder and a 16-byte
script-command dumper; ROMs copied from the private `rom-dumps` branch into `roms/` (ignored).

## 2. Lots

### Lot A: menus and quick client fixes (version + 1) — done, published as 0.2.1 (18/12/2026, session 96)
- [x] A1. Campaign screen (`ui/setup/campaign.ts`): open on the series list (campaign, training, War Room,
  versus…), the cursor on the last played series, not on its missions (today War Rooms are reached only
  through Back; probably why a Reddit player thought AW2's War Room and versus maps were missing).
- [x] A2. Main menu: new entry **"Batailles en ligne"** (key `online battles`, 6 languages) below
  "Cartes communautaires", opening the Battles tab directly (`ui/boot.ts` entry list, `app/screens.ts`);
  keep the badge on it. Hooks: `data-entry` stays.
- [x] A3. Options: remove the test notification button (`ui/options-screen.ts`, `app/notifications.ts`
  `testNotify`, its texts, the e2e step if any).
- [x] A4. Gamepad (iPhone Safari): the focused entry of a list or menu is not always scrolled into view;
  scroll the focused item into view on gamepad moves (find the shared list/cursor widget in `ui/widgets`).

### Lot B: visible bugs on ROM maps — done, published as 0.2.2 (18/12/2026, session 97)
- [x] B1. AW2: the HQ is drawn as a laser tile (Cleanup, the next mission, probably most maps): renderer
  tile mapping (`render/rom-theme.ts`); check AW1 and DS HQs too. **Done:** the reader took every AW2
  property from the map tileset's tiles 0x280.. (the HQs were the laser's and minicannons' tiles, the lab the
  HQ's lower half, the others lacked their upper half); the game draws them as 16x32 OBJ sprites (func
  0x0803F990 / 0x0803F908), clear or snowy (func 0x0803F5E4's weather argument), in the OBJ rows of
  0x080D3EE4. Now read from there (`gbastructures.ts` `readAw2Objects`, `ART_VERSION` 9: kits re-read on the
  next import); the flat building path is gone. AW1 and DS HQs checked, right. Not done: the owned base's
  animated smoke (0x080D20C4, func 0x0803F8E0; AW1 has it too) and the neutral HQ's shape (the game takes
  slot 1's model; we draw Orange Star's).
- [x] B2. AW2 hard campaign: Orange Star's missions are listed 27-34, they come first (01-08) in the
  game; order the hard campaign as the game plays it, not as the ROM table stores it. **Done:**
  `game/campaign-list.ts` sorts the hard missions by the normal campaign's army order (ids, hence saved
  progress, unchanged). AW1's and DS's hard lists were already in order.
- [ ] B3. Playing a campaign map on Black Hole's side (AW2), the player cannot move into a Minicannon's or
  Black Cannon's fire zone. Reproduce first (the engine blocks nothing; suspect the client's zone display
  taking the tap), then fix with a test. **Not reproduced (session 97), waiting for the owner's details:**
  every AW2 map with a Minicannon or Black Cannon, each army as human (Black Hole included), every zone tile
  in reach is a move end and the move succeeds (controller logic); real mouse clicks on Foul Play and
  Nature Walk with Black Hole human, classic and HD-2D boards (HD-2D picks checked tile by tile, tilted and
  zoomed too): the unit moves into the zone. Needed: which mission, input (touch, mouse, keyboard, pad),
  board, unit, and what fails (no blue tile, the tap does nothing, Wait leaves the unit). **Related defect
  found, not changed (owner's call):** `game/controller.ts` `tapIdle` shows a structure's fire zone only on
  a tap that moves the cursor (`!again`): with a mouse (hover moved it) or A on a keyboard or pad, a
  structure opens the game menu instead of its zone.

### Lot C: AW1 AI, confirmed defects (golden replay reference changes; redeploy the edge functions) — done, published as 0.2.3 (18/12/2026, session 98)
- [x] C1. Soldier phase: AW1 attacks when `row[0] < roll` (§ 1), AW2 unchanged.
- [x] C2. Lander purchase: AW1 uses `profile[0x07]` unhalved; check and fix AW2's land count (soldiers). **Done:** AW1 no longer halves the quota. AW2 checked, unchanged: `sub_08060A20` halves (`lsrs #1` at `0x08060A60`) and its land count `sub_08057F54(7)` includes the soldiers (`+0x1A & 7`, Infantry and Mech = 1), contrary to the researcher's memory.
- [x] C3. Attack score wraps to 16 bits unsigned in AW1 (and AW2 if its code does the same). **Done:** both games store the score with `strh` after turning a negative one into 0 (AW1 `0x0805F8C6`, AW2 `0x080589E2`) and pick with `ldrh`, strictly above 0. The "to verify" point settled from the code: `dealt` and `lost` are the forecast's raw damage (field `+0x12` = `(100 − def) × base / 100`, AW1 `0x08023474`, AW2 `0x08024E42`), not capped to the HP left; a kill floors `dealt` at 50. Both games fixed; Easy's any-trade score (ours) unchanged.
- [x] C4. `aw1.md` § 3 mission names from the ROM.
- [x] C5. (Owner, 18/12/2026, found in lot B) A on a Minicannon / Black Cannon / other structure shows its fire
  zone with every input (mouse, keyboard, pad), not only a tap that moves the cursor: `game/controller.ts`
  `tapIdle` (`!again`) opens the game menu instead. Test first, client only.
- Owner's note: these change the computer's play without a new `AI_REVISION` (as on 10/12/2026); the rank
  bench is not re-run unless the owner asks.

### Lot G: online battles, second version — done, published as 0.3.0 (19/12/2026, session 102)
- [x] G1. "Choose the map" window instead of ← →: ROM maps by game and series (campaigns, War Rooms,
  versus…), my maps, community maps; reuse the campaign / maps screens' lists and previews.
- [x] G2. (G2a, core and server, done in session 100; G2b, the client, done in session 101) Seats: the host chooses which human plays which army and which armies the computer plays, allied
  or enemy (maps whose army is "computer" become playable); computer turns computed by the server in
  chunks, as the ranked replay does (`docs/MATCHES.md` § 9 decision 4 reversed by the owner).
- [x] G3. No more links: the invitation is a code only; a "Rejoindre" entry asks for it (the installed
  web app cannot open links). Old links: show the code instead.
- Owner's wishes (18/12/2026): every map playable online, ROM maps included, **without the server keeping
  a map extracted from a ROM** (both players must own the same game), and the computer armies' turns
  computed **on a device**, not by Supabase. Design proposed to the owner (to confirm at the start of G):
  a second kind of battle, **"between devices"**, used when the map comes from a ROM or the battle has
  computer armies: the server keeps only the map's fingerprint (game, map id, extraction version, hash of
  the extracted map), the seed and the action log, and relays turns and notifications; each device rebuilds
  the map from its own ROM (join refused when the fingerprint differs) and replays every action, so an
  illegal action or a computer move that is not the AI's own choice is caught by the other device. The
  device of the human playing before computer armies plays their turns (in seat order) before sending.
  Limits to state to the players: fog and luck are not protected against a modified app (every device holds
  the whole state and the seed); fine for friendly, unranked battles. Human-only battles on community or own
  maps keep today's server referee (fog protected). The computer's level online: Normal (recommended).
  **Confirmed by the owner on 18/12/2026 (session 99)**, as written above. So G2's "computer turns computed by
  the server" is replaced: any battle with a ROM map or a computer army is a battle "between devices".
- **Split into sessions (session 99)**; nothing is published before the last one (0.3.0):
  1. Session 99: G3 (codes, a `peek` request, a guard of 20 failed lookups an hour), then G1 (the chooser; ROM
     maps can be picked but are refused at creation until session 101 enables them).
  2. ~~Session 100: G2a~~ **done (session 100, design in `docs/MATCHES.md` § 13)**: G2a, the core and the server of "between devices" battles: pure module in `packages/online`
     (map fingerprint, seat plan with humans, computer armies and teams, the record: seed and action log, the
     checks a device runs when it replays: each action legal, each computer action the AI's own choice,
     whose device plays which computer seats); new migration (battle kind, fingerprint, the log readable by
     participants only, RLS on every verb, SQL tests); `match` function ops (create, join with the
     fingerprint, submit a turn: seat, `seq` and shape checked, rules checked by the devices), notifications
     reused; the server-refereed battles unchanged.
  3. ~~Session 101: G2b~~ **done (session 101)**, the client: the seats window (the host gives each army to a human or the computer,
     allied or enemy, for both kinds), a device battle session (rebuild the map from the ROM, replay and
     check the log, play the computer seats at Normal and send them, refuse a different fingerprint), ROM
     maps enabled in the chooser, the limits told to the players; e2e scenario of a device battle.
  4. ~~Session 102~~ **done (session 102)**: `docs/MATCHES.md` § 13.6, full checks, a new e2e battle on a ROM map
     (`scripts/e2e/devices-rom.cjs`, two display bugs found and fixed), migrations applied, functions
     redeployed, publication 0.3.0, then the session of lot D.

### Lot D: tools (instead of a full decompilation, too costly) — done (19/12/2026, session 103; tools only, nothing published)
- [x] D1. AW1 ↔ AW2 function diff: for every pair matched in `aw1.md` § 1, normalised disassembly
  (registers, addresses, literal pools) compared instruction by instruction; report only the differences
  (comparisons, constants, tables). Script under `scripts/` if it is kept, else scratch.
  **Done**: `tools/research/aw_diff.py` (capstone) with the pairs in `tools/research/aw_pairs.tsv`; 68 pairs,
  19 identical, 49 different; new findings to check against the port (foot join threshold, armed-unit
  counters) in `docs/research/gba-ai/aw1.md` § 2 "Function diff".
- [x] D2. Headless mGBA in the container (build libmgba, Lua or Python scripting) to load a save or a
  state, run the AI turn and dump units / RAM, for differential tests against the port.
  **Done**: `tools/research/mgba/` (mGBA 0.10.3 built from source into `~/.cache/ew-mgba` by `build.sh`, about
  10 s; loads the researcher's VBA `.sgm` states, scripted keys, write watchpoints and breakpoints with
  PC/LR, live AW1 unit table at `0x02019F34`), documented with recipes for lot E in `docs/research/emulator.md`.
  First result for the ghost city: `0x02017214` is written by the fill routine `0x0801D1BC` (`strb` at
  `0x0801D22C`, called from `0x0801DB68`) during the computer's first actions; the cause is lot E's.

### Lot E: the researcher's cases — done, published as 0.3.3 (19/12/2026, session 104; emulator recipes: `docs/research/emulator.md`)
Save files (VisualBoyAdvance savestates `.sgm`, gzip, for the US ROM `AWRE` already on `rom-dumps`, and a `.sav`) are on the private `rom-dumps` branch under `saves/fidel/`; copy them into `roms/` (ignored), never commit them elsewhere. Ring Islands needs no save (the Lander behaves the same whatever the player does).
- [x] E1. Max Strikes!, day 1: Olaf's ships and the bottom-right units should move (only a Md Tank and a
  Rockets stay). **Done 19/12/2026**: AW1's placed-unit mode is byte 10 of the line (`0x08018958`), not byte 9; the reader (`ROM_READER_VERSION` 27) now gives them (`aw1.md` § 2). The port's day 1 ends on the emulator's tiles.
- [x] E2. Ring Islands (War Room, Sonja): the empty Lander's wandering that blocks the port on day 5.
  **Done 19/12/2026**: reached the map in the emulator from the battery save (`emulator.md` § 5d) and followed Sonja's
  Landers day by day: the original's empty Landers really do wander, by its own rule. AW1's can-stop table
  (`0x083B7BC0`, used by `0x0806049C`) gives an own port the class 1, which no unit has (a Lander is 6; AW2's table
  says 6), so no AW1 ship may end a move on its own port: the empty Lander on it is its own free port, finds no tile
  to head for, and the end step (`0x080661F4`) sends it to the best tile of its reach (a reef), then it parks beside
  the free port it heads for, never on it. The port applied AW2's table to AW1; fixed (`move.ts` `canStop`, the
  class-0 set shared with the guard), and the port's Landers now sail as the emulator's (`ring-islands.test.ts`).
  Found on the way: AW1's neutral army record keeps no per-type property counts, so its soldier cap sees no free
  property (E0 always 1, `0x080687C4`); Sonja buys 5 Infantry on day 1, the port bought 7; fixed for AW1 only
  (`context.ts` `holdings`; AW2's record 0 was not observed, so left as it is). Notes: `aw1.md` § 2, `modes.md` § 3,
  `transport.md` § 2.1, `build.md` § 4.1.
- [x] E3. `dealt` raw or capped (§ 1). **Done (19/12/2026):** raw, confirmed in the emulator (Lands End state with edited HP: Infantry at 10 HP, `+0x12 = 67`, score 4154 = 67 × 62, not capped to 50 × 62; kill under 50 floored to 50). Port unchanged; `attack.md` § 3.
- [x] E5. Counter purchase (AW1 `0x08067188`): the researcher's savestates `saves/fidel/AW1_Max_strikes-10_Lands-End_counter-build.sgm` (Land's End: attack the Artillery → Rockets, else Anti-Air) and `…-09_test-map_counter-build.sgm` (their test map: attacking some units, AA or Artillery, gives Rockets, the others Anti-Air); titles say Max Strikes only so that they load with the same ROM. **Done (19/12/2026):** the port already matches, no rule changed. The threat table of `0x080696DC` is 16-bit and signed, so hurting one of the computer's units (an Artillery to 22 HP, a damaged Anti-Air) moves a sum across the wrap and the counter step finds no positive threat; the composition then buys Rockets, whereas Infantry hit or nothing hit leaves Infantry, Mech and Recon wrapped positive and the counter names an Anti-Air. Emulator threat tables equal the port's to the unit in four positions; pinned by `counter-saves.test.ts`; `build.md` § 2.2, `emulator.md` § 5b, `aw1.md` § 2.
- [x] E4. Guard cases: the mountain, mountain, city line (no guard in the original) as a test, then rivers. **Done (19/12/2026):** mountain, river and unit-blocking cases pinned in `service.test.ts` (AW1 and AW2; the flood already matched); the disassembly showed the original tests no visibility, so the guard now counts an enemy Infantry in the fog (`service.ts`, `service.md` § 3).

### Lot F: original rules (after the owner's choice of variants) — done, published as 0.3.4 (19/12/2026, session 105)
- [x] F1. Variants: on Normal, AW1/AW2 maps play the original with its bugs by default, with an option
  "fix the original game's bugs" (luck lock, soldier sign, score wrap) and separate leaderboards
  (**decided by the owner on 18/12/2026**; the "ghost city" is documented, not reproduced). **Done:** `GameState.fixBugs`, offered wherever the GBA AI plays, default Original; separate leaderboards for community maps and ROM missions (migration `20261219180000_fixed_bugs_variant.sql`).
- [x] F2. Luck lock from the scripts (§ 1), engine rule + mission data (extraction version + 1). **Done:** `MapDef.luckLock` read from the setup scripts' waits (AW1: +5 with no draw, the AI's estimate too; AW2: 14 missions, no luck); Field Training 118-128 left out; `scripts-audit.md` § 2.
- [x] F3. Random weather (Drake, versus). **Done:** `MapDef.randomWeather` (AW1/AW2 snow then rain, Drake's rain +7; DS one roll with sandstorm), AW1's Captain Drake! missions, the editor's Random weather; `research/README.md`.

### Lot J: the researcher's second round (20/12/2026) — done, published as 0.3.6 (22/12/2026, session 110)
Asked by the owner on 22/12/2026. **Everything below was checked in the ROM and the emulator on 22/12/2026: build on it, do not search again.** Context and state of each point: `research/researcher-log.md`.
Three sessions in a row (`CLAUDE.md`, « Orchestration »), nothing published before the last one, so that the golden reference, the edge functions and Netlify move once:
**S1** = J1 to J5, **S2** = J6, **S3** = J7, then the checks, version 0.3.6, publication, redeployment of the edge functions.

- [x] J1. *(S1, effort high; done in session 108: `gba/sectors.ts` `baseDamage` reads the plain column for the hunt and the sector grid, AW1 `0x080692E8` and AW2 `sub_080627F4` read it too; the threat bitmap reads no damage but type masks (AW1 `0x08068F64`, AW2 `0x080625B8`), so `gba/threat.ts` no longer exempts a dived Sub either. **Found, not changed (to check against the routines, a later lot):** the masks differ from "damage > 0" elsewhere: Infantry has mask 0 (never a threat), the APC has a ground mask (a threat without a weapon), machine guns on copters are not counted; the sector grid reads weapon 0 only (Infantry adds nothing), the port takes the better weapon)* **A dived Sub counts at its raw base damage** in mode 4. `gba/modes.ts` `huntGoal` calls `gba/sectors.ts` `baseDamage` → `ds/score.ts` `bestBaseDamage`, which reads Dual Strike's `subDived` column (0 on the GBA rules). AW1's list `0x08060A5C` reads the plain table: Battleship on Sub = 95. Same helper in `gba/threat.ts` and the sector grid: check each against its routine. AW2's list is `0x08059C60` (`0x08043070`): check before applying. **Test:** Max Strikes! hard (`aw1:132:hard`), day 1, Sub dived at (8,7), red Battleship at (5,8), Lander at (3,9): Olaf's ships end on (8,8), (9,7), (8,10), (12,7) (emulator); today's port gives (8,8), (6,9), (8,10), (12,8). Extend the Max Strikes! test of `packages/ai/test/`.
- [x] J2. *(S1, same agent; done in session 108: `HUNT_DAMAGE` in `gba/modes.ts`; the "wake" level option reuses the hunt, so it wakes at 42 in AW1 too)* **AW1's mode 4 threshold**: damage × 120 / 100 must reach 50 (`0x08060A5C`, table `0x0811A89C`, compared with 4999), so base ≥ 42; AW2 is ≥ 50 (`0x08059D9A`). Pairs concerned (45): antiAir→antiAir, artillery→mdTank, infantry→mech, mdTank→tCopter, recon→apc, recon→artillery. `modes.md` says ≥ 50 for both: correct it.
- [x] J3. *(S1, effort high; done in session 108: engine unchanged (only `walkUnit` and `unload` write `x, y`); AW1's threat loop `0x08068F08` counts the cargo (flag 0x0B ≠ 8, emulator run on state 09: fog test `0x0801E7AC` and flood from the boarding tile), AW2's tests the carried bit (`0x080625C4`); `visibleEnemies(t, aboard)`, mode 4 in both games and AW1's threat bitmap, never with `fixBugs`. **Found, not changed (to check, a later lot):** AW2's Lander census `0x080583DC` reads the cargo's stored x, y while `gba/zones.ts` `standing()` puts it on its transport; the sector grids (AW2 `0x080627F4`, AW1 `0x080692E8`) may not skip cargo, `gba/sectors.ts` does (quick read only))* **Phantom soldier.** A unit on board keeps the coordinates of its boarding tile (only writes: `0x08026046` / `0x0802604C`, at loading); the engine leaves the cargo's `x, y` in place, so nothing new to store (check `board`, `walkUnit`, `unload` in `engine/game.ts`, and units that start on board). The mode 4 lists of AW1 (`0x08060A5C`) and AW2 (`0x08059C60`) have no carried test, while our `visibleEnemies` drops them; AW2's silos too (`gba/silo.ts`: carried units are already in). **Confirm in the emulator first:** AW1's threat bitmap (`0x08068F6E`) skips only flags equal to 8, a loaded unit had 0x0B, so the phantom may count there too. Reproduced in the original variant, **absent with `fixBugs`** (owner's choice, 22/12/2026). `foot.md` § 2 says a carried unit stands on its transport's tile: correct it.
- [x] J4. *(S1, effort medium; done in session 108)* **Easy**: `gba/attack.ts` `scoreAttack`, branch `anyTrade`, caps the damage to the HP left, so a hurt APC loses its priority (17765 at 100 HP, 9350 at 50); use the raw damage as Normal does. Easy keeps its other mistakes (`stray`).
- [x] J5. *(S1, effort low; done in session 108: `fade()` resets a panel when it returns to the pool)* **HP badge invisible in HD-2D**: `render/diorama/sprites.ts` `SpriteMirror.number()` fades a pooled `mark` panel (`opacity`, `transparent`), and `beside()` takes it back without resetting them (measured: opacity 0.02 under alphaTest 0.5). Reset when a panel leaves the pool; test with a mirror that shows a number, then a badge.
- [x] J6. *(S2, effort high; done in session 109: **no lock in AW2**. Emulator (Toy Box, Nature Walk, Foul Play): the setter runs before the player's first action and the byte stays 1, but the unit battle `0x08024F20` calls the strike with a hard-coded 1 (`0x08024FC0`, `0x08024FCA`) and the reader `0x08024D46` skips luck only for 0 (a strike on a pipe seam, whose damage has no luck anyway); Nature Walk tank on tank, ten confirm frames: 54 to 61 HP left, identical with the byte forced to 0. Reader removed (`ROM_READER_VERSION` 30), engine branch kept for older games; `scripts-audit.md` § 2, `emulator.md` § 5 (e). The lock is its own option, `GameState.luckLockOff`)* **AW2's luck lock: does it exist?** Read, never observed: setter `0x0801987C`, reader `0x08024D46`, byte `0x03003FC6`, clear `0x08019870` without a caller found, 65 script references. In the emulator, start one of the 14 missions (146-152, 154-159, 171), break on the reader and the setter, and repeat a same attack with different RNG states. If the damage still varies, remove AW2's lock (reader, data, notes; `ROM_READER_VERSION` + 1); if it does not, keep it and write the evidence for the researcher. **And the lock leaves `fixBugs`** (owner's choice, 22/12/2026): it is an intended rule. It becomes its own option among the mission's advanced options, on by default. A game with the lock off stays a free game (no leaderboard), rather than a third set of leaderboards. Mind the runs already started or saved with `fixBugs`: they must still replay or be refused cleanly, never crash.
- [x] J7. *(S3, effort high; done in session 110: AW1's foot join adds the raw HP up to 120 (`FOOT_JOIN_FITS`, `gba/service.ts`), AW1's counters `0x0805F2E0` (modes 2, 3, 5: Mechs counted) and `0x0805F21C` (modes 4, 6: the Mechs only) in `gba/zones.ts` `ARMED_COUNTERS`, both variants (game differences, like J2). **Found, not changed (owner's decision):** AW1's join executor `0x08026470` never tests the target's HP, so the original joins a unit showing 10 HP (emulator: 95 + 25 → 100 HP, 3 HP refunded), which our engine refuses (the port passes over it); AW1 gives the joined unit min(shown sum, 10) × 10 HP where the engine keeps the raw sum (41 + 41: 100 against 82); `0x0805F21C` keeping soldiers looks like an inverted filter (a bug for `fixBugs`?); both ROMs test the team's ownership of the join tile where `footJoin` tests the army's; the counters read a carried unit at its boarding tile where `standing()` uses its transport's)* **Two known AW1 gaps** (`gba-ai/aw1.md` § 2): foot join `0x08065068` (sum of raw HP up to 0x78, no refusal at 10 shown HP; `gba/service.ts` `footJoin`; check what the engine's join allows) and the armed-unit counter `0x0805F2E0`, which counts Mechs (`gba/zones.ts` `census`). AW1 only.
- [x] J8. *(S3; session 110: checks green, published as 0.3.6 with the eight edge functions redeployed)* Publication 0.3.6; `research/researcher-log.md` updated ("State of the points"); a short message in French for the owner to send the researcher: what is online, the answer on AW2's lock.

Later, once the owner's raw decompilation covers it: read the whole AI of AW1 (`0x0805E800`-`0x0806A000`) against the port, function by function, from `tools/research/aw1_symbols.tsv`.

### Lot K: the researcher's third round (23/12/2026) — done, published as 0.3.7 (23/12/2026, session 111)
**Everything below was checked in the ROM, and where said in the emulator, on 23/12/2026: build on it, do not search again.** State of each point: `research/researcher-log.md`. K1 to K3 were tried together as a temporary patch (since removed): on both Battle Mystery! maps of Andy (`aw1:156`, `aw1:157`), normal and Advance Campaign, days 1 to 3, the emulator's position of **every** unit is among the port's over 24 seeds. Without them, no ship of Drake's moves at all on `aw1:156`.
Goes out with the changes already waiting since 0.3.6 (AW1's join, `0x0805F21C` under `fixBugs`), so that the golden reference, the edge functions and Netlify move once.

- [x] K1. *(done, session 111: `actingVision` in `engine/fog.ts`, read by the engine's attack test and every AI; screens, allies and online views keep `visibleTiles`)* *(effort high; **owner's decision of 23/12/2026: as in the original**, replacing the choice of session 43)* **The computer sees through fog** (AW1 and AW2, every fog map). When fog is on and the army is a computer's (AW1 `0x0801EF34` → `0x0801DF08`; AW2 `0x080213AC` → `0x08020754`), its vision plane starts with every tile lit except woods and reefs, which are lit too when an air unit stands on them; its own vision is then added, and a unit in a wood or reef is still seen from an adjacent tile. Here: `packages/ai/src/gba/context.ts` `newTurn` (vision). `packages/engine/src/attack.ts:27` refuses an attack on a target the team does not see: allow it to a computer army under the GBA rules, by the same rule, without lighting anything for a human ally. Look for other places that test the team's vision for a computer army (silos, unload, `fogSafe`). A design rule of the original, not a bug: in both variants, at every level, for armies the computer plays (`player.ai`) only. Dual Strike's AI is not concerned.
- [x] K2. *(done, session 111)* *(effort high, same agent)* **Mode 4 toward a target on impassable ground** (a ship hunted by land units, a unit on a pipe). The search flood gives such a tile 0x79, 0x7A… (rings); above 0x79 the original skips the usual move and goes by plain distance (AW1 `0x08065B58`, AW2 `0x0805F024`). `packages/ai/src/gba/modes.ts` `runMode`: when the goal's value is over `SEARCH_RADIUS + 1`, `movePlain`, then `endStep`. Reference: `aw1:156:hard` day 1, the Artillery of (15,2) ends on (12,3), today's port on (14,2). These targets tie, and a tie goes to the last unit of the list: this is the "last unit deployed" rule players know.
- [x] K3. *(done, session 111, with the flood's own figures)* *(effort high, same agent)* **Threat bitmap, distance filter**: an enemy counts only when its Manhattan distance to the acting unit is at most the unit's limit + the enemy's max range (indirect) or the enemy's limit + 1 (direct); limit = min(move, fuel). AW1 `0x080690C8` (limits `0x0805F1F8`: base move, no CO bonus), AW2 `0x08062730` (limits `0x08058224`: CO-adjusted; range `0x08042D50`). `packages/ai/src/gba/threat.ts` `threatOf`. The flood after it differs from the port too (read in both games, done with it): fuel never read, base figures in AW1, the acting army's CO in AW2, no min range (`gba-ai/attack.md` § 5). Reference: `aw1:157` day 3, the Battleship of slot 14 ends on (6,8), today's port on (7,8).
- [x] K4. *(done, session 111; the tile keeps its name "Broken seam" and its drawing, where the original says "Plain". On a custom map under AW1 rules, which have no seams, a destroyed seam still cannot be crossed: not changed)* *(effort medium)* **AW2: a destroyed pipe seam is a plain** (emulator, Foul Play: the tile's code becomes 1, "Plain", one star). `packages/engine/data/aw2.json` has no `brokenSeam` cost nor terrain, so nothing crosses it: give it the plain's costs and one star (as `awds.json`), in the generator of that file too. Test: a unit of each move type on The Trident (`aw2:131`).
- [x] K5. *(done, session 111; `sub_0805F6D4` not confirmed)* *(effort medium)* **AW2: the computer spares seams map by map.** Bit 0 of byte `+0x28` of the map entry (`0x085C77A0 + index × 0x5C`), read by the attack scan at `0x08058850`; set = spared. Set for the campaign and for Pay Dirt (128), Long Road (129), The Trident (131), Banker Hills (132), Lost Basin (134), Risky Vale (135) and The Ring (136); clear for the versus maps, 108-127, Nest Egg (130), Missile Plains (133) and Strong Land (137). (First written one map off; settled by the running game's map number, `0x03003FC2` = 138 for Cleanup.) Only The Trident and The Ring have seams among the seven. `packages/rom/src/aw2.ts` sets `aiSparesSeams` for the campaign only: read the bit. `ROM_READER_VERSION` 31, new `golden:extract` reference. The same bit opens the end step's `sub_0805F6D4` (not ported): it only keeps passable tiles with seam HP, which a standing seam never is, so it looks without effect; confirm by reading.
- [x] K6. *(done, session 111)* *(effort low)* **Tests without a rule change**: Land's End, save 08 (two Artilleries in a row; the port already buys them with the emulator's threat sums) in `packages/ai/test/gba/counter-saves.test.ts`; the forecast against the real damage in AW2 (1 HP Neotank on an Artillery on plain: 10 shown, 9 lost at 0 luck; the engine already has both orders) in `packages/engine/test/damage.test.ts`; Last Mission day 3 (a Mech bought on day 1: Anti-Air; an Infantry: Rockets). Scenes in `research/gba-ai/build.md` § 2.2.
- [x] K7. *(session 111: checks green, published as 0.3.7 with the eight edge functions redeployed)* Checks (typecheck, check:code, full suite, golden replay and extract with new references explained line by line, build:single, e2e on both boards), then, on the owner's request, 0.3.7: edge functions redeployed (engine and AI change; a ranked run in progress on a fog map may be refused), both repositories, short message to the researcher. `AI_REVISION` stays 1 unless the owner decides otherwise; the rank bench and the arena are not run again unless the owner asks.

Reference for K1-K3 (emulator, end of the computer's turn, the player passing; the computer's units in slot order):

| map | day | positions |
| --- | --- | --- |
| `aw1:156` (Infantry ×2, Recon, Tank ×2, Sub, Cruiser, Battleship, Cruiser, Sub, Lander) | 1 | 5,13 11,13 8,10 8,14 17,7 12,0 17,4 16,1 3,7 10,8 11,12 |
| | 2 | 3,14 8,13 8,10 8,14 17,7 6,0 14,0 12,0 3,6 10,8 11,12 |
| | 3 | 2,15 5,13 8,10 8,14 17,7 6,0 7,0 9,0 3,6 10,8 11,12 |
| `aw1:156:hard` (Infantry ×2, Recon, Artillery ×2, Rockets, Md Tank, Tank ×2, Sub ×2, Cruiser, Battleship ×2, Cruiser, Sub, Lander) | 1 | 5,13 11,13 8,10 3,10 12,3 13,12 8,14 17,7 3,13 12,0 3,7 17,5 16,1 6,9 13,7 10,8 12,6 |
| | 2 | 3,14 8,13 8,10 3,9 12,3 13,12 8,14 17,7 3,13 6,0 2,5 15,0 12,0 6,9 17,4 10,8 12,6 |
| | 3 | 2,15 5,13 8,10 3,9 12,3 13,12 8,14 17,7 3,13 6,0 3,6 8,0 9,0 6,9 14,0 10,8 12,6 |

The original rolls dice for careful moves: compare over several seeds (the emulator's position is among them), or pin only the units that end on one tile for every seed. Not tested: the third map (`aw1:158`, Sami).
Left as is, to check later: a map cannon's targets still go by the team's vision (`engine/structures.ts` `cannonTarget`); a dived Sub on a lit tile bars the computer's path although it is not seen (`ai/options.ts` `destinations`), as it always did without fog.

### Version 0.4.0: lots L to P (approved by the owner on 23/12/2026, session 112) — done, published as 0.4.0 (24/12/2026)

From the researcher's fourth round (0.3.7) and eleven points of the owner. **Nothing is published, no edge function
redeployed and no migration applied to the live project before lot P: the whole plan goes out as 0.4.0** (owner,
23/12/2026). Each lot ends with its checks and a push to the working branch only.

Owner's answers (23/12/2026): scores kept before 0.4.0 are sent on sign-in, marked "not verified" and listed after the
verified ones; ROM versus maps get leaderboards; the AI keeps the original's behaviour by default on every map, custom
AW1 maps included; the Black Cannon gets left and right drawings, the editor keeps its four directions.

#### Running unattended (owner, 23/12/2026, evening)

The owner sleeps and authorised in advance every lot, the commits and pushes, and the publication of 0.4.0 at the end of
lot P (migration and edge functions included). So: no question that blocks; take the reasonable option, write it in
`PLAN.md` ("Decisions taken") and in the final summary. Still binding: no player data deleted, no force push, nothing
published if a check of P4 fails (say so and stop there), no rule or AI change beyond the lots. Defaults already set:
- a finding of L1 that contradicts a hypothesis: follow the ROM as measured, leave out what stays unproven;
- maps whose content changes in L2: their earlier scores stay in the database, the new map starts its own board;
- versus boards too slow for the server on the largest maps (O4): those maps go without a board, the others keep it;
- each lot ends by launching the next session; the lots run one after the other on the same branch;
- lot P's session attaches the public repository with `add_repo` (access push); if refused, it asks session 112
  (`session_01GREAy3tf5kZffEzXPTn9Dv`, which has it) to push the verified commit.

#### Findings (23/12/2026; do not look up again)

AW1's ROM (US):
- **Essential units**: flag `0x40` of byte 3 of a unit line. Naval Forces 125 (P1 T-Copter 11,2 and Lander 5,7), Naval
  Clash 150 (P1 Missiles 4,8), Naval Clash 152 (P1 Landers 9,13 and 4,15), Battle Mystery 156 (P2 Lander 11,12; hard
  12,6), Battle Mystery 158 (P1 Infantry 15,7). The flag's role is inferred from the texts and data, not yet seen in the
  emulator. Flag `0x80` (player's units of 135 and 139): meaning unknown.
- **Day limits**: setup script op `0x35 (day << 16 | player)` then a call to `0x08018DB9` (player 1 wins) or
  `0x08018DC9` (player 2 wins): 133 P1 day 6, 150 P1 day 10, 158 P1 day 8, 151 P2 day 15. 128 also calls "P1 wins"
  (tutorial). Common routine `0x08018D58(player, reason)`; checks `0x08028A14`, `0x08028B70`, `0x08028BA4`.
- **Settings**: op `0x20 a` sets settings `+4` (bit 0 rout, bit 1 HQ, bit 3 unit-type table `+0x4F`): 3 as a rule, **2
  on 156 (a rout does not win)**, none on the property-goal maps (138, 143, 145, 147, 149).
- **End scenes**: the end script (`+0x0C`) branches on `0x0803A639` (victory). The reader follows the defeat side only
  and gives it to `end, winner 0`: every AW1 victory shows the defeat advice, the victory scenes never play.
- `docs/research/README.md` said AW1 has no other victory condition: wrong, corrected with L2.

AW2's AI:
- **Soldier cap** (`sub_08060894`): the third test reads `sub_08061DA8(0) + 1`, army record 0. The port counts the
  neutral properties there (24 on The Trident, hence a sixth Infantry); with 1, as in AW1, the port builds what the
  original builds (5 Infantry, then Lander, APC, T-Copter, Recon, Tank, Artillery by day 5) on 4 seeds out of 4. To
  confirm: AW2's record 0 in the emulator (0x3C bytes, base pointer at `0x08499598`).
- **Land's End**: no change. The port already gives the researcher's sequence on 4 seeds. The Anti-Air is struck out by
  the share veto (`0x08060C10`): kept only if `weight + weight / 2 >= count × 1000 / units × 10 / weight`.

Images of the owner:
- Rockets of `aw1:133`: original rule (an indirect unit fires when `row[0] = 90 > roll`; measured 48 turns out of 400
  without the shot). Infantry of "The First Custom Map": AW1's sign bug (`soldierFires`). No change to either.
- **Tiles**: `terrainBlocks` (`packages/rom/src/art.ts`) knows only the neighbourhoods learned from the kit's own maps,
  then falls back to the terrain's commonest tile, whatever its direction. Side shapes never seen by the kit
  (tiles, maps concerned): Coilwaiters 28-29 of 77-81 tiles with any kit; AW1 kit on AW2 maps 88 of 205 maps, on DS maps
  148 of 253; AW2 kit on AW1 74 of 197, on DS 130 of 253; DS kit on AW1 84 of 197, on AW2 86 of 205.
- **Black Cannon**: the ROMs draw `up` and `down` only; left and right show the "BC" placeholder.
- **Helicopter**: `render/heading.ts` gives the resting side by player slot; the GBA kits have no walking frames, so a
  unit slides facing its resting side.
- **Marks**: the SQL check `ratings_check` (at least one mark) reaches the player as is; the marks are at the bottom of
  `mapPageSpec` (`ui/online/windows.ts`).
- **Live figures** (aggregates only): 21 profiles; 55 mission runs, of which 17 verified (2 players), 37 started and
  never sent (10 players), 1 refused `aiMismatch`; 17 community runs, 8 verified, 4 `aiMismatch`, 5 started.

#### Lot L: the researcher's fourth round (rules, reader, AI) — done (23/12/2026, session 113)
- [x] L1. *(high)* Emulator: the role of `0x40` and `0x80`, day limits, 156 without rout, AW2's record 0 on The Trident.
- [x] L2. *(high)* Reader (`packages/rom/src/aw1.ts`): essential units, day limits, rout off, for normal and hard;
  objectives in the engine where missing (`objectives.ts` has `day`, `protectUnit`, `eliminateType`; optional fields
  only), shown in the mission sheet and day screen; tests on the six maps; `research/README.md` corrected. Same review
  of AW2 and DS unit flags.
- [x] L3. *(medium)* AW1's victory and defeat scenes read apart (`gbadialogue.ts`), `ROM_READER_VERSION` +1.
- [x] L4. *(high)* AW2 soldier cap (only if L1 confirms it), The Trident's five days pinned over several seeds.
- [x] L5. Golden references explained line by line. The changed maps get another content hash: say what becomes of
  the scores already on their boards. `AI_REVISION` stays 1.

Results of lot L:
- **L1** (`docs/research/emulator.md` § 5 (h), (i)): every hypothesis held, and `0x80` is now known: the army loses when
  the **last** unit of the group is destroyed (135: 12 units, 139: 13 units, the player's, normal only). Losing **any**
  `0x40` unit loses, for either side. On 156 (settings 2) neither side is routed. AW2's record 0 stays at 0, 0, 0, 0.
- **L2**: `aw1goals.ts`, `aw1clock.ts`; engine objective `protectGroup` and map field `noRout` (optional), AW1's join
  passes the guard on with the moving unit (`0x08026470`; the guard a standing unit loses is kept by "bugs fixed").
  Left out, unproven: HQ capture off on 115, 116, 128 (training). Not reproduced: a transport and its cargo that are the
  last two of a group (the original then forgets the defeat). No day countdown exists on the day screen: none added, the
  goals show in the mission sheet and the in-game sheet. AW2 and Dual Strike: no such unit flag.
- **L3**: `aw1scenes.ts`, 294 scenes instead of 216. The scripts' finer tests (how fast, which CO) are read as false:
  the game's general lines.
- **L4**: The Trident's five days equal the emulator's on 4 seeds out of 4.
- **L5, extraction**: `ROM_READER_VERSION` 32 is in every mission hash; at version 31 only AW1's missions differ (L2, L3).
  Players load their ROMs again. **Replay**: 6 games of 105 differ, AW2's Lost River and Dire Range at Easy, Normal and
  Hard (L4); Extreme and Impossible, AW1 and Dual Strike identical.
- **Boards**: 9 missions change content (`aw1:125, 133, 135, 139, 150, 151, 152, 156, 158`, and the `:hard` of 133, 150,
  151, 152, 156, 158). Their earlier scores stay in the database under the old content hash; `mission_leaderboard` takes
  the caller's own hash (`p_map_hash`), so a player with the new reader sees a new, empty board. A mission game saved
  before keeps the map it started with.

#### Lot M: drawings on the map — done (24/12/2026, session 114)
- [x] M1. *(high)* Unknown neighbourhoods: closest learned shape with the same connections (rivers, roads, bridges,
  pipes, coasts, shoals), halves or quarters of known tiles when no whole tile connects, mountain tops consistent.
  Tests: every combination of sides × 3 kits, no open end facing a neighbour that connects; original maps in their own
  graphics pixel-identical. Reference pictures: Coilwaiters × 3 kits, `aw2:138` in DS graphics.
- [x] M2. *(medium)* Black Cannon left and right: 3 kits, flat board and HD-2D, firing animation included.
- [x] M3. *(medium)* HD-2D water outline (`render/diorama/water.ts`), after M1: rivers, mouths, one-tile ponds.
- [x] M4. *(medium)* A unit faces its move (last horizontal step) during the move and while its action menu is open,
  then its resting side; first look at what the originals do in the emulator, and follow them if they differ.
- [x] M5. Contact sheets looked at by the orchestrator, sent to the owner.

Results of lot M (`docs/research/README.md` for the drawings, `docs/research/emulator.md` § 5 (j) for the moves):
- **M1** (`rom/autotile.ts`, `autotile-shapes.ts`, `autotile-compose.ts`): a neighbourhood no map of the ROM shows takes
  the learned shape with the same connections, else one composed from the quarters of known tiles. The maps of the six
  ROMs in their own graphics keep the same blocks (compared before and after). Left as is: a lone pipe and a lone
  shoal are composed shapes no game draws; beside a river running out at sea, one sea tile of Dual Strike keeps a bit
  of bank (that exact neighbourhood comes from its map Lock Ridge).
- **M2** (`rom/blackcannon.ts`): left and right composed from the ROM's own pixels, the flash at the muzzle, 3 kits.
  Two older faults fixed on the way: Dual Strike's 3x3 structures stood a tile too high, and in HD-2D its cannon
  vanished when it touched the map's west edge.
- **M3**: the water surface is cut by the drawing's own water pixels, with a one-pixel foam at the shore.
- **M4**: the originals have walking drawings in all three games (the "Findings" above were wrong for the GBA), read now
  (`rom/gbawalk.ts`): side, up and down while moving, the heading kept while the action menu is open, then the resting
  side. Not changed: the client opens the menu before the walk, the originals after it; they also raise a selected unit
  by 3 pixels, the client does not.
- `ART_VERSION` 10: players load their ROMs again, as for `ROM_READER_VERSION` 32 (one reload for the whole 0.4.0).

#### Lot N: menus and screens — done (24/12/2026, session 115)
- [x] N1. *(medium)* Options in a game: tabs, one short page each without scrolling on a phone: Sound, Game, Display,
  Report a problem; L/R and arrows. The Options screen of the main menu keeps its look.
- [x] N2. *(low)* Restart leaves the Quit submenu: just above Quit in the game menu, same confirmation, absent from
  online battles. (Main menu and campaign screens untouched.)
- [x] N3. *(medium)* Community maps: a small middle box with Sort, Game, Search; the bottom box holds the maps only.
- [x] N4. *(medium)* A map's page: tabs or sub-windows Map / Leaderboard / Rate; the send button active from the first
  mark, a clear message otherwise; every server error through `onlineErrorText`, never the raw text (all windows).
- [x] N5. *(medium)* "Account" tab moved to Options; every "sign in" link leads there.
- [x] N6. *(low)* Credits: thanks to Fidel, 6 languages.

Results of lot N (client only; engine, AI, online, ROM reader and server untouched):
- **N1** (`ui/game/options-sheet.ts`): four tabs, Sound, Game, Display, Report; each fits a phone without scrolling.
- **N2**: Restart above Quit in the game menu, asked for confirmation as before, absent online.
- **N3** (`ui/online/filters.ts`): Sort, Game and Search in a box of their own; on a wide screen, one line above the
  list (← → step a value or go to the next filter).
- **N4** (`ui/online/map-page.ts`): tabs Map, Leaderboard, Rate; Send works from the first mark and says what is missing
  before it. No raw server text on screen (`ui/online/text.ts`): an unknown refusal gets a plain sentence, its
  reason goes to the device's error log.
- **N5** (`ui/account.ts`, `ui/online/sign-in-return.ts`): Account tab of Options. Signing in from the community maps, a
  map's page, a publication, the battles or a battle link opens it and comes back to the same place, also when closed.
  The cloud save's line, signed out, leads there too.
- **N6**: "Fidel (FidelWars)", first of the thanks.
- Left as is: the key hints at the bottom are cut on the right at 390 px (hidden on touch screens); the browser's Back
  from Privacy goes to the main menu (`BUGS.md`, R4).

#### Lot O: shared scores, server and sending — done (24/12/2026, session 116)
- [x] O1. *(high)* Why runs are lost: the 37 started and never sent, the 5 `aiMismatch`.
- [x] O2. *(high)* New migration (never applied before lot P): "not verified" scores, versus boards, RLS, SQL tests.
- [x] O3. *(high)* Games finished signed out keep their setup, log, seed and rules/AI revision on the device (bounded
  queue), and the server replays them when sent; one a new version can no longer replay is kept as "not verified".
- [x] O4. *(high)* Versus boards: one per map, by number of days, default settings only; replay time measured on the
  largest maps against the edge limit.
- [x] O5. *(medium)* On sign-in, everything waiting is sent once, in the background, resumed after a cut; records
  from before 0.4.0 as "not verified", after the verified ones; each verified score replaces its own.

Results of lot O (server and database written and tested here, nothing deployed):
- **O1, the 5 refusals** (each game replayed locally with every published version, no player identified). Four community
  games were valid and wrongly refused: a replay longer than one call goes on from the actions stored in a `jsonb` column,
  which changes the order of an object's keys, and the comparison was on texts, so **every resumed replay failed** at its
  first computer action. Short games were resumed because the 1.5 s budget included waiting for the database. The fifth
  (`aw1:129`) was played by a client of the 0.2 line still open on the device, against a 0.3.4 server.
- **O1, the 37 started and never sent**: restarts, defeats and abandoned games leave the same trace as a loss, so the lost ones
  cannot be counted. Real causes found in the client: one ticket kept at a time and erased before the send; no ticket when
  offline or signed out.
- **O2** (`20261224120000_kept_scores.sql`): `origin`, `device_key`, `played_at`, `rules`, `claim`, status `unverified`;
  `start_device_run`, `start_device_mission_run`, `submit_old_records`; both boards gain `p_unverified` and `verified`.
  Clients already installed get the same answers as before.
- **O3, server side**: `RULES_REVISION` (1), raised with every new replay reference (a test holds them together). A game
  started under older rules that no longer replays is kept as "not verified" with what the device found.
- **O3, on the device** (IndexedDB `awm-runs`): a won game is written before it is sent, with its setup, log, seed, rules
  revision and what the device found; 40 games at most, the best of each board among those the server handed no run.
  Signed out or offline, the device draws the seed and the game is registered when sent. A game started by one player is
  never sent under another account; one played signed out goes to the first account that signs in.
- **O4, measured** (AI against AI, one computer action): Easy and Normal 5 to 14 ms on average, 70 ms at most, on every size up
  to 46x28 with 4 armies (23 s of computing for 60 days, about 20 calls); Hard, Extreme and Impossible 0.2 to 5.6 s, more
  than an edge function's 2 s. So versus boards exist at **Easy and Normal, on every map**, in default settings (COs included).
- **O5**: the queue is emptied at start, at each sign-in and when the network returns, one game at a time and one tab at a
  time; a registration is repeated safely (same key, same run), a long replay goes on where it stopped, and after six
  failures a game is no longer sent on its own. Records from before 0.4.0 go once, at Normal and in the original variant
  (their level was never kept), listed after the verified lines and hidden by the player's own verified one.
- **Seen on the built client** (`scripts/e2e/waiting-score.cjs`): won signed out, page reloaded, signed in, score verified on
  the board. It runs on the local service: the real server is covered by the SQL tests and by both
  functions run against a stand-in database (verified, resumed, versus, older rules, newer client, refusals), never live.
- **The four community games refused wrongly**: restored on the owner's decision (24/12/2026, session 117), after a replay
  with the deployed code: three wins, now on their maps' boards, and one defeat.
- **Known limit, older than this lot**: for the same reason, a campaign or War Room game at Hard or above may not be
  checkable on a large mission. Not changed here.

#### Lot P: invitation, changelog, 0.4.0 — done, published as 0.4.0 (24/12/2026, session 117)
- [x] P1. *(medium)* Signed out, at the end of each game that has a board (campaign, training, War Room, versus,
  community; not online battles): two lines and a button in the result window, never a window on top; "Do not ask
  again", and how many scores wait. Sign-in by e-mail code unchanged.
- [x] P2. *(medium)* Boards: the "not verified" mention, versus boards on the versus screen.
- [x] P3. *(medium)* Changelog: one source (6 languages, 0.1.0 to 0.4.0), a tab in Credits, a file served with the site;
  the new-version note offers "See the changes" (from the running version to the new one, with Reload) and Reload.
- [x] P4. Full checks (typecheck, check:code, whole suite, goldens, SQL, build, e2e on both boards).
- [x] P5. Publication: migration, eight edge functions, version 0.4.0, both repositories, the live site checked,
  message to the researcher.

Results of lot P (the owner answered "Oui" to its launch, publication included, on 24/12/2026 in session 116):
- **P1** (`ui/sign-in-invite.ts`, `app/sign-in-invite.ts`): the invitation takes the place of the "score kept" line, after
  a defeat too, never offline. Sign in leaves the finished game; both ways out of the sign-in window lead where Home
  does. "Do not ask again" is the key `awm-signin-invite`. The count leaves out the games given up after six tries.
- **P2** (`ui/setup/mission-board.ts`): a versus map's setup window has the Leaderboard entry and says whether the game
  counts; the window walks Easy and Medium only. `aw1:53`: the device sends its own map's hash, so each content has its board.
- **P3** (`src/changelog/`, `changelog.json` beside `sw.js`): the build stops when the newest entry is not
  `package.json`'s version. The window reads the file as foreign data. It first shows at the update **after** 0.4.0:
  a page still on 0.3.7 runs the old code.
- **Live check** (`scripts/runs-e2e.ts`): a throw-away account sends defeats and refused games only, then is deleted; no line
  can reach a board and no community map's play count moves. Run on
  24/12/2026 after the redeployment, all checks passed: a long community game resumed over 3 calls, a War Room game over 2,
  a versus map without score nor rank.
- **P5**: the migration was first run in a transaction rolled back, then applied: every existing row keeps its content (hash
  of the 17 and 55 runs) and both boards answer the same lines. The permission check asked the owner for the migration and
  for the functions, and the owner allowed each.
- Left as is: the new-version note is out of reach of the keyboard and the gamepad, as before (the menu takes every key).

### Version 0.4.1: lots Q and R (asked by the owner on 26/12/2026, session 118)
The owner asked for six points, then publication as 0.4.1 once all are done. The leftovers of earlier lots they choose to
add go in lot S, below, when they have answered.

#### Findings (26/12/2026; do not look up again)
- **Unload**: `game/orders.ts` and `game/controller.ts` hold the drops back until all are chosen. A tap beside the blue
  tiles, or Cancel, throws away every drop already chosen (`drops: []`) and goes back to the first menu; which unit is
  being dropped is said nowhere. `dropTiles` leaves out only the units in sight, so a tile under a hidden enemy is offered, then
  the engine refuses the whole order (`drop tile occupied`, `refused.dropOccupied`).
- **AW1's COs**: every campaign entry has CO 0 in the player's slot (`coChoice`), and `aw1.ts` then writes
  `DEFAULT_CO[army]`, Andy, on all 34 missions. The missions met several times (Max Strikes!, Captain Drake!, Naval Clash!, Wings of
  Victory!, Battle Mystery!) are one map per CO in the original: the CO comes from the campaign's own progress, not
  from the map table. AW2 and Dual Strike name theirs.
- **Cargo**: only listed as text in the info sheet (`ui/game/sheets.ts`); the plate at the bottom (`ui/game/tile-card.ts`) says nothing.
- **Shared maps**: `runs`, `ratings`, `leaderboard` and `submit-run` already do what a daily challenge needs; the map page
  (`ui/online/map-page.ts`) has the three tabs.

#### Lot Q: fixes — done
- [x] Q1. *(high)* Unload as in the games: what the three originals do when a hidden unit holds the drop tile (ROM, emulator),
  the same in the engine; one entry per carried unit in the order menu, the dropped unit shown on its tile, Cancel takes back one step.
- [x] Q2. *(high)* (Dual Strike too; AW2 was right) AW1: each campaign mission starts with its original CO, read from the ROM. The boards are kept: the default
  CO stays out of the mission's fingerprint.
- [x] Q3. *(medium)* The carried units (picture, HP) on the plate of the unit under the cursor, and in the info sheet; an enemy's only when the games show it.
- [x] Q4. *(high)* Battles on an iPhone: pieces of pixels that jump. Find the cause (WebKit, three times density, depth between panels), measure, fix.
- [x] Q5. *(medium)* Community maps, upright: the top window takes much less height without scrolling; the list gets the room.

#### Lot R: challenge of the day — done (the stock goes on being filled)
Design (orchestrator; the owner's answers may change it):
- A challenge is a row of `maps` with a date (`daily_on`, unique): marks, ranked games, boards per level and the server's replay are
  those of the shared maps. It is out of every list and search, and hidden by RLS until its time: 4:00 in Paris, the same instant for everyone.
- Maps come from a generator run **ahead of time** (`packages/mapgen`, `scripts/`), not at 4:00: each one is kept only after the
  computer has played it on both sides, so that every challenge online has been won from the player's seat, within bounds of
  balance. The stock (one year) waits on the server; the seeds are drawn at random, so nobody can compute the next map.
- One person against one computer, COs drawn and fixed (checked by the server), level free, one board per level.
- Name: the date, written the way of the player's language (`Intl`), from `daily_on`.
- [x] R1. *(high)* Generator: small and medium maps, several families (land, river, coast, islands, mountains, pre-deployed,
  fog, weather, the three games' rules), reachability and balance checks, a measure of variety from one day to the next.
- [ ] R2. *(high)* Trials by the computer, thresholds (done), a sheet of maps for the owner to look at (sent); one year of stock: 50 days sent on 26/12/2026 (to 13/02/2027), the rest follows.
- [x] R3. *(high)* Migration (`daily_on`, RLS, `search_maps`, `start_run`), fixed COs in `submit-run`, SQL tests, service and local service.
- [x] R4. *(medium)* Screen: first entry of the main menu, tabs Today and Previous challenges, level, board, marks; 6 languages.
- [x] R5. Full checks, changelog, migration, functions, stock sent, 0.4.1 published on both repositories, live check.

### Version 0.4.2: lots S, T and U (owner, 26/12/2026)

The owner asked for these points "in 0.4.1", which was already online: a published version never changes, so they go out as 0.4.2.

#### Lot S: the original's bugs fixed one by one (owner, 24/12/2026; planned then as "lot Q" on a branch that never reached `production`, hence missed by 0.4.1)

**Owner's request**: the advanced option "Fix the original game's bugs" opens a submenu where each bug is switched on or off on
its own. **The leaderboards stay the two of today, no more**: no fix on (the cartridge's behaviour) = the normal board; one fix
on or more, whichever they are = the "bugs fixed" board. A fix of the neutral properties ratio is added to the list.

The bugs (what `GameState.fixBugs` switches as one block today, plus one):

| fix | games | where |
| --- | --- | --- |
| soldiers that do not fire (sign error of the fire test) | AW1 | `ai/gba/context.ts` `soldierFires` |
| attack score wrapped on 16 bits | AW1, AW2 | `ai/gba/attack.ts` |
| phantom soldier (cargo counted where it boarded) | AW1, AW2 (mode 4, zone counters, sector grid); AW1 (threats) | `ai/gba/modes.ts`, `threat.ts`, `zones.ts`, `sectors.ts` |
| Landers' inverted armed-unit counter | AW1 | `ai/gba/zones.ts` `ARMED_COUNTERS` |
| guard of a protected unit dropped by a join | AW1 | `engine/objectives.ts` `joinGuards` |
| **new**: soldier cap, neutral properties never counted (profile byte `+0x01`) | AW1, AW2 | `ai/gba/build.ts` `NEUTRAL_HOLDINGS` |

The luck lock stays its own option (a rule, not a bug). Not reproduced, so nothing to fix: the last two of a group lost as a
transport and its cargo (lot L).

- [x] S1. *(high)* Engine and AI: one optional field with the list of fixes that are on, each test reading its own; each fix tested
  alone. **`fixBugs: true` of an earlier version means the first five, never the sixth**: saved games, waiting runs, tickets
  and stored replays must still play the same. With no fix, `golden:replay` identical. `AI_REVISION` stays 1.
- [x] S2. *(high)* Online: the server must replay with the exact list, so the list travels with the run, checked (known ids of that
  game, no duplicate), and is kept wherever a run waits (checkpoint, pending, "not verified", device queue). The board only
  reads "none" or "at least one": the ticket's `fixed_bugs` must agree with the list, else the run is refused. Look first
  whether the list needs a column (new migration, optional, with SQL tests) or fits what is already stored. An older client that
  sends no list gets the first five.
- [x] S3. *(medium, skill `pixel-art-ui`)* Setup window: the line opens the submenu, one line per bug of the chosen game with its help
  text, all off by default, and says how many are on; the note that one fix is enough to change board. The same choice
  for a ranked game from an online map's page. The rules sheet in play names the fixes that are on; Restart, Next mission and the
  waiting runs keep the list. 6 languages.
#### Lot T: the computer player
- [x] T1. *(high; done 27/12/2026: every zone counter of both games reads the boarding tile, not the Lander census alone; an APC threatens its own tile only)* AW1 and AW2 "Normal" closer to the originals (letter H): the threat bitmap by type masks (AW1 `0x08068F64`, AW2
  `0x080625B8`: Infantry never a threat, the APC one, machine guns not counted), AW2's Lander census `0x080583DC` (cargo read at its
  boarding tile), the sector grids (cargo, weapon 0 only; AW2 `0x080627F4`, AW1 `0x080692E8`). See J1 and J3 above.
- [x] T2. *(high; tried 27/12/2026, **not kept**: it made Hard weaker, and Hard already crosses and wins, late: `docs/research/crossing.md`; letter E goes to a later version, below)* Amphibious operations (letter E) at Hard, Extreme and Impossible: on island maps the computer plans a crossing
  (Landers and troops bought together, boarding, crossing, landing near its targets). **Normal and Easy stay the originals' own
  players.** `AI_REVISION` stays 1 (the mission boards are kept by revision); `RULES_REVISION` goes up by one with the new replay reference.
- [ ] T3. The challenges in stock tried again with the new player (AW1 and AW2 above all), then one year of stock.

#### Lot U: two small fixes of the menus
- [x] U1. *(medium)* The browser's Back on "How to get my game's file?" (first visit) and on Privacy opened from Account (letter J; `BUGS.md` R2, R4).
- [x] U2. *(low)* "A game is in progress… Replace it?" also asked from a community map's page (letter K).
- [x] V. Full checks, changelog, migration and functions, version 0.4.2.

### Version 0.4.3 (published 29/12/2026): lot V, AW1's computer against the decompilation (owner, 29/12/2026)

- [x] 43 gaps between the port and AW1's decompiled computer corrected (`research/gba-ai/aw1.md` § 4); AW2 and Dual Strike unchanged.
- [x] 12 more original bugs fixable (18 in all), switched in five groups: attacks, ghosts, landings, moves, army (ids in `packages/engine/src/bug-fixes.ts`).
- [x] `RULES_REVISION` 3 with a new replay reference, where only the AW1 games change.
- [x] Review before publication (owner, 29/12/2026: code, documentation, public repository, dead code, security):
  - an order's numbers are checked before the rules read them (`packages/engine/src/action-shape.ts`): a modified client could send a coordinate as text and make a unit that nobody could attack, online or in a ranked game (no stored game holds such an order);
  - AW1 at Hard: the search no longer keeps the memory of a look-ahead, which made it forget units for the turn;
  - battles between devices: the longer orders of AW1's computer are accepted on maps full of properties;
  - the public key loses the table rights no screen uses (migration `20261229130000_client_table_grants.sql`);
  - seven unused texts removed, duplicates merged, README, CONTRIBUTING, SECURITY and `supabase/README.md` brought up to date, a line at the top of the dated journals.
- [x] Publication: migrations `20261229120000_more_bug_fixes.sql` and `20261229130000_client_table_grants.sql`, eight functions, both repositories.
- [x] The 99 AW1 challenges in stock tried again with the new computer (29/12/2026): 63 still pass, 36 (from 17/01/2027 on) replaced on their day by new AW1 maps that pass the same trial, no pair of COs twice within 14 days.
- [ ] Emulator check of the main gaps.

### Version 0.4.4 (published 29/12/2026): podiums in the menus (owner, 29/12/2026)

- [x] Challenge of the day: the two faces around a smaller minimap, everything on a phone's screen without scrolling, the podium of the chosen level under it (`ui/matchup.ts`, `ui/podium.ts`); the Leaderboard tab unchanged.
- [x] A mission's preview (campaign, training, War Room, versus; the three games): the COs who fight around the minimap, the online podium instead of the player's own record (`ui/setup/mission-preview.ts`, `ui/setup/mission-podiums.ts`).
- [x] Portraits are drawn at a whole number of device pixels per art pixel (`faceSize`).

### Version 0.4.5 (published 29/12/2026): units face their opponents (owner, 29/12/2026)

- [x] Each army looks towards its opponents, from what it starts with on the map, instead of the games' rule by player slot (`render/army-sides.ts`): games, editor, title. Measured on the 554 maps of the three games and 36 challenges: the armies whose units mostly turned their backs go from 86 of 388 to 7.
- Known limit: a battle refereed by the server does not tell the starting units, so the sides come from the properties owned when it is opened.

### Version 0.5.0 (published 29/12/2026): four player requests, two powers, the daily challenge (owner, 29/12/2026)

- [x] Issue 1: match rules on ROM versus and Design Room maps (`game/match-rules.ts`, `ui/setup/match-rules.ts`); a changed game carries `customRules` and is never ranked.
- [x] Issue 2: option "Capture animation" (`awm.settings.capture`).
- [x] Issue 3: README, "Difficulty levels".
- [x] Issue 4: a unit's damage page and the COs' window, generated from the rules' data (`ui/co-text.ts`).
- [x] AW2's Sturm aims his meteor as AW2 does; Dual Strike's Eagle lets his units act again (`RULES_REVISION` 4).
- [x] Daily challenge: Back from today's page goes to the main menu; the previous challenges' preview shows the COs, the minimap and the podium.

### Version 0.5.1 (published 31/12/2026): units lost in the leaderboards, one setup window (owner, 31/12/2026)

- [x] Podiums and full leaderboards on one line: rank, score, days, units lost, time.
- [x] Setup window: what stays ranked first, everything else on the "Customise" page; ranked or not, and why, above the buttons; reminder after a win.
- [x] Issue 5: match rules on War Room maps.

### Later versions (owner's word of 26/12/2026; letters of the list given that day)
**Agreed for a coming version:** A, the map editor (lot H below), and B, move suggestions and game analysis (lot I below); with them, what may
remain of the HD-2D battle glitches on the owner's iPhone (they play in HD-2D; the causes found were corrected in 0.4.1, not yet seen on the phone).
**To do in a later version, no order yet:** E again, landings at Hard and above that end island maps sooner (several loads together, and going
for the headquarters once far ahead; measure over 60 days or more, `docs/research/crossing.md`); C, AW1's and AW2's own battle screens; D, Dual Strike's Survival and Combat modes; F, public
profiles and comments; G, Japanese ROMs; I, a faster showing of the opponents' turns online; L, a "Whole map" button and dialogues in pages in the editor;
M, the empty band at the bottom of the menus on phones; N, the rank and level measures run again.
**Closed:** O (a unit that could not enter a mini-cannon's zone: the reader never wrote back, most likely the destroyed pipeline corrected in 0.3.7); P
(the test notification: works).

### Lot H (later): map editor
Larger maps (the ROMs' largest), a clearer interface; a mock-up first.

### Lot I (later, owner's request 18/12/2026): move suggestions and game analysis (4 to 5 sessions)
Like a chess app's hints and review, as a trainer (no exact "engine": a turn is many unit actions, luck
and fog make every judgement an estimate).
- [ ] I1. An explainable evaluation: the score of a position split into named terms (funds, HP × cost,
  properties and captures, threats and expected losses with luck as an average and a kill chance),
  built on `packages/ai/src/evaluate.ts`; tests.
- [ ] I2. "Hint" for the selected unit: every destination and action, the enemy's reply estimated one
  turn ahead (`search.ts`), on the device; short explanations from the terms that differ, through `t()` in
  the 6 languages (no external AI, nothing sent).
- [ ] I3. Post-game review: replay the action log, at each action compare the move played with the best
  found, an advantage curve, moves marked "inaccuracy" / "mistake", each with its explanation; the review
  sees only what the player saw (fog).
- [ ] I4. Tune with the levels arena (hints must make Normal play better).
- [ ] I5. (Optional) a whole-turn suggestion by approximate search.
- Never during ranked games or online battles: free games and the review after a game only.

## 3. Reply to the researcher
Drafted in French for the owner on 18/12/2026 (session 95), sent by the owner. Their save files (being prepared on
18/12/2026) and cases feed lot E.
The exchanges since then are in `research/researcher-log.md`.
