# GBA AI: repair, supply, joins, guard, APC resupply

Session 53. AW2 addresses; AW1 at the end. Labels as in `README.md`.

## 1. Service state (`unit + 9`, bits 0-2), set at turn start `sub_08061E98` [code]

For every unit of the army, with `row` = its type's profile row:

| state | meaning | enter (from 0, `sub_08061DCC`) | leave (`sub_08061E54` / `sub_08061E80`) |
| --- | --- | --- | --- |
| 2 | repair | HP (0-100) `< row[3]` (20 in nearly every profile) — checked first | HP `> 91` |
| 1 | supply | the type has ammo (`+0x0B ≠ 0`) and ammo is 0, or `fuel × 100 / maxFuel < row[2]` | fuel `> maxFuel − 5` (ammo is not re-checked) |

States above 2 are reset to 0 first, then **one step per turn start**, by the current state
(AW1 `0x080688B0` calls one of three handlers from `0x0811A8BC`: from 0 the entry tests, from 1
only the supply exit, from 2 only the repair exit), so a unit leaving repair with no ammo enters
supply only at the next turn start. The state lives **across turns** in the unit record. **Ported
16/12/2026** (owner's request: the approximation of `design.md` § 4 kept a hurt artillery on its
own city from firing): the engine keeps `Unit.aiService` and steps it at the end of a computer
army's turn start on AW1 / AW2 rules (`stepGbaServiceStates`, after repairs and deployments, as
the AI's turn begins); the profile's rows give the thresholds, the default profile's (20 / 20)
without one. A join issued by the pre-step clears the joining unit's state first
(`0x08065670`); the engine keeps the target's record [inferred: which record the game's join
keeps was not read], so the merged unit keeps the target's state. Other bits of
byte 9: 3-5 = transport request (1 APC, 2 T-Copter, 3 lander), 6-7 = cargo count of a transport
(`foot.md`, `transport.md`).

## 2. Service pre-step `sub_0805E9DC`, before every phase handler [code]

Runs when the unit is not capturing (`unit + 5` bits 3-7 = 0) and its state is 1 or 2; sets
`gUnknown_030045CC` bit 1 (service move: own bases / airports / ports allowed as stops, escape
allowed, `modes.md` § 3-4), then:

1. **Join when weak** `sub_0805EA54`: if HP ≤ 50, the reachable own unit of the same type with
   HP sum ≤ 100, same cargo situation, not flagged `+1 & 8`, with the **highest HP** (strictly,
   first slot wins ties) → join (action 10) and state 0.
2. State 2 → **repair** `sub_0805E778`: list `sub_0805A0EC` = own properties whose factory class
   (`gUnknown_085767F2`: city and base 2, airport 4, port 6) is the unit's class, empty (or the unit's
   own tile), with distance from a whole-map flood blocked by enemies (radius 120, flag 1)
   [structure read; an extra test on a mode-5 occupant not traced]; nearest (later entry wins
   ties): within this turn's move → wait there; else `sub_080591E4` toward it. (The routine sets
   `row[1]` to 100 while building the list and restores it before moving.)
   State 1 → **supply** `sub_0805E87C`: list `sub_0805A268` = own units that can resupply
   (`sub_08042084`) reachable this turn, plus, for B-/T-Copters, own Cruisers with a free slot;
   nearest: a Cruiser within move → load onto it (action 7); else move toward it; nothing → list
   `sub_0805A388` from a whole-map blocked flood [not read: own supply properties expected].
3. Nothing found → the normal phase handler runs.

Compare Dual Strike (our current Normal): repair as soon as HP ≤ 90 when nothing better.

## 3. Guard `sub_0805E5AC` (first step of foot, indirect, direct and air handlers) [code]

AW1 (`0x0806515C`) reads its own class table `0x083B7BC0` by terrain code: 0 for city, HQ,
**airport** (10) and lab, 1 for port and base, so an AW1 unit also guards its own airport.

