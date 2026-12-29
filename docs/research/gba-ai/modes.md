# GBA AI: unit modes, moving toward a goal, the fallback and the end step

Session 53 (stage 1 of `design.md`). AW2 addresses (aw2bhr), AW1 counterparts at the end. Labels as
in `README.md`: **[code]** read in the C or the disassembly, **[data]** read in the ROM,
**[inferred]** not fully traced. This file supersedes the mode table of `move.md` § 1 (several
goals there were guessed wrong: modes 2, 5, 6, 7).

## 0. How a unit's evaluation ends: the first action wins [code]

The per-unit step `sub_0805D438` wraps the unit's evaluation in `setjmp(gUnknown_03004680)`
(`sub_08071908` → `sub_08000540`, an ARM `stm` of the registers) and the action issuer
`sub_0805D648` ends with `longjmp(gUnknown_03004680, 1)` (`sub_08071910` → `sub_08000554`), as does
the end step `sub_0805F7B8`. So:

- **the first `sub_0805D648` call ends the unit's evaluation**: a handler such as
  `sub_0805DB50` (guard, attack, mode move) reads as "guard, else attack, else move";
- `sub_0805D648(x, y, 2)` (wait) **on the unit's own tile** jumps out *before* recording anything:
  no action, the unit is not flagged as having acted, and later phases pick it up again
  (`gUnknown_030046C0.unk13 == 0` → the unit map entry is restored and the queue advances);
- the unit is removed from the unit map (`map + 0x12`) for its evaluation and put back if it does
  not act, so every list and flood sees its tile as empty.

A port can use plain returns: every routine below "returns an action or nothing", and "wait on own
tile" is "nothing".

**AW1 differences found on 29/12/2026** are noted in place below; the full list is `aw1.md` § 4.

## 1. Floods and buffers [code]

`gUnknown_030013EC(x, y, type, radius, flag)` = `sub_0801F4B4`: a label-correcting breadth-first
flood from (x, y) with the movement costs of `type` for the acting army's CO and the weather
(`sub_0801F888`: `gUnknown_085D3DD0[co].unk38[...].unk18[weather]`, column = the type's movement
class `+0x19`). A tile takes `cost(origin → tile)` when it is lower than its current value and ≤
`radius`; `flag` ≠ 0 stops at tiles holding units of the armies in the acting army's enemy mask;
unreached tiles keep 0xFF. The queue holds at most 0x15C (348) entries per wave (an edge case on
huge open maps). The output goes to whichever 0x2A6-byte plane `sub_0801F92C(plane)` selected
(`gUnknown_03003340` = its row pointers): `map + 0x2852` (reach), `map + 0x2D5A` (goal distance),
`map + 0x3C72` (lander zones).

- Reach this turn: `sub_080202A4(unit)` = flood with radius `min(fuel, move)` and flag 1.
- "Plain distance": the AI floods with type 0x10 (Fighter, air movement: cost 1 everywhere), i.e.
  Manhattan distance on the map.
- `sub_0801FD9C(v)` marks every unreached tile next to a reached one with `v` (0x79, 0x7A… for
  successive rings): "can be hit from a reachable tile".
- **Search radius** `sub_08058F30`: 120 (0x78), or `move × profile[0x0E]` for units whose type byte
  `+0x1A` equals 7 on maps with a port. No AW2 type has `+0x1A == 7` (values are 1 foot, 2 tires,
  4 treads, 0x10 air, 0x20 sea, [data] `gUnknown_085D5ABC`), so **the radius is always 120 in
  AW2** (dead code). Same code in AW1 (`0x0805FDA8`) [inferred: same table values].

## 2. Moving toward a goal: `sub_080591E4` [code]

1. Goal flood: select `0x2D5A`, flood from the goal with the unit's type, radius 120, flag 0.
2. Careful roll: careful when `row[1] ≥ unit.roll` (the `rand % 100` drawn when the unit was
   queued, `turn.md` § 3). **`row[1] = 0` is careful 1 % of the time** (roll 0), not never; 10 is
   11 %. If careful, build the threat bitmap (`attack.md` § 5) and use the mask `type[+0x1D]`.
