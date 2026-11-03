# GBA AI: transports (APC, T-Copter, Lander)

Session 53. Structure read in the code; the pick-up finder `sub_0805A9AC` (352 lines of
assembly), the unload routine `sub_0805DCD4` (370), the lander routines `sub_0805E2AC`,
`sub_0805A514`, `sub_0805ACA8` and the cargo-side goal routines are **read for their structure
only** (what they call and in which order); their inner scoring is to read when porting them
(stage 4 of `design.md`). Labels as in `README.md`.

## 1. APC (type 7) and T-Copter (type 20) [code]

Cargo count = `unit + 9` bits 6-7 (0 = empty).

| phase | handler | empty | loaded |
| --- | --- | --- | --- |
| 10 | `sub_0805DCA4` | APC `sub_08059760`: flood (radius 120), ring, `sub_0805A9AC(0)` finds a soldier that asked for an APC → `sub_080591E4` toward it; none: escape when `row[1] > roll`, attack check (`row[0] > roll`), end step. T-Copter `sub_08059824`: same with `sub_0805A9AC(1)`, then `sub_0805EB58` [not read] | — |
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

## 2. Lander (type 23), phases 14-15 `sub_0805E160` [code, structure]

- Empty: whole-map blocked flood + ring; pick-up list `sub_0805A514` (units waiting for a lander,
  request 3); nearest (later wins ties); per-target counter `gUnknown_03004730` incremented;
  `sub_0805ACA8` finds the shore tile; within move → wait there, else `sub_080591E4`; list empty →
  `sub_0805E2AC` [not read].
- Read in session 55 (C): the pick-up list `sub_0805A514` takes own units with request 3, no
  counter, on the lander's flood (the ring included) and a shore side (`sub_0805ACFC`: left, right,
  up, down, the last wins; empty, in the flood but not at 120 or the ring, shoal or port); the
  lander waits on that side when it can reach it this turn (`flood from the side ≤ sub_08058224`),
  else moves toward it. **Not ported yet** (the Dual Strike routines still move landers): the
  empty-list routine `sub_0805E2AC`, the cargo routines below (zone votes on the plane `+0x3C72`:
  `sub_0805B4A8`, `sub_0805B4D8`, `sub_0805B5BC`, `sub_0805B6A0`, `sub_0805B744`), and the fallback's
  lander wait (`modes.md` § 6: `sub_0805A6DC`, `sub_0805A744`, `sub_0805A854`).
- Loaded: `sub_0805B3F4`: the **cargo's** mode picks the routine in `gUnknown_08576890`
  (0 none, 1 and 7 `sub_0805AD90` enemy HQ side, 2 `sub_0805AE88`, 3 and 5 `sub_0805AF90`,
  4 and 6 `sub_0805B0AC`, 8 `sub_0805B1CC` shoal / port zones, 9 `sub_0805B2EC`); a cargo with mode
  0 uses a default by type: Infantry, Mech, APC → 8, type 9 → 9, others 0. These routines flood
  with `profile[0x0F]` as radius (127). The table `gUnknown_085768B8` (same layout,
  `sub_0805BF3C`) serves the pick-up side.

## 3. AW1 addresses [code]

Phase 10 `0x08064930` (APC `0x08060578`, T-Copter `0x0806063C`), phase 11 `0x08064960`, phase 12
`0x08064C08` (APC `0x080606D4`, T-Copter `0x08060790`), lander `0x08064DA4` (pick-up list
`0x08061600`, empty-list routine `0x08064EE0`), APC phase `0x08064FE4`.