A unit on an **own** property whose factory class `gUnknown_085767B8` is 0 (city, HQ, lab) waits
in place when an **enemy Infantry (type 1 only, not Mech)** is within 3 Infantry movement steps
(flood type 1, radius 3, flag 0). Waiting in place is "no action" (`modes.md` § 0): the unit does
not attack either, and is picked up again by later phases, where the guard repeats.

Read again on 19/12/2026 (lot E4, both ROMs: the code is the same, AW2 `0x0805E5AC`, AW1 `0x0806515C`):

- **The flood runs from the city**, `(x, y, 1, 3, 0)` with the CO and weather of the acting army, so
  a tile costs what *entering* it costs an Infantry (mountain 2, river 2 in clear weather) and the
  city's own tile costs nothing. A line city, mountain, mountain with the Infantry on the far
  mountain is 2 + 2 = 4 > 3: **no guard**, although the Infantry's own walk onto the city
  (1 + 2 = 3) would fit. One tile closer (2) guards; city, river, river is the same (the Infantry
  costs 2 per river); city, river, plain is 3 and guards.
- **Flag 0: units block nothing**, own or enemy; the flood passes through them.
- **The scan reads the unit map** (`map + 0x12`) tile by tile: a reached tile whose unit id is not the
  same team as the acting unit (`sub_08026F9C`, AW1 `0x08025420`, a team-byte compare of the two
  armies) and whose type byte is 1. **No visibility routine is called** (not `sub_08020DBC`): an
  enemy Infantry in the fog counts. The port filtered by what the army sees until this day, so a
  unit on a city next to a hidden Infantry now stays (`turn.md` § 6 lists the guard with the other
  readers that see through fog). A carried Infantry is not on the unit map and does not count.

## 4. Foot joins `sub_0805E440` (phase 9) [code]

Row-major over reachable tiles: the first own unit of the same type standing on a property **not
owned by the army** (`sub_0804236C`: city, HQ, airport, port, base, lab — i.e. a soldier that can
capture there), not at 10 display HP, with display HP sum ≤ 10 → join (action 10). That HP test is
AW2's: AW1 (`0x08065068`) adds the raw HP, up to 120, and has no 10 HP test (`aw1.md` § 2, "Foot
join" and "Join"; the port and the engine's `canJoin` follow each game).

## 5. Supply by APCs [code]

- Phase 2 handler `sub_0805DA84` (AW2's queue of AI class 3 is empty; the same routine is the first
  step of phase 16): reach + ring; `sub_0805A5E0` picks the own unit in supply state 1
  (types listed in `gUnknown_084995A8`, not flagged `+1 & 8`, not itself, in the flood) with the
  smallest `fuel + (5 − k) × 16`, `k = gUnknown_08576828[type]` (air 5, copters 2, ships 1,
  land 0: planes first); attack-tile choice `sub_08058BB4` next to it; action 6 (resupply) and the
  target's state := 0.
- Phase 16 `sub_0805E3BC` (APC): the above, else whole-map blocked flood and drive toward the same
  pick with `sub_080591E4`; nothing → end step.

## 6. AW1 addresses [code]

Turn-start states `0x080688B0`; pre-step `0x08065540` (functions `0x0811A8B4`: supply
`0x080653E8`, repair `0x080652E8`), join when weak `0x080655B8`, guard `0x0806515C`, foot join
`0x08065068`, phase-2 supply `0x080647D0` (picker `0x080616C4`, attack tile `0x0805FAD4`), APC phase
`0x08064FE4`.

AW1 differences found on 29/12/2026: supply (`0x080653E8`) takes the nearest own APC (copters: own
Cruiser) in reach (`0x08061358`, the acting APC included, carried ones as phantoms), else the nearest
source of the whole map (`0x0806145C`: APCs or empty Cruisers, and free own properties, HQ included for
land units). Repair (`0x080652E8`) compares the way with the unit's own movement; a join or a boarding
clears the need. The foot join on a property leaves an ally's out (`0x08065068`). Phantoms are also met by
the APC's supply (`0x080616C4`) and the weak unit's join (`0x080655B8`).
