# GBA AI: movement overview (modes, careful roll, guard, service)

Summary page. Session 52 wrote it from a first pass; session 53 read every routine and moved the
details to topic files, correcting several goals (modes 2, 5, 6 and 7 were guessed wrong, the
careful chance is `row[1] ≥ roll`, so 0 still means 1 %):

| topic | file |
| --- | --- |
| unit modes 0-7, moving toward a goal, stop rules, end step, escape, fallback, sector grid | `modes.md` |
| repair, supply, joins, guard, APC resupply | `service.md` |
| captures, silos, soldier goals, rides | `foot.md` |
| APC, T-Copter, Lander | `transport.md` |
| profile rows (`row[0]` risk / fire, `row[1]` careful, `row[2]` fuel %, `row[3]` repair HP, `row[4..10]` modes, `row[11]` weight) | `profile.md` |

## Modes in one table (AW2 `gUnknown_085768E0`, AW1 `0x083B7CC4`) [code]

| mode | AW2 | AW1 | goal |
| --- | --- | --- | --- |
| 0 | `sub_0805ECD8` | `0x08065818` | none: acts only by guard or attack |
| 1 | `sub_0805ECDC` | `0x0806581C` | nearest enemy HQ |
| 2 | `sub_0805ED70` | `0x080658AC` | nearest own Infantry / Mech not already escorted |
| 3 | `sub_0805EE40` | `0x0806597C` | nearest property not owned by the team, claims per property |
| 4 | `sub_0805EF9C` | `0x08065ADC` | nearest visible enemy unit it hits for ≥ 50 base damage (AW1: ≥ 42, `modes.md` § 5) |
| 5 | `sub_0805F074` | `0x08065BA8` | nearest own property near a non-own property (frontier), else mode 3 |
| 6 | `sub_0805F0EC` | `0x08065C20` | sector with the most enemy strength (HP × damage), best-defence tile |
| 7 | `sub_0805F2B4` | `0x08065DE4` | tiles 1-5 steps from its **own** HQ, best defence (defend the HQ) |

No goal → fallback: on a map with a port, land units walk to a lander pick-up shore; otherwise
nothing (the end step only moves a unit off a tile it may not hold).

**Where modes come from.** AW2: byte 9 of each map unit line (`sub_080196F4` copies it to
`+0x0B`); campaign counts 856 × 0, 100 × 1, 32 × 2, 122 × 3, 496 × 4, 119 × 5, 30 × 6
(session 44 step 2). AW1: **byte 10** of the line (`0x08018958` copies it to `+0x0B`; byte 9 is 0 in every
list; no AW1 code rolls a mode for a placed unit, the only caller of the roll `0x08067B78` is
the purchase): 0, 1, 3, 4 on the campaign maps (`aw1.md` § 2, corrected 19/12/2026: this file
said "every placed AW1 unit is mode 0", which kept whole enemy armies still).
Bought and factory units roll a mode (`build.md` § 3).

So in both games a **placed direct or indirect unit with mode 0 stays where it is until an enemy
comes within its move-and-fire reach**, then attacks. [web] "specific units won't move until in
range; luring with an infantry works"; "Fighters don't move until an enemy unit is in range to
attack" (Advance Campaign, Kanbei's Error?). Foot soldiers, transports and landers have their own
routines, so infantry still walk to properties.

## Careful roll in short

Toward its goal a unit avoids threatened tiles only when `row[1] ≥ roll` (the `rand % 100` drawn
when it was queued); it never ends farther from the goal than it stands unless `row[1] == 100`.
Typical rows: Tank, Infantry 10 (11 % careful), APC 50, Artillery / Rockets / Missiles /
Battleship 100 (always careful, may step back); many AW1 early campaign profiles have 0 (careful
1 % of the time).
