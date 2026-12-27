# GBA AI: choosing an attack

AW2 addresses; AW1 runs the same code (`aw1.md`: scan `0x0805F7AC`, best `0x0805F744`, score
`0x0805F914`, stand tile `0x0805FAD4`) except the score's weights and its transport test
(`aw1.md` § 2, read 16/12/2026). Session 52 read the score; session 53 read the scan, the
forecast and the tie-breaks, and **corrected two readings** (the direct / indirect multiplier was
swapped, and the capture case does not require one of our properties).

## 1. Entry: `sub_0805E718` [code]

```
sub_08062474();                       // threat bitmap of the acting unit (§ 5)
if (sub_080587FC(sub_08058744())) {   // reach / range, then scan targets
    p = sub_0805878C();               // best candidate
    if (p) sub_0805D648(p.x, p.y, 4, unit id) or (…, 5, structure x, y);   // ends the evaluation
}
```

`sub_08058744`: when the CO-adjusted max range (`sub_08042D50`) is 1 (direct unit): reach flood
(`sub_080202A4`) plus one ring 0x79 (tiles it can hit after moving); otherwise (indirect): fire
range from where it stands (`sub_08020354`). The first action wins (`modes.md` § 0): a unit that
finds a target attacks and does nothing else.

## 2. Candidate scan `sub_080587FC` [code]

Row-major (y, then x) over the tiles of that map (≥ 0, ring included):
- **attackable terrain**: when the player's mission flag `sub_08035000(player)[0x28] & 1` is 0
  and `gUnknown_020288B4[tile] ≠ 0` (structure / seam hit points), forecast against terrain
  (`sub_080251BC(army, 0)`); non-zero damage → candidate `{x << 8 | y, score 1}` (direct units
  need a stand tile `sub_08058C54`). AW1 has no such branch.
- **unit**: an enemy-team unit on the tile (`sub_08026F9C`), a dived sub only when adjacent to one
  of ours (`sub_080257C0`), **visible to the army in fog** (`sub_08020DBC`: lit tile; woods and
  reefs only when adjacent to an own unit, or for air units, or with a CO that sees hidden units);
  direct units need a stand tile (`sub_08058BB4`, § 4), indirect ones fire from their tile;
  forecast `sub_080251BC(attacker, target, stand)`; when the attacker's damage field
  (`gUnknown_030013D0 + 0x18`) is non-zero → candidate `{target id, score}` with the score of § 3,
  a refused score (−1) stored as 0.

`sub_0805878C`: the candidate with the **highest score, strictly greater** (first in row-major
order of the target tile wins ties); score 0 never wins. So a structure (score 1) is attacked only
when no unit scores above 1.

**Forecast**: `sub_08024F20` → `sub_08024C58(side, …, 1)` for the attacker, then the defender:
the third argument forces **luck** (`rand % goodLuck`, minus `rand % badLuck` for bad-luck COs),
so each estimate is a random luck roll and consumes draws (`random.md`). The counter is computed
from the defender's HP after the hit (`sub_08024E60`, defender first when the defender's CO has
flag 4); `sub_08024ED8` keeps the last survivor.

Seams are candidates only when bit 0 of byte `+0x28` of the map entry is clear (`0x08058850`; entries
`0x085C77A0 + index × 0x5C`). It is set for the campaign and seven War Room maps, among them The Trident; the list
is in `docs/FEEDBACK-2026-12.md`, K5.

## 3. Score `sub_08058A2C` [code]

`lost` = HP% the attacker loses (`D0 + 0x12`), **+50 if it would be destroyed** (`D0 + 0x08 == 0`);
`dealt` = HP% the target loses (`B0 + 0x12`), **at least 50 if it is destroyed**.

