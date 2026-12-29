# GBA AI: transports (APC, T-Copter, Lander)

Session 53. Structure read in the code (the Lander routines read in full in session 56, § 2); the pick-up finder `sub_0805A9AC` (352 lines of
assembly), the unload routine `sub_0805DCD4` (370), the lander routines `sub_0805E2AC`,
`sub_0805A514`, `sub_0805ACA8` and the cargo-side goal routines are **read for their structure
only** (what they call and in which order); their inner scoring is to read when porting them
(stage 4 of `design.md`). Labels as in `README.md`.

## 1. APC (type 7) and T-Copter (type 20) [code]

Cargo count = `unit + 9` bits 6-7 (0 = empty).

| phase | handler | empty | loaded |
| --- | --- | --- | --- |
| 10 | `sub_0805DCA4` | APC `sub_08059760`: flood (radius 120), ring, `sub_0805A9AC(0)` finds a soldier that asked for an APC → `sub_080591E4` toward it; none: escape when `row[1] > roll`, attack check (`row[0] > roll`), end step. T-Copter `sub_08059824`: same with `sub_0805A9AC(1)`, then `sub_0805EB58` (§ 1.1) | — |
| 11 | `sub_0805DCD4` | — (both kinds) | unload (action 8) next to a capturable property reachable this turn (`sub_0804236C`, `sub_08058DEC`) |
| 12 | `sub_0805DFB8` | — | APC `sub_080598BC` / T-Copter `sub_08059978`: unload step first, then go to the nearest non-own property (`sub_08059A0C`) with a claim limit `q = own soldiers / profile[0x0B]` (APC) or `profile[0x0A]` (T-Copter) on the class-0 counter; none: APC on a port-only map waits for a lander (request 3, fallback), else end step |
| 16 | `sub_0805E3BC` | APC resupply (`service.md` § 5) | same |

### 1.1 Inner scoring, read in session 55 [code]

- **`sub_0805A9AC(kind)`** (asm `0x0805A9AC`): table `gUnknown_0816D9AC` = `[0,1,0,0, 0,1,1,1]`
  (`[kind × 4 + request]`): the APC answers request 1 only, the T-Copter requests 1-3. For each own
  Infantry / Mech (slot order) with no counter (`gUnknown_03004730[slot] == 0`), an answered request,
  and the transport's flood value at its tile `≤ best` (best starts 0x7FFF; an unreached tile reads
  -1 and passes): flood the soldier's reach (Infantry costs, `sub_08042D1C` move, flag -1), then the
  meeting tile = the row-major tile of that reach, empty, open to the transport's costs and not a
  team factory (`sub_08026FD0` and `gUnknown_085767B8 ≠ 0`), with the lowest transport flood value
  (`≤`, the later wins); found → it becomes the answer and `best` its flood value. At the end the
  counter of **the unit on the meeting tile** is incremented: the tile is empty, so it is
  `gUnknown_03004730[0]`, the army's first slot (an original quirk the port keeps).
- **`sub_0805EB58`** (T-Copter with no rider): reach flood; the nearest empty tile not owned by the
  team and open to it (`≤`, the later wins) → `sub_080591E4` toward it: a T-Copter leaves the
  airport it was built on.
- **`sub_0805DCD4`** (asm `0x0805DCD4`, APC / T-Copter with cargo): reach + ring 0x79; row-major scan
  of the tiles that pass `sub_0804236C` (a property the team does not own), with no unit, **value
  strictly above the best** (start 0: the ring first, then the costliest reach tile; the first wins
  ties) and a drop side `sub_08058DEC` (the target open to the transport's costs; sides left, right,
  up, down, reachable, empty, the **last** wins); the drop claims the property (`unk03[0]++`).
  Nothing, or a drop side in column 0 (`stand x > 0` test, `ble`) → the same scan on the frontier
  plane `+0x376A` (the first frontier tile, no claim). Action 8 with the direction from the side.
  The engine also needs the cargo to stand on the side tile (no drop from over the sea): the port
  checks it.
