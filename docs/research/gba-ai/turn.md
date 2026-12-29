# GBA AI: turn flow, phases, unit order, rolls, CO powers

AW2 addresses (aw2bhr); AW1 counterparts in `aw1.md`. Unit records: `gUnknown_08499594`, 12 bytes,
64 slots per army (`gUnknown_03003F2C` = first slot of the acting army, slot 0 unused).
Bytes used by the AI: `+00` type (Dual Strike numbering, `packages/rom/src/gba.ts` `UNITS`),
`+01` flags (bit 0 = has acted), `+02/+03` x/y, `+04` HP 0-100 (7 bits), `+09` low bits =
service state (repair / supply), `+0A` **this turn's roll** (`rand % 100`), `+0B` **AI mode** (0-7).
Unit type table `gUnknown_085D5ABC` (0x5C bytes per type): `+1B` AI class (1 foot, 2 APC/T-Copter,
4 indirect incl. Battleship, 5 direct incl. air and Cruiser/Sub, 6 Lander; 3 unused in AW2).

## 1. State machine [code]

`sub_080345C8` (game loop) runs `sub_0806171C` while the game state is 14 (computer turn).
`sub_0806171C` switches on `gUnknown_03004780`:

| state | function | role |
| --- | --- | --- |
| 0 | `sub_08061868` | turn start: per-mission factory table (`gUnknown_08615194[map-0x8A].unk24/28`, normal/hard), clear claims (`sub_08061CDC`), count enemy-held things (`sub_08061CF8`), facility mix `gUnknown_030046B8` (`sub_08061F34`: bits for base / airport / port on the map, and `gUnknown_030045C0` for the ones the army does not own), **load the profile** (`sub_08061788`, see `build.md`), `sub_08062028`, `sub_0806279C`, `sub_08062C7C(0)`, per-unit service states (`sub_08061E98`), then the Black Hole factory (`sub_080607E8`) |
| 1 | `sub_08061B00` | run the next phase: `gUnknown_085766E8[i++]` without fog, `gUnknown_08576738[i++]` with fog (`gUnknown_03003FC0.unk0d`) |
| 2 | `sub_0805D438` | the queue of the current phase: one unit per call |
| 3 | `sub_0805FD64` | play the recorded action (animation, battle); restores the RNG state saved in the action (`sub_0805FE0C`) |
| 5 | `sub_080606D0` | purchases (`build.md`) |
| 4 | `sub_08061AC4` | end of turn (`sub_08042B9C`) |

## 2. Phase tables [code + data]

Each phase function fills the queue `gUnknown_030045F0` with the army's units of one AI class
that have not acted, in slot order, sorts it (`sub_0805D344`: stable bubble sort by
CO-adjusted movement `sub_08042D1C`, **most movement first**, slot order among equals; the
direction flag `gUnknown_0300477C` is only ever set to 0, session 53) and sets the
handler `gUnknown_03004778`. Slot `0x40` in a queue means "a step with no unit".

AW1 (29/12/2026): the sort (`0x0806417C`) reads the type's own movement, without the CO's bonus; the
soldiers' phase 9 (`0x08063D1C`), the Landers' and the APC supply phases are not sorted. A phase queues
its units once (`0x08068524`), and the fog table follows the fog flag alone, not the rain.

Without fog (`gUnknown_085766E8`, 20 entries):

| # | phase | units | handler | what the handler does |
| --- | --- | --- | --- | --- |
| 0 | `sub_0805CE20` | — | `sub_0805DB70` | CO power check |
| 1 | `sub_0805CA60` | foot (class 1) | `sub_0805D888` | captures (three property pickers drawn by `rand % 3`, `sub_0805C290`) |
| 2 | `sub_0805CB1C` | class 3 | `sub_0805DA84` | resupply an adjacent unit (`service.md` § 5); no AW2 type has class 3 |
| 3 | `sub_0805CBCC` | indirect (4) | `sub_0805DB0C` | guard (`sub_0805E5AC`), then **fire with probability `row[0]`** (`row[0] > roll`, or `sub_0804415C`), `sub_0805E718` |
| 4 | `sub_0805CE20` | — | `sub_0805DB70` | CO power check |
| 5 | `sub_0805CC88` | Fighter, Bomber (types 16-17) | `sub_0805DB50` | guard, attack, mode move |
| 6, 7 | `sub_0805CD34` | direct (5) | `sub_0805DB50` | guard, attack (`sub_0805E718`), mode move (`sub_0805F4CC`) |
| 8 | `sub_0805CDF0` | — | `sub_0805DB64` | clear the per-target "already heading there" counters `gUnknown_03004730` |
| 9 | `sub_0805CF0C` | foot | `sub_0805DFF4` | joins, attacks, moves (see `move.md`) |
| 10 | `sub_0805CE50` | APC, T-Copter | `sub_0805DCA4` | empty transports go to a soldier (`sub_08059760`, `sub_08059824`) |
| 11 | `sub_0805CFBC` | APC, T-Copter | `sub_0805DCD4` | (asm, not read) |
| 12 | `sub_0805D078` | APC, T-Copter | `sub_0805DFB8` | loaded transports (`sub_080598BC`, `sub_08059978`) |
| 13 | `sub_0805D134` | indirect | `sub_0805DFE8` | mode move (`sub_0805F4CC`) |
| 14, 15 | `sub_0805D1F0` | Lander (6) | `sub_0805E160` | empty: to a pick-up point; loaded: `sub_0805B3F4` (mode routine of the cargo side) |
| 16 | `sub_0805D2A0` | APC (type 7) | `sub_0805E3BC` | resupply run toward a unit |
| 17 | `sub_0805CE20` | — | `sub_0805DB70` | CO power check |
| 18 | `sub_0805CD34` | direct | `sub_0805DB50` | second pass for directs that did not act |
| 19 | `sub_0805D338` | — | — | go to purchases (state 5) |

