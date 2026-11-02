# GBA AI: movement, modes, careful roll, guard, service

AW2 addresses; AW1 counterparts in `aw1.md`. "Row" = the acting unit type's 12-byte row of the
loaded profile (`build.md` § 1): `row[0]` fire / risk, `row[1]` **careful chance**, `row[2]` fuel %,
`row[3]` repair HP, `row[4..10]` mode thresholds (AW1: `row[4..8]`), `row[11]` purchase weight.

## 1. Direct and indirect units: mode routines [code + data]

After guard and attack, a direct unit (and an indirect unit in its move phase) runs
`sub_0805F4CC`: `mode = unit+0x0B` (values above 7 become 1), then `gUnknown_085768E0[mode]()`:

| mode | AW2 routine | AW1 routine | goal (what is read) |
| --- | --- | --- | --- |
| 0 | `sub_0805ECD8` = `bx lr` | `0x08065818` = `bx lr` | **none: the unit never moves unless it can attack this turn** [code] |
| 1 | `sub_0805ECDC` | `0x0806581C` | nearest enemy **HQ** inside the search radius (`sub_08058F90` → `sub_08059050`, HQ position `unk2d/unk2e` of each enemy army), else fallback `sub_0805F4F8` [code] |
| 2 | `sub_0805ED70` | `0x080658AC` | best entry of a list built by `sub_08059F24` (own-army units, spread with the per-target counters `gUnknown_03004730`): escort / regroup [inferred] |
| 3 | `sub_0805EE40` | `0x0806597C` | properties not owned (`sub_08059A0C`), weighted by `sub_08059B4C` with the count of own indirect (4) or direct (5) units and profile `+0x0C` [code for the list, weighting inferred] |
| 4 | `sub_0805EF9C` | `0x08065ADC` | an enemy unit it can damage (`sub_08059C60`, `sub_08043070`), then close in to firing distance (`sub_08059464`) [inferred] |
| 5 | `sub_0805F074` | `0x08065BA8` | own properties (`sub_08059E3C`, owner bits `gUnknown_03004084`), else mode 3's choice [inferred] |
| 6 | `sub_0805F0EC` | `0x08065C20` | not read (uses `gUnknown_0202DAD8`) |
| 7 | `sub_0805F2B4` | `0x08065DE4` | enemy HQ of a living army (`sub_080266DC`) [inferred] |

Every goal is reached through `sub_080591E4` (§ 2). Fallback `sub_0805F4F8` (no goal) uses a
table by facility mix (`gUnknown_085767A0[gUnknown_030046B8]`) and helpers `sub_0805A6DC`,
`sub_0805A744`, `sub_0805A854` [not read].

**Where modes come from.** AW2: byte 9 of each map unit line (`sub_080196F4` copies it to
`+0x0B`); campaign counts 856 × 0, 100 × 1, 32 × 2, 122 × 3, 496 × 4, 119 × 5, 30 × 6
(session 44 step 2). AW1: byte 9 is 0 in every list and **no AW1 code rolls a mode for a placed
unit** (the only caller of the roll `0x08067B78` is the purchase at `0x08067AD8`): every placed
AW1 unit is mode 0. Bought and factory units roll a mode (`build.md` § 4).

So in both games a **placed direct or indirect unit with mode 0 stays where it is until an enemy
comes within its move-and-fire reach**, then attacks. [web] "specific units won't move until in
range; luring with an infantry works"; "Fighters don't move until an enemy unit is in range to
attack" (Advance Campaign, Kanbei's Error?). Foot soldiers, transports and landers do not use
this table (§ 4, § 5), so infantry still walk to properties.

