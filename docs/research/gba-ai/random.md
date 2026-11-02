# GBA AI: random numbers, every draw in call order

Session 53. Generator `sub_080129E0` (AW1 `0x08010A58`): `s = 4s; r = ((s + 2)(s + 3)) >> 2`, one
global state (AW2 `0x03001FD4`, AW1 `0x03001D30`) shared with battle luck. [code] throughout.

## 1. Draws during an AI turn (AW2)

| when | draw | condition | evidence |
| --- | --- | --- | --- |
| turn start, Black Hole factory | `rand % 100` per spawned unit (its mode) | Black Hole army with a factory table, a free tile below the factory | `sub_080607E8` → `sub_08061178` |
| each power check (phases 0, 4, 17) | `rand % 100` | CO Power affordable at the AI threshold and the Super not used first | `sub_0805DB70` |
| each time a unit is taken from a queue | `rand % 100` → `unit + 0x0A` | always (not for the power / counter steps, slot 0x40) | `sub_0805D438` |
| foot capture routine (phase 1, and again inside phase 9) | `rand % 3` | always, even without silos (AW2) | `sub_0805C290` |
| **every attack candidate scored** | attacker `rand % goodLuck`, then `rand % badLuck` if the CO has bad luck; then the same for the defender | each enemy (or structure) the scan can hit with non-zero damage, in row-major order of the target tiles | `sub_08024F20` → `sub_08024C58(…, a3 = 1)` |
| purchases, per factory | `rand % 100` for Mech vs Infantry | only when the soldier step buys | `sub_08060894` |
| purchases, per built unit | `rand % 100` for its mode | affordable and fewer than 64 units (drawn before the factory tile is checked) | `sub_080610D0` → `sub_08061178` |

The forecast **includes luck** (`a3 = 1` forces it), so the AI's estimate of each fight is one
random luck roll per side, and the AI turn consumes two to four draws per candidate. The issued
action stores the generator state (`sub_0805D648`: `unk08 = gUnknown_03001FD4`) and the playback
state restores it (`sub_0805FE0C`): the real battle draws its luck from the state left **after**
the decision, not from the forecast's draws.

## 2. AW1 differences

No power draw (`power.md` § 2) and no `rand % 3` (no silos, `foot.md` § 5). The luck routine
`0x0802329C` draws when the game option `gUnknown_03004310[6]` is 0 (no forcing argument)
[inferred: 0 during AI turns, as in normal play]; AW1's good luck is `rand % (CO value + 10)`
[code, not compared value by value with the engine]. Per-unit roll `0x08064358`, mode roll
`0x08067B78`.

## 3. What the port keeps

Bit-exact replay of the original's stream is impossible (the stream is shared with the player's
battles and animations), so the port draws from the AI's own seeded streams (`design.md` § 4) but
keeps the **same draws in the same order and with the same conditions** inside a turn: per-unit
roll each time a unit is queued, power draw only past the charge test, `rand % 3` per AW2
capture call, forecast luck per candidate (attacker good, attacker bad, defender good, defender
bad), Mech draw only when buying a soldier, mode draw per built unit.
