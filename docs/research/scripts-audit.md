# Mission scripts: what the readers leave out (audit of 15/12/2026)

Owner's request (15/12/2026), after a player's report that Olaf never moves in AW1's Troop Orders:
"I want it to be 100% faithful", for **every** mission of the three games. Leaderboards of the missions
that change may be reset (few players so far). This file is the inventory and the research notes the
work starts from; `docs/PLAN.md` ("Suggested next step") holds the order of the work.

Method: every script reachable from each mission (AW1 setup and end scripts; AW2 briefing and the six
trigger lists; Dual Strike's reader) was walked, its ops counted and compared with what the readers
interpret. US ROMs. Scratch tools only (Python, capstone 5.0.6 in a throwaway virtualenv; nothing
committed).

## 1. Summary

| Game | Missions concerned | What is missing |
| --- | --- | --- |
| AW1 | the 14 Field Training maps (`aw1:115` … `aw1:128`) | **done on 15/12/2026 (version 0.1.2, § 2)**: the whole interactive tutorial: Nell's step-by-step guidance (expected action, correction lines), **Olaf's turns played by recorded button presses**, Olaf's and Nell's lines at each turn; only the first lines of the setup script are read today (and they run into the first correction line, "No, not there.") |
| AW1 | the 34 campaign maps and the versus / War Room maps | nothing found: their scripts only hold the start and end scenes (ops 0x12, 0x13, 0x22, 0x32, 0x35, 0x39 around them: to identify, but no game effect seen) |
| AW2 | 12 scenes of 10 missions (the audit's 15 counted per mission and difficulty) | **done on 15/12/2026 (version 0.1.3, § 4)**: a dialogue scene the reader could not place: `aw2:138`, `141`, `143`, `146` and `155` (normal and hard), `164` and `165` (normal and hard), `aw2:174:hard`; `unplaced` is now 0 for every AW2 mission (US and European ROMs) |
| AW2 | — | no scripted enemy turn: op 0x11 appears twice (`aw2:138`, `aw2:139`), an A press that lets the player's own held Capture go through (§ 4); nothing to play |
| Dual Strike | 27 missions, 39 scenes | dialogue scenes not placed: 224 Jake's Trial (1), 225 The New Black (1, hard 1), 231 Tag Battle (2), 232 Victory or Death! (1), 233 Black Boats Ahoy! (2, hard 2), 234 Lightning Strikes (1), 235 Frozen Fortress (2, hard 1), 236 Verdant Hills (1), 237 Snow Hunters (1, hard 1), 238 Omens and Signs (3), 239 Into the Woods (1), 240 Muck Amok! (1, hard 1), 242 Crystal Calamity (5, hard 3), 243 Dark Ambition (1, hard 1), 245 Ring of Fire (1, hard 1), 250 Lash's Test (1), 252 Victory or Death! (1), 256 Means to an End (1, hard 1) |
| Dual Strike | 4 missions (×2 with hard) | issues already reported by the reader: real-time clock (`timeLimit`: 227 Reclaim the Skies, 242 Crystal Calamity), `scriptEffects` (232 Victory or Death!, 248 Means to an End), `objectiveUnread` (242 Crystal Calamity) |

Counts of unplaced scenes come from the `unplaced` field of `readAw2Dialogues` / `readDsDialogues`,
which the readers compute but do not surface.

## 2. AW1's script engine (what is known)

Commands are 16 bytes, `u32 op, u32 ptr, u32 a, u32 b` (`docs/research/README.md`, "AW1"); handler
table at **0x08281B14**, 63 entries (op 0x00 → 0x08016FF1 … op 0x3E → 0x08016BF5). A script is a
coroutine: the setup script of a Field Training map runs the whole tutorial, waiting for the player
between steps. Jumps (0x1D) may land at addresses that are not 16 bytes past the previous command
(e.g. 0x0829E798): walk scripts by following targets, never by scanning.

Ops read so far ([code] = handler read, [seen] = meaning inferred from the scripts, to confirm):

| Op | Meaning |
| --- | --- |
| 0x00 | call function `ptr` (0x08037F5D appears after every jump target: a step marker) [seen] |
| 0x01 | wait `b` frames [seen] |
| 0x04 / 0x05 | end [code] / end of a sub-script started by 0x27 [seen] |
| 0x0D | deploy unit list `ptr` [code] |
| 0x11 | **press button `a` (GBA key mask: A 1, B 2, Select 4, Start 8, Right 0x10, Left 0x20, Up 0x40, Down 0x80, R 0x100, L 0x200; 0 = none) then wait `b` frames** [seen] |
| 0x12 / 0x13 | wait for the player / for the window [seen] |
| 0x14 | move the view (and the cursor) to tile `a & 0xffff, a >> 16` [code, `gbadialogue.ts`] |
| 0x17 / 0x18 / 0x19 | open window with picture `a` / close / print the string at `ptr` [code] |
| 0x1C | call test function `ptr` (e.g. 0x080368ED: cursor on the expected tile?) and keep its answer [seen] |
| 0x1D / 0x1E | jump to `ptr` / jump to `ptr` when function `b` says so; in the tutorials `b` = 0x08037EE5 reads the answer the last test (0x1C or 0x00) left [code] |
| 0x1F / 0x20 / 0x21 | controller of a player / settings flags / a setting of player `a & 0xFF` (see below) [code] |
| 0x22 / 0x25 | lock or unlock the player's input; 0x25 `ptr` (0x082E1FFC, 0x082E1FFE, 0x082E2000) = which actions are allowed [seen] |
| 0x27 | wait for the events of table `ptr` (see below) [code] |
| 0x28 / 0x29 | arrow on map pixel `a & 0xffff, a >> 16` / arrows off [code] |
| 0x2A | press button `a` then wait `b` frames, variant of 0x11 used for the last press of a scripted unit order [seen] |
| 0x2C … 0x2F | unit / tile highlights during the guidance [seen] |
| 0x37 / 0x38 | change the picture [code] |
| 0x3C | wait for the end of the scripted turn [seen] |

### Handlers read for the tutorials (session 76, 15/12/2026)

Script contexts at 0x03001D50 (24 bytes each, the command pointer at +4). The tutorials' waits and
answers go through a small table at **0x03004280** (8-byte entries `u8 type, u8 code, u16 -, u32 ptr`,
ended by type 0xFF):

| Op | Handler | Meaning [code] |
| --- | --- | --- |
| 0x21 | 0x08017F3C | player `a & 0xFF`'s field +0x1D = `a >> 16` (a setting of the army, not a sub-script: the audit's first reading was wrong) |
| 0x22 | 0x08017FA4 | clears the table (0x08018A80: type of the first entry 0xFF; default answer 0) |
| 0x25 | 0x08018034 | adds a type-1 entry: the keys allowed while the script waits (masks at 0x082E1FFC, 0x082E1FFE, 0x082E2000) |
| 0x27 | 0x0801806C | **event table**: `ptr` lists `u32 code, u32 script` pairs ended by 0xFF; each becomes a type-2 entry (0x08018A94); the script then stops (0x05) until one of them comes |

The game raises an event with 0x08018B7C(code): when the table holds the code (type 2), the command is
held and the script listed runs instead. The unit menu and the map menu raise the first byte of the
chosen entry's record (0x08018ED2); other callers raise fixed codes (0x0F after a target is chosen,
0x080294B2; 0x11 the map menu opened, 0x0802E5DA; 0x2C a unit selected, 0x0802F89E; 0x0B a fog trap,
0x08035FE0). Codes read from the tutorials' corrections: **0x0B** trap, **0x0F** target chosen (the
attack goes), **0x11** map menu, **0x12** the battle is over, **0x18** Capture, **0x19** Fire, **0x1A**
Surface, **0x1B** Dive, **0x1C** Load, **0x1D** Drop, **0x1E** drop tile, **0x1F** Join, **0x20** Supply,
**0x21** Wait, **0x29** End, **0x2C** unit selected; Special Intel also lists 0x0C, 0x0E, 0x10, 0x15,
0x16 (Yield), 0x22, 0x27 (the map menu's other entries and the shoulder buttons: no counterpart in
Endless Wars, its lesson skips them).

