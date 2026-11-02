# Advance Wars 1: the same AI at other addresses

AW1 has no decompilation. Its AI was found by structure (phase tables of thumb pointers with the
same repetition pattern as AW2's), then each function was matched by disassembly (capstone) of
`roms/AdvanceWars1.gba` (US `AWRE`). The code is the same compiled source as AW2's with other
addresses, register allocation and a few table changes. [code] for every address below.

## 1. Address map

| role | AW2 | AW1 |
| --- | --- | --- |
| AI turn state machine | `sub_0806171C` | `0x080681AC` (called from `0x08034AB6`) |
| turn start | `sub_08061868` | `0x08068308` |
| profile load | `sub_08061788` | `0x0806820C` (`+0x22` path: `0x08068350`; copy `0x08068464`) |
| phase step | `sub_08061B00` | `0x08068524` |
| phase tables (no fog / fog) | `0x085766E8` (20) / `0x08576738` (26) | `0x083B7AF8` (19) / `0x083B7B44` (25 + end) |
| per-unit queue | `sub_0805D438` | `0x08064278` (roll `strb [unit,#0xA]` at `0x08064358`) |
| direct handler | `sub_0805DB50` | `0x0806489C` |
| guard / attack / modes | `sub_0805E5AC` / `sub_0805E718` / `sub_0805F4CC` | `0x0806515C` / `0x080652B0` / `0x08065FEC` |
| threat bitmap | `sub_08062474` | `0x08068E18` |
| reach, scan, best | `sub_08058744`, `sub_080587FC`, `sub_0805878C` | `0x0805F6E8`, `0x0805F7AC`, `0x0805F744` |
| attack score | `sub_08058A2C` | `0x0805F914` (same constants: +50, HQ ×32, ×8, `/5`, ×100) |
| mode table | `0x085768E0` | `0x083B7CC4` (mode 0 `0x08065818` = `bx lr`) |
| move toward goal | `sub_080591E4` | `0x08060044` (same careful roll on `row[1]`, same `== 100` bound) |
| issue action | `sub_0805D648` | `0x08064488` |
| new unit's mode | `sub_08061178` | `0x08067B78` (only caller: purchase `0x08067AD8`) |
| RNG | `sub_080129E0`, state `0x03001FD4` | `0x08010A58`, state `0x03001D30` (same formula) |
| profile RAM / pointer | `0x02029D84` / `0x085766E0` | `0x0202370C` / `0x083B7AF0` |
| records / selector | `0x085771C4` / `0x0857690C` (19 COs) | `0x0811A918` / `0x0828723C` (12 COs) |

## 2. Differences

- **Phase table**: AW1 has 19 entries: power, foot, class 3, indirect fire, air, direct ×2,
  counters, foot, transports ×3, indirect move, lander ×2, APC, power, direct, end. AW2 adds a
  power check before the air phase (3 checks a turn instead of 2).
- **Profile rows**: AW1 has 5 mode thresholds (`row[4..8]`, modes 1-5; `row[9..10]` unused, e.g. 236
  for Md Tanks in some records); AW2 7.
- **Profile selection**: AW1 by mission (`+0x23` selector, optional `+0x22` base record) **and
  CO**; AW2 by mission number (one record whatever the CO, except Eagle in one row).
- **Placed units**: every AW1 placed unit is mode 0 (byte 9 always 0, no roll): the whole enemy army
  of a mission waits for the player except its foot soldiers (captures) and transports. AW2 sets
  modes per unit on its maps.

## 3. AW1 campaign: profile of the computer army per mission [data]

Record = `0x0811A918[ selector[+0x23][CO] ]` with the computer CO of the map entry (`+0x30`).
The AI indexes the map table from its empty entry 0, so `aw1:<i>` of `packages/rom` (which starts
at the first valid entry) is the AI's map `i + 1`; the CO of each line checks it (Gunfighter! =
Grit, Air Ace! = Eagle, Andy Times Two! = Eagle and Andy, The Final Battle! = Grit, Kanbei, Sturm).
No campaign entry uses `+0x22` (always 0xFF). "100/0" = `row[0]`/`row[1]`: risk tolerance /
careful chance of that unit type.

| maps | missions | CO | record | Tank | Artillery | Infantry |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129, 138 | **It's War!**, History Lesson! | Olaf | 20 | 100/0 | 100/0 | 100/0 |
| aw1:132, 134-136 | Max Strikes!, Olaf's Navy, Olaf's Sea Strike!, Max Strikes! | Olaf | 22 | 100/0 | 100/0 | 100/0 |
| aw1:130, 133, 137, 139 | Gunfighter!, Max's Folly?, Sniper!, Sami's Debut! | Grit | 24-26 | 100/0 | 90/100 | 90/10 |
| aw1:131 | Air Ace! | Eagle | 77 | 100/40 | 100/100 | 90/0 |
| aw1:140, 153-155 | Kanbei Arrives!, Wings of Victory! ×3 | Eagle | 29 | 100/40 | 90/100 | 90/10 |
| aw1:141-143 | Mighty Kanbei!, Kanbei's Error?, Divide & Conquer! | Kanbei | 37 | 100/0 | 100/0 | 100/0 |
| aw1:144-146 | Sami Marches On!, Sonja's Goal!, Captain Drake! | Sonja | 41-43 | 90/20 | 90/100 | 90/10 |
| aw1:147-152, 156-157 | Captain Drake! ×2, Naval Clash! ×3, Battle Mystery! ×2 | Drake | 34 | 90/10 | 90/100 | 90/10 |
| aw1:158 | Battle Mystery! (3rd) | Drake | 88 | 100/20 | 90/100 | 90/10 |
| aw1:159 | Andy Times Two! | Eagle, Andy | 31, 7 | 100/10, 90/10 | 90/100 | 90/10 |
| aw1:160 | Enigma | Sturm | 85 | 90/10 | 90/100 | 90/10 |
| aw1:161 | The Final Battle! | Grit, Kanbei, Sturm | 86 | 100/40 | 100/100 | 90/0 |
| aw1:162 | Rivals! | Eagle | 87 | 100/40 | 90/100 | 90/10 |
| aw1:119-122 | Field Training (first four) | Olaf | 20-21 | 100/0 | 100/0 | 100/0 |

(Mission names from `docs/research/ranks.md`; the branch order of the repeated names follows the
map ids.)

Reading: every Olaf and Kanbei mission is **fully reckless** (never careful, takes any trade
short of suicide, indirects fire every time and walk anywhere); Grit's missions keep careful
indirects; from Sonja on, tanks are careful one turn in five or ten. That is the difficulty curve
of the original campaign, and the opposite of what our Dual Strike port plays on "It's War!".
