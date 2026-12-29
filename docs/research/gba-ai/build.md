# GBA AI: purchases, modes of new units, factory

AW2 addresses; AW1 at the end. Profile fields by name are in `profile.md` (layout and selection
moved there in session 53). Session 53 read the counter purchase, the factory choice and the
order of the steps, and corrected the facility mix (bit 0 airport, bit 1 port; bases do not count).

## 1. Purchases (state 5, `sub_080606D0`) [code]

`mech = 0` up to day 3, then `day × profile[0x03]`, at most 80 (`sub_08060D78`). Factory list
`sub_08060DAC` (`gUnknown_085766E4`, 4-byte records `{x, y, class, priority}`): the army's own
bases (class 2), airports (4) and ports (6) with no unit on them, in property-list order. One
purchase attempt per factory (`sub_08060718`); each attempt recounts the army's units, then runs
the steps below **in this order**; a later step runs only while nothing is chosen, except inside
step 2 where later sub-steps overwrite earlier ones:

1. **Soldier** `sub_08060894` (needs a base): skipped when soldiers ≥ `[0x00]` **and**
   `soldiers × 100 / units > [0x02]` **and** `soldiers × 100 / (E0 + 1) > [0x01]`, with E0 the
   bytes `+0x0C..+0x0F` of army record 0, which neither game fills (§ 4.1): `E0 + 1` is always 1, the
   neutral properties of the map never count; else draw `rand % 100`: Mech when `< mech`, else
   Infantry.
2. **Transports** `sub_08060930` (only if nothing yet), sub-steps in order, **each overwriting the
   previous**: T-Copter (airport on the map, an airport factory, `T-Copters × 100 / soldiers <
   [0x04]`), APC (a base, `APCs × 100 / soldiers < [0x05]` with an airport on the map, else
   `[0x06]`), Lander (port on the map, a port, more land units than `[0x22]`,
   `landers × 100 / land units < [0x07] / 2`; land units = type move bits `& 7`, soldiers included; **AW1 `0x080670FC` does not halve**: `< [0x07]`, same land count via `0x0805F01C(7)` on `+0x14`, same `mix & 2` gate at `0x0806702A`). Effective priority: Lander > APC > T-Copter.
3. **Counter purchase** `sub_08060AB0` (only if nothing yet), § 2.
4. **Sub** `sub_08060A7C` (only if nothing yet): the enemies' Battleships (type 0x15) outnumber own
   Subs and a port exists.
5. **Composition** `sub_08060D4C` (only if nothing yet): `share[t] = count(t) × 1000 / units × 10 /
   row_t[11]` (0xFF when the weight is 0), struck out (0xFF) when no factory of its class is free
   or `price × 10 > funds`, Missiles and Fighter (types 15, 16: the anti-air buys) struck out unless
   the map has an airport the army does not own (`gUnknown_030045C0 & 1`); the lowest share wins, nothing when
   it exceeds `[0x08]`; ties → the type with the larger weight (strictly; the first such type).
6. **Build** `sub_080610D0`: when `price × 10 ≤ funds` and the army has fewer than 64 units: draw
   the mode (`rand % 100`, § 3), pick the factory (§ 4), create the unit with `+9 = 0`,
   `+0x0A = 0`, `+0x0B = mode`.

## 2. Counter purchase `sub_08060AB0` [code]

1. `threat[E]` (`sub_08062C94`) for each enemy type E: `Σ HP(enemy units of E) − Σ_t HP(own-team
   units of t) × baseDamage(t → E, primary weapon)`, in **16-bit wrap-around arithmetic, compared
   as signed**. Our units weigh `HP × damage%` against the enemy's plain HP, so the threat is
   positive only when the AI has almost nothing able to hurt E.
2. Loop: E = the type with the highest positive threat (first wins); none → stop.
   `minDamage = 40` if `threat > 100`, else `threat / 3`.
   Candidates t = 1..24 with weight `row_t[11] ≠ 0` and `max(primary, secondary) baseDamage(t → E)
   ≥ minDamage` (value = that damage), minus types with `share[t] > 1.5 × weight` (literal mixed
   units: share against weight).
3. Take the candidate with the most damage (first wins): skip it (try the next) when no factory of
   its class is free or `price > funds`; if it is an indirect unit and own indirect share
   `> [0x21]`, or `price × 100 / funds > [0x23]` (money reserve), **give up on E** (threat[E] := 0)
   and loop; else buy it. No candidate left → threat[E] := 0 and loop.