3. Reach: select `0x2852`, `sub_080202A4(unit)`.
4. Bound `best`: 0x7FFF when `row[1] == 100`, else the goal distance of the unit's own tile.
5. Row-major scan (y, then x) of tiles with reach ≥ 0: keep the tile when its goal distance
   (read **unsigned**) ≤ `best`, it is not threatened (if careful), `sub_08059674` accepts it
   (§ 3), and, for non-sea units (`+0x1A ≠ 0x20`), it is not a port (code 0x0B); then
   `best = its distance`. So: **smallest goal distance, the later tile in row-major order wins
   ties**, never farther than the current tile unless `row[1] == 100`.
   Quirk to keep: with `row[1] == 100` an unreachable-from-goal tile (0xFF = 255 unsigned) passes
   the first test, and then `best` becomes −1 (signed reload) and nothing else can win.
6. A tile found → wait there (`sub_0805D648(x, y, 2)`; on the unit's own tile = no action).
   None found → only in a service move (`gUnknown_030045CC` bit 1, § 7): escape
   `sub_0805F914` when `row[1] > roll`; then the end step `sub_0805F7B8`.

`sub_08059464` is the same scan with the goal flood prepared by the caller and the bound always the
current tile's distance (mode 4, § 5).

**AW1** (`0x08060044`) reads the goal distance signed: a unit whose own tile the goal flood does not
reach (-1) does not move, unless `row[1] == 100`. The plain-distance move (`0x080602A4`) does the same
and never stops on a port, ships included.

## 3. Where a unit may stop: `sub_08059674(x, y)` [code + data]

Refused when: another unit stands there (AW1: any unit of its unit map, which in fog holds the hidden
and dived ones too, `0x08023EB0`, `0x0806049C`); the tile is on the row or column of a Black Hole laser
(`sub_0805C988`, structures of kind 1 from `sub_0803F5C8`); the tile is a property
(`gUnknown_085767D5`: city 6, HQ 8, airport 10, port 11, base 14, silo 17, lab 20) and:

- neutral (owner bits 0): refused for everyone (silos included);
- an enemy's: allowed for foot soldiers (types 1-2) and, for others, only within 2 tiles (5 × 5
  square) of a living enemy HQ (`sub_0805A8C0`);
- the army's own: allowed when its factory class `gUnknown_085767B8` is 0 (city, HQ, lab) or equals
  the unit's search class `gUnknown_030046AC` (airport 4 = air units, port 6 = ships; base is 1 and
  silo 2, so **land units never stop on their own base**), or during a service move.

`gUnknown_030046AC` (`sub_0805A95C`) = `gUnknown_0857680F[type]`: 2 land, 4 air, 6 sea, 8 Stealth
(none in AW2).

**AW1** (`0x0806049C`; unit class `0x030050DC`, set per unit at `0x08061A52`, 2 / 4 / 6 as above, a
Lander is 6) reads its own table `0x083B7BC0` by terrain code: 0 for city, HQ, **airport** and lab
(any unit stops), but **1 for the port** and 1 for the base, a class no unit has. So in AW1 **no
ship may end a move on its own port** (only a service move allows it), and any unit may stop on its
own airport. Observed (lot E2, Ring Islands, `aw1.md` § 2): Landers, Cruisers and Subs bought on a
port leave it the next turn. The port applied AW2's table (port 6, airport 4) to both games.

## 4. The end step `sub_0805F7B8` and the escape `sub_0805F914` [code + data]

End step (called at the end of every mode routine and in many "nothing found" branches):

1. If the unit's own tile passes `sub_08059674`: no action (end). (AW1 `0x080661F4`: an empty Lander on
   its own port fails it, § 3, so it moves to the best tile of its reach: a reef beats a plain shoal.)
2. Else reach flood and row-major scan for the tile maximising `stars × 10 + 20 − cost`
   (air units: `20 − cost`), strictly greater than the best so far (start 0), accepted by
   `sub_08059674`: wait there. (Terrain stars: `gUnknown_085D584C[code × 0x14]`.)