With fog (`gUnknown_08576738`, 26 entries): the same 0-16, then indirect fire, air, direct,
indirect move, power, air, direct, indirect move, end. As in Dual Strike, a unit whose handler
issues no action stays unflagged and is picked up again by later phases.

## 3. Per-unit step (`sub_0805D438`) [code]

For each queued unit: `gUnknown_030040D8` = the unit, `gUnknown_03004784` = its type's row of the
loaded profile (`profile + 4 + 12 × type`), clear per-unit flags (the threat bitmap is rebuilt
lazily, `gUnknown_030045CC` bits 0-1), **`unit+0x0A = rand() % 100`** (a fresh roll every time the
unit is handled), `sub_0805A95C` (search class: 2 land, 4 air, 6 sea, 8 special), `sub_0805E9DC`,
then the phase handler. An action is issued by `sub_0805D648(x, y, action, target, arg)` (2 = wait,
3 = capture, 4 = attack a unit, 5 = attack a structure, 6 = resupply, 7 = board a transport,
8 = unload, 10 = join, 0x0B / 0x0C = dive / surface, 0x14 = fire a silo), which also stores the RNG
state in the action record. A Sub's wait (action 2) is rewritten there (C, session 56): with a unit
of another team (the real unit map, fog ignored) within 9 tiles of the destination (a diamond,
`sub_0801F9C0`), Artillery, Rockets, Bomber, Battleship, Cruiser and Sub not counted outside fog,
a surfaced Sub dives (0x0B); a dived Sub's wait always becomes a surface (0x0C), enemies or not.
Both are actions, even on the Sub's own tile. AW1 (`0x08064488`): radius 6, every unit of another
team counts, codes 0x0A / 0x0B (its action table is shifted by one).

**The first action ends the unit's evaluation** (setjmp / longjmp, `modes.md` § 0), and a wait on
the unit's own tile is no action at all: the unit stays available to later phases. Before the
handler, the service pre-step runs (`service.md` § 2).

## 4. Random numbers [code]

`sub_080129E0`: `s = 4s; r = ((s+2)(s+3)) >> 2` on 32 bits — **the same generator as Dual
Strike's `Rng_Next`** (`packages/ai/src/ds/random.ts`). One global state `gUnknown_03001FD4`
shared with battle luck; set by `AgbMain` and from saved action records. Every draw of the AI, in call
order and with its condition, is in `random.md` (session 53): note that the **attack forecasts
draw luck** for every candidate.

## 5. CO powers

`sub_0805DB70`: Super first if the CO's hook accepts it, else the CO Power when the charge reaches
`cost + (superCost − cost) × pct / 100` and `rand % 100 < chance` and the hook accepts. The hooks
differ per CO (most COs: only at the first check of the turn; Drake and Hawke: any check; Eagle:
Super only at the last check, then all phases again). AW1: no Super, no chance roll. Details per
CO in `power.md` (session 53).

## 6. Fog [code, session 53]

The fog table only adds phases. The attack scan, the threat bitmap, mode 4's enemy list and the
silo pickers do ask `sub_08020DBC` whether the army sees a unit, and skip dived subs not adjacent to
an own unit (`sub_080257C0`). **But the computer's own vision plane is nearly full** [code, AW1 checked
in the emulator, 23/12/2026; an earlier version of this section said the AI plays under the same fog,
which was wrong]: when fog is on and the army is a computer's (AW1 `0x0801EF34`: `army + 0x1B == 2`;
AW2 `0x080213AC`), a first pass (AW1 `0x0801DF08`, AW2 `0x08020754`) lights every tile except woods
and reefs, and those too when an air unit stands on them. Its units' normal vision is added after, and a
ground or sea unit in a wood or on a reef is still seen from an adjacent tile (AW1 `0x0801E7AC`). So only
woods and reefs hide anything from the computer. Without this rule Drake's fleet never leaves its
place on Battle Mystery! (`aw1:156`). The port does the same since 23/12/2026 (owner's decision, replacing the
team vision of session 43): `actingVision` (`packages/engine/src/fog.ts`), for the armies the computer plays,
at every level. It is what they may target only: no screen and no ally gains from it. **AW1's unit map** (`0x08023EB0`) also holds every unit for a computer army, hidden and
dived ones included: it attacks none of them, but walks round them and never stops on them.
Map structures' targeting
(cannons) keeps the team's sight: not read in the ROMs.
The sector grid (`modes.md` § 8), the counter purchase (`build.md` § 2) and the city guard
(`service.md` § 3, added 19/12/2026) read every enemy unit without a visibility test [code]: they see
through fog.
