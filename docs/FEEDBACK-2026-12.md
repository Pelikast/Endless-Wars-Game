# Player feedback after the public release (December 2026): work plan

Written on 18/12/2026 (session 95) from the owner's summary of the Reddit comments (r/decomps), the owner's
own tests of 0.2.0 and a long exchange with an AW1 AI researcher of the Advance Wars community
("FidelWars"). Order of the lots **decided by the owner on 18/12/2026: A, B, C, G, D, E, F, then H later.**
Each lot is one orchestrated session (`CLAUDE.md`, « Orchestration »); tick the lot and its tasks here as
they land, so the next session starts from this file and `docs/PLAN.md` alone.

## 1. Findings already read in AW1's ROM (US `AWRE`, capstone, 18/12/2026)

Read once; do not read again, build on them. Addresses are AW1's.

| Report | Finding |
| --- | --- |
| AW1 Infantry/Mech never attack | **Confirmed, a sign error in the game.** Soldier phase 9 (`0x08064C44`): `0x08064C66 cmp row[0], roll; blo → attack`, i.e. attack when `row[0] < roll` (roll = unit byte `+0x0A` % 100). The indirect phase (`0x08064874`) uses `bhi` (`row[0] > roll`), as AW2 does everywhere. With `row[0] = 100` soldiers never attack (unless a power runs); with 90 they attack on rolls 91-99. Our port (`gba/foot.ts` `soldierStep` → `fires`, `gba/context.ts`) uses AW2's test for both games. |
| "Luck lock" (fixed +5 % damage from a given day) | **Confirmed and located.** Flag = byte `0x03004316` (`0x03004310 + 6`). Damage roll `0x0802329C`: at `0x08023304`, flag ≠ 0 → damage = base + 5, no RNG draw. Set by `0x08018C40` (script op `0x00` calling `0x08018C41`, 532 times in the script data, 530 of them right after op `0x12` "wait for A" at the end of a dialogue scene, followed by op `0x39`); cleared by `0x08018C34` (script op `0x00` calling `0x08018C35`, in 46 map setup scripts, right after the deploy) and by the game init `0x08034B7C`. Nothing else writes it. To do: per map, which scenes hold the call (check against the researcher's rules: time-limit maps never lock; last scene in the player's turn locks right after it; last scene in the AI turn locks when the player takes over; Tank Ops locks only through its secret capture scene). The script reader is `packages/rom/src/aw1guide.ts` / the AW1 script engine notes in `docs/research/scripts-audit.md` § 2. |
| AW1 attack priorities | Our multipliers match the researcher's table (`10 × (class + 9) × (10 if max range 1 else 15)`, transports ×2 **before** `>> 4`: APC 187, T-Copter 243, Lander 121). **New:** the scan `0x0805F7AC` stores each score with `strh` (`0x0805F8C6`) and the pick `0x0805F744` compares them with `ldrh`: **the score wraps modulo 65536, unsigned** (the researcher's "T-Copter overflow": 270 × 243 = 65610 → 74). Our port (`gba/attack.ts`) does not wrap. Check AW2's `sub_080587FC` / `sub_0805878C` the same way. **To verify:** `dealt` is field `+0x12` of the defender's combat struct (`0x03000D50`), raised to 50 on a kill; the researcher's example (270 %) suggests raw damage, not capped to the HP left, while our port uses `e.hp − hp left` (`max(50, e.hp)` on a kill). The researcher measured APC 186 where the code gives 187: ask for the case. |
| AW1 Lander purchases | **Confirmed.** Transport step `0x080670FC`: port on the map (`0x08067758(6)`), `landers × 100 / land` with `land` = units whose type byte `+0x14 & 7` (soldiers included), bought when `land > profile[0x22]` and the ratio `< profile[0x07]`, **not halved**. Our port (`gba/build.ts` `transport`) halves the quota for both games. AW2: the researcher says soldiers are excluded there; check `sub_08057F54(7)` and AW2's move bits. |
| AW1 "ghost city" (the researcher's priority glitch) | **Strong lead, to confirm with an emulator watchpoint.** The capture formula is chosen from the property-index grid (`0x020157F8 + 0x193A` = `0x02017132`, signed byte per tile, −1 none) through the row offsets at `0x02019E7A`. The map loader `0x0801F48C` selects that grid as the "current grid" (`0x0801D11C`: row pointers at `0x03003600` = base + row offset), fills it with 0xFF (`0x0801D01C`) and writes the indices. The AI's action issue `0x08064488`, for a Sub (type 0x18) in state 2, fills **the current grid, without selecting one**, with 0xFF and draws a radius-6 diamond of 0 (`0x0801D1BC`) around the Sub: when the current grid is still the property grid, city indices become 0xFF and the diamond's tiles become property 0, which matches the researcher's memory dumps. After a cold boot `0x03003600` is zero, so the same writes go to the read-only BIOS and nothing breaks. (Our earlier Reddit lead, two disagreeing row tables, was wrong: `0x0801D11C` builds the pointers from `0x02019E7A`.) Recommendation: document, do not reproduce (it depends on the console's history across maps). |
| Random weather (Drake's AW1 maps, versus "random") | **Not in the engine** (fixed and scripted weather only, `engine/turn.ts`). Researcher's figures: Drake maps snow when the last 4 digits of the draw are 0000-0399 (4 %), else a second draw snows on 0000-1099 (11 %); a versus map with random weather rains at 4 %. Find the routine (callers of the RNG `0x08010A58` near the turn start) and the exact draw. |
| City guard ("three steps") | Already the game's reversed test (`gba/service.ts` `guard`: flood from the city as an Infantry, budget 3, visible enemy Infantry only). To compare with the researcher's mountain / river cases (flood blocking by units, `fillMoves` arguments against `0x0806515C`). |
| `docs/research/gba-ai/aw1.md` § 3 | Mission names shifted (an Eagle mission named as Grit's, a Sonja mission as Kanbei's; "Captain Drake!" on a Sonja line). Rebuild the names from the ROM's map entries, the CO column stays. |
| Levels | "Normal" is the faithful GBA port (Olaf's recklessness comes from his profile); Easy is Normal with deliberate mistakes (`ai/levels.ts`). |

Tools used (scratch, not committed): capstone (`pip install capstone`), a literal-pool finder and a 16-byte
script-command dumper; ROMs copied from the private `rom-dumps` branch into `roms/` (ignored).

## 2. Lots

### Lot A: menus and quick client fixes (version + 1)
- [ ] A1. Campaign screen (`ui/setup/campaign.ts`): open on the series list (campaign, training, War Room,
  versus…), the cursor on the last played series, not on its missions (today War Rooms are reached only
  through Back; probably why a Reddit player thought AW2's War Room and versus maps were missing).
- [ ] A2. Main menu: new entry **"Batailles en ligne"** (key `online battles`, 6 languages) below
  "Cartes communautaires", opening the Battles tab directly (`ui/boot.ts` entry list, `app/screens.ts`);
  keep the badge on it. Hooks: `data-entry` stays.
- [ ] A3. Options: remove the test notification button (`ui/options-screen.ts`, `app/notifications.ts`
  `testNotify`, its texts, the e2e step if any).
- [ ] A4. Gamepad (iPhone Safari): the focused entry of a list or menu is not always scrolled into view;
  scroll the focused item into view on gamepad moves (find the shared list/cursor widget in `ui/widgets`).

### Lot B: visible bugs on ROM maps
- [ ] B1. AW2: the HQ is drawn as a laser tile (Cleanup, the next mission, probably most maps): renderer
  tile mapping (`render/rom-theme.ts`); check AW1 and DS HQs too.
- [ ] B2. AW2 hard campaign: Orange Star's missions are listed 27-34, they come first (01-08) in the
  game; order the hard campaign as the game plays it, not as the ROM table stores it.
- [ ] B3. Playing a campaign map on Black Hole's side (AW2), the player cannot move into a Minicannon's or
  Black Cannon's fire zone. Reproduce first (the engine blocks nothing; suspect the client's zone display
  taking the tap), then fix with a test.

### Lot C: AW1 AI, confirmed defects (golden replay reference changes; redeploy the edge functions)
- [ ] C1. Soldier phase: AW1 attacks when `row[0] < roll` (§ 1), AW2 unchanged.
- [ ] C2. Lander purchase: AW1 uses `profile[0x07]` unhalved; check and fix AW2's land count (soldiers).
- [ ] C3. Attack score wraps to 16 bits unsigned in AW1 (and AW2 if its code does the same).
- [ ] C4. `aw1.md` § 3 mission names from the ROM.
- Owner's note: these change the computer's play without a new `AI_REVISION` (as on 10/12/2026); the rank
  bench is not re-run unless the owner asks.

### Lot G: online battles, second version (version 0.3.0; 3 to 4 sessions)
- [ ] G1. "Choose the map" window instead of ← →: ROM maps by game and series (campaigns, War Rooms,
  versus…), my maps, community maps; reuse the campaign / maps screens' lists and previews.
- [ ] G2. Seats: the host chooses which human plays which army and which armies the computer plays, allied
  or enemy (maps whose army is "computer" become playable); computer turns computed by the server in
  chunks, as the ranked replay does (`docs/MATCHES.md` § 9 decision 4 reversed by the owner).
- [ ] G3. No more links: the invitation is a code only; a "Rejoindre" entry asks for it (the installed
  web app cannot open links). Old links: show the code instead.
- Owner's decisions still to take before G: ROM maps on the server (the server keeps the host's map
  extracted from their ROM and hands it to the other player; § 9 decision 2 had refused it); the computer's
  level online (Normal only recommended).

### Lot D: tools (instead of a full decompilation, too costly)
- [ ] D1. AW1 ↔ AW2 function diff: for every pair matched in `aw1.md` § 1, normalised disassembly
  (registers, addresses, literal pools) compared instruction by instruction; report only the differences
  (comparisons, constants, tables). Script under `scripts/` if it is kept, else scratch.
- [ ] D2. Headless mGBA in the container (build libmgba, Lua or Python scripting) to load a save or a
  state, run the AI turn and dump units / RAM, for differential tests against the port.

### Lot E: the researcher's cases (needs D2 and their save files)
- [ ] E1. Max Strikes!, day 1: Olaf's ships and the bottom-right units should move (only a Md Tank and a
  Rockets stay). AW1 placed units are all mode 0 (`aw1.md` § 2): check what actually moves them.
- [ ] E2. Ring Islands (War Room, Sonja): the empty Lander's wandering that blocks the port on day 5.
- [ ] E3. `dealt` raw or capped (§ 1); APC 186 or 187.
- [ ] E4. Guard cases with mountains and rivers.

### Lot F: original rules (after the owner's choice of variants)
- [ ] F1. Variants: on Normal, AW1/AW2 maps play the original with its bugs by default, with an option
  "fix the original game's bugs" (luck lock, soldier sign, score wrap) and separate leaderboards
  (owner's decision to take; ranks keep the original conditions, decision of 04/11/2026).
- [ ] F2. Luck lock from the scripts (§ 1), engine rule + mission data (extraction version + 1).
- [ ] F3. Random weather (Drake, versus).

### Lot H (later): map editor
Larger maps (the ROMs' largest), a clearer interface; a mock-up first.

## 3. Reply to the researcher
Drafted in French for the owner on 18/12/2026 (session 95), sent by the owner. Their save files and
cases, when they come, feed lot E.
