# Exchanges with the AW1 AI researcher: running log

The memory of a discussion that goes on (Discord, relayed by the owner): what the researcher
("FidelWars", over 20 years on AW1's computer player) reported or asked, what we checked, what changed.
**The owner only pastes the newest messages: read this file first, then add an entry.** Technical content
only, in our own words: this file is public, so no private message is copied and nothing personal is
noted. Their savestates are private (`rom-dumps`, `saves/fidel/`).

How to use it: check each claim in the ROM (`tools/research/aw_diff.py`, a disassembler) and, for a
behaviour, in the emulator (`emulator.md`) **before** correcting; say plainly when a claim is not
confirmed; update "State of the points", then add the exchange at the end. The reply is drafted in French.
Everything is judged against two variants: **original** (default, bugs included) and **bugs fixed**
(`GameState.fixBugs`). Reliability so far: nearly everything they reported was right.

## State of the points

| Point | State |
| --- | --- |
| AW1 soldiers that never attack (sign error), attack multipliers, score wrapped on 16 bits, raw damage in the score | In the port (0.2.3, 0.3.3); sign and wrap removed by "bugs fixed" |
| AW1 Lander quota not halved, soldiers counted | In the port (AW1). AW2 halves and counts soldiers too: their memory of AW2 not confirmed |
| Max Strikes!, day 1: units that waited | 0.3.3 (mode is byte 10 of the unit line) |
| Ring Islands: the empty Lander's wandering; Sonja's 5 Infantry | 0.3.3 |
| City guard, mountain and river lines | Already as the original; pinned by tests (0.3.3); the guard sees through fog |
| Counter purchase (signed 16-bit threat table) | Already as the original; pinned by tests |
| AW1 luck lock (+5) | 0.3.4, mission by mission |
| **AW2 luck lock** | **They were right**: no lock in AW2 (emulator, 22/12/2026). The scripts of 14 missions set the flag, but the unit battle never passes the argument its only reader wants; damage still varies. Removed from the reader (0.3.6). The lock (AW1) is now its own mission option, on by default, out of "bugs fixed" (owner's choice) |
| Random weather | 0.3.4 (snow, then rain); order confirmed by them on 20/12/2026 |
| Ghost city | Located, not reproduced; **they agree**: bugs that need another map loaded before are out of scope |
| **Battleships round a revealed Sub (Max Strikes!, hard)** | Fixed (lot J1, to be published in 0.3.6): the hunt reads the plain table, a dived Sub counts; emulator's tiles reached. Also found: AW1 hunts from 42 base damage (× 120 %), J2 |
| **Phantom soldier (cargo keeps its boarding tile)** | Fixed (lot J3, 0.3.6): mode 4 (both games) and AW1's threat bitmap (flag 0x0B ≠ 8, emulator) count it; AW2's threat loop skips cargo; gone with "bugs fixed" |
| **APC not always first** | Only on Easy; fixed (lot J4, 0.3.6) |
| **HP missing on a sprite** | HD-2D display bug; fixed (lot J5, 0.3.6) |
| **AW1 foot join, armed-unit count** | Fixed (lot J7, 0.3.6): the foot join adds the raw HP up to 120 (`0x08065068`); `0x0805F2E0` counts Mechs (modes 2, 3, 5), `0x0805F21C` the Mechs only (modes 4, 6). AW1's join (`0x08026470`) ported too (owner, 23/12/2026): the result is the shown HP sum, at most 10, and a unit showing 10 HP is joined by a computer army only (the player's own test `0x08024638` refuses it) |
| Threat bitmap by type masks (found by us, 22/12/2026) | Not changed: the original's masks leave Infantry out (mask 0), count the APC, ignore secondary weapons; the port uses "damage > 0". Also AW2's Lander census reads cargo at its boarding tile. To check and decide in a later lot |

## Rules answered (reuse, do not look up again)

- **Evade or turtle** (AW1 `0x08060044`): the unit is careful when `row[1] >= roll` (roll 0-99); it may
  move away from its goal only when `row[1] == 0x64` exactly. The value decides, not the unit type. Below
  0x64 a careful unit never ends farther from its goal; `00` is careful on roll 0 only.
- **AW2 soldiers and silos** (`0x08058058`): a silo's distance is `max(0, cost - 5)`, silos come after the
  properties and win on strict `<`: the silo wins when S <= N + 4 (movement cost), a tie goes to the
  property. Only when nothing can be done this turn: before that, the capture routine fires a silo in
  reach or captures the farthest reachable property, the HQ first.
- **AW1 profile tables**: records at `0x0811A918 + i * 0x130`; map table `0x082873EC` (0x3C a map: `+0x22`
  base record or 0xFF, `+0x23` selector row, `+0x30` COs), selector `0x0828723C` (12 COs a row). In a
  record, byte 0 = minimum number of soldiers. The researcher's War Room addresses are right. Corrections: Sami's Debut
  `0x0811CB88` (`0x0811CA58` is Eagle land only), Air Ace! `0x08120488`, third Battle Mystery! map
  `0x08121198`, Rings Drake `0x08122E18`, Last Mission Eagle `0x08122F48`, Sami `0x08123078`.
- **Mix of two records** (a speedrunner's claim): true for the 17 versus maps Bean Island to Royal Channel
  (`+0x22` = 116-132, routine `0x08068350`: 16 header bytes from the base record). Every campaign map has
  `+0x22 = 0xFF`: Enigma, The Final Battle and Rivals use their own record alone.

## Exchanges

- **18/12/2026** (versions 0.2.3): soldiers' sign, multipliers, Lander quota, ghost city, luck lock, random
  weather, city guard. Findings in `../FEEDBACK-2026-12.md` § 1, corrections in its lots C, E and F.
- **19/12/2026** (0.3.3, 0.3.4): savestates received; lots E and F. Full reply sent for 0.3.4, with what was
  not done (ghost city, foot join, armed-unit count, Field Training's locks, versus weather menu).
- **20/12/2026** (on 0.3.4): great progress on Max Strikes!, three differences left (battleships, APC,
  HP on the sprite); phantom soldier; no lock in AW2, but the lock is found pleasant and the Switch remake
  has it (except against Flak and Sonja), so worth keeping as an option; two questions (evade or turtle, AW2
  silos); list of AW1 profile addresses and the speedrunner's note. They value the counter-purchase formula.
- **22/12/2026**: all of it checked (ROM and emulator), answers above; one more gap found by us (mode 4
  damage threshold, J2). Reply drafted for the owner, announcing the corrections as under way (lot J).
- **22/12/2026, session 108** (no message from them): lot J, S1 coded (J1 to J5), to be published with 0.3.6 after J6 (AW2's lock) and J7.
- **22/12/2026, session 109** (no message from them): lot J, S2: AW2's lock checked in the emulator, they were right (no lock; `scripts-audit.md` § 2); removed from the reader; the AW1 lock becomes its own option. To tell them with 0.3.6.
- **22/12/2026, session 110** (no message from them): lot J, S3: J7 (foot join and armed-unit counters, AW1) and the checks for 0.3.6. Reply drafted for the owner: what is in 0.3.6, and the answer on AW2's lock (they were right).