A handler either **accepts**: `0x22`, then `0x11 A` waiting **one frame** (the script presses A for the
player: the held command goes through), or **corrects**: Nell's line, then 0x27 with the same table
(or the next one) again. The A-press waits work the same way: `0x12` (wait for A), `0x1C fn` (call a test),
`0x13`, then `0x1E ok, 0x08037EE5` (0x08037EE4 reads the byte at 0x03003200 that the test set). The test
functions compare the cursor (u32 at 0x030036A4, `x | y << 16`) with one or more tiles (0x080368EC:
(3,5) in Troop Orders); 0x080369CC always passes; 0x08036B18 passes when none of the player's units
waits for orders (status byte 1 in slots 1-63). Two more branch functions: 0x08037EFC, the Yes / No
window answered Yes (Base Capture, Unit Repair, Tank Ops... "So now you know how to Capture cities,
right?"), and 0x0803A638 (Tank Ops' end: who won). **0x32** waits for the computer's turn (the later
maps give Olaf back to the computer with `0x1F a = 0x20002`), **0x39** ends the guidance (the player
plays on alone), **0x3C** waits for the end of the turn the script just pressed.

How Endless Wars uses this (`packages/rom/src/aw1guide.ts`, ROM reader version 20): the setup script is
walked along every path into a graph (`MapGuide`: say, input, test, on, accept, enemy, end); the
client walks it as the person acts (`apps/web/src/game/guide.ts`): an input the step tests or answers
with a correction is refused, as the game held it. Olaf's recorded turns become `MapDef.scriptedTurns`,
played by the computer as written (`packages/ai/src/scripted.ts`); the turns the script leaves to the
computer (0x32, every later day) are the computer's. Known limits: the Yes / No window is answered Yes
(its first choice; the No branch only says more); Special Intel's map-menu lessons have no counterpart;
the masks of 0x25 are not read (the client refuses B while a tested choice waits, and Undo while the
guidance leads).

