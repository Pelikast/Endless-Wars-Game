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

## 2. Lander (type 23), phases 14-15 `sub_0805E160` [code, structure]

- Empty: whole-map blocked flood + ring; pick-up list `sub_0805A514` (units waiting for a lander,
  request 3); nearest (later wins ties); per-target counter `gUnknown_03004730` incremented;
  `sub_0805ACA8` finds the shore tile; within move → wait there, else `sub_080591E4`; list empty →
  `sub_0805E2AC` [not read].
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