### 2.1 Read instruction by instruction in session 55 (AW2 asm `0x08060AB0`, AW1 capstone `0x08067188`) [code]

- **Running maximum not reset**: the register holding the best threat (AW2 r7, AW1 r8) is also the
  candidate pick's maximum damage. After giving up on an enemy type (indirect share or money
  reserve), the next enemy type must have a threat **above the given-up candidate's damage**; after
  "no candidate" it starts again from 0. Both games.
- **Indirect share** = class-4 units × 100 / units, **100 when the army has no unit**.
- **Price** = `sub_08042C9C × 10` (CO-adjusted price / 10, truncated to 16 bits); "too dear" is
  `price > funds` (unsigned), the reserve `price × 100 / funds > [0x23]` (`__udivsi3`).
- **AW2** (`sub_08043070` on both weapons): candidate damage = `max(weapon 0, weapon 1)` as a byte,
  each `chart × (100 + CO firepower) / 100`, raised to 1 when the chart is not 0; then the veto
  `weight + weight / 2 < share[t]` (shares of `sub_08060F00`, computed first: `bl sub_08060F00`).
- **AW1** (inlined): the damage table `0x08283ABC` (`[attacker − 1][defender − 1]`, 24 × 24 bytes) is
  the **primary weapon only** (checked: Tank → Infantry 35, Md Tank → Tank 85, the engine's AW1
  primary charts), scaled by two CO bytes (`CO + 0x40 + 4t → [5]`, then `CO + 0x2F`, per power
  state `× 128`), each `/ 100` truncated, **no floor of 1**; the candidate test is done on the full
  value, the byte is stored after. **No share veto** (no call to the shares routine). The threat
  routine `0x080696DC` uses the same table and scaling.