### Olaf's scripted turns (Troop Orders, Terrain Intel)

The enemy's controller is the player's (op 0x1F `a = 0x10002`), and the tutorial plays its turn by
pressing buttons. Troop Orders, day 1, after Olaf's line "Eh? Orange Star Army units have moved into the
Alara region?…" (script from 0x0829EE88):

```
0x14 tile 13,5           cursor on the infantry at (13,5)
0x01 60 / 0x11 A 40      select it
0x11 Left 30 ×3          cursor three tiles left: (10,5)
0x11 A 60 / 0x01 A 40    confirm the move, then Wait (first entry of the menu)
0x11 Right 10 ×3, Down 10 ×3   cursor to (13,8), the second infantry
0x11 A 40, Up 30, A 60 / 0x01 A 40   move it to (13,7), Wait
0x3C 60                  end of the turn
```

then Nell: "It looks like Olaf has noticed our arrival. His infantry units are heading this way." Terrain
Intel plays two mechs the same way (from (10,2) and (9,7), two tiles left each, then A A: the first
entry of the menu, Fire when an enemy is adjacent, to confirm). Converting a press sequence into game
actions needs the cursor rules (a move order is the path the cursor drew; the menu's first entry), and
what the game does on the enemy's other turns (no presses found for day 2 of Troop Orders yet: to read
in the event sub-scripts, op 0x21/0x27).

## 3. What "faithful" means for each part

