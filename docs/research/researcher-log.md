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
| **Phantom soldier (cargo keeps its boarding tile)** | Fixed (lot J3, 0.3.6): mode 4 (both games) and AW1's threat bitmap (flag 0x0B ≠ 8, emulator) count it; AW2's threat loop skips cargo; gone with "bugs fixed". Lot T1 (for 0.4.2): the Lander zone counters and the sector grid of both games have no carried test either, ported |
| **APC not always first** | Only on Easy; fixed (lot J4, 0.3.6) |
| **HP missing on a sprite** | HD-2D display bug; fixed (lot J5, 0.3.6) |
| **AW1 foot join, armed-unit count** | Fixed (lot J7, 0.3.6): the foot join adds the raw HP up to 120 (`0x08065068`); `0x0805F2E0` counts Mechs (modes 2, 3, 5), `0x0805F21C` the Mechs only (modes 4, 6). AW1's join (`0x08026470`) ported too (owner, 23/12/2026): the result is the shown HP sum, at most 10, and a unit showing 10 HP is joined by a computer army only (the player's own test `0x08024638` refuses it) |
| Threat bitmap, sector grid, zone counters (found by us, 22/12/2026) | Checked in both ROMs and ported (lot T1, 26/12/2026, for 0.4.2): the threat bitmap goes by type masks (AW1 `0x08068F64`, AW2 `0x080625B8`; Infantry never a threat, the APC on its own tile only, no machine gun, Subs threatened by Cruisers and Subs only; table in `gba-ai/attack.md` § 5); the sector grid reads the first weapon only (`modes.md` § 8); it and every Lander zone counter read a unit on board at its boarding tile (`transport.md` § 2.2), in both games, gone with "bugs fixed" |
| **Battle Mystery! (Andy): Drake does not play as the original** | **They were right**, a wide gap: the computer sees through fog (woods and reefs apart) in AW1 and AW2, mode 4 goes by plain distance toward unreachable targets, the threat bitmap has a distance filter. Coded (lot K, K1-K3, 0.3.7; owner's decision for the fog): the emulator's positions are reached on 4 maps × 3 days (`battle-mystery.test.ts`). Found with it: the threat bitmap ignores fuel and min range, and AW2 gives enemies the acting CO's move and range |
| **The Trident (AW2): destroyed seam impassable, computer attacking seams** | **They were right** on both. A destroyed seam is a plain with one star (emulator); sparing seams is a flag of each map, which our reader only took for the campaign: seven War Room maps have it (Pay Dirt, Long Road, The Trident, Banker Hills, Lost Basin, Risky Vale, The Ring; a first list given to the owner was one map off). Coded (K4, K5, 0.3.7) |
| Two Artilleries in a row (Land's End, third state) | Already as the original (same sums, same purchases); pinned by a test (K6). Their hypothesis was right |
| AW2 forecast against real damage | They are right (`0x08024DDC`: shown value = attack, defence, HP; `0x08024E60`: HP lost = attack, HP, defence). Our engine had both since session 39; pinned by a test (K6) |
| **Battle Mystery! (Andy): sinking the Lander does not end the map** | **They were right**, and it is wider. Coded (lot L, 0.4.0), each rule seen in the emulator (`emulator.md` § 5 (h)): essential units (flag `0x40`: 125, 150, 152, 156, 158; losing any one loses), groups (flag `0x80`: 135 and 139, normal only; losing the last one loses), day limits (133, 150, 151, 158), no rout on 156 for either side. Left out: 115, 116 and 128 (training) where an HQ capture does not win, read in the code only. AW2 and Dual Strike have no such flag |
| **AW1's victory scenes** (found by us, 23/12/2026) | Every AW1 victory showed the defeat advice; both sides of the end script are read now (lot L, 0.4.0) |
| **The Trident: a sixth Infantry, no Artillery on day 6** | **Their guess was right**: the soldier cap counted the neutral properties where the original reads army record 0, whose counters stay at 0 (emulator, days 1 to 8). Corrected (lot L, 0.4.0): the computer buys what the original buys on its first five days, on 4 seeds out of 4 (`trident.test.ts`) |
| Land's End: no Anti-Air on days 6 and 7 | Already as the original: the share veto (`0x08060C10`), see "Rules answered" |
| **AW1 computer against the decompilation: 43 gaps** (found by us, 29/12/2026) | All corrected in the port, published in 0.4.3. Read in the decompiled code, checked by tests, **not replayed in the emulator**. List with addresses: `gba-ai/aw1.md` § 4. Corrects earlier readings: AW1 never fills the sector grid (mode 6 always falls back, `0x080696C4` has no caller); own carried units are phantoms too; in fog the computer's unit map holds every unit (paths and stops) |
| **AW2: aim of Sturm's meteor** (found by us, 29/12/2026) | Corrected (owner's choice, same day; for the next release): AW2 draws one of the same three aims as AW1, centred on an enemy unit (`0x0805C290`, called at `0x080448EE`), where the port used Dual Strike's site. Now shared with the silos (`packages/engine/src/meteor.ts`). Read in the ROM, not replayed in the emulator |
| Their notes of 29/12/2026 on AW1's computer (meteor, mode 6, waves, Landers, purchases, phantom requests) | Read in both ROMs: they agree with the port, no AW1 gap; answers below |
| **AW1's original bugs, fixable** (29/12/2026) | 18 in all, switched in five groups (attacks, ghosts, landings, moves, army; `packages/engine/src/bug-fixes.ts`); published in 0.4.3 |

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
- **AW1 mode 4 target threshold**: base damage ≥ 42, that is "over 41 %" (41 × 1.2 = 49.2 fails, 42 × 1.2 = 50.4
  passes); the community's "over 40 %" was one off.
- **AW2's 14 missions whose script sets the lock flag, without effect**: Toy Box, Tanks!!!, Reclamation, T Minus 15,
  Two-Week Test, Nature Walk, Neotanks!?, Silo Scramble, Show Stopper, Sensei's Return, Duty & Honor, A Mirror
  Darkly, Foul Play, Final Front (ids 146-152, 154-159, 171).
- **AW2 threat score with several armies**: summed over the whole team, with the acting CO's firepower; composition
  and indirect shares per army. Last Mission's Mech → Anti-Air on day 3 comes from there (`gba-ai/build.md` § 2.2).
- **AW2 share veto in the counter purchase** (`0x08060C10`): a type is kept only if `weight + weight / 2 >= count × 1000 /
  units × 10 / weight` (integer divisions), so not a percentage. Land's End day 6, one Anti-Air of 13 units, weight 10:
  76 against 15, struck out; day 7: 71, then 66. The next type, Md Tank, costs 16000 of 19000, over the 50 % reserve: the
  counter step gives up, and the composition step buys the Md Tank. AW1 has no such veto.
- **Profile byte `+0x01` (foot to neutral property ratio) decides nothing, in both games**: the community's note says "bugged in
  AW2, always true"; confirmed, and the same in AW1. The cap (AW2 `0x08060894`, AW1 `0x08066F74`, same instructions) reads
  `soldiers × 100 / (record 0's counters + 1) > [0x01]`; the counters stay at 0, so one soldier already gives 100, and every
  profile we read has 20 (two of AW2's have 0). The byte is read, the test runs, its answer never changes. What limits the
  Infantry is `[0x00]` (minimum) and `[0x02]` (share). AW2's neutral total does exist, at `+0x11` of record 0: another field.
- **Meteor, AW1 against AW2**: shared: three aims at random (value, HP, value with indirects × 2), centre on an enemy slot, own and
  allied units subtracted, units at 1 HP ignored, first slot on a tie. AW1 (`0x08063308`): no visibility or dive test at all, base
  prices. AW2 (`0x0805C290`, meteor and silos): a unit out of sight counts 0, a dived Sub always counts 0 even when seen (both may
  still be the centre), prices with the acting CO's modifier. A unit on board may be the centre and counts 0 in the sum.
- **Mode 6 in AW1** (`0x08065C20`): no goal ever, then the wait for a Lander; without a port the decision ends
  (`0x080661F4`) on the reachable tile with the best `stars × 10 + 20 − cost`. A unit may not stop on its own base, hence
  Land's End's Md Tank camping on the nearest city.
- **Second wave without fog** (AW1 `0x083B7AF8`, phases from 0): direct units (role 5) act in 5, 6 and again in 17, after everyone,
  with a new roll each time; indirects fire in 3 and move in 12, and get a second shot in fog only (`0x083B7B44`). A unit whose
  escort or property target gave no action keeps its claim, so the next phase picks another target: the apparent retreat.
- **Landers that miss the enemy HQ** (`0x080625AC`, first 32 entries of the property list), computer's side, War Room: Toil Ferry,
  Ring Islands, Bounty River, Egg Islands, Terra Maw, Stamp Islands. No campaign map. Computed, not replayed.
- **Failed purchases** (`0x08066E70`, both games): one attempt per free site, a failure costs the attempt. A Mech is redrawn next time;
  T-Copter, APC and Lander without the funds repeat until the attempts run out; so does the Sub (enemy Battleships more
  numerous than own Subs) when the counter step chose nothing.
- **Phantom requests and Landers**: the APC and T-Copter search takes empty slots (AW1 `0x08061A60`; AW2 tests the type, `0x0805AA16`);
  the Lander's never did (`0x08061600`, AW2 `0x0805A514`), and a new unit clears its slot's request (`0x080241B0`). A living unit keeps
  its request until it boards, or until a soldier finds a property.
- **Port that builds a Lander** (`0x08067BE0`, `0x08067D18`; AW2 `0x080611D8`, `0x08061308`): the free port nearest to an own land unit not on
  board, in T-Copter movement, Rockets and Missiles left out; tie: first port in reading order. If a port finds none: nearest
  property not owned by sea, then the first port. Ring Islands' ports (25,9) then (14,5) agree with the emulator.
- **Bytes `0x0A`, `0x0B`, `0x0F`**: a loaded T-Copter or APC skips a property claimed more than `soldiers / min(byte, enemy holdings)`
  times this turn (`0x0806094C`), so with few soldiers 10, 20 and 255 all give 0; 1 shows an effect. `0x0F` is the greatest cost from the
  target to a landing tile, 127 = the whole island. The record is copied from the ROM each turn (`0x0806820C`), RAM edits are lost.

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
- **23/12/2026** (on 0.3.6; third Land's End state received): Battle Mystery!, The Trident, two Artilleries in a row,
  the 14 missions, AW2's two damage orders, the team's threat score. All checked, answers above; lot K coded and published as 0.3.7 the same day.
  The forum topic they linked could not be opened from the session (network policy): only search summaries were
  seen. The third Battle Mystery! map (Sami) was not tested. Reply drafted for the owner.
- **23/12/2026** (on 0.3.7): Battle Mystery! now plays as the original but does not end with the Lander; The Trident almost
  equal (one Infantry too many, sometimes no Artillery on day 6); Land's End, why no Anti-Air on days 6 and 7. Causes
  found (ROM and simulations), the first two to be corrected in 0.4.0 (lot L). Reply drafted for the owner.
- **23/12/2026, session 113** (no message from them): lot L coded (the two points above), to be published with 0.4.0. To tell them then:
  the full list of AW1's end conditions, with the `0x80` groups nobody had reported.
- **24/12/2026, session 117** (no message from them): lot L published with 0.4.0. Reply drafted for the owner: The Trident's
  sixth Infantry (their guess was right), Land's End's share veto, and AW1's mission endings in full. Losing one marked
  unit loses: 125 (T-Copter 11,2; Lander 5,7), 150 (Missiles 4,8), 152 (Landers 9,13 and 4,15), 156 (Drake's Lander 11,12, hard
  12,6), 158 (Infantry 15,7). Losing a whole group loses, normal only: 135 (12 units), 139 (13 units). Day limits: won on day 6
  (133), 10 (150), 8 (158); lost on day 15 (151). No rout for either side on 156.
- **24/12/2026** (on 0.4.0): they quote the community's note on profile bytes `+0x00` to `+0x03` (forums.warsworldnews.com, post
  417223; not opened, only their quotation read). It agrees with 0.4.0, see "Rules answered". No code changed. Owner's
  decision the same day: counting the neutral properties becomes one of the fixes, each with its own switch (0.4.1, lot Q).
- **29/12/2026** (no message from them): AW1's computer compared function by function with the decompilation; 43 gaps
  found and corrected, rows above. The owner sent a first message with n° 1 to 23, addresses included. A complement was
  then drafted: the other gaps, and three corrections of the first message (n° 6: the Lander and APC supply phases are
  unsorted too; n° 22: AW1's own meteor aim was never called; the travel limit, never applied, holds 100 turns and would
  change nothing). **Its numbers differ from `gba-ai/aw1.md` § 4**: its 24 and 25 to 41 are n° 25 and 27 to 43 there
  (24 and 26 became the corrections of n° 22 and n° 6). Answers awaited.
- **29/12/2026** (on the two messages above): they confirm mode 6 on Land's End and three cases of failed purchase, add the phantom
  that weighs 0 for the meteor, did not follow the point on indirect threats, and ask about bytes `0x0A`, `0x0B`, `0x0F` and the
  Lander's port. All read in both ROMs, nothing replayed; answers above. No code changed. Reply drafted for the owner; their questions on
  the ghost city, the Design map and the European and Japanese ROMs are answered separately.