**`dealt` is the raw forecast, not capped to the HP left** (confirmed in the emulator, E3, 19/12/2026).
AW1 Lands End state with the HP bytes of the unit table edited in a scratch copy (army 1 at 10, army 2
at 100, so that kills are certain), `inputs/end-turn-10.in`: the score routine reads field `+0x12` of the
target struct at `0x0805FA60` (`ldrsh`). At frame 1062 a B Copter (100) weighs an Infantry at 10 HP:
`+0x12 = 67`, `+8 = 0` (destroyed), `m >> 4 = 62`, and the `strh` at `0x0805F8C6` stores 4154 = 67 × 62,
not the 3100 = 50 × 62 that a cap to the 10 HP left (then the floor of 50) would give; at frame 1283 a
Md Tank (100) weighs a Tank at 10 HP: `+0x12 = 80`, score 5440 = 80 × 68. A kill whose raw damage is
under 50 (frame 1163, a Tank on a Tank, `+0x12 = 49`) is floored: `dealt` used 50, score 3400.

1. **Risk cut-off**: `lost ≥ row[0]` → −1.
2. Multiplier `m`:
   - target of type ≤ 2 (Infantry, Mech) on a property tile (`map + 0x193A ≠ −1`) **not owned by
     the target's own team** (it can capture there — neutral, ours or a third army's):
     `m = k × ((capture points done + display HP) / 5 + 1) × 100`, k = 32 for an HQ, 8 for a base,
     airport or port, 1 otherwise (`+5` bits 3-7 = capture points, display HP = `(HP − 1)/10 + 1`);
   - otherwise **100 against a direct target (max range 1), 150 against any other** (indirect
     units, and unarmed APC / T-Copter / Lander whose max range is 0);
   - AI class 2 targets (APC, T-Copter): ×2 when a second cargo slot is used (`+8 ≠ 0`; both carry
     one unit, so this never happens in AW1/AW2), ÷8 (`>> 3`) when empty (`+7 == 0`), unchanged
     when loaded.
3. `score = dealt × (m >> 4) − 6 × lost`, refused if negative. **AW1** (`0x0805F914`): `m = 10 × (class + 9) × 10`
   (direct target) or `× 15`, the loss weighed by the attacker's class (31 to 44, not 6), and the
   transport test reversed (every APC and T-Copter ×2): `aw1.md` § 2.

In AW2, `m >> 4` is 6 against a direct target: **the AI attacks a direct unit only when it deals at
least as much HP% as it loses** (with the +50 corrections); 9 against an indirect or unarmed one
(it accepts losing up to 1.5 × what it deals); 1 against an empty APC or T-Copter (practically only
kills), 9 against a loaded one; 200 × factor against a soldier capturing an HQ. No unit price.

## 4. Attack tile `sub_08058CE8` (left, right, up, down of the target) [code]

A neighbour is a candidate when on the map, empty or the attacker's own tile, and reachable this
turn (reach ≤ 0x78, ring excluded). Value = **terrain stars × 10** (not for air units) **+ 100
when no enemy can reach it**; `≥` the best → taken, so **ties go to the later side** (down wins).
`sub_08058C54` is the same around a structure tile.

## 5. Threat bitmap `sub_08062474` / `sub_08062560` [code]

For every enemy army, every enemy unit whose **type threatens** the acting unit's type
(`gUnknown_085D5ABC[type].unk1c & unk1d of the acting type`) and is visible (`sub_08020DBC` in fog):
flood its movement (max range exactly 1) or its range (any other) and OR its mask `unk1c` into
`map + 0x3262`. **Presence only, no damage values.** Used by the attack tile (§ 4), careful moves
(`modes.md` § 2) and the escape (`modes.md` § 4), each testing the plane against `unk1d` of the acting
type.

**The type masks** (lot T1, 26/12/2026; both ROMs' tables, AW1 `+0x16` / `+0x17`, test at
`0x08068F64`, AW2 `0x080625B8`; the same values in both games) [data]. They are not the damage table.
`+0x17` says what a unit is: 1 air (planes, copters), 2 ship (battleship, cruiser, lander), 4 land,
8 submarine. `+0x16` says what it threatens:

