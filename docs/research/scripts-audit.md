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
| Dual Strike | 27 missions, 39 scenes | **lot 3a done on 15/12/2026 (version 0.1.4, § 5)**: 26 scenes placed (new moments `allActed`, `acted`, `noUnit`, `structures`, `sees`, `moveEnd`, `blast`, `owns` with `team`, story flags `flag` / `needs`); 5 left out on purpose (Delete and Send, commands Endless Wars does not have); the 8 scenes of 242 Crystal Calamity **placed on 16/12/2026 with its Black Onyx (version 0.1.7, § 5.3)** |
| Dual Strike | 4 missions (×2 with hard) | issues already reported by the reader, read on 15/12/2026 (§ 5.2, § 5.3), **all reproduced in lot 3b (versions 0.1.5 to 0.1.7, 16/12/2026)**: real-time clock (`timeLimit`: 227 Reclaim the Skies, 242 Crystal Calamity), `scriptEffects` (232 Victory or Death!: the Black Arc's strike; 248 Means to an End: Oozium every sixth day), `objectiveUnread` (242 Crystal Calamity: Black Hole wins by launching a silo, event 50; with the Black Onyx) |

Counts of unplaced scenes come from the `unplaced` field of `readAw2Dialogues`, `readDsDialogues`,
`readAw1Dialogues` and `readAw1Guidance` (an AW1 event handler with lines that the guidance cannot place).
**Since lot 4 (16/12/2026, version 0.1.8, ROM reader version 26) the readers surface them**: a mission
with unplaced scenes carries the issue `{ type: 'scenesUnplaced', count }` (`packages/rom/src/types.ts`,
`scenesIssues`), which the campaign screen shows under "Good to know before playing" in the 6 languages,
so that nothing left out stays silent. Dual Strike's scenes answering Delete and Send
(`EVENTS_WITHOUT_COUNTERPART` in `dsdialogue.ts`) are dropped before counting: they can never play in
Endless Wars, which has neither command, so they are not an issue.

Measured on 16/12/2026, mission by mission, with the US and European ROMs (every language of each):

| Game | Missions with unplaced scenes | Count | What they are |
| --- | --- | --- | --- |
| AW1 (US, EU in en / fr / de / es) | 128 Special Intel only | 8 | the lessons of the map menu (Unit 0x22, Status 0x27, Options 0x15, deployment 0x0E, terrain data 0x0C), the L button (0x10), Yield (0x16: "you can't use the Yield command") and the fog trap (0x0B) in its second event table; their events have no counterpart in the guidance (§ 2). Shown as `scenesUnplaced` 8 |
| AW1, other missions | none | 0 | the campaign's start and end scenes, the 13 other Field Training maps |
| AW2 (US, EU in its 5 languages) | none | 0 | every scene placed since lot 2 (§ 4) |
| Dual Strike (US, EU in its 5 languages) | none | 0 | every scene placed since lots 3a and 3b (§ 5); left out on purpose, not counted: 225 The New Black (+ hard) and 233 Black Boats Ahoy! (+ hard), one Delete scene each; 232 Victory or Death!, one Send scene |

With the reader version kept at 25 for a moment, the only missions whose extraction changed were
`aw1:128` (US and European, each language); the version then moved to 26.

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
| 0x32 | wait for the next turn banner (state 0x0300357C == 0xA): the setup script resumes as the next turn starts; after a scene of day 1 player 2 it is day 2 player 1's [seen, emulator] |
| 0x35 | wait for the start of turn `a`: day `a >> 16`, player `a & 0xFFFF` (1-based), then run the commands after it (the scene played "at that turn") [seen, emulator] |
| 0x39 | guidance over: the player plays on alone [seen] |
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
(its first choice; the No branch only says more); Special Intel's map-menu lessons have no counterpart
(its 8 scenes shown as the mission's `scenesUnplaced` issue since lot 4, § 1);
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

### The luck lock (lot F2, 19/12/2026)

Mission scripts of both GBA games set a flag meant to switch luck off for the rest of the battle (only
AW1's changes any unit battle; byte 6 of the settings struct: AW1 `0x03004310 + 6` = `0x03004316`, AW2 `0x03003FC0 + 6`). The setter is a four-instruction
function called with op 0x00 (`ldr r1,=settings; movs r0,#1; strb r0,[r1,#6]; bx lr`): AW1 `0x08018C41`
(clear `0x08018C35`, the first command after the deployment of each campaign setup script and of Field
Training maps 118-129), AW2 `0x0801987C` (its clear `0x08019870` is called by nothing). It sticks for the
rest of the mission. The effect is each game's own:

- **AW1** (the strike `0x0802329C`, branch `0x08023468`): the attacker's damage is the HP-scaled base **+ 5**
  (when it is not zero), with **no draw**: the whole luck roll is replaced, so a luck bonus and Sonja's
  bad luck are gone too. Counter-attacks never have luck in AW1 (`0x080234A0`), so only the attacker's hit
  changes. The computer's own attack estimate (`0x0805F89D`) calls the same routines (`0x08023524`,
  `0x0802329C`): it takes the locked damage and draws nothing. Emulator check (Lands End, flag poked to 1):
  the AI's real attack takes the +5 branch, base 0x13 gives 0x18 where the free run gave 0x13 + 7.
- **AW2** (`sub_08024C58`, `0x08024D46-0x08024D52`, the only reader of the byte): the flag is set, but it
  **changes no damage**. Settled in the emulator on 22/12/2026 (`emulator.md` § 5 (e)). The test skips the
  luck block only when the flag is set **and** the routine's third argument is 0, and a battle between two
  units never passes 0: `0x08024F20` calls it at `0x08024FC0` (attacker) and `0x08024FCA` (defender) with a
  hard-coded 1, for the on-screen forecast, the computer's estimate and the real strike alike (all reach it
  through `0x080251BC`). The former reading of this argument as "real strike or forecast" was wrong.
  Observed in Nature Walk, tank against tank, byte 1 as the script left it: over ten confirm frames the
  target ends on 54 to 61 HP and the attacker on 64 to 72 (good luck 0 to 8 drawn on the attack, 1 to 7 on
  the counter), and with the byte forced to 0 the ten results are the same, one for one. The only
  argument-0 call (`0x080252A6`) is the strike on a target that is not a unit (`0x080251D8`; seen on a pipe
  seam in Foul Play): there the flag does skip the draw, but the caller then rebuilds the damage from the
  value without luck (`+0x14` of the combatant, `0x080252B6-0x080252D8`), so the seam takes 40 (99 to 59)
  on every frame with the byte at 1 or at 0. The one effect of the flag seen is that such a strike, and its
  forecast, draw no random number.

**When it engages**, by the script's clock (`gbaluck.ts` follows it; `op 0x35 a` moves it to turn `a`,
`op 0x32` to the turn after the current one, starting from day 1 player 1, where the opening scene plays):