- So against Infantry, AW2 counts a Tank's machine gun (75) and AW1 only its shell (35).
- Port: `gba/build-counter.ts`; the CO scaling is the engine's firepower of a unit of the type
  (one factor for AW1's two bytes) [approximation].

### 2.2 Lot E5: the researcher's savestates (AW1, 19/12/2026) [code + emulator]

Two states where the purchase depends on which unit the player attacked (Land's End: the Artillery →
Rockets, the Infantry → Anti-Air; their test map: the Artillery or an Anti-Air left alive → Rockets, an
Anti-Air destroyed or nothing attacked → Anti-Air). **The port already behaves the same: no rule
changed.** What the original does:

- The threat routine `0x080696DC` (called by the counter purchase, AW2 `sub_08062C94`) sums the HP of
  the enemy army's units per type into `0x03005070` (u16 per type) and the team's into a stack array
  (the army record's byte `+0x28` is the mask of enemy armies: `0x0D` for army 2), then subtracts per
  own type `HP × ((chart × a / 100) × b / 100)` (`a` the first CO byte, 100 here; `b` the second, § below),
  **in 32 bits, stored as u16 and read as s16**. A sum under −32768 wraps to a positive value, which
  the loop at § 2 then treats as a real threat. The emulator's tables equal the port's to the unit in
  four positions (Land's End, Artillery hit: Infantry −26325, Mech −26193, Md Tank −17822, Tank
  −24740, Recon −27312, APC −25878; Infantry hit: Infantry +31584, Mech +32177, Recon +31513, the
  others negative; test map, Artillery hit: −28446 Infantry, −13580 Md Tank, −23700 B Copter, −23900
  T Copter; Anti-Air destroyed: all four negative too).
- So an attack moves the sums by `ΔHP × damage` (here a few thousand) and a sum can cross the wrap:
  the counter purchase names an Anti-Air (the best damage on the wrapped Infantry, Mech or Recon) or
  nothing. With **no positive threat the composition step buys**: the type with the lowest share
  (`count × 1000 / units × 10 / weight`, by unit **count**, not HP): with the profile of the map it
  gives Rockets in these positions, and an Anti-Air when the Anti-Air was destroyed (count 0). Land's End: the Artillery at 22 HP leaves all six threats
  negative; at 100 HP with the Infantry at 23 HP, Infantry, Mech and Recon are positive.
- The CO Power of the army is part of the factor `b`: Olaf's Blizzard (army record `+0x1E = 1`) reads
  110 at `0x08284D9B` (`0x08284980 + 0x2F + 0x80 × state + 0x124 × CO`, no per-type index), which the
  engine's Olaf block (firepower +10 on power) gives; the test map's Andy reads 100. Tests: `packages/ai/test/gba/counter-saves.test.ts`.
- **Two Artilleries in a row** (Land's End, the researcher's third state, 23/12/2026; emulator, and the port gives
  the same sums and purchases). Olaf, 18000 funds, power off; record 96 (`0x08121B18`), money limit 50 %,
  indirect limit 20 %. Player: Infantry ×4, Recon ×3 and Anti-Air at 100 HP, APC at 33 and 31. Computer: Infantry
  ×5, T Copter, APC, B Copter, Md Tank, Tank, Anti-Air, Rockets, all at 100.
  1. 18000: Infantry −32600, Anti-Air −32400, Recon +26336, APC +28600. The best answer to an APC, then to a
     Recon, is the Md Tank: affordable, but 88 % of the funds, over 50 %, which **gives up on that enemy
     type**. No threat left; the composition step buys an Artillery.
  2. 12000: that Artillery's 100 HP × damage pushes Infantry and Anti-Air under −32768, so they wrap: Infantry
     +23936, Recon +18336, APC +21600, Anti-Air +25636. Against the Anti-Air, the Md Tank, Bomber and Rockets now
     cost more than the funds, which only **skips the candidate**; the Artillery, exactly 50 %, is
     bought by the counter step. Being poorer is what makes it buy.
  3. 6000: an Artillery is 100 % of the funds, and indirects are 3 of 14 units (21 %): nothing.
- **AW2: the sums are the team's** (`sub_08062C94`) [code]: slots of the armies in the acting army's enemy mask
  (`+0x2C`) are added as enemies, all others, allies included, are subtracted with the acting CO's
  firepower. The composition and indirect shares count the acting army alone. Last Mission (`aw2:127`), port, one
  seed, the player only buying one unit on day 1: with a Mech the sum is −22900 after Andy's and Nell's day-2
  purchases, then Nell's Anti-Air wraps it to +32136, and Andy opens day 3 with an Anti-Air (105 on a Mech, above the
  Md Tank's 95). With an Infantry it wraps too (+30136), but the Md Tank ties at 105 and comes first in the
  list: 16000 of 17000 funds is over the money limit, the counter gives up and he buys Rockets.
- The test map has no profile of its own in the port (custom maps take the default profile, `design.md`
  § "Versus, War Room and custom maps"); the test uses the ROM's versus record of the map's facility
  mix instead (`addProfiles`), which reproduces both purchases; the port's default profile buys a Tank
  there. That is the owner's decision on custom maps, not a counter purchase difference.

## 3. Mode of a new unit `sub_08061178(type − 1)` [code]

`r = rand % 100`; mode = first `i + 1` (i = 0..6) with `row[4 + i] ≠ 0xFF` and `row[4 + i] > r`;
none → 1; `row[4] == 0xFF` → 0 for types 1-3 (AW2 tests the index `type − 1 ≤ 2`: Infantry, Mech
and **Md Tank**), AW1 `0x08067B78` tests the type itself (`ldrb [chosen, #6]; cmp #2`: Infantry and
Mech only); else 1. Typical rows:
`20, 40, 60, 80, 100` (modes 1-5, 20 % each); AW1 Md Tanks add `236` (mode 6, 20 %).

## 4. Factory choice `sub_080611D8` [code, read in session 55]

Factory list `sub_08060DAC`: the army's own base / airport / port (`sub_08042424`: terrain codes
0x0E, 0x0A, 0x0B with the army's owner bits) with no unit, in property-list order, priority 0x7F.
Mode-5 units take the first free factory of their class. Others try goal kinds in order, each
`sub_08061308(moveClass, kind)`: T-Copter kind 3, Lander kind 4, then kind 0 for all, kind 1 for
types ≤ 2 (soldiers), kind 2 for types whose factory is not a base. `sub_08061308`: for every free
factory of the type's class, flood from it (`gUnknown_030013EC`, radius 120, flag 0) with the
bought type's costs (kind 4: the T-Copter's, type 0x14), then the nearest goal tile
(`sub_08059C00`) becomes the factory's priority; **one factory without a goal makes the kind fail**
(return 0). Goals: 0 a tile whose `gUnknown_085767D5` is 1 (city, HQ, airport, port, base, silo,
lab) not owned by the army; 1 an own T-Copter with an empty first slot (`+7`); 2 a shoal or port; 3
an own Infantry / Mech not carried (`+1 & 8`); 4 an own unit not carried whose
`gUnknown_085767A0[type]` is 1 (land units but Rockets and Missiles). A kind that succeeds →
`sub_08061668`: the class's factory with the lowest priority (strictly lower, first wins), marked
0xFE. Every kind failing → the first free factory of the class. (The cache test
`gUnknown_030045C8 == moveClass` never passes during purchases: `sub_08060DAC` zeroes it.)

### 4.1 Other details read in session 55

- `sub_08060718` counts the army's 64 slots (carried units included); the shares divide by that
  count, and **a division by 0 gives 0** (libgcc `__div0`): an army with no unit sees every share 0.
- Soldier step: `soldiers` = AI class 1; the neutral holdings `E0 = sub_08061DA8(0) + 1` is never 0.
  **AW1 (0x080687C4, lot E2): E0 is always 1.** The army records (`0x0201AB34`, 0x68 bytes each, army 0
  = neutral) keep the per-type counts `+0x0C..+0x0F` (bases, cities, airports, ports) for armies 1-4
  only; record 0 holds 0, 0, 0, 0 beside its total `+0x10` (39 then 35 on Ring Islands), so
  `soldiers × 100 / E0` is `soldiers × 100` and the third test of the cap always passes: the AI stops at
  `profile[0x00]` soldiers as soon as they are more than `[0x02]` % of its units. Ring Islands day 1:
  Sonja has 16,000 and seven free bases, buys 5 Infantry and keeps 11,000.
  **AW2 (emulator, 23/12/2026): the same.** Records at `0x02023284` (pointer cell `0x08499598`), 0x3C
  bytes each; on The Trident record 0 reads 0, 0, 0, 0 at `+0x0C..+0x0F` on days 1 to 8 beside a byte
  `+0x11` going 29 → 21 as the computer captures, while its own record goes 4, 1, 1, 1 → 4, 9, 1, 1;
  `sub_08061DA8(0)` returns 1 at the cap (`0x080608DA`). The cap (`0x080608D6`) is the only call with
  army 0. The computer buys 4 Infantry, 1 Infantry, Lander and APC, T-Copter and Recon, Tank and
  Artillery on its days 1 to 5, as the port does (`trident.test.ts`).
- T-Copter / APC ratios read 100 when the army has no soldier; Lander land units = move-class bits
  `& 7` (`sub_08057F54(7)`).
- Sub step: Battleships of the armies in the enemy mask (`sub_08057FE8(0x15)`, all slots).
- Build: `price × 10 ≤ funds` and at most 63 units, then the mode draw, then the factory.
- Port (`gba/build.ts`, `gba/factory.ts`): one attempt per free factory on the current state per
  call (Endless Wars asks one action at a time); the bought unit's mode is its life-stream roll
  (`profile.ts`), the same one it keeps afterwards; the purchase stream is keyed by the units built.

## 5. Black Hole factory (`sub_080607E8`) [code, already ported]

On each Black Hole turn of a mission whose factory table is set (`gUnknown_08615194[map −
0x8A].unk24 / 28`, normal / hard), the 3 tiles below the Factory get `table[(day & 31) × 3 +
column]` when free; each new unit rolls a mode. The engine already spawns them
(`docs/research/README.md` « Usine »); the AI port must roll their mode.

## 6. AW1 [code]

Purchases `0x08066E70` (Mech chance `0x080675F8`, factory list `0x0806762C`, enemy count
`0x0805F0B0`), attempt `0x08066EB8`: soldier `0x08066F74`, transports `0x0806700C`, counter
`0x08067188` (threat `0x080696DC` [inferred by position]; the share and damage reads are inlined,
code shape differs from AW2: to compare instruction by instruction in stage 4), Sub `0x08067154`,
composition `0x080675CC` (shares `0x08067794`, vetoes `0x080677F8`, pick `0x08067920`), build
`0x080679F0` / `0x08067AD8`, mode roll `0x08067B78`. No Black Hole factory.

AW1 differences (29/12/2026): the composition vetoes (`0x080677F8`) have no airport test on Missiles and
Fighters; the number of attempts is fixed as the purchases start (`0x08066E70`), so a failed draw is not
replayed; the threat of the counter purchase applies the CO's two multipliers with two truncations
(`0x080696DC`, `0x08067188`).