- **AW1 Field Training**: the enemy's scripted turns become computer actions read from the ROM (map data,
  optional field; the AI plays them as written, and the server replays them identically); the other
  enemy turns follow what the script does (to read). Nell's guidance becomes a guided mode: the lines of
  each step, the action the step waits for, the correction lines when the player does something else
  (the client already has order tests for AW2's tutorials: `DialogueOrderTest`, `Session.orders`).
  Olaf's and Nell's turn lines become turn scenes.
- **AW2 and Dual Strike**: each unplaced scene gets its moment (new `DialogueWhen` kinds where needed).
- **Dual Strike issues**: the real-time clock, the script effects and the unread objective, each read and
  reproduced, or the reason it cannot be written here.

Any change to rules or AI on these missions changes their mission fingerprint or setup: their
leaderboards are reset (owner's agreement, 15/12/2026); the edge functions are redeployed.

## 4. AW2's after-action and event scenes (lot 2, session 77, 15/12/2026)

Trigger lists as in `aw2script.ts` (records `type, arg, u16 day, u32 ptr`; type 7 runs a script,
then sets flag `arg` unless 0xFF). The scenes left unplaced were all in list 3 (after each action)
or list 4 (events), and every one is placed now (`packages/rom/src/gbadialogue.ts`, ROM reader
version 21; new `DialogueWhen` kinds `owns`, `meet`, `orders`, `cannon`, presentation only):

| Mission | Trigger | Read [code] | Moment |
| --- | --- | --- | --- |
| Flak Attack (141), Toy Box (146, + hard), Show Stopper (155, + hard), Sinking Feeling (164, + hard), Andy's Time hard (174) | list 3, test 5 of 0x08045849, 0x080458A1, 0x080458CD, 0x080458F9, 0x08045875 | `TILE_OWNER(x, y) == 1` on one tile (row table +0x417A, terrain grid +0x1432, owner in the top 3 bits; read by `tileConditions`): (13,5), (3,8), (6,8), (0,9), (15,2), cities the enemy or nobody holds at the start | `owns`: "Commander! We recovered this in a city we captured!" (the intel of the hidden lab) once the first player owns the tile |
| To the Rescue (165, + hard) | list 3, test 6 of 0x080457E9 and test 5 of 0x08045D4D | 0x080457E9 = no laser left (`!sub_0803E388(1)`), the mission's own objective (its list 3 group makes player 1 win): the scene plays while the mission goes on. 0x08045D4D: the unit that acted (pointer at 0x030040D8, x and y at +2 / +3; owner = slot / 12 >> 6), its owner's player struct (table at `*0x0812A0FC`, 60 bytes each) +0x56 = army 1 or 3, then the four neighbours on the unit grid (+0x51A, through the row table) whose owner has the other army | `meet` Orange Star / Green Earth: "Commander, we successfully joined up with the Orange Star Army." |
| Cleanup (138) | list 3, player 1 day 1, flags 3, 4, 5 and 6 set | the flags the after-action list sets as its three infantry and its APC are given orders (`orderFlags`) | `orders` (3 infantry and the APC, day 1): "When you've finished deploying all of your units, your turn's finished." |
| Andy's Time (143) | list 4, event 0x2C | raised by 0x0803F0A4 (`movs r0, #0x2C; bl 0x08074410`, the list 4 runner) as a shot's effect starts; its only caller is the map objects' turn 0x0803EBD0, whose switch on the object kind (table at 0x0803EC0C) reaches it for kinds 3 (Black Cannon) and 4 (Minicannon) only | `cannon`: Lash's "Yippee! It's ready to fire! Black Cannon...attack!" when a cannon fires at a unit |

Other ops read on the way:

- **0x11** (handler 0x08017E0C): copies `a` to the simulated keys (0x03002EF0) and waits `b` frames,
  unless 0x03002514 is 1; the same press as AW1's. Its only two uses are in Capture scenes (list 4,
  event 0x18, which holds the Capture command): `aw2:139` presses A first, then the lines;
  `aw2:138` after the lines. The press lets the player's own Capture go through: no move of its
  own, nothing to reproduce (Endless Wars shows the scene once the capture has started).
- **0x32** (handler 0x0801894C → 0x0801A548): back to the music of the CO whose turn it is (player
  struct +0x1A, the CO, minus 1, to 0x0802D5CC with a fade of 8; 0 = song 0), after a scene that
  changed the music (op 0x41). The client already goes back to the turn's music after a scene.
- Script 0x084A0CD8 (`0x40 1`, end) is shared by several missions' objectives (no laser, no Black
  Cannon, no Minicannon left): it has no line.