3. If the player's mission flag `sub_08035000(player)[0x28] & 1` is set: `sub_0805F6D4` (an armed
   unit with ammo walks to the **last** tile in row-major order, over the whole map, where
   `gUnknown_020288B4` is non-zero; this map marks attackable terrain, see `attack.md` § 2)
   [code]. The flag is bit 0 of byte `+0x28` of the **map entry** (`0x085C77A0 + index × 0x5C`), the one that makes the
   attack scan spare seams (`attack.md` § 2); only passable tiles are kept, which a standing seam is not, so it
   looks without effect (to confirm).
4. End (longjmp).

Escape `sub_0805F914`: only when the unit's tile is threatened (threat bitmap with its mask):
nearest unthreatened acceptable tile (smallest cost, later tile wins ties); else, outside a service
move, the acceptable tile with the most stars (`stars × 10`, air 0; `≥`, later tile wins).

## 5. Mode routines (`unit + 0x0B`, table `gUnknown_085768E0`) [code]

`sub_0805F4CC`: a mode above 7 becomes 1. Common start of modes 1-6: search flood from the unit
(radius § 1, flag 0) and the rings `sub_08059AEC` (as many as the unit's max range, `+0x0E` when
the CO-adjusted max range is 1). List entries are `{x, y, distance}`; `sub_08059C00` takes the
**smallest distance, later entry wins ties**, and marks it used.

