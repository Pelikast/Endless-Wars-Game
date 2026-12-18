# Advance Wars 1: the same AI at other addresses

AW1 has no decompilation. Its AI was found by structure (phase tables of thumb pointers with the
same repetition pattern as AW2's), then each function was matched by disassembly (capstone) of
`roms/AdvanceWars1.gba` (US `AWRE`). The code is the same compiled source as AW2's with other
addresses, register allocation and a few table changes. [code] for every address below.

## 1. Address map (completed in session 53)

Matched by call sequence: each AW1 function calls the AW1 counterparts of its AW2 twin's callees in
the same order (capstone, `calls` lists compared one by one). Every function the port needs has an
AW1 address below or in the topic files (`modes.md` § 9, `service.md` § 6, `foot.md` § 5,
`transport.md` § 3, `build.md` § 6, `power.md` § 2, `random.md` § 2).

| role | AW2 | AW1 |
| --- | --- | --- |
| AI turn state machine | `sub_0806171C` | `0x080681AC` (called from `0x08034AB6`) |
| turn start | `sub_08061868` | `0x08068308`: claims `0x08068700`, enemy counts `0x0806871C`, facility mix `0x08068948`, profile `0x0806820C`, proximity plane + counters `0x080689F4` (`0x08068570`, `0x08061D50`), sectors `0x08069138`, service states `0x080688B0`; no factory |
| profile load | `sub_08061788` | `0x0806820C` (`+0x22` path: `0x08068350`; copy `0x08068464`) |
| phase step | `sub_08061B00` | `0x08068524` |
| phase tables (no fog / fog) | `0x085766E8` (20) / `0x08576738` (26) | `0x083B7AF8` (19) / `0x083B7B44` (25) |
| per-unit queue | `sub_0805D438` | `0x08064278` (roll at `0x08064358`, search class `0x08061A14`, setjmp `0x0807964C`, pre-step `0x08065540`) |
| purchases / end of turn | `sub_080606D0` / `sub_08061AC4` | `0x08066E70` / `0x080684E8`; playback `0x0806674C` |
| phase handlers | foot `sub_0805D888`, supply `sub_0805DA84`, indirect `sub_0805DB0C`, direct and air `sub_0805DB50`, counters `sub_0805DB64`, power `sub_0805DB70`, transports `sub_0805DCA4` / `sub_0805DCD4` / `sub_0805DFB8`, foot 2 `sub_0805DFF4`, indirect move `sub_0805DFE8`, lander `sub_0805E160`, APC `sub_0805E3BC` | `0x08064660`, `0x080647D0`, `0x08064858`, `0x0806489C`, `0x080648B0`, `0x080648BC`, `0x08064930` / `0x08064960` / `0x08064C08`, `0x08064C44`, `0x08064C38`, `0x08064DA4`, `0x08064FE4` |
| guard / attack / modes | `sub_0805E5AC` / `sub_0805E718` / `sub_0805F4CC` | `0x0806515C` / `0x080652B0` / `0x08065FEC` |
| threat bitmap | `sub_08062474` | `0x08068E18` |
| reach, scan, best | `sub_08058744`, `sub_080587FC`, `sub_0805878C` | `0x0805F6E8`, `0x0805F7AC`, `0x0805F744` |
| attack score / attack tile | `sub_08058A2C` / `sub_08058BB4` | `0x0805F914` / `0x0805FAD4` |
| forecast / luck | `sub_08024F20` / `sub_08024C58` | `0x0802385C` → `0x08023524` / `0x0802329C` |
| visibility (fog, subs), same team | `sub_08020DBC`, `sub_080257C0`, `sub_08026F9C` | `0x0801E7AC`, `0x08023DA4`, `0x08025420` |
| mode table | `0x085768E0` | `0x083B7CC4` |
| move toward goal / plain distance / stop filter | `sub_080591E4` / `sub_08059464` / `sub_08059674` | `0x08060044` / `0x080602A4` / `0x0806049C` |
| end step / escape / fallback | `sub_0805F7B8` / `sub_0805F914` / `sub_0805F4F8` | `0x080661F4` / `0x08066318` / `0x08066018` |
| issue action (Sub dive: radius 9 / 6) | `sub_0805D648` | `0x08064488` |
| Lander phase, cargo zone, property groups | `sub_0805E160`, `sub_0805B3F4`, `sub_0806209C` | `0x08064DA4`, `0x080624D4`, `0x08068A5C` (rest in `transport.md` § 3) |
| ship escort list, T-Copter finder, board | `sub_0805A008`, `sub_0805C0AC`, `sub_0805FB70` | `0x080610F8`, `0x08063138`, `0x08066564` |
| new unit's mode | `sub_08061178` | `0x08067B78` (purchase `0x080679F0` / `0x08067AD8`) |
| RNG | `sub_080129E0`, state `0x03001FD4` | `0x08010A58`, state `0x03001D30` (same formula) |
| profile RAM / pointer | `0x02029D84` / `0x085766E0` | `0x0202370C` / `0x083B7AF0` |
| records / selector | `0x085771C4` / `0x0857690C` (19 COs) | `0x0811A918` / `0x0828723C` (12 COs) |
| CO table, power hook | `0x085D3DD0` (0x104 per CO, hook `+0x1C`) | `0x08284980` (0x124 per CO, hook `+0x14`) |

Not located (not needed or AW2-only): silo pickers and silo goal list (AW1 has no silos), Black
Hole factory, structure targets.

## 2. Differences

- **Phase table**: AW1 has 19 entries: power, foot, class 3, indirect fire, air, direct ×2,
  counters, foot, transports ×3, indirect move, lander ×2, APC, power, direct, end. AW2 adds a
  power check before the air phase (3 checks a turn instead of 2). Fog: AW1 adds indirect fire,
  air, direct, indirect move, power, air, direct, indirect move.
- **Powers**: AW1 has no Super and **no chance roll**; hooks: most COs at the first check only,
  Andy also needs a unit at ≤ 90 HP, Olaf no snow already, Eagle only at the second check and
  then all phases again (`power.md`).
- **Profile rows**: same layout and same mode roll over `row[4..10]` (7 thresholds). Most AW1 rows
  use 5 (`20, 40, 60, 80, 100`), but **Md Tank rows end `80, 236`: one bought Md Tank in five
  rolls mode 6** (corrects session 52, which called `row[9..10]` unused).
- **Profile selection**: AW1 by mission (`+0x23` selector, optional `+0x22` base record) **and
  CO**; AW2 by mission number (one record whatever the CO, except Eagle in one row).
- **Placed units**: every AW1 placed unit is mode 0 (byte 9 always 0, no roll): the whole enemy army
  of a mission waits for the player except its foot soldiers (captures) and transports. AW2 sets
  modes per unit on its maps.
- **No silos, no structures**: AW1's capture routine draws no `rand % 3` and its attack scan has
  no terrain-target branch.
- **Guard** (`0x0806515C`, read 16/12/2026): same test as AW2, but its class table `0x083B7BC0`
  also gives 0 to the airport, so a unit guards its own airport as well (`service.md` § 3).
- **Service states** (`0x080688B0`, read 16/12/2026): the same three states and tests as AW2,
  stepped once per turn start (`service.md` § 1).
- **Attack score** (`0x0805F914`, read 16/12/2026; AW2 `sub_08058A2C`, `attack.md` § 3): same risk
  cut-off, capture multiplier and +50 corrections, but two weights AW2 dropped. A target that is
  not a capturing soldier gets `m = 10 × (class + 9) × 10` when its max range is 1, `× 15`
  otherwise, and the loss costs `W[class of the attacker] × lost` instead of `6 × lost`. The
  class is byte `+0x0F` of the type record (`0x08282FCC`, 0x70 bytes, AW1 type id): Infantry,
  Mech, Recon, APC 1; Tank, Artillery, Anti-Air 2; Missiles 3; every other type 4.
  `W = [0, 31, 34, 37, 41, 44]` (`0x0811A884`). Against a Tank the AI then needs `68 × dealt >
  34 × lost` (a Tank attacker accepts losing twice what it deals); against a capturing soldier,
  outside an HQ or a factory, `m >> 4` stays 6 to 37 as in AW2 while the loss weight grew five-fold: **capturing
  soldiers rank much lower than in AW2**. The transport test is **the other way round**
  (`0x0805FA7E`: ×2 when the second cargo slot `+8` is free, else ÷8 when `+7` is empty;
  `0x08026420` confirms `+7` / `+8` are the two slots), so every APC and T-Copter, empty or
  loaded, **counts double** (an APC: `187 × dealt`). Ported 16/12/2026 (owner's decision).
- **Counter purchase**: same role, different code shape (inlined reads) [to compare in stage 4].

## 3. AW1 campaign: profile of the computer army per mission [data]

Record = `0x0811A918[ selector[+0x23][CO] ]` with the computer CO of the map entry (`+0x30`).
The AI indexes the map table from its empty entry 0, so `aw1:<i>` of `packages/rom` (which starts
at the first valid entry) is the AI's map `i + 1`; the CO of each line checks it (Gunfighter! =
Grit, Air Ace! = Eagle, Andy Times Two! = Eagle and Andy, The Final Battle! = Grit, Kanbei, Sturm).
No campaign entry uses `+0x22` (always 0xFF). "100/0" = `row[0]`/`row[1]`: risk tolerance /
careful chance of that unit type.

| maps | missions | CO | record | Tank | Artillery | Infantry |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129, 138 | **It's War!**, Blizzard Battle! | Olaf | 20 | 100/0 | 100/0 | 100/0 |
| aw1:132, 134-136 | Max Strikes!, Olaf's Navy, Olaf's Sea Strike!, Max Strikes! | Olaf | 22 | 100/0 | 100/0 | 100/0 |
| aw1:130, 133, 137, 139 | Gunfighter!, Max's Folly?, Sniper!, History Lesson! | Grit | 24-26 | 100/0 | 90/100 | 90/10 |
| aw1:131 | Air Ace! | Eagle | 77 | 100/40 | 100/100 | 90/0 |
| aw1:140, 153-155 | Sami's Debut!, Wings of Victory! ×3 | Eagle | 29 | 100/40 | 90/100 | 90/10 |
| aw1:141-143 | Kanbei Arrives!, Mighty Kanbei!, Kanbei's Error? | Kanbei | 37 | 100/0 | 100/0 | 100/0 |
| aw1:144-146 | Divide & Conquer!, Sami Marches On!, Sonja's Goal! | Sonja | 41-43 | 90/20 | 90/100 | 90/10 |
| aw1:147-152, 156-157 | Captain Drake! ×3, Naval Clash! ×3, Battle Mystery! ×2 | Drake | 34 | 90/10 | 90/100 | 90/10 |
| aw1:158 | Battle Mystery! (3rd) | Drake | 88 | 100/20 | 90/100 | 90/10 |
| aw1:159 | Andy Times Two! | Eagle, Andy | 31, 7 | 100/10, 90/10 | 90/100 | 90/10 |
| aw1:160 | Enigma | Sturm | 85 | 90/10 | 90/100 | 90/10 |
| aw1:161 | The Final Battle! | Grit, Kanbei, Sturm | 86 | 100/40 | 100/100 | 90/0 |
| aw1:162 | Rivals! | Eagle | 87 | 100/40 | 90/100 | 90/10 |
| aw1:119-122 | Field Training (first four) | Olaf | 20-21 | 100/0 | 100/0 | 100/0 |

(Mission names read from the ROM's own map entries, through `packages/rom` (US AW1, campaign group, `aw1:129`-`162`); the branch order of the repeated names follows the
map ids.)

Reading: every Olaf and Kanbei mission is **fully reckless** (careful 1 % of the time, `row[1] = 0 ≥ roll` only for roll 0; no risk cut-off below
100: it attacks a direct unit when `dealt × (m >> 4)` beats its class weight × what it loses, § 2;
indirects fire every time and walk anywhere); Grit's missions keep careful
indirects; from Sonja on, tanks are careful about one turn in five or ten (21 %, 11 %). That is the difficulty curve
of the original campaign, and the opposite of what our Dual Strike port plays on "It's War!".
