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
| AW1 | the 14 Field Training maps (`aw1:115` … `aw1:128`) | the whole interactive tutorial: Nell's step-by-step guidance (expected action, correction lines), **Olaf's turns played by recorded button presses**, Olaf's and Nell's lines at each turn; only the first lines of the setup script are read today (and they run into the first correction line, "No, not there.") |
| AW1 | the 34 campaign maps and the versus / War Room maps | nothing found: their scripts only hold the start and end scenes (ops 0x12, 0x13, 0x22, 0x32, 0x35, 0x39 around them: to identify, but no game effect seen) |
| AW2 | 15 campaign missions, one scene each | a dialogue scene the reader cannot place: `aw2:138`, `141`, `143`, `146`, `155`, `164`, `165` (normal and hard), `aw2:174:hard` |
| AW2 | — | no scripted enemy turn (op 0x11 appears twice, a single A press, in `aw2:138` and `aw2:139`) |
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
| 0x1D / 0x1E | jump to `ptr` / jump to `ptr` when function `b` says so; in the tutorials `b` = 0x08037EE5 follows a 0x1C test (so 0x08037EE5 is more than the Advance Campaign test: to read) [seen] |
| 0x1F / 0x20 / 0x21 | controller of a player / settings flags / register a sub-script `ptr` for event `a` (0xFF) [seen] |
| 0x22 / 0x25 | lock or unlock the player's input; 0x25 `ptr` (0x082E1FFC, 0x082E1FFE, 0x082E2000) = which actions are allowed [seen] |
| 0x27 | start sub-script `ptr` [seen] |
| 0x28 / 0x29 | arrow on map pixel `a & 0xffff, a >> 16` / arrows off [code] |
| 0x2A | press button `a` then wait `b` frames, variant of 0x11 used for the last press of a scripted unit order [seen] |
| 0x2C … 0x2F | unit / tile highlights during the guidance [seen] |
| 0x37 / 0x38 | change the picture [code] |
| 0x3C | wait for the end of the scripted turn [seen] |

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
