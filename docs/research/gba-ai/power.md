# GBA AI: CO power decisions per CO (AW1 and AW2)

Session 53. [code] for the routines, [data] for the CO table values. The phase counter
`gUnknown_03004770` (AW1 `0x030051A0`) is the index of the **next** phase, so during a power check
it is the check's phase index + 1: AW2 checks at phases 0, 4, 17 (counter 1, 5, 18; fog table:
0, 4, 21 → 1, 5, 22); AW1 at phases 0 and 16 (counter 1, 17; fog: 0 and 20 → 1, 21).

## 1. AW2: `sub_0805DB70`

CO record `gUnknown_085D3DD0 + 0x104 × co`: `+0x17` pct, `+0x18` chance, `+0x1C` hook.

1. Super ready (`sub_08044280`) and `hook(2) == 1` → Super.
2. Else CO Power ready (`sub_0804423C`): `v = cost + (superCost − cost) × pct / 100`; when
   `charge ≥ v`, draw `rand % 100`; when it is `< chance` and `hook(1) == 1` → CO Power. (No draw
   when the charge test fails.)

| CO (id) | pct | chance | hook | when the hook says yes |
| --- | --- | --- | --- | --- |
| Nell 0, Max 2, Sami 4, Grit 5, Kanbei 6, Flak 11, Adder 13, Colin 16, Jess 17 | 25 (Adder 35) | 95 | `sub_0805C1C4` | first check of the turn only (counter < 2) |
| Sonja 7, Sensei 18 | 15 | 70 | `sub_0805C1C4` | first check only |
| Lash 12 | 10 | 70 | `sub_0805C1C4` | first check only |
| Hachi 15 | 20 | 90 | `sub_0805C1C4` | first check only |
| Sturm 10 | 0 | **0** | `sub_0805C1C4` | first check only; the CO Power is never used (chance 0), the Super can be |
| Andy 1 | 25 | 95 | `sub_0805C208` | first check only, and only when an own unit has HP ≤ 90 (both powers) |
| Olaf 3 | 15 | 70 | `sub_0805C268` | any check, unless `gUnknown_03003FC0.unk2c == 1` and `unk2d` is not 2-3 [inferred: weather already snow, outside the power's own snow] |
| Eagle 8 | 15 | 70 | `sub_0805C1D8` | CO Power: first check only; **Super: only at the last check (counter > 16), and it resets the phase counter to 1**: after Lightning Strike every unit is queued again from phase 1 |
| Drake 9, Hawke 14 | 35 / 25 | 95 | `sub_0805C1C0` | always (any of the three checks) |

## 2. AW1: `0x080648BC`

AW1 has no Super CO Power and **no chance roll**: if the CO Power is usable (`0x0801C050`) and the
CO's hook (`0x08284980 + 0x124 × co + 0x14`) answers 1 → activate (`0x0801C0F4`). No random draw.

| CO (id) | hook | when |
| --- | --- | --- |
| all but Andy, Olaf, Eagle | `0x08063248` | first check only (counter ≤ 1) |
| Andy 1 | `0x08063274` | first check only, when an own unit has HP ≤ 90 |
| Olaf 3 | `0x080632D4` | first check only, unless already snowing (same weather test as AW2: a snow fixed by the mission or chosen in the rules does not stop him) |
| Eagle 8 | `0x0806325C` | second check only (counter > 15), and it resets the counter to 1 (Lightning Strike refreshes units: all phases again) |

AW1, 29/12/2026: Andy's test counts a hurt unit on board (`0x08063274`); Eagle's restart keeps the
claims of the first pass (`0x0806325C`); Sturm's meteor draws one aim among three (`0x08063308`) and may
be centred on the boarding tile of a carried enemy (`0x0806334C`). AW2's meteor draws its aim the same way
(`0x0805C290`, the silos' routine), but leaves out dived Subs and units out of sight. Both: `packages/engine/src/meteor.ts`.

## 3. For the port

- `power.ts`: one function per game; the hook table per CO and game as above.
- The Eagle restart means the turn replay (`design.md` § 4) must model "phases run twice after the
  power"; units that acted before the power are refreshed by the engine, so the stateless replay (AW2; AW1 now carries a memory, `design.md` § 13)
  must count the power activation as a phase-counter reset.
- Session 55: every row of the two tables above checked against `gba/power.ts` (numbers and hooks
  agree); tests for AW2 Eagle's Super at the last check only, AW1's Lightning Strike at the second
  check without a draw, and the restart (the refreshed units are queued again, the first check is
  not run twice: the power is already active).
