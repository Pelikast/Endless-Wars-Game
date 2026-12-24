# Headless emulator harness (`tools/research/mgba/`)

Lot D2 of `docs/FEEDBACK-2026-12.md`. A scriptable, headless mGBA that loads the real Advance Wars
ROMs and the researcher's VisualBoyAdvance save states, runs them with scripted key presses,
watches memory writes and instruction addresses, and prints the live unit table. It exists so that
lot E (and later the differential tests of `packages/ai/src/gba/`) can ask the **real game** what it
does instead of reading disassembly: "who writes `0x02017214`?", "what does the computer buy?", "what
are the units after its turn?".

Nothing the tool reads or writes is ever committed: ROMs, saves and states live in `roms/` (ignored
by git), the emulator and its build live in a cache directory outside the repository, screenshots
and dumps go wherever `--screenshot`, `--dump` and `--log` are pointed (use a scratch directory).
Only the harness sources are in the repository.

## 1. Build

```
tools/research/mgba/build.sh        # about 11 s cold on 4 cores, about 1 s to rebuild only the harness
```

- Needs `git`, `cmake`, a C compiler and the zlib and libpng headers (`apt-get install -y git cmake
  build-essential zlib1g-dev libpng-dev`).
- Clones **mGBA 0.10.3** (`git clone --depth 1 --branch 0.10.3`; the proxy blocks GitHub archive
  downloads, not `git clone`) into `$EW_MGBA_CACHE` (default `$HOME/.cache/ew-mgba`), builds a static
  `libmgba` there (`mgba/` source, `build/`, log files `cmake.log` and `build.log`) and links the
  harness into `$EW_MGBA_CACHE/bin/ewmgba` (about 1.4 MB). The cache takes about 95 MB.
- The library has the debugger (`USE_DEBUGGERS`) and PNG/zlib (so that mGBA's own `.ss*` states and
  screenshots work) and nothing else: no Qt, SDL, ffmpeg, libzip, sqlite, lua, editline, GDB stub.
- Why 0.10.3 and not Debian's `libmgba-dev`: the source build works, takes ten seconds and pins the
  version; 0.10.3 has everything needed (ARM debugger watchpoints and breakpoints through
  `mDebuggerPlatform`, `core->saveState`/`loadState`, `rawRead*`). Nothing else was tried or needed.
- `EW_MGBA_TAG` overrides the tag, `EW_MGBA_CACHE` the cache directory.
- `tools/research/mgba/ewmgba.sh ARGS...` runs the binary and builds it first when it is missing.
  After editing a source file run `build.sh` again (the wrapper does not notice changes).
- `tools/research/mgba/selftest.sh [roms-dir]` checks the harness against the researcher's states
  (7 checks, 2 s): the row-offset table, the unit table, the frame compared with the one VBA stored
  in the state (`compare_frame.py`: 99.5% of the pixels identical), and the start of the computer's
  turn. It reads `roms/` of the main checkout (a git worktree has no `roms/`: pass the directory).

