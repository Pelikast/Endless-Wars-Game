# Advance Wars 1: the same AI at other addresses

The AI was first found by structure (phase tables of thumb pointers with the same repetition pattern
as AW2's), then each function was matched by disassembly (capstone) of `roms/AdvanceWars1.gba` (US
`AWRE`). The code is the same compiled source as AW2's with other addresses, register allocation and a
few table changes. [code] for every address below. Since 29/12/2026 AW1 is also decompiled
(https://github.com/Pelikast/advance-wars-decomp), and the port was compared with it (§ 4).

## 1. Address map (completed in session 53)

Matched by call sequence: each AW1 function calls the AW1 counterparts of its AW2 twin's callees in
the same order (capstone, `calls` lists compared one by one). Every function the port needs has an
AW1 address below or in the topic files (`modes.md` § 9, `service.md` § 6, `foot.md` § 5,
`transport.md` § 3, `build.md` § 6, `power.md` § 2, `random.md` § 2).

| role | AW2 | AW1 |
| --- | --- | --- |
| AI turn state machine | `sub_0806171C` | `0x080681AC` (called from `0x08034AB6`) |
| turn start | `sub_08061868` | `0x08068308`: claims `0x08068700`, enemy counts `0x0806871C`, facility mix `0x08068948`, profile `0x0806820C`, proximity plane + counters `0x080689F4` (`0x08068570`, `0x08061D50`), sectors `0x08069138`, service states `0x080688B0`; no factory |
| profile load | `sub_08061788` | `0x0806820C` (`+0x22` path: `0x08068350`; copy `0x08068464`) |
| phase step | `sub_08061B00` | `0x08068524` |
| phase tables (no fog / fog) | `0x085766E8` (20) / `0x08576738` (26) | `0x083B7AF8` (19) / `0x083B7B44` (25) |
| per-unit queue | `sub_0805D438` | `0x08064278` (roll at `0x08064358`, search class `0x08061A14`, setjmp `0x0807964C`, pre-step `0x08065540`) |
| purchases / end of turn | `sub_080606D0` / `sub_08061AC4` | `0x08066E70` / `0x080684E8`; playback `0x0806674C` |
| phase handlers | foot `sub_0805D888`, supply `sub_0805DA84`, indirect `sub_0805DB0C`, direct and air `sub_0805DB50`, counters `sub_0805DB64`, power `sub_0805DB70`, transports `sub_0805DCA4` / `sub_0805DCD4` / `sub_0805DFB8`, foot 2 `sub_0805DFF4`, indirect move `sub_0805DFE8`, lander `sub_0805E160`, APC `sub_0805E3BC` | `0x08064660`, `0x080647D0`, `0x08064858`, `0x0806489C`, `0x080648B0`, `0x080648BC`, `0x08064930` / `0x08064960` / `0x08064C08`, `0x08064C44`, `0x08064C38`, `0x08064DA4`, `0x08064FE4` |
| guard / attack / modes | `sub_0805E5AC` / `sub_0805E718` / `sub_0805F4CC` | `0x0806515C` / `0x080652B0` / `0x08065FEC` |
| threat bitmap | `sub_08062474` | `0x08068E18` |
| reach, scan, best | `sub_08058744`, `sub_080587FC`, `sub_0805878C` | `0x0805F6E8`, `0x0805F7AC`, `0x0805F744` |
| attack score / attack tile | `sub_08058A2C` / `sub_08058BB4` | `0x0805F914` / `0x0805FAD4` |
| forecast / luck | `sub_08024F20` / `sub_08024C58` | `0x0802385C` → `0x08023524` / `0x0802329C` |
| visibility (fog, subs), same team | `sub_08020DBC`, `sub_080257C0`, `sub_08026F9C` | `0x0801E7AC`, `0x08023DA4`, `0x08025420` |
| mode table | `0x085768E0` | `0x083B7CC4` |
| move toward goal / plain distance / stop filter | `sub_080591E4` / `sub_08059464` / `sub_08059674` | `0x08060044` / `0x080602A4` / `0x0806049C` |
| end step / escape / fallback | `sub_0805F7B8` / `sub_0805F914` / `sub_0805F4F8` | `0x080661F4` / `0x08066318` / `0x08066018` |
| issue action (Sub dive: radius 9 / 6) | `sub_0805D648` | `0x08064488` |
| Lander phase, cargo zone, property groups | `sub_0805E160`, `sub_0805B3F4`, `sub_0806209C` | `0x08064DA4`, `0x080624D4`, `0x08068A5C` (rest in `transport.md` § 3) |
| ship escort list, T-Copter finder, board | `sub_0805A008`, `sub_0805C0AC`, `sub_0805FB70` | `0x080610F8`, `0x08063138`, `0x08066564` |
| new unit's mode | `sub_08061178` | `0x08067B78` (purchase `0x080679F0` / `0x08067AD8`) |
| RNG | `sub_080129E0`, state `0x03001FD4` | `0x08010A58`, state `0x03001D30` (same formula) |
| profile RAM / pointer | `0x02029D84` / `0x085766E0` | `0x0202370C` / `0x083B7AF0` |
| records / selector | `0x085771C4` / `0x0857690C` (19 COs) | `0x0811A918` / `0x0828723C` (12 COs) |
| CO table, power hook | `0x085D3DD0` (0x104 per CO, hook `+0x1C`) | `0x08284980` (0x124 per CO, hook `+0x14`) |

Not located (not needed or AW2-only): silo pickers and silo goal list (AW1 has no silos), Black
Hole factory, structure targets.

## 2. Differences

- **Phase table**: AW1 has 19 entries: power, foot, class 3, indirect fire, air, direct ×2,
  counters, foot, transports ×3, indirect move, lander ×2, APC, power, direct, end. AW2 adds a
  power check before the air phase (3 checks a turn instead of 2). Fog: AW1 adds indirect fire,
  air, direct, indirect move, power, air, direct, indirect move.
- **Powers**: AW1 has no Super and **no chance roll**; hooks: most COs at the first check only,
  Andy also needs a unit at ≤ 90 HP, Olaf no snow already, Eagle only at the second check and
  then all phases again (`power.md`).
- **Profile rows**: same layout and same mode roll over `row[4..10]` (7 thresholds). Most AW1 rows
  use 5 (`20, 40, 60, 80, 100`), but **Md Tank rows end `80, 236`: one bought Md Tank in five
  rolls mode 6** (corrects session 52, which called `row[9..10]` unused).
- **Profile selection**: AW1 by mission (`+0x23` selector, optional `+0x22` base record) **and
  CO**; AW2 by mission number (one record whatever the CO, except Eagle in one row).
- **Placed units** (corrected 19/12/2026, lot E1, the researcher's Max Strikes! report): AW1's mode
  is **byte 10** of the 12-byte unit line, not byte 9 (always 0 there): the loader of the unit
  lists `0x08018958` ends its field copies with `ldrb [line + 0xA]; strb [unit + 0xB]` at
  `0x08018A00` (AW2's `sub_080196F4` copies byte 9). No roll, but **not all mode 0**: over the 197
  missions, 276 units are mode 0, 1,052 mode 1 (mostly the player's armies), 231 mode 3, 791 mode
  4, one each mode 5 and 6 (training). Campaign enemy armies are typically mode 4 (tanks, ships,
  artillery, rockets, md tanks: the chase of `modes.md` § 5, **they march at the player on day 1**)
  and mode 3 (the mechs and soldiers: properties), with a few mode 0 units that wait (guard).
  Checked on Max Strikes! (hard, `aw1:132:hard`): the unit table of the emulator at the start of
  Olaf's day 1 holds 11 units of mode 4, 2 of mode 3, 5 of mode 0 (two Rockets and three Md Tanks)
  exactly as the ROM lines say; the 13 others move, the 5 stay, and the port, once it read byte
  10, ends the turn on the same tiles (ships, tanks, Md Tanks, artillery; `max-strikes.test.ts`).
  Before, the whole enemy army of every AW1 mission was read as mode 0, so it waited for the
  player (It's War!: Olaf's 17 units are 4 mode 0, 7 mode 4, 6 mode 3: only the four wait for the player,
  the others march; `its-war.test.ts` now checks the mode 0 ones only).
- **No silos, no structures**: AW1's capture routine draws no `rand % 3` and its attack scan has
  no terrain-target branch.
- **Guard** (`0x0806515C`, read 16/12/2026): same test as AW2, but its class table `0x083B7BC0`
  also gives 0 to the airport, so a unit guards its own airport as well (`service.md` § 3). Lot E4
  (19/12/2026): the routine is the same as AW2's, flood from the city included, and it tests no
  visibility (an Infantry in the fog guards too).
- **Where a unit may stop** (`0x0806049C`, lot E2, 19/12/2026): the same test as AW2 but its own class
  table `0x083B7BC0` gives the **port 1** (AW2: 6) and the airport 0 (AW2: 4), so **AW1 ships never hold
  their own port** and every unit holds an own airport (`modes.md` § 3). Found on Ring Islands
  (War Room, Sonja) where the empty Landers leave their ports: an emulator run of the map from
  `AW1_Max_strikes.sav` (menu: War Room, map 19, `emulator.md` § 5d) shows Lander A (25,9) → the reef (21,9)
  → (24,9) and Lander B (14,5) → (15,5) → (14,6), which the port now reproduces
  (`ring-islands.test.ts`, `lander.test.ts`). The researcher's "Lander blocking its port on day 5" is the
  original's own rule: it parks next to the port it heads for.
- **Neutral holdings** (`0x080687C4`, lot E2): the soldier cap reads army record 0's per-type counters,
  which AW1 leaves at 0, so its neutral holdings are always 1 (`build.md` § 4.1). Ring Islands day 1: the
  emulator's Sonja buys 5 Infantry with 16,000 (the port bought 7); with the fix the port's purchases of
  days 1-5 equal the emulator's (Infantry ×5; Lander and APC; Lander, Tank and Artillery; Md Tank; Rockets).
- **Service states** (`0x080688B0`, read 16/12/2026): the same three states and tests as AW2,
  stepped once per turn start (`service.md` § 1).
- **Attack score** (`0x0805F914`, read 16/12/2026; AW2 `sub_08058A2C`, `attack.md` § 3): same risk
  cut-off, capture multiplier and +50 corrections, but two weights AW2 dropped. A target that is
  not a capturing soldier gets `m = 10 × (class + 9) × 10` when its max range is 1, `× 15`
  otherwise, and the loss costs `W[class of the attacker] × lost` instead of `6 × lost`. The
  class is byte `+0x0F` of the type record (`0x08282FCC`, 0x70 bytes, AW1 type id): Infantry,
  Mech, Recon, APC 1; Tank, Artillery, Anti-Air 2; Missiles 3; every other type 4.
  `W = [0, 31, 34, 37, 41, 44]` (`0x0811A884`). Against a Tank the AI then needs `68 × dealt >
  34 × lost` (a Tank attacker accepts losing twice what it deals); against a capturing soldier,
  outside an HQ or a factory, `m >> 4` stays 6 to 37 as in AW2 while the loss weight grew five-fold: **capturing
  soldiers rank much lower than in AW2**. The transport test is **the other way round**
  (`0x0805FA7E`: ×2 when the second cargo slot `+8` is free, else ÷8 when `+7` is empty;
  `0x08026420` confirms `+7` / `+8` are the two slots), so every APC and T-Copter, empty or
  loaded, **counts double** (an APC: `187 × dealt`). Ported 16/12/2026 (owner's decision).
- **Counter purchase** (lot E5, 19/12/2026): same role, different code shape (inlined reads), compared in the emulator on the researcher's two savestates: the threat tables equal the port's to the unit, a 16-bit wrap flips an enemy type from positive to negative when the player hurts one of the computer's units, and the composition buys then (`build.md` § 2.2). Nothing to change.

### Function diff (lot D1, 19/12/2026)

`python3 tools/research/aw_diff.py --follow --tables 64 > <outside the repo>/aw-diff.txt` (capstone,
`pip install capstone`; ROMs in `roms/`; pairs in `tools/research/aw_pairs.tsv`; the report is
disassembly of the ROMs, never committed). It disassembles each matched pair, erases registers,
branch targets and addresses, aligns instruction by instruction and prints only what differs.

- **Counts**: 68 matched functions (§ 1 and the topic files, mode and routine tables entry by entry):
  **19 identical** (RNG `0x08010A58`, phase step, purchases, end of turn, direct and air, counters,
  transports 1 and 3, indirect move, APC, modes, service pre-step, per-unit queue, sub visibility,
  property groups, T-Copter finder, mode routines 0 and 5), **49 different, 0 not analysable**.
  A plain run also lists 88 new pair candidates without conflict (same place in matched functions,
  found by walking the `bl` calls in the same order): 57 are addresses already written in the topic
  files, so the method reproduces the table, and 31 are new; 16 more conflict (mostly library
  routines and the profile copy). `--follow` diffs the candidates too: 217 pairs (67 / 150 / 0).
- **Rediscovered, already known** (sanity): soldier fire test `bhi` / `blo` (`0x0805E01A` /
  `0x08064C68`, `foot.md` § 3); attack-score weights (`lsls #5` / `#4` at `0x08058B48` /
  `0x0805FA58`, class byte `+0x0F`); profile record by `+0x23` selector and CO (`0x0806820C`); no
  silo goals, no terrain-target branch, no Black Hole factory; mode roll of a row without a first
  threshold (`0x08067B78`, ported in `profile.ts`).
- **Not rules, expect them in every hunk**: unit record 0x68 bytes in AW1 against 0x5C (fields
  `+0x1A / +0x1B / +0x1D` become `+0x14 / +0x15 / +0x17`), army record `+0x2C` / `+0x28`, game state
  `0x417A` / `0x4682`; AW2 reads most globals through one or two ROM cells holding the RAM address;
  army and unit ids are `ldrh` in AW2 and `ldrb` in AW1 (`0x0805DB2E`, `0x0805DB76`, `0x0805E01E`);
  action and event ids sit one or two lower in AW1 (supply `0x0805DAEE` 6 / 5, board `0x0805FBF2`
  7 / 6, transports `0x0805DE6E` 8 / 7, join 10 / 9, power event `0x0805DBBE` 0x10 / 0xE).
- **Foot join** (`sub_0805E440` / `0x08065068`): AW2 refuses a target at 10 shown HP (`cmp #9` at
  `0x0805E4EA`) and joins when the **shown** HP sum is at most 10; AW1 has neither test: it sums the
  raw 7-bit HP and joins up to **0x78** (`cmp #0x78` at `0x0806510A`). The other tests are the same
  (reach, own army, same type, a property the team does not own, `0x08025B3C`). Ported (lot J7,
  22/12/2026): `FOOT_JOIN_FITS` in `packages/ai/src/gba/service.ts`. The computer's join when weak
  (`0x080655B8`: at most 50 raw HP, raw sum at most 100) tests no shown HP either.
- **Join** (action 9, `0x08026470`) [code, emulator]: the executor never tests the target's HP. It
  adds the two **shown** HP, pays (sum − 10) × a tenth of the price when over 10 (`0x08024128`) and
  gives the joined unit min(sum, 10) × 10 HP (41 + 41 → 100 HP; 95 + 25 → 100 HP, three HP
  refunded). Fuel and ammo are the two added, at most the type's maximum; the capture progress kept
  is the target's. Ported in the engine (owner's decision, 23/12/2026; both variants): under AW1
  rules the merged HP is the shown sum; AW2 and Dual Strike are unchanged.
- **The player's own join differs** [code]: the predicate `0x08024638` (same type and army, no cargo
  on either side) **refuses a target showing 10 HP** (`cmp #9` at `0x080246A2`). Its two callers
  are the player's destination check (`0x0802FA44`) and the action menu (`0x0802DA40`); the
  computer's two joins do not call it. So on the cartridge only the computer joins such a unit.
  Ported (owner's decision, 23/12/2026): under AW1 rules `canJoin` (`packages/engine/src/query.ts`)
  takes a target at 10 shown HP from a computer army only (`Player.ai`).
- **Armed-unit counters** (`sub_08058318` = `sub_08058254`, AW2: type > 2, so soldiers excepted):
  in AW1 the two are not twins. `0x0805F2E0` skips only type 0 (`0x0805F33A`), so it **counts Mechs**:
  the tests of modes 2, 3 and 5 use it (`0x08061FB2`, `0x080620BC`; side checks `0x08062ECA`,
  `0x08062F10`). `0x0805F21C` skips types above 2 (`0x0805F278 bhi`), which leaves the Mechs only
  (Infantry have no main weapon): the enemy test of modes 4 and 6 uses it (`0x080621E6`,
  `0x08062F66`). Ported (lot J7, 22/12/2026): `ARMED_COUNTERS` in `packages/ai/src/gba/zones.ts`.
- **Luck** (`0x0802329C`, similarity 0.36) and **forecast** (`0x08023524`, 0.63) are restructured
  (CO record reads at a 0x124 stride instead of AW2's): the open point of `random.md` § 2 stays open.

## 3. AW1 campaign: profile of the computer army per mission [data]

Record = `0x0811A918[ selector[+0x23][CO] ]` with the computer CO of the map entry (`+0x30`).
The AI indexes the map table from its empty entry 0, so `aw1:<i>` of `packages/rom` (which starts
at the first valid entry) is the AI's map `i + 1`; the CO of each line checks it (Gunfighter! =
Grit, Air Ace! = Eagle, Andy Times Two! = Eagle and Andy, The Final Battle! = Grit, Kanbei, Sturm).
No campaign entry uses `+0x22` (always 0xFF). "100/0" = `row[0]`/`row[1]`: risk tolerance /
careful chance of that unit type.

| maps | missions | CO | record | Tank | Artillery | Infantry |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129, 138 | **It's War!**, Blizzard Battle! | Olaf | 20 | 100/0 | 100/0 | 100/0 |
| aw1:132, 134-136 | Max Strikes!, Olaf's Navy, Olaf's Sea Strike!, Max Strikes! | Olaf | 22 | 100/0 | 100/0 | 100/0 |
| aw1:130, 133, 137, 139 | Gunfighter!, Max's Folly?, Sniper!, History Lesson! | Grit | 24-26 | 100/0 | 90/100 | 90/10 |
| aw1:131 | Air Ace! | Eagle | 77 | 100/40 | 100/100 | 90/0 |
| aw1:140, 153-155 | Sami's Debut!, Wings of Victory! ×3 | Eagle | 29 | 100/40 | 90/100 | 90/10 |
| aw1:141-143 | Kanbei Arrives!, Mighty Kanbei!, Kanbei's Error? | Kanbei | 37 | 100/0 | 100/0 | 100/0 |
| aw1:144-146 | Divide & Conquer!, Sami Marches On!, Sonja's Goal! | Sonja | 41-43 | 90/20 | 90/100 | 90/10 |
| aw1:147-152, 156-157 | Captain Drake! ×3, Naval Clash! ×3, Battle Mystery! ×2 | Drake | 34 | 90/10 | 90/100 | 90/10 |
| aw1:158 | Battle Mystery! (3rd) | Drake | 88 | 100/20 | 90/100 | 90/10 |
| aw1:159 | Andy Times Two! | Eagle, Andy | 31, 7 | 100/10, 90/10 | 90/100 | 90/10 |
| aw1:160 | Enigma | Sturm | 85 | 90/10 | 90/100 | 90/10 |
| aw1:161 | The Final Battle! | Grit, Kanbei, Sturm | 86 | 100/40 | 100/100 | 90/0 |
| aw1:162 | Rivals! | Eagle | 87 | 100/40 | 90/100 | 90/10 |
| aw1:119-122 | Field Training (first four) | Olaf | 20-21 | 100/0 | 100/0 | 100/0 |

(Mission names read from the ROM's own map entries, through `packages/rom` (US AW1, campaign group, `aw1:129`-`162`); the branch order of the repeated names follows the
map ids.)

Reading: every Olaf and Kanbei mission is **fully reckless** (careful 1 % of the time, `row[1] = 0 ≥ roll` only for roll 0; no risk cut-off below
100: it attacks a direct unit when `dealt × (m >> 4)` beats its class weight × what it loses, § 2;
indirects fire every time and walk anywhere); Grit's missions keep careful
indirects; from Sonja on, tanks are careful about one turn in five or ten (21 %, 11 %). That is the difficulty curve
of the original campaign, and the opposite of what our Dual Strike port plays on "It's War!".

## 4. Compared with the decompilation (29/12/2026)

43 gaps between the port (0.4.2) and the original, all corrected in the port, not published yet. Read in
the decompiled code and the US ROM's tables, checked by tests, **not replayed in the emulator**. "Fixable":
an original bug that the bugs-fixed option removes. Port files are under `packages/ai/src/` (`gba/`) or
`packages/engine/src/`. AW2 and Dual Strike are unchanged.

1. AW1 keeps a soldier quota of 0 per property (`soldiers / profile[0x09]`), no fall back to `[0x00]` (`0x08064C44`, `0x0805F11C`). `gba/foot.ts`.
2. mode 6 always falls back: nothing calls the sector grid builder (`0x08065C20`, `0x080696C4`); fixable. `gba/modes.ts`.
3. a transport request lasts across turns and survives the soldier in its dead slot (`0x08061A60`, `0x080242E0`); fixable. `gba/memo.ts, gba/transport.ts, engine slots.ts`.
4. fog: the computer's unit map holds every unit, for paths, stops and captures (`0x08023EB0`, `0x0806049C`). `gba/context.ts`.
5. supply search: own APCs and Cruisers and free properties over the whole map, HQ included (`0x080653E8`, `0x0806145C`). `gba/service.ts`.
6. soldiers of phase 9 act in slot order, not sorted by movement (`0x08063D1C`). `gba/phases.ts`.
7. sorting, move limit and ride test use the type's own movement, without the CO's bonus (`0x0806417C`, `0x0805F1F8`, `0x08063068`). `gba/context.ts`.
8. rain alone does not select the fog phase table (`0x08068524`). `gba/context.ts`.
9. no airport veto on Missiles and Fighters (`0x080677F8`). `gba/build.ts`.
10. the frontier map counts the properties within 3 Infantry steps, worked out at turn start; a drop takes the highest count (`0x08068570`). `gba/modes.ts, gba/transport.ts`.
11. a drop claims the property the transport stops on, not the one dropped onto (`0x08064960`); fixable. `gba/transport.ts`.
12. the soldier a transport is sent to is not marked, the empty slot 0 is (`0x08061A60`); fixable. `gba/transport.ts`.
13. own carried units are phantoms too, when looking for supply, joins and boarding (`0x08061358`, `0x080616C4`, `0x080655B8`, `0x08066610`). `gba/context.ts, gba/service.ts, gba/ride.ts`.
14. carried units count in the quotas (`0x0805EFCC`). `gba/foot.ts, gba/modes.ts`.
15. mode 4: the move by the unit's own costs ends the decision, no second try by plain distance (`0x08065ADC`). `gba/modes.ts`.
16. Eagle's power restarts the phases and keeps the claims (`0x0806325C`). `gba/turn.ts, gba/memo.ts`.
17. the cargo routines look for the enemy HQ in the first 32 entries of the property set only (`0x080625AC`); fixable. `gba/zones.ts`.
18. escorts are listed row by row, the last winning ties (`0x08061008`). `gba/modes.ts`.
19. waiting for a Lander: no property at all beside the shore (`0x080631C0`). `gba/fallback.ts`.
20. Andy's power counts a hurt unit on board (`0x08063274`). `gba/power.ts`.
21. Olaf uses his power under a snow that is fixed or chosen (`0x080632D4`). `gba/power.ts`.
22. Sturm's meteor may be centred on the boarding tile of a carried unit (`0x0806334C`). `engine powers.ts`.
23. a new unit takes the first free unit slot (`0x080240C0`). `engine slots.ts`.
24. Sturm's meteor aim is drawn among three (`0x08063308`). `engine powers.ts`.
25. a phase queues its units once: one that does nothing waits for its next phase (`0x08068524`). `gba/turn.ts, gba/memo.ts`.
26. Lander and APC supply phases keep slot order too (`0x08063D1C` and neighbours). `gba/phases.ts`.
27. meeting tile: own bases and ports refused, airports not; no T-Copter meeting over sea or reef (`0x08061A60`). `gba/transport.ts`.
28. an idle T-Copter never parks over sea or reef (`0x080656A8`). `gba/transport.ts`.
29. a unit whose tile the goal does not reach stays, unless caution is 100 (`0x08060044`). `gba/move.ts`.
30. the plain-distance move follows the same rule and never stops on a port (`0x080602A4`). `gba/move.ts`.
31. enemy HQs at equal distance: the lowest player number (`0x0805FE04`). `gba/modes.ts`.
32. defeated and unused armies count 1 each in the enemy holdings (`0x0806871C`, `0x08024FD4`). `gba/modes.ts`.
33. HQ defence uses reachable tiles only, without the firing ring (`0x08065DE4`). `gba/modes.ts`.
34. the target search rings ignore the CO's range bonus (`0x08060904`). `gba/modes.ts`.
35. the CO's firepower is applied in two truncations (`0x08060A5C`, `0x080696DC`, `0x08067188`). `gba/sectors.ts, gba/build-counter.ts`.
36. an indirect enemy's threat is a Fighter's flood, shorter in snow (`0x08068F08`). `gba/threat.ts`.
37. woods and reefs in fog: the threat map reads the enemy CO's sight (`0x08068F08`). `gba/threat.ts`.
38. ships near an enemy HQ: the water search is slowed by snow and ends the decision when empty (`0x0805FF38`). `gba/modes.ts`.
39. a unit cannot pick itself to escort (`0x08061008`, `0x080610F8`). `gba/modes.ts`.
40. no soldier join on an ally's property (`0x08065068`). `gba/service.ts`.
41. purchase attempts are fixed as the phase starts: a failed draw is not replayed (`0x08066E70`). `gba/build.ts`.
42. repair: the way is compared with the unit's own movement; joining or boarding clears the need (`0x080652E8`). `gba/service.ts`.
43. a transport loaded by the map reads empty until a soldier looking for a ride corrects it (`0x08066610`); fixable. `gba/ride.ts, gba/context.ts`.

Also offered for fixing now, and reproduced before: a unit out of ammo resupplies every other turn
(`0x0806886C`), an APC or T-Copter is worth double as a target even empty (`0x0805F914`), the port that
builds a Lander skips Rockets and Missiles (`0x08067D18`), a healthy ship does not stop on its own port
(`0x0806049C`), no drop from the leftmost column (`0x08064960`). Ids: `packages/engine/src/bug-fixes.ts`.