| threatens | types |
| --- | --- |
| nothing | Infantry, T-Copter, Lander |
| land | Mech, Recon, Tank, Md Tank, Neotank, **APC** (no weapon) |
| land, ship | Artillery, Rockets, Bomber, B-Copter |
| land, air | Anti-Air |
| land, ship, air | **Battleship** (no weapon against air) |
| air | Missiles, Fighter |
| submarine | Cruiser (not the air units it fires on) |
| ship, submarine | Sub |

So an Infantry is never a threat, machine guns do not count (a Tank does not threaten a copter), and
only Cruisers and Subs threaten a Sub. The direct / indirect test is `max range == 1` in the flood
(AW1 `0x08068FC4`, AW2 `0x08062622`) and in the filter below, so the **APC** (range 0) takes the
indirect branch with radius 0: the flood's origin, written 0 whatever the radius (`0x0801CD6A`), is
the only tile it threatens, and its filter limit adds nothing. It shows in AW1's original variant, for
an APC on board a Lander (the phantom below): its boarding tile stays threatened. Port: `THREATENS`
(`gba/threat.ts`); before 26/12/2026 the port took "the damage table gives more than 0".

Distance filter before the flood (23/12/2026) [code, AW1 checked in the emulator]: an enemy counts only when its
Manhattan distance to the acting unit is at most the acting unit's limit plus the enemy's max range
(indirect) or the enemy's limit + 1 (direct), a limit being min(move, fuel): AW1 `0x080690C8` with
`0x0805F1F8` (base move, no CO bonus), AW2 `0x08062730` with `0x08058224` (CO-adjusted). The filter is in the
port since 23/12/2026 (`gba/threat.ts` `withinReach`).

The flood itself (23/12/2026) [code], in the port too (`figures`, `hitTiles`):
- it never reads the enemy's **fuel** (only the filter does);
- AW1 takes the base move and max range (`0x08068FCC`, `0x08069000`); AW2 those of the **acting** army's CO, even for
  an enemy (`0x08042D1C` and `0x08042D50` get the acting army `0x030033EC`, not the unit's);
- an indirect enemy's fire is a plain flood of its max range from its tile (move type `0x10`): the whole disc,
  **min range ignored**, so the tiles next to an Artillery are threatened too (AW1 emulator: a Battleship's plane
  holds 0 to 6 around it at `0x08069010`).

Carried enemies (`modes.md` § 5, "The phantom") [code, AW1 checked in the emulator]:
- AW2 skips them: `0x080625C4`-`0x080625D2` tests bit `0x08` of the flag byte, set by loading
  (`0x080428C0`);
- AW1 (`0x08068F08`, called by `0x08068E18`) only skips a flag byte **equal to 8** (`0x08068F6E`). Loading
  sets `0x08` (`0x080263A8`), `0x01` and `0x02`, and the end-of-turn reset (`0x08024518`, which clears bit
  `0x01`) passes over units with `0x08`: a unit loaded in play reads `0x0B` for as long as it rides, so it
  threatens from its boarding tile (flood, ring and fog test `0x0801E7AC` all from the stored x, y).

## 6. Differences with Dual Strike that matter for play

| | GBA (AW1, AW2) | Dual Strike (our Normal today) |
| --- | --- | --- |
| attack decision | first thing each unit tries; any target scoring > 0 | many refusal flags (chip, cost value, heavy hit, tank value), safe-tile bonus |
| value | AW2: HP% dealt × 6 (direct target) or × 9 (indirect / unarmed) − 6 × HP% lost; AW1: × 62 to 121 by the target's class − 31 to 44 × HP% lost by the attacker's; capture and transport factors | `HP × price/10`, ×2 direct, ×3 indirect, ÷4 unarmed, etc. |
| estimate | forecast with a random luck roll | expected damage |
| risk | refuse when `lost (+50 if killed) ≥ row[0]` (90-100) | danger limits per type and CO, rolled per turn |
| attack tile | stars × 10 + 100 if unthreatened; later side wins | least danger, repair, stars, cost; coin flip |
| fog | every tile but woods and reefs is seen (`turn.md` § 6) | team vision (our port) |