Files: `ewmgba.c` (options, run loop), `sgm.c` (VBA state loader), `trace.c` (watchpoints and
breakpoints), `units.c` (AW1 unit table), `inputs/` (key-press scripts that end the player's turn),
`compare_frame.py`, `selftest.sh`, `build.sh`, `ewmgba.sh`.

Speed: about 2,000 frames per second without tracing (the game runs at 60). A write watchpoint costs
one comparison per watched **byte** on every memory access (the debugger checks them one by one):
a 28-byte range is free, 768 bytes slow the run to about 110 frames per second, the hard limit is
4,096 bytes. The emulator is **deterministic**: the same arguments give a byte-identical log.

## 2. Options

`ewmgba --help` prints the list. Numbers accept `0x` hex. Frame numbers count from the first frame
run after the state is loaded (frame 0 = the first). Everything printed as a log goes to stdout, or to
`--log FILE` (screenshots and dumps are separate files).

| option | meaning |
| --- | --- |
| `--rom FILE` | the GBA ROM (required). AW1 US `roms/AdvanceWars1.gba`, AW2 `roms/AdvanceWars2.gba` (both run; the EU ROMs load too, only their unit addresses are unknown) |
| `--sav FILE` | battery save, opened **read-only** and used as a temporary save: the file is never written, whatever the game does |
| `--state FILE` | `.sgm` (VBA, section 3) or an mGBA `.ss*` state. An `.sgm` also carries the battery image, used when `--sav` is absent |
| `--frames N` | frames to run (default 60); `0` loads and inspects without running |
| `--press F:KEYS[:H]` | hold the keys from frame F for H frames (default 4). Keys: `A B SELECT START RIGHT LEFT UP DOWN R L`, joined with `+` (`10:A+UP:3`). Repeatable |
| `--input FILE` | the same, one `F:KEYS[:H]` per line, `#` starts a comment (`tools/research/mgba/inputs/`) |
| `--poke F:A:V` | write the byte V at address A just before frame F runs (a control experiment: force a flag); repeatable |
| `--until-change A:S` | stop at the first frame whose end shows a different S-byte (1, 2 or 4) value at address A; prints `changed: frame=... [A] old -> new` |
| `--stop-after-hits N` | stop after N watchpoint or breakpoint hits (exact: the run stops inside the frame) |
| `--watch-write A[:L]` | log every write to `[A, A+L)`; repeatable (see the cost above) |
| `--break A` | log when the instruction at A is about to run (Thumb addresses without the +1); repeatable |
| `--log-words A,B,..` | up to 16 extra 32-bit words printed at every hit |
| `--units`, `--units-on-hit` | print the unit table at the end, and/or at every hit |
| `--units-base A` | address of the 12-byte records for a ROM whose layout is not built in (section 5) |
| `--dump A:L[:FILE]` | at the end, L bytes from A to FILE, or as hex on stdout (reads the CPU's view, so EWRAM `0x02000000`, IWRAM `0x03000000`, I/O `0x04000000`, VRAM `0x06000000`, ROM `0x08000000` all work) |
| `--screenshot FILE`, `--screenshot-at F:FILE` | PNG of the final frame, or of the frame about to run at F (repeatable) |
| `--save-state FILE` | write an mGBA state (PNG-wrapped: opens in mGBA itself and in `--state`) |
| `--log FILE` | send the log (hits, `ran`, `final`, units) to FILE |

Log lines (all `key=value`, parse with a regular expression):

```
frame=1012 write pc=0x0801D22C lr=0x0801DB6D addr=0x02017214 old=0x12 new=0x0 [0x030035F0]=0x02015340 ...
frame=1506 break pc=0x08067188 lr=0x08066F3B r0=0x8066F37 r1=0x1 r2=0x14 r3=0x10 sp=0x03007BB0 ...
changed: frame=430 [0x030051B0] 0x0 -> 0x1
ran 1500 frames (core frame counter 1501)
final pc=0x00000184 cpsr=0x80000092
```

- `write`: `pc` is the address of the **storing instruction**, `lr` r14 at that moment, `addr` the
  accessed address, `old` the memory value before (at the access width), `new` the **register value
  being stored**: a byte store of `0xFFFFFFFF` writes `0xFF`. The log line is printed before the
  write happens. Writes by DMA are not seen (only CPU stores).
- `break`: printed before the instruction at `pc` executes; `r0-r3`, `sp` are the values then.
- `final pc` may lie in the BIOS (`0x18`, `0x184`: the interrupt vector and the BIOS interrupt
  handler) when the run ends inside an interrupt: that is normal, mGBA runs a built-in BIOS.
- Example, list the first unit moves of the computer's turn: `--input inputs/end-turn-ghost-city.in
  --frames 1500 --units-on-hit --break 0x08064278`.

## 3. State loading

### mGBA states

`--state X.ss1` loads an mGBA state (PNG-wrapped as written by mGBA, or raw). With `--sav` the
battery file is used, otherwise the one stored in the state. `--save-state` writes them.

### VisualBoyAdvance `.sgm`

mGBA has no importer (its Qt "save converter" only extracts battery data), so `sgm.c` parses the
VBA(-M) state itself, from the file layout and checked against the supplied files, and writes the
values into an mGBA state that mGBA then loads (`core->loadState`).

Version **10** (all three supplied states; VBA 1.8 / VBA-M 2.x): gzip-compressed, little-endian,
2,102,280 bytes once inflated.

| offset | content |
| --- | --- |
| `0x000` | `i32` version (10), `u8 title[16]` = ROM bytes `0xA0..0xAF` (checked against the ROM), `i32` uses-BIOS (0) |
| `0x018` | `u32 reg[45]`: r0-r15, CPSR, SPSR, then banked registers (IRQ 18-20 = r13, r14, SPSR; user r13/r14 26-27; SVC 28-30; ABT 31-33; UND 34-36; FIQ r8-r14 37-43, SPSR 44) |
| `0x0CC` | 77 `u16` I/O registers kept as variables (DISPCNT ... COLY, the four DMA blocks, the four timer pairs, KEYINPUT, IE, IF, IME), then 113 bytes of scalars: halt state, LCD ticks, per timer (on, ticks to overflow, reload, clock shift), DMA source/destination pointers, N C Z V flags, ARM/Thumb, IRQ enable, `armNextPC` (the **next instruction to execute**), mode, save type |
| `0x1D7` | `i32` stop state, `i32` IRQ ticks (v11+: 32 more bytes of DMA state, v12+: 4 more) |
| `0x1DF` | IWRAM 32 KiB, PRAM 1 KiB, EWRAM 256 KiB, VRAM 128 KiB, OAM 1 KiB, the last frame as 241 × 162 pixels of 32 bits (the frame starts at pixel row 1), the raw 1 KiB I/O block |
| then | EEPROM block, flash block (state, read state, size, bank, 128 KiB image), sound, cheats, RTC: only the flash image is read, the rest is ignored |

**Restored**: the whole CPU (registers, banks, flags, Thumb bit; the pipeline is refilled from
`armNextPC`; a pending interrupt is re-armed; the halt flag), EWRAM, IWRAM, palette, the first 96 KiB
of VRAM (mGBA mirrors the rest), OAM, every I/O register, the timers (counter, reload, prescaler,
cycles to overflow), the DMA pointers of waiting transfers, and the battery image. Versions 11 to 13
are parsed from the documented layout with a warning (no sample exists to verify them); other
versions are refused.

**Validation** (`selftest.sh`): after loading `…-01_ghost-city….sgm` and running one frame, 99.5% of
the 38,400 pixels equal the frame VBA stored in the state; 60 frames later the game still runs (the
cursor blinks, the map is the 19 × 12 Max Strikes map, the row-offset table at `0x02019E7A` reads 0,
19, 38 ... 209, 216, 234 as noted in `docs/FEEDBACK-2026-12.md`, the property grid at `0x02017132`
holds the property indices); the other two states render their maps (the test map, Lands End) too.

**Known limits**
- mGBA and VBA are not cycle-identical (VBA: 1,008 cycles of drawing then 224 of HBlank per line;
  mGBA 960 and 272; the loader shifts the current line by 48 cycles). A loaded state therefore
  **diverges from what VBA would have done**: use it to ask "what does the game decide from this
  position", not to replay the researcher's game. The game's own RNG state is in IWRAM and is
  restored, the game seeds it from its own frame counter.
- Not restored: audio internals (FIFO, channel phases: the sound resumes cleanly), a DMA transfer in
  flight (v10 does not save one), flash/EEPROM command state (assumed idle), RTC.
- FIQ mode, EEPROM games without `--sav`, and states of other games are refused. States of other
  Advance Wars ROMs were not tried (none supplied).

## 4. AW1 (US, `AWRE`) RAM facts

Established with this harness unless marked. Confidence: **high** = matches code and observed
behaviour in several states, **medium** = observed, meaning inferred, **low** = a guess.

| address | meaning | confidence |
| --- | --- | --- |
| `0x02019F34` | unit table: 4 armies × 64 slots × 12 bytes; record address = `0x02019F34 + 12 × (64 × (army − 1) + slot)`, slot 0 unused. Found in the AI queue code (`0x08064278` loads `*(0x08282C2C)`, then `12 × id`) | high |
| `0x03004310` | settings block (`docs/research/gba-ai/aw1.md`): byte `+0x33+p` army id, `+0x38+p` controller (1 human, 2 computer, 0 none), `+0x3D+p` CO, `+0x42+p` team, p = 1..4 (army 1 = unit table army 1) | high |
| `0x030051B0` (u16) | AI turn state machine of `0x080681AC`: 0 idle / turn start, 1 next phase, 2 per-unit queue, 3 playing the recorded action, 5 purchases, 4 end of turn. A turn reads 0 → 1 → (2 1)* … → 5 → 4 → 0 | high |
| `0x030036AC` (u16), `0x03004870` (u8) | active player 1-4 (1 → 2 → 1 across the computer's turn in all three states). The code at `0x080352C0` indexes with `0x030036AC` | high for the value, medium for which one the game reads |
| `0x03004420` (u8) | day counter, 1-based: 1 → 2, 8 → 9, 2 → 3 after one full round in the three states | medium (found by RAM diff, no code read) |
| `0x030035F0` / `0x03003600` | AI candidate buffer pointer (`0x02015340`, as noted in `FEEDBACK-2026-12.md`) / the word at `0x03003600`: `0x0201804A` at every hit seen in Max Strikes (its meaning is lot E's question) | high (values observed) |
| `0x02019E7A` | row-offset table (u16): 0, 19, 38 … 209 for rows 0-11, then 216, 234 (Air Ace's rows 12-13) | high |
| `0x02017132` | property-index grid (signed bytes) | high (as noted) |
| `0x0201AB34` | army records, 0x68 bytes each (army 0 = neutral; pointer cell `0x08282C30`): `+0x00` funds (u32), `+0x0C..+0x0F` property counts (bases, cities, airports, ports; **0 for army 0**), `+0x10` total properties (army 0: all the neutral ones). The AI's purchase code reads these (`build.md` § 4.1) | high (lot E2) |
| `0x030050DC` (u8) | search class of the unit the AI is evaluating: 2 land, 4 air, 6 sea (set per unit at `0x08061A52`) | high (lot E2) |

### Unit record (12 bytes)

Same layout as the AW2 AI's records (`gba-ai/turn.md`), verified field by field against screenshots
and the computer's turn (units move, burn fuel, flags and rolls change).

| offset | size | meaning | confidence |
| --- | --- | --- | --- |
| `+0` | u8 | type, **Dual Strike numbering, 1-based**: 1 infantry, 2 mech, 3 md tank, 5 tank, 6 recon, 7 APC, 10 artillery, 11 rockets, 14 anti-air, 15 missiles, 16 fighter, 17 bomber, 19 B copter, 20 T copter, 21 battleship, 22 cruiser, 23 lander, 24 sub (`UNITS` of `packages/rom/src/gba.ts`; **not** the 0-based list sketched in the lot's brief). 0 = empty slot (slots freed by destroyed units are reused by later purchases) | high |
| `+1` | u8 | flags: bit 0 (`0x01`) set once the unit has acted this turn; `0x08` aboard a transport (a unit loaded in play reads `0x0B` while it rides, `gba-ai/attack.md` § 5); `0x10` seen on a transport with cargo; `0x04` seen on a battleship that did not move (probably "waiting") | bits 0 and 3 high, rest low |
| `+2`, `+3` | u8 | x, y (0-based) | high |
| `+4` | u16 | bits 0-6 = HP 0-100 (displayed HP is the tens digit rounded up); bit 7 is set on tanks, artillery, battleships, anti-air and mechs but not on md tanks, rockets, subs, copters, infantry or APCs (meaning unknown); bits 8-11 = ammunition, see below; the bits above held `5` on an infantry that was capturing (`0x5064`): probably capture progress | HP high, rest low |
| `+6` | u8 | bits 0-6 = fuel 0-99 (full tank = the type's maximum); bit 7 set on a rocket launcher in the turn it fired (`0xB2`) | fuel high, bit 7 low |
| `+7`, `+8` | u8 | 0 in every sample | unknown |
| `+9` | u8 | service state: `0x08` on infantry and mechs standing on a property in the computer's turn | medium |
| `+10` | u8 | this turn's roll (`rand() % 100`); 0 for units of an army that has not played, new values each turn | high |
| `+11` | u8 | AI mode: 0-4 seen (0 = placed unit, no roll); a bought unit gets its mode when it is created (an anti-air bought in state 09 has mode 2) | high |

Ammunition: bits 8-11 of `+4` drop by one per shot (a rocket launcher fired: 3 → 2) but a full unit
reads **half** its maximum, rounded down (tank 4 for 9, md tank 4 for 8, rockets 3 for 6, mech 1 for
3, an anti-air just bought 4). So the field is not the raw count in the table of `aw1.json`; the
scale is unresolved (probably half units that the game doubles for display and does not move by
less than one). `--units` prints `ammoRaw=` for that reason. When comparing with the port, compare
**changes** (fired or not) rather than values until this is settled.

## 5. Recipes for lot E

All commands assume `EW=tools/research/mgba/ewmgba.sh`, `R=<repo>/roms` (the main checkout holds
the ROMs), `S=$R/saves`, and a scratch directory for logs (`/tmp/claude-0/s/.../scratchpad` in
these sessions). The `.in` files in `tools/research/mgba/inputs/` end the player's turn by menu and
then tap A to skip dialogue; frame numbers below depend on them.

### (a) Max Strikes ghost city: who writes `0x02017214`?

```
$EW --rom $R/AdvanceWars1.gba --state $S/AW1_Max_strikes-01_ghost-city_after-Air-Ace.sgm \
    --frames 1500 --input tools/research/mgba/inputs/end-turn-ghost-city.in \
    --watch-write 0x02017214 --watch-write 0x02019E7A:28 \
    --log-words 0x030035F0,0x03003600 --units --log $SCRATCH/ghost.log
```

Add `--watch-write 0x02017200:64` to see the neighbours (slower), `--watch-write 0x030051B0:2` to see
the AI state machine. What it produced here (run twice, identical, 1,500 frames, a few seconds):

- The player's turn ends at about frame 95, Olaf's dialogue is skipped, the computer's turn starts
  at **frame 998** (`0x030051B0` 0 → 1, `pc=0x0806832E`), the purchase step is at frame 1466 and
  the turn is over at frame 1473 (state 4 → 0).
- **`0x02017214` is written twice**, both by **`pc=0x0801D22C`** (a `strb r4,[r0]` in the loop of the
  fill routine `0x0801D1BC`) with **`lr=0x0801DB6D`** (the `bl 0x0801D1BC` at `0x0801DB68`):
  frame 1012, `old=0x12 new=0x0`; frame 1013, `old=0x0 new=0x0`. At both,
  `[0x030035F0]=0x02015340` and `[0x03003600]=0x0201804A`.
- With the wider watch (`0x02017200:64`) the same instruction makes 41 writes between `0x02017210`
  and `0x0201721C` in frames 1010-1019 (first at frame 1010: `0x02017215 old=0xFF new=0x0`; at frame
  1012 `0x02017212 old=0x11 new=0x0` then `0x02017214 old=0x12`), from two call sites of `0x0801D1BC`:
  `lr=0x0801DB6D` (the `bl` at `0x0801DB68`, fill value 0, most hits) and `lr=0x0801DB8F` (the `bl` at
  `0x0801DB8A` after `movs r3,#0xff`, fill value 0xFF). The first one is the researcher's "first row
  loses `0x11` and `0x12`".
- The **row-offset table `0x02019E7A..0x02019E95` is never written** during these 1,500 frames.
- The computer's units move as expected (e.g. a tank 70 → 64 fuel for 6 squares, flags `0x01`).

That is where lot E starts; the cause (why the current grid is still the property grid, who calls
`0x0801DB68`) was not investigated.

### (d) A War Room map from the battery save (lot E2, Ring Islands)

`AW1_Max_strikes.sav` has the War Room open with every map listed. From a cold start, key presses by
frame (`--sav` the save, no state): `700:START:4` (title), `1050:A:4` (main menu, the cursor is on
Campaign), `1200:UP:4`, `1260:A:4` (War Room), then 18 × `DOWN:3` every 14 frames from 1400 (Spann Island
is map 0 of 20; Ring Islands is the 19th), `1700:A:4` (map), `1800:A:4` (CO: the cursor is on the 4th portrait,
Nell, whatever the CO of the save), `1900:A:4` (start). The player's day 1 is ready at about frame 2300 (HUD
G 11000): `--save-state d1.ss1` there, no need to repeat it. Ending the turn from that state:
`10:B:2 25:A:2 40:DOWN:2 48:DOWN:2 56:DOWN:2 64:DOWN:2 75:A:2` (menu Unit / Intel / Save / Options / End),
then `A:2` every 40 frames to skip the dialogue; from a state saved at a day change (`--until-change
0x03004420:1 --save-state`) wait for the banner first: the same keys shifted to 250-360. A round (the player's
`End` to the next day counter change) takes 800 to 2,300 frames, the two armies play in about 1,100.
`--units` at the stop prints both computer armies; `--break 0x08064DA4` (Lander phase), `0x08064EE0` (empty
Lander goes home), `0x08066F74` (soldier cap), `0x08067188` (one purchase attempt) show what they decide.
The port's seed differs from the game's dice, so compare rules (positions of units that do not depend on
rolls, purchases that do not), not whole games.

### (b) What the computer buys

```
$EW --rom $R/AdvanceWars1.gba --state $S/AW1_Max_strikes-10_Lands-End_counter-build.sgm \
    --frames 1600 --input tools/research/mgba/inputs/end-turn-10.in \
    --break 0x08067188 --units-on-hit --log $SCRATCH/buy10.log
```

(`…-09_test-map…` with `inputs/end-turn-09.in` works the same.) `0x08067188` is entered once per
purchase decision (state 5 of `0x030051B0`); `--units-on-hit` prints the unit table **before** each
call, so the purchases are the new records between two consecutive tables (and after the last hit:
add `--units`). Results here: Lands End: **8 hits** (frames 1506, 1524, 1535, 1537-1541), the army-2
unit count 13, 14, 15, 15 …, so the first two calls bought a unit each (an anti-air in slot 11 and
a B copter in slot 12 at the end of the turn), the other six bought nothing; test map: 1 hit (frame
873), one anti-air (slot 14, 4 ammo, 60 fuel, mode 2) bought. Funds: the army record's first word,
`0x0201AB34 + 0x68 × army` (army 2: `0x0201AC04`, 18000 and 19000 at the first call; a purchase writes it
at `pc=0x0802410E`); `--log-words 0x0201AC04,0x0201AC20` also logs the CO (`+0x1D`) and the power state
(`+0x1E`, 1 = CO Power on: Olaf's Land's End army has it on when it buys, which adds 10 to its firepower).

**Attacking first (lot E5).** The states stop while the player's unit is choosing a target, so
`inputs/attack-artillery-10.in` and `attack-infantry-10.in` (Land's End: A, or RIGHT then A), and
`attack-artillery-09.in` and `attack-antiair-09.in` (test map: walk the cursor to the Md Tank, move,
Fire) attack and then end the turn. Add `--stop-after-hits 1 --units-on-hit` for the table the first
purchase sees, and `--break 0x080698BC --log-words 0x03005070,0x03005074,…` for the threat table
(u16 per type, signed). The luck of the attack depends on the frame of the last A (see the header of
`attack-antiair-09.in`).

### (c) Comparing with the port

1. Load a state, run to the moment of interest (`--until-change 0x030051B0:2` stops at the turn
   start; `--break` stops nothing, it logs), and write the table with `--units --log FILE`.
2. The port's input is a `GameState` (`packages/engine`) built from the same position: armies from
   the `army N:` header lines (id, controller, CO), each `unit` line gives `type` (map the
   Dual Strike id to the engine's `UnitTypeId` with `UNITS` of `packages/rom/src/gba.ts`), `x`, `y`,
   `hp`, `fuel`, and the capture and ammunition fields only after the open points of section 4 are
   settled. Terrain, funds and properties come from the map data (`--dump` of the grids at
   `0x02015340..` or from the ROM reader), the day from `0x03004420`.
3. Run the port's AI turn (`packages/ai`, the GBA AI at Normal) from that state and compare the
   **decisions** (moves, attacks, purchases) with the emulator's: log the game's end-of-turn table
   with `--until-change 0x030051B0:2` after the turn (the state returns to 0 at frame
   `= turn end`), or with a `--break` at the end function `0x080684E8`. Match units by army, slot
   (slot = purchase/creation order) and type; the roll at `+10` and the mode at `+11` are the inputs
   the port derives from its seeded streams, so differences there are expected: compare the
   positions, HP, fuel and the purchases.
4. Because mGBA is not cycle-identical to VBA (section 3) the game's own RNG seeds differ from the
   researcher's run: do not expect the same dice, only the same rules.

### (e) AW2: does the luck lock lock anything? (22/12/2026)

AW2 US, from power-on (there is no save state for it). The campaign only opens on its first mission, so a
**scratch** copy of the ROM gets the wanted mission's entry over the first one (table of `0x5C`-byte
entries, game index 1 at file offset `0x5C77FC`; entry 138 is Cleanup). Only that table entry changes: the
mission's own scripts and map run, the battle code is the game's.

```
python3 -I -c 'import sys; d=bytearray(open(sys.argv[1],"rb").read()); t,n=0x5C77FC,0x5C
s,o=t+(int(sys.argv[3])-1)*n,t+137*n; d[o:o+n]=d[s:s+n]; open(sys.argv[2],"wb").write(d)' \
    $R/AdvanceWars2.gba $SCRATCH/nw.gba 151          # 151 Nature Walk; 159 Foul Play
I=tools/research/mgba/inputs
$EW --rom $SCRATCH/nw.gba --input $I/aw2-new-campaign.in --frames 8100 --save-state $SCRATCH/map.ss1
$EW --rom $SCRATCH/nw.gba --state $SCRATCH/map.ss1 --input $I/aw2-nature-walk-day1.in --frames 2200 \
    --watch-write 0x03003FC6 --save-state $SCRATCH/day1.ss1
$EW --rom $SCRATCH/nw.gba --state $SCRATCH/day1.ss1 --input $I/aw2-nature-walk-attack.in --frames 700 \
    --save-state $SCRATCH/target.ss1
$EW --rom $SCRATCH/nw.gba --state $SCRATCH/target.ss1 --press 20:A:3 --frames 600 \
    --units-base 0x02022684 --units --break 0x08024C58 --break 0x08024D82
```

Change the frame of the last `--press` to get other dice; add `--poke 0:0x03003FC6:0` for the control.
Foul Play is the same with `aw2-foul-play-day1.in` (1200 frames) and `aw2-foul-play-seam.in` (250 frames);
read the seam's HP with `--dump 0x020289F9:1` and the damage with `--dump 0x030013DC:2`.

| address (AW2 US) | meaning |
| --- | --- |
| `0x02022684` | unit table: the same 12-byte records as AW1, 64 slots per army (`--units-base`; the `army N:` header lines read AW1's settings block and are meaningless here) |
| `0x03003FC6` | luck lock byte (settings struct `0x03003FC0 + 6`): set by `0x0801987C` from the opening script (frame 1749 of the Nature Walk day-1 run, 459 of Foul Play's), zeroed at `0x08034808` when a mission is prepared |
| `0x08024C58` | one strike: `r0` combatant, `r1` 1 for the counter, `r2` the argument the lock tests (luck is skipped only when it is 0 and the byte is set) |
| `0x080251BC` | a battle: `r0` attacker id, `r1` target id (0: not a unit). Called from `0x0802B476` (the player's forecast), `0x08041A20` (the real attack) and `0x080589B4` (the computer's estimate) |
| `0x08024D82` | `r0` = the good luck just drawn |
| `0x020289F9` | HP of Foul Play's pipe seam at (5, 16) |

Results (ten confirm frames each: 20, 21, 22, 23, 27, 31, 37, 41, 53, 67):

- **Unit against unit** (Nature Walk, the tank of (3, 24) moved to (5, 23) against the tank at (6, 23),
  forecast 39%): the routine gets `r2 = 1` for both strikes and luck is drawn. With the byte at 1, target
  HP 54, 57, 61, 57, 61, 54, 55, 61, 54, 54 and attacker HP 72, 71, 64, 71, 64, 72, 71, 64, 71, 68. With the
  byte forced to 0: exactly the same twenty values. The computer's three attacks of its day 1 go through the
  same call and draw luck with the byte at 1.
- **Unit against pipe seam** (Foul Play, artillery against the seam, forecast 40%): `0x080252A6` passes
  `r2 = 0`. Byte 1: no draw; byte 0: one draw per call. The damage is 40 and the seam ends on 59 HP in all
  twenty runs: the caller overwrites the result with the value without luck.

So the flag the 14 missions set has no effect on damage (`scripts-audit.md` § 2).

### (f) Battle Mystery! and another AW1 map from a new campaign (23/12/2026)

Work on a scratch copy of the ROM only. Map entries are at `0x082873EC + (id + 1) × 0x3C`; copying the entry of
156, 157 or 158 over the one a reachable mission uses (It's War!) opens that map from Campaign > New with
the researcher's battery save. Advance Campaign: the flag byte `0x03003200` is written again by the game, so
patch its reader instead (`0x08037EE4`: `movs r0, #1; bx lr`). Runs are deterministic: the same inputs give the
same dice. The player's End Turn entry is the menu's last; on 157 the cursor starts on a unit, move it down
first or the menu does not open. Not done: 158 (Sami), whose turn was never ended.
Unit positions: `docs/FEEDBACK-2026-12.md`, lot K.

### (g) AW2: what a destroyed seam becomes (23/12/2026)

From (e)'s Foul Play run, `--poke` the seam's HP `0x020289F9` to 1, then fire: the terrain window reads "Plain",
one defence star, and the tile's code in the map (`map + 0x1432`) is 1.

### (h) AW1: mission end conditions (essential units, day limits, rout) (23/12/2026)

As in (f): copy a map's entry (`0x082873EC + (id + 1) × 0x3C`) over It's War! in a scratch ROM and start
Campaign > New with the battery save (`700:START`, `1050:A`, `1350:A`, `1600:UP`, `1660:A`, then `A` every
40 frames through the dialogue). For short tests, edit the copied map's unit list in the scratch ROM
(flags byte 3, HP byte 4, fuel byte 6: a copter with 1 fuel crashes at the start of its owner's day 2;
day-2 scenes need more `A` presses before the menu). Read `--dump 0x030033A4:1` (army that lost its
essential units), the army record `0x0201AB34 + 0x68 × army` (`+0x12` reason, `+0x14` day of defeat),
`0x0300357C` (game state, `0x0F` once the mission is over) and `0x03004314` (settings +4).

| what | where (AW1 US) |
| --- | --- |
| unit line byte 3 copied to the record's flags (`+1`) | `0x08018958` |
| unit destroyed (by index; then its cargo, same routine) | `0x080242E0`, which calls `0x0802AB00` first |
| `0x40`: the unit's army loses; `0x80`: loses once no other unit of the army (slots 1-50) has `0x80` | `0x0802AB00` |
| join: the standing unit's type is zeroed directly (no flag test, the mover keeps its own flags) | `0x08026470` |
| per-army defeat, in order: essential (reason `0x20`), yield (`0x10`), rout (`1`), HQ (`2`) | `0x08028914` |
| rout (settings +4 bit 0) and HQ (bit 1) | `0x08028850`, `0x080287BC` |
| settings +4 = 3 when a mission is prepared; script op `0x20` overwrites it | `0x08034BFC`, `0x08017F10` |
| op `0x35`: resumes only when the day **equals** `a >> 16` and the player is `a & 0xFFFF`, at the banner | `0x08017CEC` |
| "player 1 / 2 wins" (the other teams are defeated, reason `0x10`) | `0x08018DB9`, `0x08018DC9` (`0x08018D58`) |

Seen on screen: an army of either side loses when one of two `0x40` units crashes, or when the second of two
`0x80` units does (not the first); a computer attack that kills a `0x40` unit ends the mission at once;
with settings +4 = 2 a player left without units plays on. Day limit: on Max's Folly! (133), `--poke` the
day `0x03004420` to 5 before ending the turn: the player wins at the banner of day 6 (poked to 4: nothing).

### (i) AW2: a War Room map with a computer army, army record 0 (The Trident, 23/12/2026)

As (e), with entry 131 (The Trident) copied over the first campaign mission (`... $SCRATCH/tri.gba 131`).
A War Room entry has no opening scene: the `aw2-new-campaign.in` run (8100 frames) already stands on day 1
with the map menu open (from its state, `--press 10:B:3 --frames 200 --save-state $SCRATCH/map0.ss1` closes it). Both armies are then human: give army 2
to the computer by poking the controller in the settings block and in its army record on the first run.

```
$EW --rom $SCRATCH/tri.gba --state $SCRATCH/map0.ss1 --poke 0:0x03003FFA:2 --poke 0:0x02023317:2 \
    --press 30:A:3 --press 60:UP:3 --press 90:A:3 --frames 2500 --save-state $SCRATCH/day.ss1 \
    --break 0x08060894 --break 0x080608DA --log-words 0x02023290,0x020232CC,0x02023308,0x02023294 \
    --units-base 0x02022684 --units --dump 0x02023284:0xB4
```

The three presses end the player's turn (A on the HQ, UP to End, A) and the computer's turn follows; run
the same command from `day.ss1`, without the pokes, for each further day. `0x080608DA` is reached once the
army has its five soldiers, with `r0` = `sub_08061DA8(0)`.

| address (AW2 US) | meaning |
| --- | --- |
| `0x02023284` | army records, 0x3C bytes each, army 0 = neutral (pointer cell `0x08499598`): `+0x00` funds, `+0x0C..+0x0F` property counts (never filled for army 0), `+0x11` army 0's count of neutral properties (inferred: it falls as they are captured), `+0x1B` controller (2 computer) |
| `0x03003FF9` + army − 1 | controller of army 1 to 4 in the settings block `0x03003FC0` (1 human, 2 computer) |

Results: `build.md` § 4.1.

### (j) Moving units on the map (AW1 and AW2, 24/12/2026)

AW1 state 09 (B-Copter, Md. Tank) and state 01 (Infantry); AW2's Nature Walk from power-on (Tank at 3,24): a move
against the army's resting side, a screenshot every few frames. Same in both games and for the three kinds of unit:

- a moving unit has animated drawings of its own by heading: side (facing left, mirrored for right), down (front
  view), up (back view);
- the action menu keeps the drawing of the last step, horizontal or vertical;
- after the order (Wait) the greyed resting drawing shows, on the army's resting side;
- B at the menu puts the unit back, still selected, animated sideways towards its resting side, as before the move.

## 6. Limits and doubtful points

- The harness has been exercised on AW1 US with the three supplied states and on AW2 US from power-on
  (§ 5 (e), with `--units-base 0x02022684`); the EU ROMs boot but `--units` needs `--units-base` and a
  layout check.
- `--units` prints raw `ammoRaw`, `w4` and `b6` for exactly the fields whose meaning is unsettled.
- A state's key press script is timing-sensitive: the menu positions in `inputs/` were found by
  looking at screenshots (`--screenshot-at`); a changed start state needs its own script.
- `--until-change` samples at the end of each frame; for exact timing use a `--watch-write`.
- Watched ranges are per byte; very wide ranges are slow. DMA writes are invisible to the watch.