| Shape of the setup script | Lock from | AW1 missions (game index) |
| --- | --- | --- |
| CLEAR, the opening scene, SET | day 1 player 1, before the first action | 130, 138, 139, 142, 143, 163 |
| ... a scene at `op 0x35` day 2 player 1, SET | day 2 player 1 | 131, 147, 148, 150 |
| ... a scene at day 4 player 1, SET | day 4 player 1 | 132 |
| ... scenes of the computer's turns (day 1 player 2 ...), `op 0x32`, SET | day 2 player 1 (the turn after the last armies') | 133, 135, 136, 137, 140, 141, 144, 145, 146, 149, 153-158, 160 (3 armies), 161, 162 (4 armies) |
| `op 0x35` (day 6, 10, 15 or 8) then `op 0x39` and a mission-ending call (`0x08018DB9` / `0x08018DC9`: `push {lr}; movs r0,#winner; movs r1,#0x10; bl ...`) before SET | never (the time limit ends the mission first) | 134, 151, 152, 159 |

The hard ("Advance") variants have the same structure. War Room and versus maps have no setup script that
sets it, and game preparation `0x08034B7C` clears the flag: never locked. AW2: 14 missions set it at the
end of the day-1 opening scene (the list 0 group "player 1, day 1": 146 Toy Box, 147-152, 154-159, 171
Final Front), seen in the emulator for Toy Box, Nature Walk and Foul Play (the setter `0x0801987C`, called
by the script, `lr=0x08017A9F`, before the player's first action). The scripts never clear it: the byte
stayed 1 through day 1 of both sides into day 2 (Nature Walk). Game preparation writes 0 to it before a
mission's opening scene (`pc=0x08034808`), so it does not carry over. An unlocked mission (Cleanup) leaves
it at 0. All of this is about the flag only: it changes no damage (above).

The ROM reader therefore gives AW2 missions no `MapDef.luckLock` (reader version 30, 22/12/2026). The
engine keeps its AW2 branch (the bare base damage, no draw) only so that games and map files from before
0.3.6, which carry the mission's map with its lock, replay as they were played.

**Field Training.** Maps 116 and 117 call SET as the first commands of their setup script, with no
CLEAR: locked from the start. Maps 118-129 have a CLEAR; their SET sits at the end of a guided step
(immediately before op 0x39), reached by what the player does: Base Capture (Capture event 0x18, the
cursor on its tile), Unit Repair (Join 0x1F), APC ABCs (the tail of the main script), Tank Ops (Capture 0x18
with the cursor on tile (12, 8), test `0x08036F68`; without the hints, End 0x29 then the next banner),
Copter Tactics and Dogfights (End 0x29, then the next banner), Air Assault and Air Defense (target chosen
0x0F), Naval Forces (Dive 0x1B), Climate Status (End after its scripted turns), Fog of War (Wait 0x21),
Special Intel (a mission-ending call first: never). Reproduced: **116 and 117 from the start**, and the
Capture-event shape, read by `aw1guide.ts` (`captureLuckLock`): a Capture handler that tests one tile, then
sets the lock on the passing path: Tank Ops `{ capture: [12, 8] }` with the hints the guide takes, and Base
Capture's the same way on its own tile. **Left out**: the other lessons' steps (Join, Dive, Wait, target,
End...), which would need a `GameState` moment for each event; they play free of the lock.

Endless Wars: `MapDef.luckLock` (`{ day, player }` 0-based, or `{ capture: [x, y] }`) is a plain rule,
**not** dialogue: it survives `withoutRomDialogues` and the ranked server replay has it (the mission content
changes, so does its leaderboard). `GameState.luckLocked` is set once, never cleared. A free game may
switch it off (`GameState.luckLockOff`, its own mission option since 22/12/2026; `fixBugs` leaves it
alone). AW1's scenes after an `op 0x35`
are now turn scenes (`{ type: 'turn', day, player }`), not merged into the briefing: Max Strikes!'
day-1 player-2 scene plays as the computer's first turn begins.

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

## 5. Dual Strike's unplaced scenes and reported issues (lot 3, session 78, 15/12/2026)

Read with capstone in the US overlay 1 (scripts at 0x02350560) and the main ARM9, names from the
sturmds decompilation (`config/AWRE/arm9/overlays/ov001/symbols.txt`, `src/game/ov001/`). The
European build has the same code relinked: every recogniser below finds the same scenes there, in
every language.

### 5.1 The 39 scenes

The trigger lists as in `dsscript.ts` (list 3: after each action, `MapScript_RunList0c` with the
unit; list 4: `MapScript_RunList10(id, unit)`, an event id; list 6: `MapScript_RunList18`, the time
limit). Placed by `packages/rom/src/dsmoments.ts` (test functions) and `dsdialogue.ts` (events,
flags), ROM reader version 22:

| Mission | Trigger | Read [code] | Moment |
| --- | --- | --- | --- |
| Jake's Trial (224) | list 3, day 1 player 1, 0x0235066c | Ov001_AllCurrentPlayerUnitsWaited: the 50 unit slots of the turn's player (14-byte units at +0x575C), each one present has its waited bit (+1 bit 0) | `allActed` day 1, player 1: "tap the menu button" |
| Tag Battle (231) | list 3, 0x02350C60 | Ov001_IsMoveDestPlayer1Airport: the tile at the map state's `actingUnitDestX` / `Y` (+0x42 / +0x44) is terrain 10 (airport) owned by player 1 | `moveEnd` airport, player 1 |
| Frozen Fortress (235) | list 3, 0x02350F28 | …ComTowerOfPlayer1Or2: terrain 22, owner 1 or 2 (one team) | `moveEnd` comTower, `team` |
| Tag Battle (231), Verdant Hills (236) | list 3, 0x02350BE4, 0x02350FF0 | the shape `noUnitTypeCheck` already reads: player 2 has no Piperunner; player 3 no Megatank | `noUnit` |
| Black Boats Ahoy! (233, + hard), Lightning Strikes (234), Frozen Fortress (235, + hard), Snow Hunters (237, + hard), Muck Amok! (240, + hard), Dark Ambition (243, + hard), Ring of Fire (245, + hard) | list 3 | `TILE_OWNER(x, y)` tests (`tileOwnerChecks`), Frozen Fortress' and Muck Amok!'s "owner 1 or 2" (`moveq r0, #1; bxeq lr; cmp #2`) | `owns`, with `team` for "1 or 2" (the reader keeps it only when those owners are exactly one team) |
| Omens and Signs (238) | list 3, 0x023512EC | ActingUnit_IsWaitedCarrier | `acted` carrier |
| Omens and Signs (238) | list 3, flag 4 clear, 0x023510FC | Ov001_IsFullHpKind4ObjectCountNot4: not exactly four Minicannons (object kind 4) at 99 HP; sets flag 5 | `structures` minicannon, count 4, `full`; `flag: 5` |
| Omens and Signs (238) | list 1 (turn start), player 1 any day, flag 5 set, flag 4 clear | flag 4 is set only by the second front's victory (its list 3, `run 24`), never on a front played alone | `turn` player 1, `needs: [5]` |
| Victory or Death! second front (252), Means to an End second front (256, + hard) | list 3 (second-map variant 16), 0x02350CD4, 0x02351C58 | object counts: not four Minicannons; not three black crystals (kind 9) | `structures` |
| Into the Woods (239) | list 3, 0x02351444 | Map_HasOoziumOnMarkedTile: an Oozium on a tile whose `MapTiles.unk_2338` byte is set, the sight grid `UnitShowTask_CheckVisible` reads | `sees` oozium |
| Lash's Test (250) | list 4, event 45, player 1 any day | BlackBombBlast_Start raises 45 (`MapScript_RunList10(45, 0)`; 44 is CannonShotTask_Start, the AW2 0x2C) | `blast` player 1 |
| The New Black (225, + hard), Black Boats Ahoy! (233, + hard) | list 4, event 47 with a unit type | action 20 (Delete) raises 47 with the unit; when the script answers, `func_020b8230` returns before removing it: Rachel refuses to delete the unit to protect | left out: Endless Wars has no Delete, so there is nothing to refuse |
| Victory or Death! (232) | list 4, event 46 | UnitMenu_Send raises 46: a unit sent to the other front | left out: the fronts are played apart (no Send) |
| Crystal Calamity (242, + hard) | lists 3, 4, 6 | the Black Onyx (§ 5.3): its laser's 90 % test (the group stopping it, effect mode 2), the laser groups (mode 3), op 91, event 50 | `satellite` `charged`, `fired`, `discharged`, `down`, `seized` (5 in normal, 3 in hard: the laser's explanation and the missile's advice are normal-only); placed since session 81 |

Recognisers (`packages/rom/src/arm.ts`): `tileOwnerTests` (the owners each tile accepts; the walk now
stops at a tail call's `bx ip`, where it ran into the next function before: 0x0235172C), `moveDestCheck`
(`ldrsh` of +0x42 and +0x44, `and #0x1f; cmp #terrain`, the owner), `objectCountCheck` (the object walk
`lsl #22; lsrs #28`, `cmp #kind`, optional `cmp #0x63`, then `cmp #n; movne r0, #1; moveq r0, #0`), and
signatures for the three single-purpose tests. Story flags: a trigger test 6 (flag set) becomes the
scene's `needs`, kept only when a scene of the same map sets the flag (its run record); that scene
carries `flag`. The engine plays a scene with `needs` once the scenes setting those flags were shown.

### 5.2 The real-time clock (Reclaim the Skies, Crystal Calamity): reproduced (lot 3b, session 80, 16/12/2026)

- Op 90 sets `MapState.timeLimitFrames` (`arg` frames): 108,000 (30 min) in Reclaim the Skies (list 1,
  player 1 day 1), 180,000 (50 min) in Crystal Calamity.
- `Game_TickPlayerTimer` (each frame of the game loop, skipped while the map overview script runs, in a
  few other states, and when list 6 takes the frame) adds one to the **current player's**
  `Player.playTimeFrames`. `TimeLimit_GetFramesLeft` = limit / 60 − `Team_GetSecondsUsed`, the whole
  seconds of player 1 and every player on its team: **only the player's team's turns count**, the
  computer's do not.
- List 6 runs from the free-cursor state (`Game_State15`, the player's input, when the view is at rest):
  Reclaim the Skies' group tests 0x02350900 (`TimeLimit_GetRemaining` = 0) and runs op 65 player 2:
  Black Hole wins when the player's own turns have used 30 minutes.
- To reproduce: a clock of the person's turn time kept by the client (paused when the page is hidden, as
  the DS pauses), shown on screen, and a defeat when it runs out. The engine is turn-based and its replay
  has no time: the defeat would be a new action (like `resign`) that the server replays as sent; the
  server cannot prove the time was used, but a player gains nothing by sending it, and a modified client
  could ignore the clock (the same trust as today's client-side timer of the score). A rules change for
  the owner: new optional map field (the minutes), mission fingerprint of these two missions changed.
- **Reproduced** (session 80): both time-out tests, `func_ov001_02350900` (Reclaim the Skies) and
  `func_ov001_023516c8` (Crystal Calamity), are `add r0, sp, #0; bl TimeLimit_GetRemaining; cmp r0, #0`
  then `ldr r0, [sp]; cmp r0, #0; moveq r0, #1`: true when a limit is set and no frame is left
  (recogniser `timeUpCheck`). `TimeLimit_GetFramesLeft` = (limit / 60 − `Team_GetSecondsUsed`) × 60, 0
  once the whole seconds used reach the budget. `dsscript.ts` turns op 90 and that group's op 65 into the
  objective `{ type: 'timeLimit', player: <Black Hole>, timed: 0, seconds: 1800 | 3000 }`; the engine's
  `timeUp` action (refused off the timed team's turns) makes Black Hole win; the client's `LimitClock`
  counts the person's turns of the player's team, paused while the page is hidden and while a dialogue
  scene shows, and keeps the time in the save. Op 91 (Crystal Calamity: the limit cleared when the Black
  Onyx falls) is left for § 5.3.

### 5.3 Crystal Calamity's Black Onyx (objectiveUnread, the clock, 8 scenes): reproduced (lot 3b, session 81, 16/12/2026)

A mission-specific mechanic the map scripts drive with main ARM9 helpers (state at `*0x021694C0`):

- +0x14 / +0x18: the Black Onyx's HP and maximum (`func_020f2224` subtracts damage, never below 0;
  0x02351708: HP 0, Koal's "I would never have believed Black Onyx could be destroyed"; it clears the time
  limit, op 91); `func_020f2280`: HP at 30 % or less.
- Missiles: in this mission the unit menu's Launch handler (`func_020bd358`, campaign map 0xF2) calls
  `func_020dda8c(actingUnitDestX, Y, 3)` instead of the silo's own launch: the player's missiles hit the
  Black Onyx ("They used our own missiles against us").
- +0x38 / +0x3C: the laser's charge and its full value. `EffectScene_TickProgress`, called by
  `Game_TickPlayerTimer`, adds one per frame of the player's turns while a time limit is on and the Black
  Onyx stands (Scene kind 2). List 6: at 90 % (0x0235172C) flags 3, 15, 16 and the Black Onyx stops
  (`func_020f216c`, state 2: "Yo! Check out Black Onyx!"); at 100 % (0x02351738) `func_020f2134` fires
  (state 3, charge back to 0) and Hawke explains the laser ("roughly ten minutes to power up"). List 3
  (flags 1 and 7 clear, flag 2 set, charge under 90 %): "Black Onyx has stopped moving!".
- Event 50: the computer's action 22 on this map (`AiShowAction_Step2`, mapId 0xF2: `func_020dd9a0`)
  raises it: Black Hole captured an anti-satellite missile base, "the barrier field will be completed",
  op 65 player 4 (Black Hole wins): the `objectiveUnread` the reader reports.
- **Read in session 81 (16/12/2026)**, with capstone and the sturmds C sources (`src/game/main/func_020f*.c`,
  `effect_scene_update.c`, `copowers/strike_find_best_site.c`, `units/silo_start_launch_at.c`):
  - **Start**: `Map_InitBattle` calls `func_020f368c`; for scene kind 2 (`func_020f4098` looks the map id up in
    the table `data_02169ba4`) it calls `func_020f3604(9, 0x8CA0)`: **9 HP** (+0x14 and its maximum +0x18) and a
    laser that fires after **36,000 frames (10 minutes)** (+0x38), charge +0x3C at 0. Nine HP for the nine silos
    of the map ("If we can hit Black Onyx with all nine in under fifty minutes, we can destroy it").
  - **A missile of the player's team**: the unit menu's Launch (`func_020bd358`, campaign map 0xF2, normal and
    hard) does not pick a target: `func_020dda8c(x, y, 3)` starts the task `data_021693bc`: `SiloMissile_Launch`
    (the silo becomes used), the missile flies up to the Black Onyx (`func_020f20fc`: effect mode 4, **charge back
    to 0**), then `func_020f20ec` = `func_020f2224(1)`: **one HP** per missile; at 0 HP `func_020f20b4` (mode 5:
    it falls). A missile launched once it has fallen is spent for nothing.
  - **The laser** (list 6 at 100 %, `func_020f2134`: effect mode 3, charge back to 0) runs `data_021698a0`: the
    charge animation (72 + 30 frames), then `func_020f1f38`: `Strike_FindBestSite(site, 4, 0,
    STRIKE_MODE_RANDOM_8HP)` (Black Hole's slot; a coin `Rng_Range(0, 1)` picks the funds or the HP score, own
    units counted twice: `StrikeSiteScore_OwnTimes2`; radius 2, 80 damage) and `MissileStrike_Start(x, y, 2, 80)`,
    whose `MissileStrike_Explode` does `Units_DamageAroundTile(x, y, 80, 2)`: **8 HP to every unit within two
    tiles, never below 1** (`Unit_DamageAtTile`), Black Hole's own included. No site, no strike.
  - **The charge** (`EffectScene_TickProgress`) is called by `Game_TickPlayerTimer`, which `Game_RunStateFrame`
    runs on **every frame of the map game, whoever's turn it is** (the limit itself counts only the first
    player's team): it grows while the Black Onyx has HP and a limit is set, up to full. List 6 runs only from the
    player's free cursor, so a laser charged during the computer's turn fires at the player's next turn.
  - **The computer's action 22 is the silo launch** (`SiloLaunch_PickTargetStep` sends action 22 in link
    play). On map 0xF2, `AiShowAction` raises event 50 instead of launching: the scene "We've captured one of the
    anti-satellite missile bases" and op 65 player 4: **Black Hole wins when it launches a silo**, even once the
    Black Onyx has fallen.
  - No other code reads the Black Onyx's HP: the "barrier field" that "shields the black obelisk" is the time
    limit (Black Hole wins when it runs out); the obelisk can be attacked all along.
  - **The scenes** (flags as the trigger records set them; op 80 clears a flag): list 6, charge ≥ 90 % (flag 2,
    once): "Yo! Check out Black Onyx!"; list 6, full (flag 13 clear, the first time only): the laser, 300 frames,
    then Hawke's explanation ("roughly ten minutes to power up"); the later shots without a scene; list 3, flag 1
    and 13 clear, flag 2 set, charge under 90 % (a missile dispersed the charge before the first shot): "Black
    Onyx has stopped moving!"; list 3, HP 0 (flag 1): op 91 (the limit cleared) and "It can't be."; list 4,
    event 50: the capture scene, then Black Hole wins. The other list-6 groups only re-arm flags (3, 7) and
    switch the top screen's picture (mode 2: stopped, glowing).

- **Reproduced** (session 81): the map field `satellite` `{ owner, hp, charge }` (seconds), read by
  `dssatellite.ts` from the scripts (the timer list's groups calling `SceneMode_Request(7)` with effect mode 3,
  recogniser `satelliteSceneCall`; owner: event 50's winner) and the ARM9 set-up (`satelliteSetup`: the call
  `ldr r1, =frames; mov r0, #hp; bl` to the function storing +0x14, +0x38 and +0x3C), US and European builds.
  Engine (`satellite.ts`): a silo launched by another team takes one HP (no blast on the map); its fall sets
  `timeLimitCleared` (op 91: `timeUp` refused from then on); a silo launched by the satellite's own team gives
  that team the game; the action `laser` (refused on the owner's team's turns) strikes 80 within two tiles of
  `bestStrikeSite` for the owner (a coin picks funds or HP, own units counted twice). The client counts the
  charge on every turn while the satellite stands (`app/mission-clock.ts`, paused when hidden and during
  dialogue, kept as `SavedGame.charge`), fires at full on the person's free cursor, shows "Satellite 9/9 ·
  Laser 54%" on the top plate, and raises the `satellite` scene moments; a launch on that map needs no tile.
  An action that reached the satellite or fired its laser cannot be undone (the charge is the client's).
  Not reproduced: the top screen's picture of the Black Onyx (the DS draws it on the upper screen).
  CO powers' strike targeting (`bestStrikeSite`) keeps its simplifications (Oozium and units at 1 HP scored
  like the others, no centre-tile point, no site when nothing scores above 0): noted for a later lot.

### 5.4 Victory or Death! and Means to an End (scriptEffects): reproduced (lot 3b, session 79, 16/12/2026)

- **Victory or Death!** (232, + hard): list 1, player 2's turns, any day, while flag 2 is clear (set by
  the second front's victory, never by a script of the main front played alone): `func_ov001_02350d44` =
  `func_020eee1c(13, 5, 100, NULL)`, then 150 frames. `func_020eee1c` starts the task `data_0216928c`
  (`MenuDepth_Push`, `Sound_DimSong`, `func_020eeec8`, the map scroll, `TileEffectTask_StartMissileFall`,
  `Sound_RestoreSongVolume`) with the tile at +0x2C / +0x30, the damage at +0x4A and **effect 1** at
  +0x54; Rachel's Covering Fire starts the same task (`CoveringFire_StartBlast`) with damage 30 and effect
  0. `TileEffectTask_StartMissileFall` hands both to `SiloMissileFall_Start`, and `SiloMissile_Explode`
  hits every tile of offset list 1 (the silo's radius-2 diamond) with `Unit_DamageAtTile` (never below 1
  internal HP, carried units and Oozium skipped), less the Missile Guard rank skill (none in Endless
  Wars), **skipping Black Hole's units when effect bit 0 is set**. So every Black Hole turn leaves every
  other army's unit within 2 tiles of (13, 5) at 1 internal HP.
- **Means to an End** (248, + hard): list 1, player 2's turns, any day, `func_ov001_02351cc8` (day ≠ 0 and
  `HwMod32(day, 6) == 0`): three groups, in this order, each an op 30 on `Ov001_CanSpawnOozium…` to a
  script: op 81 (scroll to the tile), `Ov001_StartUnitTaskAt…` (the unit on the spawn tile, if any, goes
  to `func_020edb84`, the destroy task a battle also starts), `Ov001_SpawnOozium…`
  (`UnitShowTask_CreateAtTile` then `Unit_Spawn(x, y, OOZIUM)`, the current player's), 50 frames. The test
  holds when the weak point object still covers its tile (kind 12 at (9, 11) for (9, 12), 11 at (3, 9) for
  (3, 10), 13 at (15, 9) for (15, 10)), the unit on the spawn tile is not the current player's, and
  Black Hole has a free unit slot (50 per army; the engine has no unit limit). So another army's unit on
  the tile is destroyed and the Oozium takes its place; a Black Hole unit there stops it.
- **Reproduced** as `MapEvent` fields (engine `objectives.ts`, `turn.ts`): `strike` (tile, damage, spared
  army), `whileStructure` (a standing structure covers this tile) and `crush` (destroy another army's
  unit on the tile, counted as lost, routing its army if it was the last). Read by
  `dsscript.ts` (`turnEffects`) with the recognisers `tileBlastCall`, `blastTaskEffect`,
  `dayMultipleCheck`, `objectCoveringCheck`, `unitSpawnCall`, `unitAtTileCall` (`arm.ts`, US and
  European builds); a "flag clear" test holds when no script of the map sets the flag (run records and
  op 79). Victory or Death!: `{ day: 1, player: 1, every: 1, strike: { x: 13, y: 5, damage: 100, spares:
  'blackHole' } }`; Means to an End: three `{ day: 6, player: 1, every: 6, units: [oozium], whileStructure,
  crush }`. Neither map reports `scriptEffects` any more.
