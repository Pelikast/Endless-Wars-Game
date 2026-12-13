# The computer player of Advance Wars 1 and 2 (GBA)

Session 52 (02/11/2026), research only: no gameplay code changed. Session 53 (stage 1 of
`design.md`, also research only) finished the reading: what was **[inferred]** in session 52 is now
read, with a few corrections marked in each file (attack multiplier swapped, modes 2/5/6/7,
forecast luck, fog, mix bits). Why: the owner found that the
computer of AW1 "It's War!" plays in tidy, careful lines even on Easy, nothing like the original
(see `diagnosis.md`). These notes map the original GBA AI so that Normal can become each game's
own AI instead of the Dual Strike port (`packages/ai/src/ds/`, `docs/research/ds-ai/`).

| File | Topic |
| --- | --- |
| `diagnosis.md` | the complaint reproduced (bench), and which code of ours makes the AI hold back |
| `turn.md` | turn state machine, phase tables, unit order, per-unit roll, first action wins, fog |
| `attack.md` | attack choice: candidate scan, forecast with luck, score formula, risk cut-off, attack tile, threat bitmap |
| `move.md` | movement overview and index of the topic files below |
| `modes.md` | unit modes 0-7 (the +0x0b byte), moving toward a goal, stop rules, end step, escape, fallback, sector grid |
| `service.md` | repair / supply states, join when weak, guard, foot joins, APC resupply |
| `foot.md` | captures, silo targets, soldier goals and claims, ride requests |
| `transport.md` | APC, T-Copter and Lander routines (structure) |
| `build.md` | purchases (all steps incl. counter purchase), mode of new units, factory choice, Black Hole factory |
| `profile.md` | the 0x130-byte profile record field by field, and which record is used (AW1, AW2) |
| `power.md` | CO power decisions per CO, AW1 and AW2 |
| `random.md` | every random draw of an AI turn, in order, with its condition |
| `aw1.md` | AW1 counterparts (complete address table), AW1 vs AW2 differences, AW1 campaign profile per mission |
| `design.md` | proposal: Normal = each game's AI, file layout, data, determinism, difficulty levels, plan |

## Sources and confidence

- **AW2**: [aw2bhr](https://github.com/npiriou/aw2bhr) (matching decompilation, ROM `AW2E`
  sha1 `14dd0b22…`). Every AI function exists in `asm/code-0801D390.s` with its address; about
  half of the AI range 0x08057000-0x08063000 is also promoted to C in `src/decomp/c_<addr>.c`
  (unnamed: `sub_<addr>`, `gUnknown_<addr>`). Read on 02/11/2026 from a shallow clone outside the
  repository; ROM tables read from `roms/AdvanceWars2.gba` with small Python scripts (capstone 5).
- **AW1**: no decompilation exists (web search: only a 2020 gist of boot code by ketsuban and a
  static recompilation, AW-Recompiled, with no AI work). AW1's AI was located by structure in
  `roms/AdvanceWars1.gba` (`AWRE`, sha1 `d0a0a4cf…`) and disassembled with capstone; it is the same
  compiled code as AW2 at other addresses (see `aw1.md`).
- **Web** (community, anecdotal, consistent with the code): GBA AI units "won't move until in
  range; luring with an infantry works", "the AI loves going out of its way to attack APCs"
  (Nintendo Life user comment, https://www.nintendolife.com/users/MrRedfield/comments); Advance
  Campaign "Kanbei's Error?": "Fighters don't move until an enemy unit is in range to attack"
  (Atrocious Gameplay wiki, page title "Kanbei's Error? (Advance Wars (Advance Campaign))",
  host not reachable from the session, quoted by the search engine); AW2 TAS notes: "the AI will
  usually always use the CO Power as soon as it's available, unless their Super CO Power is
  significantly charged" (https://tasvideos.org/2497S, quoted by the search engine). No
  community document describes the AI's rules in detail; Wars World News, AWBW and GameFAQs had
  nothing citable in standard search.

Labels used in the notes: **[code]** read in the decompiled C or the disassembly; **[data]** read
in the ROM tables; **[inferred]** a reading of code not fully traced (to confirm in stage 1 of
`design.md`); **[web]** community observation.

## Reproducing the reads

```sh
GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/npiriou/aw2bhr /some/dir/aw2bhr
# function: grep -n "thumb_func_start sub_0805B3F4" asm/code-0801D390.s ; C: src/decomp/c_0805B3F4.c
# AW1 code: capstone Thumb disassembly of roms/AdvanceWars1.gba at the addresses of aw1.md
```

The ROMs stay outside the repository, in `roms/` (ignored by git); nothing from them is committed here
except addresses and a few rule numbers quoted as evidence.