| mode | routine | goal (all [code]) |
| --- | --- | --- |
| 0 | `sub_0805ECD8` | nothing (`bx lr`): the unit only acts through guard / attack, otherwise no action |
| 1 | `sub_0805ECDC` | nearest **enemy HQ** of a living enemy army within the search flood (`sub_08058F90`, armies 1→4, strictly nearer wins); ships (`+0x1A == 0x20`): `sub_080590DC`, the sea / port / shoal tile (codes 7, 11, 13) nearest the HQ within 7 tiles of plain distance (first in row-major wins); none → fallback (§ 6) |
| 2 | `sub_0805ED70` | **escort a soldier**: own Infantry / Mech in the search flood not already escorted (`gUnknown_03004730[slot] == 0`, `sub_08059F24`); ships (`+0x1A == 0x20`) `sub_0805A008` (asm, session 56): the **army's own Landers** on tiles of the search flood (rings included), row-major, not already escorted; the chosen unit's counter is incremented (cleared by the counter phase, `turn.md` § 2); none → fallback |
| 3 | `sub_0805EE40` | **properties not owned by the army's team** in the search flood (`sub_08059A0C`), nearest first, each property taking at most `n + 1` units of the class, `n = own units of class 4 (indirect, max range > 1) or 5 (direct) / min(profile[0x0C], E)` with `E = Σ over enemy armies of (army bytes +0x0C..+0x0F) + 1` (`sub_08061CF8`, at turn start); claims per property and class in `gUnknown_084995A0[i].unk03[1 or 2]`, cleared at turn start; none → fallback |
| 4 | `sub_0805EF9C` | **nearest enemy unit it hurts**: enemy units in the search flood (distance > 0), hidden subs and units invisible in fog skipped (`sub_080257C0`, `sub_08020DBC`), whose **base damage** (`sub_08043070`, the better of the two weapons, CO-adjusted) is **≥ 50** in AW2 (`0x08059D9A`) and **≥ 42** in AW1 (`0x08060A5C` multiplies it by 120, table `0x0811A89C`, and compares with 4999); the plain table by the target's type, so a dived Sub counts as a surfaced one (AW2 list `0x08059C60`); **no carried test**: a unit on board is a target too, at its boarding tile (below); move by `sub_080591E4` toward it, and if no tile was found, by `sub_08059464` with a plain-distance flood from the target; none → fallback |
| 5 | `sub_0805F074` | **own frontier properties**: own properties in the search flood that have a non-own property (not held by an own soldier) within 3 Infantry steps (`map + 0x376A`, built by `sub_08061B4C` at turn start); none → mode 3's choice (`sub_0805EF00`, without a new flood) |
| 6 | `sub_0805F0EC` | **toward the enemy mass**: over reachable tiles of the search flood, the 4 × 4-tile sector value (§ 8) `≥` the running best, and among those the tile with strictly more `stars × 10` than any earlier choice (air units 0, so they never choose: fallback); none → fallback |
| 7 | `sub_0805F2B4` | **defend the own HQ**: if the army is alive, tiles within 1-5 steps of its **own** HQ (flood from the HQ with the unit's type, ships with Bomber movement, radius 5), reachable in the search flood, with `stars × 10 ≥` the best stars so far **and** HQ distance `<` the best distance so far; none → end step |

**Mode 4, a target on ground the unit cannot enter** (23/12/2026; [code], AW1 checked in the emulator): the
search flood gives such a tile 0x79 next to its reach, then 0x7A… ring by ring. Above 0x79 the routine
skips `sub_080591E4` and goes straight to the plain-distance move (AW1 `0x08065B58`, AW2 `0x0805F024`).
Reachable targets always come first (below 0x79); the others mostly tie, and the later entry of the list, the
last unit deployed, wins. In the port since 23/12/2026 (`gba/modes.ts` `runMode`).

Every routine then moves with `sub_080591E4` and ends with `sub_0805F7B8`. When the list is empty
some routines still call `sub_080591E4` with the sentinel goal 0x270F after the fallback; the
fallback always ends the evaluation first (longjmp), so the sentinel is never used.

**The phantom (both games)** [code, AW1 checked in the emulator]. Loading is the last write of the boarding
unit's x, y (AW1 `0x08026046` / `0x0802604C`): while it rides they stay on its **boarding tile**, wherever
the transport goes. The mode 4 lists (AW1 `0x08060A5C`, AW2 `0x08059C60`) never read the flag byte
(`unit + 1`), so a carried enemy is still a target there: distance, sub test and fog test
(AW1 `0x0801E7AC`, AW2 `0x08020DBC`) all use the stored x, y. The threat bitmap differs by game
(`attack.md` § 5). The sector grid (§ 8) and the Lander zone counters (`transport.md` § 2.2) have no
carried test either, in both games. Port: `visibleEnemies(t, aboard)`, `gba/sectors.ts` and
`gba/zones.ts` `standing`, the phantom gone when the game asks for its bugs fixed
(`GameState.fixBugs`, owner's choice of 22/12/2026).

**AW1** (29/12/2026): the rings count the unit table's range without the CO's bonus and give none to an
APC (`0x08060904`); mode 1 breaks ties between HQs by player number (`0x0805FE04`), and its ships' water
search is slowed by snow and ends the decision when empty (`0x0805FF38`); mode 2 lists soldiers row by
row (last on ties) and never the acting unit (`0x08061008`, `0x080610F8`); mode 3 counts carried units
(`0x0805EFCC`); mode 4 has no second move by plain distance after `0x08060044` for a reachable target
(`0x08065ADC`); mode 5 counts, per tile, the properties that reach it, from the turn's start, allied ones
and those under an allied soldier left out (`0x08068570`); mode 6 always falls back, its grid being never
filled (§ 8); mode 7 takes reachable tiles only, no ring (`0x08065DE4`). Defeated and unused armies count
1 each in the enemy holdings (`0x0806871C`).

## 6. The fallback `sub_0805F4F8` [code + data, read in full in session 56]

1. Map without a port (`gUnknown_030046B8 & 2 == 0`) → end step.
2. Unit not carried by landers (`gUnknown_085767A0[type − 1] == 0`: only types 1-11 and 13-15) →
   end step.
3. Service state bits 3-5 := 3 ("wait for a lander"), `sub_0805FB70` (board a Lander with a free
   slot it reaches this turn: action 7), `sub_0805A6DC` (the army's Landers with at most one
   cargo) none → end step, `sub_0805A744` (zone plane `0x3C72`: per shoal and port, the fewest
   steps of such a Lander, flood stopped by enemies; 0x7F where none comes), `transport.md` § 2.3.
4. The unit's flood (radius 120, not stopped by units); among reached shoal (13) and port (11)
   tiles with a zone value ≠ 0x7F, the smallest `cost + zone value` (strictly smaller than the
   best, which starts at 0x7F; first in row-major wins).
5. Its cost beyond `sub_08058224` (min(move, fuel)) → `sub_080591E4` toward it; else reach flood
   and `sub_0805A854`: the side of that tile to wait on (left, right, up, down, the last wins: no
   unit, reachable, not shoal nor port, a property only when the army's own), wait there; none →
   end step.

So on a map without a port **a unit with no goal does nothing** (end step only moves it off a tile
it may not hold); on a map with a port it walks to the shore a Lander reaches soonest and waits
beside it, and the Landers' pick-up list (`transport.md` § 2.1) answers request 3.

## 7. Order inside a unit's evaluation

`sub_0805D438`: roll → `sub_0805A95C` → **service pre-step `sub_0805E9DC`** (`service.md`; it sets
`gUnknown_030045CC` bit 1 during the service move) → phase handler. Because the first action wins,
a unit in a repair or supply state that finds its service tile never attacks that turn.

## 8. Sector grid (`gUnknown_0202DAD8`, 10 rows × 12 columns of 4 × 4 tiles, 0x2C bytes) [code]

At turn start `sub_0806279C` clears it and `sub_08062C7C(0)` fills it (**AW2 only**: in AW1 the builder
`0x080696C4` has no caller, the grid is only cleared, so mode 6 finds nothing; fixable, `sectorGrid`):
- `sub_08062AE4`: per sector, `+0x2A` = properties in it, `+0x28` = dominance
  (`(100 × own / props) / 6 − 1`, or the same for others with bit 15) [not used by the moves read];
- `sub_080627F4(0)` (AW1 `0x080692E8`): for every enemy unit U and every unit type t = 1..24,
  `v = HP(U) × damage(t → U)` (own CO), added to the field of U's movement class (`+0x14`
  foot, `+0x18` tires, `+0x1C` treads, `+0x20` air, `+0x24` sea) of U's sector; a direct enemy
  (min range 1) adds `v` to its sector and `v / 2` to the four neighbours, an indirect one `v / 4`
  to its sector and `v` to the neighbours (rows 0-9, columns 0-11).
- **First weapon only** (lot T1, 26/12/2026): AW2 calls `sub_08043070` once, with weapon 0
  (`0x0806295C`), AW1 reads the table `0x08283ABC` and not the second one (`0x08283CFC`) that its
  mode 4 list reads too. So a machine gun adds nothing: no Infantry type, no Tank against soldiers.
  The mode 4 lists keep the better of both weapons (§ 5).
- **No carried test** (AW1 `0x08069204`, AW2 `0x08062872` skip empty slots only): a unit on board
  counts, at its boarding tile (the phantom of § 5). Port: `gba/sectors.ts`, which skips it when the
  game asks for its bugs fixed.

Mode 6 sums `+0x14 + 0x18 + 0x1C`, plus `+0x20` when the map has an airport and `+0x24` when it
has a port.

## 9. AW1 addresses [code]

Mode table `0x083B7CC4` (same 8 entries): 0 `0x08065818`, 1 `0x0806581C`, 2 `0x080658AC`,
3 `0x0806597C`, 4 `0x08065ADC`, 5 `0x08065BA8`, 6 `0x08065C20`, 7 `0x08065DE4`. Helpers matched by
their call sequences: search radius `0x0805FDA8`, rings `0x08060904`, HQ goal `0x0805FE04`, ship HQ
goal `0x0805FF38`, list pick `0x08060A00`, soldier list `0x08061008` (ships `0x080610F8`),
property list `0x08060824`, claim `0x0806094C`, class count `0x0805EFCC`, enemy list `0x08060A5C`,
frontier list `0x08060EE0`, mode 3 without flood `0x08065A3C`, move `0x08060044`, move by plain
distance `0x080602A4`, stop filter `0x0806049C`, escape `0x08066318`, end step `0x080661F4`,
fallback `0x08066018`, threat bitmap `0x08068E18`, issue `0x08064488`.

AW1 rows hold 7 mode thresholds like AW2 (the roll `0x08067B78` loops `i = 0..6`): bought **Md
Tanks roll mode 6 one time in five** in AW1 (row `[20, 30, 40, 60, 80, 236, 0]`: 80 ≤ r < 100 falls
through to `row[9] = 236`), correcting `aw1.md`.
