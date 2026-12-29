# European ROMs and language of the game texts — plan (session 62, 09/12/2026)

*A dated plan and journal. It was carried out: the three European versions are read by the published game.
The current state is in `docs/PLAN.md`, the findings on the ROMs in `docs/research/regions.md`.*

The owner's request (09/12/2026): to be able to import the **European ROMs** of the three games, and
to **choose the language of the dialogues** (missions, etc.) among those of the ROM. Before linking
Netlify, configuring the public repository and publishing the Reddit message (`docs/RELEASE.md` § 5).

## 1. Starting point (read in the code on 09/12/2026)

- `packages/rom/src/index.ts` recognises a game by its header and **refuses** anything that is not
  the North American version (`TESTED_CODES`: `AWRE`, `AW2E`, `AWRE` for DS; error `unsupported`).
- The readers already find many tables **by their content** (map table, pointers), but about 100
  hard-coded addresses remain, spread over around twenty files (GBA dialogues, AW1, images and sounds,
  DS animations), and **English** anchors (AW2's text table is found by the string "Plain").
- Texts coming from the ROM: mission names, dialogues, and a few images that carry text (battle lines,
  capture map, "TRAP! / SUPPLY" labels, DS power banner). The US DS ROM contains only the `_lang_E`
  files. Unit, terrain and CO names come from the interface (six languages), not from the ROM.
- The client **keeps the ROM on the device** and re-reads it by itself when a reader changes
  (`apps/web/src/rom/import.ts`, `staleRoms`): the same mechanism can serve to change the
  language.
- Mission leaderboards: the map is reduced to what is played (`romFreeMap`, without text) then hashed;
  the leaderboard shows the fingerprint **of the majority of players**. Two regions whose map is
  identical therefore share their leaderboard; a different map in Europe would be left out of it.
- The numeric rules (`packages/engine/data`) are those of the US ROMs and serve the server:
  they do not depend on the player's ROM.

## 2. What the owner must provide

The European ROMs, **one per game** (we can start as soon as the first one; each game is handled separately):

| Game | File to drop | Expected header code |
| --- | --- | --- |
| Advance Wars (Europe) | `AdvanceWars1-EU.gba` | `AWRP` (to be confirmed) |
| Advance Wars 2 (Europe) | `AdvanceWars2-EU.gba` | `AW2P` (to be confirmed) |
| Advance Wars: Dual Strike (Europe) | `AdvanceWars3-EU.nds` | `AWRP` (to be confirmed) |

- **Where**: outside any code repository, with the other working ROMs; a session places them in
  `roms/` (ignored by git). **Never in the public repository `Endless-Wars-Game`.**
- A large file can be supplied as a `.zip`.
- Optional: a `.sav` save of each European version (Design Room maps).
- The Japanese versions remain outside this workstream.

## 3. Proposed decisions (reversible; to be confirmed by the owner if one is a problem)

1. **One ROM per game on the device.** Importing the European version of a game replaces the US
   version of the same game, and vice versa. Progress and records are kept (same missions).
2. **"Game text language" setting** in Options (Essential tab): "Automatic" (the interface language if
   the ROM has it, otherwise English) or a language of the ROM. The row appears only if an imported ROM
   has several languages. Changing the language re-reads the ROM on the device (a few seconds); a game
   in progress keeps the texts it started with.
3. **Portuguese**: none of these ROMs has it (to be confirmed); the interface stays in
   Portuguese, the dialogues in English.
4. **Rules and leaderboards unchanged**: the figures remain those of the repository. If a European
   ROM has other figures or a different map, it is noted and submitted to the owner, nothing is
   changed on our own initiative.
5. **Images that carry text**: they follow the chosen language when the ROM has them per language.
6. The refusal message remains for the Japanese versions ("not yet supported").
7. **Mission whose map differs in Europe** (owner's decision, 09/12/2026): **one leaderboard per
   version of the map** (`awds:160` and `awds:172`); the other missions have the same fingerprint in
   both versions, hence a common leaderboard.

## 4. Plan by steps, agents and effort levels

The orchestrator (this session) splits the work, reads each diff as an adversary, merges,
runs the full checks and publishes. The agents each work in their own worktree.

### Step 0 — without a European ROM (started on 09/12/2026)

| Batch | Agent | Work |
| --- | --- | --- |
| 0a | Opus, high effort, read-only | **Inventory of what depends on the region** in `packages/rom`: every hard-coded address, every English anchor, every assumption about encoding or language, file by file, with the way to find it by content. Result: `docs/research/regions.md`, the checklist for steps 1 to 3. |
| 0b | Sonnet, high effort | **Text language, from the reader to the screen**: `RomInfo.languages`, language option of `readRom`, language kept with the ROM, setting, re-reading when it changes, Options row, texts in the six languages, tests. With the US ROMs: a single language, row hidden, identical extraction. |

### Steps 1 to 3 — one per game, on the arrival of its ROM (in parallel if all three arrive together)

Recommended order if they arrive one by one: **AW2** (decompilation available, texts by number), then
**Dual Strike** (files per language, but the decompilation is that of the US version), then **AW1**
(no symbols; the European version, released a year later, is probably built differently from the US
one: this is the unknown of the workstream).

Each game agent (**Opus, high effort**; very high for AW1 if the reconnaissance step shows another
engine) follows the same path:

1. **Reconnaissance** (nothing is modified): header, size, languages present, tables found or not by
   the current readers, rules figures compared with those of the repository (`tools/extract`), maps
   compared one by one with the US version (`romFreeMap` fingerprints). Report to the orchestrator
   before writing code: if there is a difference in rules or maps, it goes up to the owner.
2. **Region-independent readers**: replace English addresses and anchors with content anchors,
   changing nothing for the US ROM (extraction golden reference **identical**, tests green).
3. **Texts**: tables per language, encoding of accented letters to Unicode, mission names,
   dialogues; then the images with text.
4. **The rest of the kits** on the European ROM: graphics, sound, battles, interface, saves.
5. **Proof**: tests with the European ROM (skipped without it), lines added to the extraction golden
   reference, all missions played computer against computer (`golden:soak`), reader version
   incremented.

### Step 4 — integration (orchestrator, plus a Sonnet agent at medium effort for the texts)

Refusal message and help of the import screen (six languages), `README.md` and `CONTRIBUTING.md`
(supported versions), `docs/research/README.md`, `docs/ENGINEERING.md` (names of the test ROMs), CI
check unchanged (without ROMs).

### Step 5 — tests (a tester agent, Opus at medium effort, touch browser)

Import each European ROM, switch from one language to another, play a mission of each game in French,
German, Spanish and Italian, check the accents, the line breaks of the dialogues and the images with
text; phone held upright and sideways; US ROM replaced by the European one and vice versa, game in
progress included.

### Step 6 — publication

`npm test`, typecheck, golden references, end-to-end scenarios; `production` and `main` in both
repositories, artifact. **Database and edge functions** (from decision 7 of § 3): first apply the
migration `20261209120000_mission_leaderboard_by_content.sql` (old clients keep working), then redeploy
`submit-mission-run`, then publish the client.

## 5. Risks

- **AW1 Europe**: probably a different state of the engine from the US version; the AW1 reader,
  written on the disassembly without symbols, is the one with the most hard-coded addresses.
- **Text encoding**: each game has its own character table; a mistranslated accented letter shows
  immediately, hence the language-by-language test step.
- **Different maps in Europe**: they would leave the common leaderboard (§ 1); decision for the
  owner if the case arises.
- **Dual Strike Europe**: overlays and data moved relative to the US decompilation; the ARM
  function recognisers will have to hold on another binary.
- **Cost**: of the order of three to five agent sessions per game in the worst case (AW1), one to
  two for AW2; to be refined after each reconnaissance.

## 6. Progress

- 09/12/2026: plan written; batches 0a and 0b launched. Waiting for the European ROMs.
- 09/12/2026: **batch 0b merged** (`romLang` setting, `RomInfo.languages` / `language`, `language` option of `readRom`, re-reading when the wanted language changes, Options row hidden as long as no ROM has several languages; extraction golden reference identical, 94 reader tests and 367 client tests green). A game reader now only has to fill in `languagesOf` (`packages/rom/src/index.ts`) and pass the chosen language to its text readers. **Not yet looked at on screen**: the Options row with a multi-language ROM, and the re-reading during a game (to be done at step 5, when such a ROM exists). Not published: nothing visible changes with the US ROMs.
- 09/12/2026: **the three European ROMs have arrived** (`AWRP` 8 MB, `AW2P` 8 MB, `AWRP` nds 32 MB), copied into `roms/` (ignored by git) under the names of § 2. **Batch 0a merged**: `docs/research/regions.md` (inventory, then § 8 "first findings" on the three European ROMs) and the tool `npm run -s rom:probe -- <rom>`. Findings: the three games store the languages side by side in a single text table (English, French, German, Spanish, Italian; **no Italian in AW1**), in Latin-1; AW2: the 98 ranked missions have the same fingerprint as in the US version; AW1: same maps except one Versus map; DS: 5 Versus maps touched up and **two War Room maps (160 and 172) different**, hence two leaderboards that would split by region (**owner's decision to be taken**). Estimated difficulty: AW2 small, AW1 medium (less than feared), DS medium to large.
- 09/12/2026: the `VERSIONS` table of `packages/rom/src/index.ts` gathers the versions read and their languages (in the order of the game's language index): opening a version means adding a row to it. AW2 and Dual Strike agents launched in parallel; AW1 will start from AW2's work (same files).

- 09/12/2026: **AW2 Europe merged** (`AW2P`, five languages): missions equal field by field to the US version, 98 ranked fingerprints identical in each language, portraits, sound, 205 missions played computer against computer with the same totals as the US version, test on screen in French. New modules `gbatext.ts` (text table found by content, languages side by side), `gbastate.ts`, `gbaportraits.ts`. Rules figures equal to those of the repository.
- 09/12/2026: **Dual Strike Europe merged for the most part** (`AWRP`, five languages): missions, dialogues, sound, battle kit, battle lines, powers, march; 253 missions played without problems. Modules found by content (`dsmodules.ts`, `dstext.ts`, `dscos.ts`, `armsig.ts`). **Still to be ported** (absent rather than wrong on the European ROM, guard `hasUsLayout`): capture, labels, explosions, shots, weather, lightning, day banner (15 images of which 5 of text in Europe: kit format to be extended), background per language. **Owner's decision pending**: War Room maps `awds:160` (one more column in Europe) and `awds:172` (two more sea columns), whose leaderboards split by region; nothing is changed until then.
- 09/12/2026: unified extraction golden reference (a single loop over the five ROMs read, 56 lines, the 22 US lines unchanged). Agents launched in parallel: **AW1 Europe** (Opus, high effort) and **remaining DS kits** (Opus, high effort). Interface defects noted for step 4: values of the "Game texts" row stuck to their arrows, last line of the help cut off, orphan line in a dialogue when the ROM's line break adds to the client's, speaker name in the interface language, import screen that still says "North American versions only".
- 09/12/2026: **owner's decision for `awds:160` and `awds:172`: one leaderboard per version of the map.** Done on the working branch: migration `20261209120000_mission_leaderboard_by_content.sql` (`p_map_hash` optional), online service (`MissionBoardQuery`), client leaderboard window (fingerprint of the mission from the player's ROM), edge function `submit-mission-run` (player's place in the leaderboard of their version); SQL, service and client tests. **At publication**: migration, then redeployment of `submit-mission-run`, then client.
- 09/12/2026: **AW1 Europe merged** (`AWRP`, four languages: English, French, German, Spanish): 197 missions, the 102 ranked ones with the same fingerprint as the US version in each language, dialogues (162 scenes, 662 lines), portraits, sound (CO table found by the music reader of their themes), AI profiles; rules figures equal to those of the repository; a single map differs (`aw1:53`, Versus, not ranked); 197 missions played computer against computer, same totals as the US version. Not measured: reading a European save (no test save). **Player name** in the GBA dialogues (code 0x15): written in the language read ("Commandant", "Kommandant", "Comandante"). Integration texts agent launched (Sonnet, medium effort); the DS kits agent is still working.
- 09/12/2026: **remaining Dual Strike Europe kits merged**: capture, labels, explosions, shots, weather, lightning, day banner and background are read from `AWRP` in the five languages, by code signature (`armsig.ts`: `followCode`, `literalLoads`); the `hasUsLayout` guard is gone. Explosions, shots, weather and lightning: fingerprints equal to the US version; capture, labels, banner and background: per language. **Day banner**: optional field `DayKit.word` (number of images of the word); when present, the client draws the word on its own line above the number, like the European game (`daySpots`, `render/day/timeline.ts`); without it (US ROM), nothing changes. Golden reference: only the five `battle` lines of the European ROM change. **Known limit**: in Italian, the capture banner for three kinds of property (8, 10, 11) has another ending in the game (`/national/01e`); the kit keeps a single word (`01d`). **Integration texts merged** (import screen, refusal message, README, contribution guide, `docs/ENGINEERING.md`). Step 5 launched: tester agent (Opus, medium effort) on the three European ROMs; full test suite in the background.
- 09/12/2026: **step 5 done** (tester agent, touch phone, held upright and sideways): import of each European ROM, each language of the "Game texts" row, "Automatic" (French, Portuguese → English, Italian → AW1 in English), dialogues, DS images (day banner, capture, battle, power), game in progress during a language change, US ↔ Europe replacement, three ROMs together: **no defect specific to the European ROMs**, no console errors. Old defect fixed along the way: the dialogue on a phone held upright (`unbrokenPage`, the box folds the page itself when a game line does not fit). Old defects left, noted in `docs/PLAN.md` ("Suggested next step"). **Step 6: publication** (see the log of `docs/PLAN.md`, session 62).