- **`sub_08059B4C(q, divisor, k)`**: `n = q / min(divisor, gUnknown_03004788)` (the enemy holdings,
  as mode 3), then the nearest list entry whose counter `k` is at most `n` (later wins ties),
  counted. APC and T-Copter destinations use the soldiers' counter (`k = 0`) with `q` = AI class 1.
- **`sub_0805FC1C`** (boarding): own units in slot order, not carried, in the unit's reach, whose
  carry table takes the unit: an APC or T-Copter with no cargo (count bits 6-7 and `+7` zero)
  answers whatever the request; a Lander only when the unit's request is 3 and it has a free slot.
  A transport that is not empty gets its count bits rewritten (1 or 2) and the scan goes on.
- **Phase 16 / `sub_0805DA84`**: `gUnknown_084995A8` = every type but Stealth; supply class
  `gUnknown_08576828`: Fighter, Bomber, Black Boat 5, copters 2, ships 1, land 0.
- Port: `gba/transport.ts`, `gba/ride.ts`, `gba/service.ts` (`apcRun`, Cruiser boarding of
  `sub_0805E87C`: an own Cruiser with a free slot for B- and T-Copters, AW1 and AW2 Cruisers carry
  them in the engine's rules).

### 1.2 AW1 differences (29/12/2026) [code]

- Meeting tile (`0x08061A60`): own bases and ports refused, not airports; a T-Copter never over sea or
  reef, idle too (`0x080656A8`). The mark goes to the empty slot 0, so no soldier is served (fixable,
  `servedRider`). The walk takes carried soldiers on their boarding tile and the slots of dead units that
  kept a request (fixable, `deadRiders`; `0x080242E0`).
- Drop (`0x08064960`): the claim goes to the property the transport stops on, not the one dropped onto
  (fixable, `dropClaim`); the target is the tile with the most properties in reach (`0x08068570`).
- The routines test the places reserved, not the cargo: a transport loaded by the map reads empty
  (`0x08066610`; fixable, `loadedByMap`).

## 2. Lander (type 23), phases 14-15 `sub_0805E160` [code, read in session 56]

Both phases run the same handler (`sub_0805D1F0` queues the class-6 units twice), so a Lander that
does nothing in phase 14 is evaluated again in phase 15 with a new roll.

### 2.1 Empty Lander

- `sub_0805E160` (C): flood from the Lander (radius 120, stopped by enemies) and the ring 0x79;
  pick-up list `sub_0805A514`: the army's units (slot order) with request 3 (`unit + 9` bits 3-5),
  no counter `gUnknown_03004730`, on the flood or its ring, with a shore side `sub_0805ACA8` /
  `sub_0805ACFC` (left, right, up, down, the last wins: no unit, flood value 0-0x77, not 120 nor
  the ring, shoal or port). Nearest (`sub_08059C00`, later wins ties, taken out of the list); the
  unit's counter `++`; flood back from the side (Lander costs, radius 120, stopped by enemies):
  its value at the Lander `>` `sub_08058224` (min(move, fuel)) → `sub_080591E4` toward the side,
  else wait on the side. The port also asks the side to be in the engine's reach.
- List empty → `sub_0805E2AC` (asm): the army's free factories `sub_08060DAC` of class 6 (ports,
  list order); for each, a Lander flood from the port (radius 120, not stopped), its value at the
  Lander strictly below the best (start 0x7FFF) wins. A port that cannot reach the Lander reads -1
  and wins (quirk kept). None → end step; else goal flood from that port (plane `0x2D5A`) and
  `sub_08059464` (bound = the Lander's own distance).

- **AW1 Landers never stay on a port** (lot E2, Ring Islands, War Room `aw1:113`, Sonja): the end step
  and the scan of `sub_08059464` use `sub_08059674`, whose AW1 table gives the port a class no ship has
  (`modes.md` § 3), so the empty Lander on its own port is its own free port with distance 0 (the
  deciding unit is off the unit map: `0x08064F28` lists it), finds no tile at distance ≤ 0 it may stop on
  (`0x080603D4` never runs), and the end step `0x080661F4` sends it to the best tile of its reach. Emulator
  (day = Sonja's turn): Lander A bought on the port (25,9) on day 2 → the reef (21,9) on day 3 (value
  `10 + 20 − 4`) → (24,9) beside the port on day 4; Lander B bought on (14,5) on day 3 → (15,5) → (14,6).
  It parks beside the free port it heads for and never on it, so a Lander always sits next to a port
  of its army: the "blocked port" the researcher sees. Later days also depend on units that ask for a
  Lander (request 3 of the fallback; a mode 4 Md Tank at (14,4) on day 5 pulled Lander A west to (19,8)).

### 2.2 Loaded Lander: the cargo zone `sub_0805B3F4` (C)

- The **first** cargo's mode (`+0x0B`, unclamped: map modes 8 and 9 exist) picks the routine in
  `gUnknown_08576890` [data]: 0 `0x0805AD8C` (empty: no action), 1 and 7 `sub_0805AD90`, 2
  `sub_0805AE88`, 3 and 5 `sub_0805AF90`, 4 and 6 `sub_0805B0AC`, 8 `sub_0805B1CC`, 9
  `sub_0805B2EC`. Mode 0 → default by type: Infantry, Mech, APC 8, type 9 9, others 0. The zone
  plane `+0x3C72` is cleared first.
- **Property groups** `gUnknown_02029ED8` (per army, built at turn start by `sub_0806209C`):
  three movement classes, flooded with type 1 (Infantry), 6 (Recon) and 5 (Tank); the cargo's
  class is `sub_0805B4A8` (unit `+0x1A`: 2 tires → 1, 4 treads → 2, else 0). `sub_080620FC(class,
  type)`: seeds = the property list (`sub_08062330`: entries of `gUnknown_084995A0` except kind 0x13,
  reef) by plain distance to army bytes `+0x2D/+0x2E` (the map's cursor start, `sub_08026CD0`;
  the port takes the army's HQ [inferred]); `sub_080623C4` takes the nearest seed not yet grouped
  (first on ties), floods from it (radius 120, not stopped by units) and puts every reached
  property (`gUnknown_085767D5`) not yet grouped into the group, row-major; at most 31 groups and
  123 records per class. The last group ends with 0xFF instead of 0xFE: a walk that goes past it
  (`sub_0805B5BC` finding no property not owned by the team) reads beyond the lists; the port
  stops there.
- Group walks: `sub_0805B4D8` = the first record that is an HQ the team does not own (AW1 `0x080625AC`
  reads the first 32 entries of the set only; fixable, `hqLimit`);
  `sub_0805B5BC` = per group, its first record the team does not own (groups without one are
  skipped); `sub_0805B6A0` = per group, its first record.
- Each routine floods from the chosen property with the cargo's type (mode 2: Infantry), radius
  profile `+0x0F` (127), not stopped by units, then tests counters on that flood; on success every
  shoal and port of the flood gets `+1` in the zone plane and `sub_0805B744` runs (it always ends
  the evaluation):

| mode | group walk | test (counters on the flood) |
| --- | --- | --- |
| 1, 7 | `sub_0805B4D8` (none → end step) | none |
| 2 | `sub_0805B5BC` | team armed land units < team soldiers; none → mode 3's routine, then (original) a loop on the last group that never ends: the port takes the end step |
| 3, 5 | `sub_0805B5BC` | team armed land units < property value + 5 |
| 4, 6 | `sub_0805B6A0` | enemy land units ≠ 0 and team armed < enemy land units + 5 |
| 8 | `sub_0805B5BC` | property value ≠ 0 and team soldiers < value + 2 |
| 9 | `sub_0805B6A0` | army land units in the supply state ≠ 0; none → as mode 2 |

  Counters (all slots, carried units included, each read at its **stored** x, y, without a carried
  test: a unit on board counts at its boarding tile, `modes.md` § 5; lot T1, 26/12/2026, both games,
  AW2 `0x08058254`-`0x08058732`, AW1 `0x0805F21C`-`0x0805F6D4`; the port counts it on its
  transport's tile only when the game asks for its bugs fixed): `sub_08058318` = `sub_08058254` (identical code):
  units of armies outside the enemy mask (`army + 0x2C`), type > 2, search class land, a main weapon
  (unit table `+0x0B`, the primary ammo) (AW1 differs, § 3); `sub_0805848C` the same armies' Infantry and Mechs;
  `sub_080583DC` land units of the enemy armies; `sub_080585D4` listed properties the team does not
  own, an HQ 30, others 1; `sub_080586CC` the army's land units in service state 1 (supply).
- `sub_0805B744`: reach `sub_080202A4`; `sub_0805B980` lists the reach's zone tiles row-major;
  `sub_0805B8F4` takes the first within `sub_08058224` that is empty with a side open to Infantry
  (`sub_0805BB8C`, Andy's clear-weather costs) and `sub_0805B814` unloads there: `sub_0805BA34`
  (the tile empty and open to the Lander; the last side of left, right, up, down that is empty and
  open to the first cargo), direction code 1 up 2 right 3 down 4 left; the second cargo
  (`sub_0805BC7C`): the last other side open to it, accepted by its own routine of
  `gUnknown_085768B8` (`sub_0805BF3C`: 0 and 9 never; 1, 7 an enemy HQ in its groups; 2 the mode-2
  test from the side; 3, 5 / 4, 6 the routine's test; 8 `sub_0805BEF0`: team soldiers < value + 2,
  without the `≠ 0`) → unload both (action 8), else the first only. Nothing → `sub_0805B778`:
  Lander flood (radius 120, not stopped), zone tiles nearest first (later wins ties); those within
  this turn's move are skipped; the first beyond → `sub_080591E4`; none → end step.
- Port: `gba/lander.ts`, `gba/zones.ts`. The engine also needs each cargo to stand on the Lander's
  tile (a shoal or port of the zone, always true for land units).

### 2.3 Waiting for a Lander (the fallback, `modes.md` § 6)

`sub_0805A6DC` (C): the army's Landers (type 0x17) with at most one cargo, slot order.
`sub_0805A744` (C): the zone plane filled with 0x7F, then for each such Lander a flood (radius 120,
stopped by enemies, flag -1) and, on every reached shoal and port, the lowest value.
`sub_0805A854` / `sub_0805C128` (C): the side of the chosen shore tile to wait on (left, right, up,
down; the last wins): no unit, in this turn's reach, not shoal nor port, and when a listed property
only the army's own. Port: `gba/fallback.ts`.

## 3. AW1 addresses [code]

Phase 10 `0x08064930` (APC `0x08060578`, T-Copter `0x0806063C`), phase 11 `0x08064960`, phase 12
`0x08064C08` (APC `0x080606D4`, T-Copter `0x08060790`), lander `0x08064DA4` (pick-up list
`0x08061600`, list pick `0x08060A00`, shore side `0x08061D70`, move limit `0x0805F1F8`, empty-list
routine `0x08064EE0` with factory list `0x0806762C` and `0x080602A4`), APC phase `0x08064FE4`.
Session 56, matched by call sequence: cargo zone `0x080624D4` (default modes 8 / 9 for types 1, 2,
7 / 9 as in AW2), routine table `0x083B7C74` (0 `0x08061E54`, 1 / 7 `0x08061E58`, 2 `0x08061F54`,
3 / 5 `0x08062060`, 4 / 6 `0x08062180`, 8 `0x080622A4`, 9 `0x080623C8`), group walks `0x080625AC`
(HQ), `0x08062690`, `0x08062774`, class `0x0806257C`, counters `0x0805F2E0`, `0x0805F21C`,
`0x0805F450`, `0x0805F3A4`, `0x0805F588`, `0x0805F670`, delivery `0x0806281C` (`0x08062850`
heading, `0x080628DC` unload, `0x080629BC`, `0x08062A40`, `0x08062AFC`, `0x08062C40`, `0x08062D1C`),
property groups `0x08068A5C` (clear `0x08068A80`, builder `0x08068ABC` called with types 1, 6, 5),
lists at `0x0202383C`; fallback helpers `0x080617B8`, `0x08061830`, `0x0806193C`.
AW1's two armed-unit counters differ from AW2's (`aw1.md` § 2): `0x0805F2E0` (modes 2, 3, 5) counts
every type with a main weapon, Mechs included; `0x0805F21C` (modes 4, 6) only the Mechs.