The other tables indexed by the same byte, `gUnknown_08576890` / `gUnknown_085768B8` (10 entries,
`sub_0805B3F4` / `sub_0805BF3C`), serve the cargo side of landers (`sub_0805E160`) and transport
pick-ups; type defaults there: Infantry, Mech, APC → 8 (`sub_0805B1CC`: zones near shoals and ports
where landers can unload), type 9 → 9. Their 1-6 meanings are the ones noted in
`docs/research/README.md` (« Réglages d'IA des cartes »).

## 2. Moving toward a goal: `sub_080591E4` [code]

1. Flood the distance to the goal from the goal tile (`gUnknown_030013EC(goal, type, 0x78)` into
   `map + 0x2D5A`).
2. **Careful roll**: if `row[1] ≥ unit.roll` (the roll drawn when the unit was queued), build the
   threat bitmap and exclude every tile an enemy can reach (`mask = unk1d` of the type);
   otherwise **ignore danger completely**.
3. Bound: when `row[1] == 100` any tile may be chosen (the unit can step back to safety);
   otherwise only tiles **no farther from the goal than the current tile**.
4. Among tiles reachable this turn (`gUnknown_03003340 ≥ 0`), within the bound, unthreatened if
   careful, where it can stop (`sub_08059674`), and (land units) not a port: the smallest
   distance to the goal; **later tile in row-major order wins ties** (`≤`). Issue a wait there
   (`sub_0805D648(x, y, 2)`), then `sub_0805F914` / `sub_0805F7B8` (post-move adjustments, not read).

Typical rows (`build.md` § 3): Tank, Infantry `row[1] = 10` (careful one turn in ten), APC 50,
Artillery / Rockets / Missiles / Battleship **100** (always careful, may retreat); many AW1 early
campaign profiles have **0 everywhere** (never careful, `aw1.md` § 3).

Search radius (`sub_08058F30`): 120 (whole map), except land units on a map with ports
(`gUnknown_030046B8 & 2`): move × profile `+0x0E`, at most 120 (Dual Strike's `unk_0c_4` descends
from it).

## 3. Guard and service [code]

- **Guard** `sub_0805E5AC` (first step of directs, indirects, air): a unit standing on a property
  of its own army stays there (wait) when an **enemy infantry** (type 1) is within 1-3 tiles.
- **Service state** (`sub_08061E98` at turn start, `unit+9` bits 0-2): 2 = repair when HP
  `< row[3]` (20 in nearly every profile, i.e. 1 display HP), back to 0 above 91 HP;
  1 = supply when fuel `< row[2]` % or no ammo, back to 0 near full fuel (`sub_08061DCC`,
  `sub_08061E54`, `sub_08061E80`). How state 2 moves the unit is in `sub_0805F7B8` / `sub_0805FB70`
  [not read]. Compare Dual Strike: repair as soon as HP ≤ 90 when nothing better.
- **Joins** `sub_0805E440` (foot, phase 9): onto an own unit of the same type when the sum fits.
- **APC** phase 16 `sub_0805E3BC`: drive to the unit chosen by `sub_0805A5E0` (resupply).

## 4. Foot soldiers [code, details partly inferred]

- Phase 1 `sub_0805D888`: capture; the target property is picked by **one of three pickers drawn
  at random** (`sub_0805C290`: `rand % 3` → `sub_0805C2DC`, `sub_0805C514`, `sub_0805C720`).
- Phase 9 `sub_0805DFF4`: join (`sub_0805E440`), capture again (`sub_0805D888`), attack with
  probability `row[0]` (90-100), then pick a property goal from a list sized by the soldier count
  and profile header (`sub_08058058`, `sub_08058144`), ask for a T-Copter (with an airport) or an
  APC when walking is much longer than riding (`sub_0805BFDC`: walk > 2 × move, and
  `4 × walk / move > 3 × ride / transport move`), and walk there (`sub_080591E4`); with nothing
  left, fall back to `sub_0805F4F8`.

## 5. Transports [code, partly]

APC (7) and T-Copter (20, 0x14): phase 10 empty → toward a soldier (`sub_08059760`,
`sub_08059824`), phase 12 loaded → `sub_080598BC`, `sub_08059978`. Lander (23): `sub_0805E160`
(empty: to a pick-up point from `sub_0805A514`, loaded: cargo mode routine `sub_0805B3F4`).
