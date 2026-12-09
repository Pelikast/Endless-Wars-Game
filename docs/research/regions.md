# Regions and languages of the ROM readers — inventory (lot 0a, 09/12/2026)

Checklist of everything in `packages/rom/src` that depends on the build (region) or on the language of
the cartridge, for the agents who port each game to its European ROM (`docs/EUROPE.md`, steps 1 to 3).
Written first with the North American ROMs only, then completed the same day with the first
measurements on the three European ROMs (§ 8).

Tags used throughout:

- **[code]** read in the reader's code (file and line as of commit `43a797b`);
- **[US]** measured on the North American ROM (`AWRE`, `AW2E`, `AWRE`);
- **[EU]** measured on the European ROM (`AWRP`, `AW2P`, `AWRP`);
- **[guess]** not verified.

Nothing below quotes the games' text: only addresses, sizes, counts, hashes, byte values and DS file
names. The tool that measures most of it is `scripts/rom-probe.ts` (§ 7, outputs in the appendix).

## 0. The ten points that matter most

1. **The gate** — `index.ts` `VERSIONS` (was `TESTED_CODES`) refuses every code but `AWRE`/`AW2E`/`AWRE`. The probe
   bypasses it; the readers do not. [code]
2. **All three European builds interleave their languages in one string table, in the order
   English, French, German, Spanish, Italian** (index 0 to 4; AW1 has only the first four), and the
   game keeps the language as one byte in RAM. AW2 EU: `Text_Get` reads `table[(id × 5 + lang) × 4]`,
   language byte at `0x02028E40`; AW1 EU: `table[(id × 4 + lang) × 4]`, byte at `0x0201FDD8`;
   DS EU: each text bank holds five string-array pointers (`{u32 firstId, u32 strings[5]}`), one text
   overlay per language. [EU] The US builds have the same order wherever a language list survives
   (Dual Strike's suffix table `_E _F _D _S _I`, § 4.1). [US]
3. **AW1 EU is not built like AW1 US** (the risk of `docs/EUROPE.md` § 5 is confirmed, but milder than
   feared): the map entries keep their stride (0x3C) but the name pointer at +0x18 became a **u16 text
   id**, and every following field moved **2 bytes earlier**; the scripts' text command (op 0x19)
   takes a **text id in `a`** like AW2's instead of a string pointer. The AW1 reader fails at the map
   table (`tablesNotFound`). [EU] **Done** (§ 8.6): `AWRP` is read in its four languages.
4. **AW2 EU** is read almost entirely by today's readers: same map table layout, 205 missions, and the
   **leaderboard fingerprints of all 98 ranked missions are identical to the US ones**
   (`a882ea4b2db253af` for both). Only the text table base is wrong (`aw2.ts:64` assumes one language:
   names and dialogue come out as text of other ids in mixed languages), and two fixed-address items
   fail (portraits, CO music table). [EU] **Done** (§ 8.1.1): `AW2P` is read in its five languages.
5. **Dual Strike EU moved its data**: the US overlay 0 (map headers + text) is split into five text
   overlays (0 to 4, one per language, all loaded at `0x022DB680`) and a data overlay **5** (map
   headers at `0x0235DF88`, 257 entries, as in the US); the scripts' overlay is **6** (US 1),
   the battle overlay **7** (US 2). Every reader that calls `nds.overlay(0)` or `nds.overlay(1)` by
   number fails; the text banks are not found (their string arrays live in another overlay). [EU]
6. **Dual Strike EU renumbered `/bmap`**: 156 files from `bmap/027` on carry another content under the
   same name (US `bmap/0bb` is EU `bmap/0c6`, `0b0` is `0bb`, shifts of 4 to 12); every hard-coded
   `/bmap` name after `026` (explosions, shots, weather, capture, labels' fallback…) reads the wrong
   file. `bmap/002` and `bmap/003` (tile tables) are unchanged. [EU]
7. **Encoding: Latin-1 in all three European builds** (é = 0xE9, ß = 0xDF, ¡ = 0xA1, ¿ = 0xBF), one byte
   per letter. `gbaText` (`gbadialogue.ts:88`) **drops every byte ≥ 0x7F**, so AW1/AW2 dialogue would lose
   every accented letter; DS `dialogueText` (`ds.ts:165`) and all mission names (`GbaRom.cString`)
   already decode Latin-1 correctly. The colour codes 0x80–0x83 of the GBA scripts and the icon escape
   `0x09 n` (n = 0x80–0xA1) sit in the C1 range, which Latin-1 letters never use: they can be kept
   apart. [US][EU] Correction (Dual Strike port, § 8.5): the DS EU text is **Windows-1252**, not
   Latin-1: French "œ" is 0x9C, German low quote "„" is 0x84 and the dash "–" 0x96. [EU]
8. **Fixed addresses of the US builds** (≈ 70 in DS readers, ≈ 12 in GBA readers, § 2–4): none of them
   is valid in the European builds except by chance; each needs a content search. The highest-risk
   ones are the ones without fallback that carry a whole kit: DS `CO_TABLE` (powers + music), DS
   animation files (capture, labels, explosions, shots, weather, bolt), GBA CO music tables.
9. **Pictures with text** exist per language in DS EU (`*_lang_D/E/F/I/S`, 31 base names, and
   `/national` 000–034 = the five US `/national` files × 5 languages, plus the icon sheets); the
   readers look for `_lang_G` (German), which **does not exist**: the German suffix is **`_D`**. [EU]
10. **Gameplay content is identical or almost**: AW2 all 179 map entries; AW1 174 of 175 maps
    byte-identical (one versus map, 59 bytes of tiles differ) and every non-text entry field equal;
    DS 253 of 260 maps and 136 of 137 unit lists equal — the differences are 5 versus maps (1 to 6
    tiles) and **2 War Room maps of another size** (map ids 160 and 172, ranked: each version of the
    map has its own leaderboard, owner's decision of 09/12/2026). [EU]

## 1. The gate and the header

| Where | What | Region dependence |
| --- | --- | --- |
| `index.ts:51` `isGbaHeader` | byte 0x96 at 0xB2, size ≥ 1 MiB | none (GBA standard) |
| `index.ts:52` `gbaGame` | code `AW2*` → aw2, `AWR*` → aw1 | none: `AWRP`/`AW2P` are recognised [EU] |
| `index.ts:54` `isDsCode` | `AWR*` or `YW2*` | none |
| `index.ts` `VERSIONS` (was `TESTED_CODES`) | `AWRE`, `AW2E`, `AWRE` | **the gate**: `RomError('unsupported')` for any other region (`checkTested`, line 64) |
| `nds.ts` `NdsRom` | FNT/FAT/overlay table through the header | none (test `rom.test.ts:373`, "finds the overlay and files through the header when a hack moves them") |

Titles: US `ADVANCEWARS` / `ADVANCEWARS2` / `ADVANCEWARSE`; EU `ADVANCEWARSP` / `ADVANCEWARS2` /
`ADVANCEWARSP`. Sizes: AW1 US 4 MiB, EU 8 MiB; AW2 8 MiB both; DS 32 MiB both. [US][EU]

## 2. Advance Wars 2 (`AW2E`, decompilation aw2bhr)

### 2.1 Fixed addresses and anchors

| File:line | Item | US value / use | Fallback today | Content search to use | Risk |
| --- | --- | --- | --- | --- | --- |
| `aw2.ts:15–38` | map entry layout (stride 0x5C, fields) | `findTable` = longest run of entries (`longestRun`) | content already | — | low: identical in EU [EU] |
| `aw2.ts:40,57–66` `findTextTable` | text table through a pointer to the **English** `"\0Plain\0"`, minus id 0x92C × 4 | `0x08610A38`, 3316 pointers [US] | null → every name "Map n", no dialogue (silently) | **done**: `gbatext.ts` `findTextTable(rom, L)` = the longest run of ROM pointers (US 3,316 at `0x08610A38`, EU 16,640 at `0x0877AD5C`, AW1 EU 9,888 at `0x08412C58`; the next longest run in these ROMs is 528), read as L interleaved languages, L from `VERSIONS`; refused when the run is not a whole number of ids [US][EU] | done |
| `aw2.ts:107–108` | mission name = `cString(table[nameId])` | Latin-1 | "Map n" | **done**: `textAt(table, id, lang)` = `table[id × L + lang]`, decoded by `gbaText` (French names hold Œ, œ) | done |
| `aw2.ts:90–93` `textOf` | dialogue text by id (`cString`, 2000 bytes) | — | null → line dropped | **done**: same indexing | done |
| `gbadialogue.ts:297–304` `AW2_STATE_TESTS` | 6 Thumb function addresses (fuel, hurt, copter, meter ×2, power) | `0x08045925`… | the scene stays unplaced (`unplaced++`), no error | **done**: `gbastate.ts`, each test known by its first instructions, a `bl` compared by its callee (`thumb.ts` `findThumbFunction`, unique or nothing). Correction: the three wrappers (meter ×2, power) differ in EU only by their `bl` offsets (the callees moved by another amount); the callees' literal pools differ after their first 16–20 bytes. EU: `0x08045EBD`, `0x08045F7D`, `0x08046011`, `0x08074E79`, `0x08074E89`, `0x080460B1` [EU] | done |
| `gbadialogue.ts:501–` `readGbaPortraits` | 24 rows of 0x44 bytes, 3 LZ77 pictures of 0x480 + palette | scan of the whole ROM | `undefined` (no portraits) | **done** (`gbaportraits.ts`): the EU rows are **0x54** bytes (`0x08523394`): four more words, LZ77 pictures of 0x180 bytes that differ by language (not read); the scan tries 0x44 then 0x54 [EU] | done |
| `sound.ts:51–58` `GBA_COS.aw2` | CO table `0x085D3DD0`, 0x104 per CO, theme u32 at +4 | fixed | `readGbaSound` returns null (no music at all) | **done**: `findCoTable`, the one run of records whose themes are all m4a songs, distinct but for one (AW1's second Sturm); unique in AW1 US, AW2 US and EU [US][EU] | done |
| `sound.ts:68–71` `GBA_SONGS.aw2` | song numbers (title 216, powers 420/419/410/409…) | fixed numbers | — | same numbers in EU (the CO themes are identical) [EU]; m4a song table found by code (`m4a.ts:70`, `SELECT_SONG`) | low |
| `gbaai.ts:31–39` `GAME_CODE.aw2` | Thumb signature `adds r3,#0x27; ldrb; cmp #0; beq` (map entry +0x27) | content | null (no AI profiles) | found in EU [EU] | low |
| `aw2script.ts`, `structures.ts`, `gba.ts:76` | trigger lists, tile lists, tile table by content | content | — | found in EU (same counts) [EU] | low |
| `gbameteor.ts:36` | meteor by its loader's literal pool | content | undefined | found in EU [EU] | low |
| `gbaart.ts:79` `readAw2Art` | tileset by VRAM literal 0x06008000, sprites by row signature | content | null | found in EU [EU] | low |
| `save.ts:62–69` | save magic `2ars` v15, record offsets | fixed | `notSave` | still not measured (no EU save); the EU save code around the magic literal (`0x0801AAC8`, `0x0801B1B4`) is 98 % the same halfwords as the US one, and the design-map record functions (`sub_0803D238`, `sub_0803D2F8`) start with the same 24 bytes (EU `0x0803D5D0`, `0x0803D690`) [EU] | low [guess] |

### 2.2 Text pipeline (AW2)

Map entry `+0x14` (u16) → text id → `table[id]` → zero-terminated bytes → `GbaRom.cString`
(Latin-1, `bytes.ts:51`) → name. Dialogue: script op 0x19 `a` = text id → `textOf` → `gbaText`
(`gbadialogue.ts:81`): `\r` → `\n`, 0x0F → `\f`, 0x15 → `"Commander"` (`PLAYER_NAME`, English, line 47),
keeps **0x20–0x7E only**. [code]

- US bytes ≥ 0x7F in the text table [US]: 0x80–0x83 (colour words), 0x84–0x94 (always right after 0x09: the menu icon escape `0x09 n`). No accented letter.
- EU [EU]: Latin-1 letters (0xA1–0xFC) in the four other languages, the same 0x80–0x83 and
  `0x09 n` codes. `gbaText` would delete all the accents.
- **Language selector**: enters at `findTextTable`/`textOf` (an index `lang` and the number of
  languages L), plus `PLAYER_NAME` (the client should put its translated word in place of 0x15).
- Tests to update: `rom.test.ts:290` asserts that no AW2 dialogue line has a byte 0x7F–0xFF.

**Done (AW2 port)**: `readRom` → `readAw2(…, { count, index })` → `textAt` → `gbaText` (`gbatext.ts`).
Corrections and additions to the above [EU]:

- The European font draws three bytes of the C1 range as **Windows-1252** letters, in French only:
  0x85 "…" (1), 0x8C "Œ" (3), 0x9C "œ" (17); `gbaText` maps them. 0x80–0x83 stay colour codes in
  every language.
- The icon escape is `0x09 n` **or `0x0A n`** (n ≥ 0x80, in menus); some numbers (0x85, 0x8C) collide
  with the letters above, so `gbaText` skips the byte after the escape. Not in any dialogue line.
- **0x15 (the player's name) never occurs in AW2's text, US or EU**: `PLAYER_NAME` only matters for
  AW1 (US strings; EU to be measured).
- Mission names have no control code in any language (longest 19 bytes, Spanish).
- EU English is not the US English: 46 dialogue lines differ (spelling edits such as "OK" → "Ok"), same
  ids, scenes and moments otherwise.
- `rom.test.ts:290` still holds for the US ROM; the European ROM has its own tests
  (`aw2-europe.test.ts`).

## 3. Advance Wars 1 (`AWRE`, no symbols)

### 3.1 Fixed addresses and anchors

| File:line | Item | US value / use | Fallback | Content search to use | Risk |
| --- | --- | --- | --- | --- | --- |
| `aw1.ts:14–31`, `95–108` | map entry: stride 0x3C, **name pointer at +0x18**, players u16 +0x1C, category +0x1E, par +0x20, AI +0x22/0x23, COs +0x30, armies +0x34, teams +0x38; `isEntry` requires a valid name pointer | `findTable` → `0x08287428`, 175 entries [US] | `tablesNotFound` (whole game lost) | EU: name is a u16 text id at +0x18 and the fields after it are 2 bytes earlier (players +0x1A … teams +0x36), entries from `0x083041E0` (one empty entry, then the 175 maps from `0x0830421C`) [EU]. **Done**: `fields(textIds)` gives both layouts, `findTable` keeps the one with the longest run (§ 8.6) | done |
| `aw1.ts:224` | name = `cString(ptr)` | Latin-1 | — | EU: `table[(id × 4 + lang)]` (text table at `0x08412C58`, 9888 pointers = 2472 ids × 4 languages; `Text_Get` at `0x08004C5C`, language byte `0x0201FDD8`) [EU]. **Done**: `textAt` + `gbaText` (`aw1.ts` `nameOf`) | done |
| `gbadialogue.ts:180` | AW1 text = string at op 0x19's `ptr` | 1596 such commands [US] | line dropped | EU: 0 commands with a pointer, 1598 with a text id in `a` (highest id 2444) [EU]. **Done**: the European layout passes `textOf` (AW2's path) | done |
| `aw1.ts:33–67` | script opcodes and function signatures (`LOCK_METER_FUNC`, `POWERS_FUNC` with `strb r0,[r1,#7]`, `FOG_FUNC` `#0xd`, `GOAL_FUNC` `#0x31`, `ADVANCE_PAR`, `FULL_POWER`) | code shapes with settings-struct offsets | missed → fog/goal/powers/par lost silently | **unchanged in EU**: each pattern occurs as often as in the US ROM (lock meter 1, powers on 2, off 2, fog 1, goal 5, Advance par 1, full power 1), settings offsets the same; the missions' fog, goals, powers and ranks equal the US ones [EU] | done |
| `gbaai.ts:34–39` `GAME_CODE.aw1` | `adds r1,#0x22; ldrb; cmp #0xff; bne` (entry +0x22) and `AW1_LAST_MISSION` | content | null | EU: `adds r1,#0x20` (fields 2 bytes earlier). **Done**: the signature takes the field of the reader's layout (`findProfileTables(rom, 'aw1', F.aiBase)`); EU records `0x0817A280`, selector `0x0830402E`, mix rows `0x084CCCF4`, last mission map 163 [EU] | done |
| `gbadialogue.ts:216` `hardTest` | most-tested function of op 0x1E | content | no hard variants | US `0x08037EE5`; its first 24 bytes occur once in EU at `0x08038320` [EU] | low |
| `sound.ts:52` `GBA_COS.aw1` | CO table `0x08284980`, 0x124 per CO, theme at +0x0C | fixed | null (no music) | EU: records of **0x120** bytes from `0x082FF0A4`, theme at +0x08 (`0x082FF0AC`): the name pointer and the zero word after it became one u32 text id [EU]. **Done**: `GBA_COS.aw1.sizes` = 0x124, 0x120; the run whose songs all play on one music player (§ 8.6) | done |
| `gbaart.ts:157` | AW1 terrain blocks: literal pool after the RAM address `0x02014340` | EWRAM buffer address | art null | EU art found [EU] (the buffer address held) | low |
| `gbadialogue.ts:501–` | portraits (11 COs) | scan | `undefined` | found in EU [EU] | low |
| `gbameteor.ts:36`, `gba.ts:76`, `gbaart.ts:146` | meteor, tile table, art | content | null | found in EU [EU] | low |
| `save.ts:51–58` | magic `wars` v9 | fixed | `notSave` | not measured (no European save to test with; unchanged) | medium [guess] |

### 3.2 Text pipeline (AW1)

US: entry +0x18 → pointer → `cString` (name); setup/end scripts (entry +0x08/+0x0C) → op 0x19 `ptr` →
`cString(…, 2000)` → `gbaText`. Bytes ≥ 0x7F in the US dialogue strings: only 0x80–0x83 (colour
words). [US] EU: like AW2 (text ids, one interleaved table of four
languages, Latin-1; `0x09 n` icon escapes and 0x80–0x83 present). [EU] `rom.test.ts:344` asserts no
byte 0x7F–0xFF in AW1 dialogue (US); the European ROM has its own tests (`aw1-europe.test.ts`, § 8.6).

## 4. Dual Strike (`AWRE`, decompilation sturmds)

### 4.1 Language machinery of the US build (what the European one fills in)

- **File suffix**: `File_LocalizePath` (`0x021040DC`, 36 callers) copies the path and appends
  `*(char **)0x0216D940`; that word is the first of five pointers to `"_E" "_F" "_D" "_S" "_I"`
  (strings at `0x0216D92C`). The US build always takes the first. [US] The EU build indexes the same
  kind of table (`0x0218B5C8`) by a language byte (`ldrb`, then `ldr r1,[table, r2, lsl #2]`). [EU]
- **Per-language tables of overlay 0**: 18 tables of five words from `0x022F6570` to `0x022F66D4`,
  indexed by the byte at DTCM `0x027C0280` (`ldrb`, `ldr r0,[table, r12, lsl #2]`, e.g. `0x020F7730`):
  in the US build the five entries of each are equal (LZ77 pictures inside the overlay, or `/national`
  names `000`–`004`). [US] `dslabels.ts` and `dscapture.ts` read the entry of the language (`dsnames.ts`
  `laneName`); the EU build keeps these tables in the main module (§ 8.5). [EU]
- **Text**: `gTextBanks` (US overlay 0 `0x022F6BF0`, 48 banks `{u32 firstId, u32 strings}`) read by
  `Text_Get` (`≈0x022AF7F0`) with **no language index**. [US] EU: 24-byte banks `{firstId, strings[5]}`
  in overlay 5 at `0x023787D4`, string arrays in the text overlay of each language. [EU]
- The firmware language (`OS_GetOwnerInfo`, `0x0210ED20`, owner info `0x027FFC80`) is only used for a
  random seed in the US build. [US]

### 4.2 Fixed addresses and anchors

All addresses are the US build's; none is expected to hold in EU (the main module is 124 KiB larger,
the overlays are renumbered). "Fallback" is what happens when the address points elsewhere.
What the readers do since the European port (which rows are found by content, which are still fixed
and guarded): § 8.5.

| File:line | Item | US value | Fallback today | Content search to use | Risk |
| --- | --- | --- | --- | --- | --- |
| `ds.ts:175`, `dscapture.ts:63`, `dslabels.ts:26`, `dsexplode.ts:55`, `dspower.ts:118`, `dswalk.ts:79` | **`nds.overlay(0)`** = map headers, text, unit stats, `gUnitShowEntries`, language tables | overlay 0 | missions: `tablesNotFound`; the others: kit absent | EU: data in overlay **5**, text in 0–4 [EU]: pick the overlay where `findTable` finds the map headers; text overlays = the five overlays the banks point into | **high** |
| `ds.ts:187` | **`nds.overlay(1)`** = scripts | overlay 1 | scripts unread (no objectives, no dialogue) | EU overlay **6**: same size (172,096 bytes), 96 % equal words, base `+0x29FC0` [EU]; pick the overlay that holds the map headers' script pointers (`+0x00`) | high |
| `ds.ts:126–142` `findTextBanks` | `{id, strings}` pairs with strings in the **same** image | 48 banks [US] | `[]` → every name "Map n", no dialogue, no power names | EU: stride 24, strings in another overlay: take `{firstId, strings[lang]}` and read strings in the chosen text overlay | **high** |
| `ds.ts:156–168` `dialogueText`, `ds.ts:150` `text` | bytes ≥ 0x20 as Latin-1; 0x0D, 0x0F | — | — | EU is Latin-1 [EU]: keep; drop the byte after 0x09 (icon) | low |
| `dsdialogue.ts:65–69` `DS_STATE_TESTS` | overlay 1 functions `0x02350708`, `0x02351174`, `0x02351268` | fixed | scene unplaced | EU overlay 6 is US overlay 1 relocated by `+0x29FC0` [EU]; recognise the functions by shape (`arm.ts` style) | medium |
| `dscapture.ts:46–52` | animation files `0x0214A568`, `0x0214A618`, `0x0214A670` (main module); soldier names `0x02168D30`; **text file table `0x022F66C4`** (overlay 0, entry 0) | fixed | capture kit absent | **done**: § 8.5 (literal pools of `CapturePicture_Init`; the five-name table by language) | medium |
| `dscapture.ts:65–67` | `bmap/0bb`, `0b9`, `0ba` | names | kit absent or **wrong pictures** | **done**: § 8.5 (`PropertyPicture_Load`'s literal pool) | **high** (wrong data, no error) |
| `dslabels.ts:20–22` | animation `0x0214A69C`, palette name `0x02166CDC`, **text file table `0x022F6688`** (entry 0) | fixed | labels absent | **done**: § 8.5 (`ZoomSpriteTask_Init` and `ZoomSprite_LoadGraphics`) | medium |
| `dsexplode.ts:31` `UNIT_STATS` | overlay 0 `0x022F4FB8` (108 bytes per unit, destroy effect +0x1D) | fixed | explosions absent | **done**: § 8.5 (literal pool of a function both builds share, in the data overlay) | medium |
| `dsexplode.ts:44–51` | 8 animation addresses + `/bmap` names `045`–`063` | fixed | absent or wrong pictures | **done**: § 8.5 (`MapSpriteTask_LoadKindGraphics`: its task script, then four loads per case) | high |
| `dsshots.ts:27–33` | 6 animation addresses + names `05f`–`07c` | fixed | absent / wrong | **done**: § 8.5 (each sheet's loaders) | high |
| `dsweather.ts:33–41` | palette `0x02139248`, speeds `0x02139370`, `0x021393D0`, OAM lists `0x02166CE0…D00`, birds `0x0213F0E4`, names `0b0`–`0b3` | fixed | absent / wrong | **done**: § 8.5 (the weather inits, the particles' draw, the birds' init and draw) | high |
| `dsbolt.ts:25–32` | names at `0x02168B60…7C`, impact `0x02134D68` | fixed | absent | **done**: § 8.5 (`ExMachinaBolt_LoadGraphics`, reached through its task script) | medium |
| `dsday.ts:22–28` | `ohashi/res_daycall` parts at fixed offsets, "DAY" sprites at +0x1EAC | file offsets | day kit absent | **done**: § 8.5 (EU: `res_daycall_lang_*`, the word from `DayBanner_Init`'s table; kit field `word`) | medium |
| `dspower.ts:59` `CO_TABLE` (also `sound.ts:97`) | `0x0215360C`, 0x220 per CO | fixed | powers absent **and** no CO themes (sound kit null) | by content: a run of 0x220-byte records whose theme (+0x14) are valid sequence ids and nation (+0x26) 1–5 | **high** |
| `dspower.ts:68–76` `TARGETS` | 7 function addresses (`affectsUnit` filters) | fixed | targets left out | ARM shapes | low |
| `dspower.ts:83` `EFFECT_TABLE` | `0x02168850`, 9 rows of names | fixed | effects absent | literal pool of `PowerHighlight_LoadGraphics` | medium |
| `dspower.ts:96–103` | `res_syogunbreak` / `res_syogunchange` offsets | file offsets | — | these files are not per language; EU `res_syogunbreak_lang_*` has one stream + tail where US had two [EU] | low |
| `dspower.ts:109` `LETTERS` | `"A…Z      a…z      "` searched in the main module, glyph offsets at +0x44 | content | font absent | the power-name font has **no accented letter** [US]; EU names will need a fallback font [guess] | medium |
| `dspower.ts:156`, `battle.ts:581` | `['E','F','G','I','S','J']` → first `_lang_X` that exists | — | — | German is **`_D`** [US][EU]; choose by language, not the first | medium |
| `battle.ts:107–108` `QUOTE_LINES`, `QUOTE_BUBBLES` | offsets of 12 LZ77 streams in `res_battle_lang_E` | file offsets | grey pictures | EU `res_battle_lang_*` is another format (7652 bytes, one or two streams then a tail at 0x828) [EU]: decode its tail (likely a table of parts) | high |
| `battle.ts:265–277` | battle overlay = the one containing `"/battle\0"` with a unit table | content | battle kit null | found in EU (overlay 7) [EU] | low |
| `battle.ts:482–483`, `597` | `"0c8\0 1e6\0"`, `"1ec\0 1ed\0"` name signatures; fallback name `'119'` | content | — | worked in EU (192 textures) [EU] | low |
| `battle.ts:526–` `coGraphicsRow` | `gCoGraphics` by Nell's `"149"`/`"000"` | content | faces/portraits absent | worked in EU (faces 27, portraits 32) [EU] | low |
| `sound.ts:298–` | `data/sound_data.sdat`, sequences by SYMB name | content | — | EU fails only because of `CO_TABLE` [EU] | low after `CO_TABLE` |
| `dswalk.ts:79` | `gUnitShowEntries` in overlay 0 | content in a fixed overlay | walk absent | look in the data overlay (5 in EU) | medium |
| `ui.ts` | `ohashi/res_wall_default` | name | — | **done**: § 8.5 (EU: the language's `res_wall_default_{F,D,S,I}` from the list of five names) | low |
| `save.ts:73–80` | magic `dswj` v29 | fixed | `notSave` | not measured | medium [guess] |

### 4.3 Text pipeline (DS)

Map header `+0x14` (u32 text id) → bank → string → `text` (`cString`, Latin-1, trimmed) → name.
Scripts op 25 `arg` → `dialogueText`: 0x0D → `\n`, 0x0F → `\f`, other bytes < 0x20 dropped, bytes ≥ 0x20
kept as Latin-1. Power names and CO quotes: `gCoTable` text ids → `dialogueText`. [code]
US bytes ≥ 0x80 in the 3,715 strings: only after 0x09 (icon numbers 0x80–0xA1, menu banks 0xC0 and
0x7E), none in dialogue. [US] EU French overlay: "é" is one byte 0xE9. [EU] Today an icon byte
after 0x09 would leak as a Latin-1 character (menus only, not read by us). No DS test forbids bytes
0x7F–0xFF in dialogue (only the GBA ones do, `rom.test.ts:290` and `:344`).

Since the European port (`dstext.ts` `DsTexts`): bytes ≥ 0x80 decode as Windows-1252 (0x80–0x9F through
its table, ≥ 0xA0 as Latin-1); `0x09 n` is an icon and both bytes are skipped; 0x0E (print pause) and
other controls are dropped; 0x0D and 0x0F keep their meaning; spaces before a break and trailing breaks
are trimmed. US output unchanged (golden extract). [EU][US]

### 4.4 Pictures that carry text (all games)

| Game | Picture | Read by | US source | EU variants |
| --- | --- | --- | --- | --- |
| DS | battle quotes ("Great!"…) and bubbles | `dshud.ts` `readQuotes` | `battle/res_battle_lang_E` | `res_battle_lang_{D,E,F,I,S}`: one HUD stream, then the twelve 0x400-byte quote streams; the shared tail moved to `res_battle` (§ 8.5) [EU] |
| DS | Super CO Power banner tiles | `dspower.ts` `readSuperLayers` | `ohashi/res_syogunbreak_lang_E` | `_{D,E,F,I,S}` |
| DS | power name letters | `dspower.ts` `readFont` | `ohashi/res_breakfont` (A–Z, a–z) | file changed in EU (content differs), not per language |
| DS | "TRAP!", "SUPPLY", "REPAIR" | `dslabels.ts` | `/national/003` via table `0x022F6688` | EU `/national/014`–`018` (US `003` = EU `014`, identical bytes) through the language's entry of table `0x0218B918`: E F D S I [EU] |
| DS | capture card and "CAPT!" | `dscapture.ts` | `/national/004` via `0x022F66C4` | EU `/national/019`–`01d` (US `004` = EU `019`) through table `0x0218B954`; French and Spanish share one file (`01a` = `01c`); Italian draws three property kinds' banner from `01e` (not read) [EU] |
| DS | "DAY" banner | `dsday.ts` | `res_daycall` +0x1EAC | `res_daycall_lang_*`: 15 sprites, 5 for the letters then 10 digits; the word (3 to 6 letters) is drawn on a line of its own above the digits; read as `DayKit.word` [EU] |
| DS | menu wallpaper ("Omega Land" caption) | `ui.ts` | `ohashi/res_wall_default` | `res_wall_default_{F,D,S,I}`, English bare [EU] |
| DS | menu buttons, results, tag power, title call… | not read | `*_lang_E` | 31 base names × 5 languages [EU] |
| AW1/AW2 | none read (portraits and meteor carry no text) | — | — | — |

## 5. What is region-independent already

- Map tables found by content (`longestRun`): AW2 found unchanged in EU; DS found in EU once the right
  overlay is given; AW1 needs its EU entry layout. Test: `rom.test.ts:64` ("follows pointers when a hack
  moves the map table and a map") and `rom.test.ts:373` ("finds the overlay and files through the
  header when a hack moves them").
- Tile table (`findTileTable`), volcano tile lists (`findTileLists`), AW2 trigger lists and factory
  records, unit lists, AI profile tables (AW2), meteor, GBA art, AW1 portraits, m4a driver and song
  table, DS SDAT by name, DS battle overlay and textures, `gCoGraphics`, DS menu wallpaper: all found in
  the European ROMs by today's code (probe, § 8). [EU]
- Rules and leaderboards: `packages/engine/data` does not read the player's ROM; mission fingerprints
  (`missionHash` of `romFreeMap`) carry no text, so identical maps share their leaderboard whatever the
  language (`docs/EUROPE.md` § 1).

## 6. What to check first on each European ROM (ordered)

**AW2** (smallest port): **done**, § 8.1.1.

**Dual Strike**: 1. overlay choice by content (map headers → data overlay; script pointers → scripts
overlay); 2. text banks of stride 24 and the five text overlays; 3. `CO_TABLE` by content (unblocks
music and powers); 4. every `/bmap` name and main-module animation address through the loaders'
literal pools; 5. per-language pictures (`_D` not `_G`; `/national` groups; new `res_battle_lang`
layout; `res_daycall_lang`); 6. state tests; 7. the two War Room maps that differ (ids 160, 172) go to
the owner (ranked).

**AW1** (largest port): 1. second entry layout (name id at +0x18, fields −2) in `aw1.ts`; 2. text table
(4 languages) and op 0x19 by id; 3. AI profile signature (`+0x20`), score code, script function
signatures (`POWERS_FUNC`, `FOG_FUNC`, `GOAL_FUNC`, `LOCK_METER_FUNC`) one by one; 4. CO music table
(stride 0x120); 5. unit lists of the scripts compared with the US (not compared yet); 6. the versus
map that differs (run index 53).

## 7. The probe

`npm run -s rom:probe -- <rom file> [--missions] [--files] [--language <code>]` (`scripts/rom-probe.ts`): header, then each
stage of the readers on its own, past the gate, with what it found or the error it threw. `--missions`
lists every mission's leaderboard fingerprint; `--files` lists the DS file system with sizes and short
hashes (how § 8.3 was measured). It needs only `roms/` and prints no ROM content. Reader exports added
for it: `findTable` (aw1, aw2, ds), `findTextTable` (`gbatext.ts`, was aw2), `checkPlayable` and
`languageChoice` (index), `NdsRom.paths`. `--language` reads a GBA ROM's texts in one of its version's
languages. The text table line shows for AW2 and for AW1's European layout (`findTable(rom).fields.textIds`).

## 8. European ROMs: first findings (09/12/2026)

### 8.1 Advance Wars 2 (`AW2P`)

- **Works unchanged**: tile table, map table (179 entries at `0x08649F10`), AI profiles, missions
  (205, the same groups: versus 107, War Room 30, campaign 34 + 34 hard), art, meteor; **leaderboard
  fingerprints of the 98 ranked missions identical to the US ROM** (combined `a882ea4b2db253af`).
- **Wrong without error**: text. The "Plain" anchor is found, but the table interleaves five
  languages (16,640 pointers from `0x0877AD5C` = 3,328 ids × 5, US 3,316 ids; ids 0x92C and 0x9FA
  keep their US meaning; dialogue ids run to 3247 against 3235 in the US). Read with stride 4, the
  names come out as other strings (7,795 characters instead of 2,297) and dialogue as 364 scenes of
  2,271 lines instead of 374 / 2,319.
- **Fails**: portraits (`not found`), sound (CO table at the US address; the table exists at
  `0x086564E4`).
- Languages: English, French, German, Spanish, Italian (indices 0–4); language byte `0x02028E40`.

#### 8.1.1 Done (AW2 port, 09/12/2026)

`AW2P` is in `VERSIONS` with `['en', 'fr', 'de', 'es', 'it']` and reads as completely as `AW2E`, in each
language; the US extraction is unchanged (golden lines identical, no reader version bumped).

| Kit | European ROM | How it is found now |
| --- | --- | --- |
| missions | 205 (versus 107, War Room 30, campaign 34 + 34 hard), all playable, 98 ranked; **equal to the US missions outside the texts** in every language (maps, units, COs, objectives, events, AI profiles, par, dialogue moments, faces, focus, marks, songs) | map table by content (unchanged) |
| names, dialogue | the language asked for (default English); 374 scenes, 2,319 lines as in the US; Latin-1 + three Windows-1252 letters; no control code left | text table = longest ROM pointer run, `L` from `VERSIONS` (`gbatext.ts`) |
| state scenes | the six tests found | `gbastate.ts`, `findThumbFunction` |
| art, meteor | **equal to the US kit** | content (unchanged) |
| portraits | 24, equal to the US ones | row size 0x44 or 0x54 (`gbaportraits.ts`) |
| sound | the same 19 CO themes and 27 song numbers; the song bytes sit elsewhere (the kit's hash differs, not its songs) | `findGbaCoTable` |
| ui | as US (nothing read from GBA ROMs) | — |
| save | not measured (no EU save) | unchanged |

- **Same game**: the 98 leaderboard fingerprints are those of the US ROM in each language
  (`apps/web/test/mission-regions.test.ts`). Rules data compared word by word with the US tables the
  extractor reads (`tools/extract/gba.py`: units `0x085D5ABC`, terrain `0x085D5848`, CO records and the
  charts their pointers lead to; EU at +0x82714): equal, outside text ids (+0x0C: the EU table has 12
  more ids before them) and a pointer field of the terrain records the extractor does not read.
- **Soak** (`golden:soak`, normal level, 8 days, 09/12/2026): `AdvanceWars2-EU.gba: 205 of 205
  missions, 0 not playable, 40158 actions, 11 decided`, exactly the totals of `AdvanceWars2.gba`; no
  problem in any of the 860 missions of the four ROMs.
- **Pictures with text**: none read for AW2 (the 0x180-byte per-language pictures of the portrait rows
  are not used).
- **For AW1 EU** (same text engine, `docs/EUROPE.md` step 3), reusable as they are: `findTextTable(rom,
  4)` (finds `0x08412C58`, 2,472 ids × 4), `textAt`, `gbaText`, `GbaLanguage`, `readGbaDialogue` printing
  by id whenever `textOf` is given, `findThumbFunction` for the script function signatures, `findGbaCoTable`
  (with AW1 EU's record size 0x120 and its theme offset: three candidate runs exist at that stride, so
  check the theme offset first), the portrait scan. Still to do there: the EU entry layout, the
  `VERSIONS` line `AWRP: ['en', 'fr', 'de', 'es']`, the AI profile signature (+0x20), `PLAYER_NAME` per
  language (0x15 occurs in AW1's text), and measuring the Windows-1252 bytes of AW1 EU's font.

### 8.2 Advance Wars 1 (`AWRP`)

- **Works unchanged**: tile table (`0x081046C4`), art, portraits (11), meteor.
- **Fails**: map table (`tablesNotFound`: the name pointer is now a u16 id and the fields after it moved
  by −2), AI profile tables (signature with the old offset), sound (CO records now 0x120 bytes, table
  at `0x082FF0AC`).
- Measured without the reader: 176 entries of 0x3C bytes from `0x083041E0`; 175 map pointers; **173
  LZ77 maps byte-identical, 1 identical once unpacked, 1 different** (run index 53, a versus map of
  28 × 30, 59 bytes); every field after the name equal (shifted 2 bytes).
- Text: table `0x08412C58`, 9,888 pointers = 2,472 ids × **4 languages** (English, French, German,
  Spanish; no Italian), language byte `0x0201FDD8`; scripts print by text id (1,598 commands).

### 8.3 Advance Wars: Dual Strike (`AWRP`)

- **File system**: 2,148 files (US 1,799); 1,385 identical, 414 same name but other content (156 in
  `/bmap` from `027`: renumbered; 192 in `/rikiishi`), 349 new (none removed). 37 language-tagged base
  names: 31 `*_lang_{D,E,F,I,S}` and 6 `icon/res_icon*_cg_E` (English only); `/national` 000–034
  (53 files; US 001–004 are EU 00a, 00f, 014, 019 byte for byte, i.e. groups of five).
- **Overlays**: 12 (US 7): 0–4 text by language at `0x022DB680` (English, French, German, Spanish,
  Italian, checked through their terrain names), 5 data (map headers `0x0235DF88`, 257 entries; text
  banks `0x023787D4`), 6 scripts (= US 1), 7 battle (= US 2), 8–11 (= US 3–6, by size).
- **Works unchanged**: tile tables, art, battle overlay and textures, faces and portraits, rail
  texture, menu wallpaper.
- **Fails**: missions (`tablesNotFound` in overlay 0), walk, sound (`CO_TABLE`), quotes, powers, HUD,
  capture, explosions, shots, weather, day, labels. (Before the port; what reads now: § 8.5.)
- **Gameplay (measured without the reader)**: the 257 headers are equal outside pointers and the name
  id (name ids equal too); 253 of 260 maps equal; 136 of 137 unit lists equal. Differences: 5 versus
  maps (1 to 6 tiles), War Room maps 160 (602 → 642 bytes, its unit list too) and 172 (842 → 954
  bytes): other maps.

### 8.4 Difficulty, in the order of `docs/EUROPE.md`

- **AW2: small** (one session): one table base and stride, Latin-1 in `gbaText`, two content searches.
- **Dual Strike: medium to large** (two sessions): overlay choice, text banks per language, then about
  forty fixed addresses of the main module and twenty `/bmap` names, most of them in the kits around
  the map (each with a literal-pool search), and the new `res_battle_lang` format.
- **AW1: medium** (one or two sessions), less than feared: same engine, same maps; a second entry
  layout, AW2's text path, and a handful of signatures and tables to re-find.

### 8.5 Dual Strike EU: read since the port (09/12/2026)

`VERSIONS.awds` accepts `AWRP` with `en fr de es it`; `readNdsRom` passes the language's index (its
"lane") to `readDs` and `readDsBattle`. US output unchanged (golden extract, no reader version bumped).

**Read in all five languages** (tests `packages/rom/test/ds-europe.test.ts`, golden lines `nds:AWRP`):
253 missions (versus 138, War Room 49, campaign 33 + 33 hard), 100 ranked, objectives and scripts,
230 scenes and 2,050 lines per language, names and dialogue with their accents and no control
character; power names, descriptions and CO quotes per language (font: 74 letters, accents
included); battle kit (192 textures, faces 27, portraits 32), HUD and quote pictures per language
(`res_battle_lang_{E,F,D,S,I}`), Super CO Power layers per language, walk sprites, CO music (sound
kit hash equal to the US one), the map kits below, the menu wallpaper per language. AI against AI soak: 253 of 253 missions, 0 not
playable, 0 kinds of problem (`npm run -s golden:soak -- --rom AdvanceWars3-EU.nds`).

**Anchors replaced** (all by content, none keyed by game code):

| Was | Now | How it is found |
| --- | --- | --- |
| `nds.overlay(0)` data | `dsmodules.ts` `dsModules().data` | the overlay where `findTable` finds the most map headers |
| `nds.overlay(1)` scripts | `dsModules().scripts` | the overlay holding seven trigger lists of 8-byte records ending with kind 26 |
| `findTextBanks` stride 8 | `dstext.ts` `findTextBanks` | `{firstId, strings[n]}` runs, n (lanes) measured, 1 to 8; each lane's overlay = the one where most string pointers hit a string start |
| Latin-1 | `dstext.ts` `letter` | Windows-1252 (§ 4.3) |
| `['E','F','G',…]` first `_lang_X` found | `dsmodules.ts` `dsSuffix(lane)` | the longest run of pointers to `"_E"`…`"_I"` (`File_LocalizePath`'s table), indexed by lane |
| `CO_TABLE 0x0215360C` | `dscos.ts` `findCoTable` | the longest run of 0x220-byte records with nation 1–5 and text ids (EU `0x021702B4`) |
| `DS_STATE_TESTS`, `TARGETS` by address | `armsig.ts` `codeSignature` | FNV-1a of the function's words up to its literal pool, branch offsets masked |
| `clearsVolcanoes` byte constant | `arm.ts` `isClearVariant` | halfword load, `bic #0xC000`, halfword store before `bx lr` (both compilers' orders) |
| `EFFECT_TABLE 0x02168850` | `dsnames.ts` `findNameTable` | 9 rows of 3 `/bmap` names whose rows 1–7 unpack to an effect picture |
| `LETTERS` A–Z a–z | `dspower.ts` `readFont` | the glyph table after the capitals (offsets rising from 0), letters decoded with `letter` |
| `QUOTE_*` offsets in `res_battle_lang_E` | `dshud.ts` `hudParts` | the files walked stream by stream: HUD = first stream of the language file, tail = what follows it (US) or `res_battle` (EU); quotes = the 0x400-byte streams |
| the map kits' main-module addresses and `/bmap` names | `armsig.ts` `followCode` | an anchor function's signature, then calls, literal-pool loads and task-script words to the data (below) |

**Map kits** (no `hasUsLayout` gate left): each is reached by `followCode` from a function's
signature; where the European build compiled a function anew (other literal pools), a second path
from its own signature is given, and the first path whose anchor is unique and whose steps resolve
wins. `/bmap` names come from the literal pools, so EU's renumbering (`0bb` → `0c6`…) follows.
Kit hashes: the English lane equals the US kit except `day` (below).

| Kit | Anchors (US; EU when it differs) | Languages |
| --- | --- | --- |
| capture (`dscapture.ts`) | `CapturePicture_Init` (US 0x020EC5CC, EU 0x020EF688, compiled anew: two signatures) for the animations and the card's palette; `CaptureArmyGfx_Load` (two signatures) for the soldier names; `PropertyPicture_Load` for the properties' tiles and army colours; the `/national` table (US overlay 0 0x022F66C4, EU main module 0x0218B954, read through the function the EU init calls) | card and banner per language (`019`–`01d`); French = Spanish (same file); Italian keeps `01d` for every property, where the game uses `01e` for kinds 8, 10 and 11 (11 bytes differ: a word ending) |
| labels (`dslabels.ts`) | `ZoomSpriteTask_Init` (shared), then `ZoomSprite_LoadGraphics` for the palette and the `/national` table (US 0x022F6688, EU 0x0218B918) | per language (`014`–`018`) |
| explosions (`dsexplode.ts`) | unit stats from a shared function's pool (US 0x022F4FB8, EU 0x02377218); `MapSpriteTask_LoadKindGraphics` (US 0x020EE86C, EU 0x020F1908) through its task script, four loads per case | shared, equal to US |
| shots (`dsshots.ts`) | silo, cannons (the shot task through its script), volcano's tile list task (eruption and rocks' colours), rock, Black Bomb loaders | shared, equal to US |
| weather (`dsweather.ts`) | each weather's init (tiles, speeds), the particles' draw (OAM lists), the clouds' init and the birds' draw; palette from the weather palette loader | shared, equal to US |
| bolt (`dsbolt.ts`) | `ExMachinaBolt_LoadGraphics` (US 0x020E4B84, EU 0x020E7B3C) through its task script: directory, tiles, map, palette; the impact sheet | shared, equal to US |
| day (`dsday.ts`) | US: `res_daycall` +0x1EAC (13 sprites); EU: `res_daycall_lang_X`, the word from `DayBanner_Init`'s table of five strings (EU 0x02055088), each letter's sprite = its index in the letter helper's table (EU 0x02054FB0) | word per language: 3, 4, 3, 3, 6 letters (en fr de es it) |
| wallpaper (`ui.ts`) | the list of five names after `res_wall_default` (English bare, then `_F`, `_D`, `_S`, `_I`) | per language |

**Kit format** (field added, none removed, no reader version bumped): `DayKit.word`, how many of
`sprites` spell the word. Absent (US) the client draws the one-line "DAY" at y 80 as before; set
(EU), the word is centred at y 62 and the digits below it at y 98 (`apps/web` `daySpots`), as
the European `DayBanner_Init` places them. The English lane is the US kit plus `word: 3` (same
sprites and bands).

**Not read**: the Italian capture banner of kinds 8, 10 and 11 (`/national/01e`), see above. The
other EU-only kit difference is the art kit's autotile entries, which come from the EU maps that
differ (§ 8.3), not from a reader.

**Same game** (`apps/web/test/rom-regions.test.ts`): the 100 ranked ids are the US ones and their
leaderboard fingerprints are equal except two War Room maps, which have one leaderboard per version of
the map (owner's decision of 09/12/2026: `mission_leaderboard` is asked with the hash of the player's
own mission):

- **map 160** (War Room position 21): 15 × 20 in the US, 16 × 20 in EU: one more column (18 sea, 1
  plain, 1 wood), the two recon units one tile to the right; same players, par 24, fog and weather;
- **map 172** (War Room position 33): 15 × 28 in the US, 17 × 28 in EU: two more columns of sea (+56
  sea tiles); no units; same players, par 22, fog and weather.

The five versus maps whose bytes differ (99, 104, 112, 117, 120) differ only in tile codes that decode
to the same terrain (graphic variants): same fingerprint, same game.

### 8.6 AW1 EU: read since the port (09/12/2026)

`VERSIONS.aw1` accepts `AWRP` with `en fr de es` (the game's language index; no Italian), and
`readGbaRom` passes the chosen language to `readAw1` as to `readAw2`. US output unchanged (golden
extract: the 56 earlier lines identical, 13 lines `AdvanceWars1-EU.gba` added; no reader version
bumped).

**Read in all four languages** (tests `packages/rom/test/aw1-europe.test.ts`): 197 missions (versus 95,
War Room 20, Field Training 14, campaign 34 + 34 Advance Campaign), all playable, 102 ranked, every
army with its AI profile; 162 scenes and 662 lines per language, as in the US; names and dialogue
with their accents and no control code left; portraits (11), art, meteor, tile table, CO themes and
songs equal to the US ones.

| Kit | European ROM | How it is found now |
| --- | --- | --- |
| map table | `0x0830421C`, 175 entries (the empty entry 0 at `0x083041E0`) | `aw1.ts` `fields(textIds)`: US layout (name pointer at +0x18) or European (u16 text id at +0x18, later fields −2); `findTable` keeps the layout with the longest run (the other finds no run in either ROM) |
| names, dialogue | text table `0x08412C58`, 2,472 ids × 4; names by the entry's id, lines by op 0x19's `a` | `findTextTable(rom, 4)`, `textAt`, `gbaText` (as AW2), only for the European layout: without the table the names fall back to "Map n" and there is no dialogue (absent, never wrong) |
| AI profiles | records `0x0817A280`, selector `0x0830402E`, mix rows `0x084CCCF4`, last mission map 163 | the profile load's `adds r1,#field`, with the field of the reader's layout (0x22 US, 0x20 EU) |
| script functions | the same patterns, as many times as in the US ROM (§ 3.1) | unchanged |
| hard campaign | test function found by content | unchanged (`hardTest`) |
| sound | CO records of 0x120 bytes, first theme `0x082FF0AC`; the same 12 themes CO by CO (214, 209, 210, 213, 217, 203, 211, 212, 201, 202, 219, 219) | `GBA_COS.aw1.sizes` (0x124, 0x120); at 0x120 nine runs of sound effect numbers (songs 1–50) also pass, in the US ROM too: the CO themes are the one run whose songs all play on one music player (`M4a.player`, `gSongTable`'s `ms`: themes 1, effects 4 and 5) |
| save | not measured (no European save) | unchanged |

**Encoding**: bytes ≥ 0x7F in the whole text table, per language: English only 0x80–0x83 (colour
words) and the icon escapes `0x09 n` / `0x0A n` (n 0x80–0x94); French, German and Spanish the same plus
Latin-1 letters only (French 0xD4, 0xE0–0xFC; German 0xC4, 0xD6, 0xDC, 0xDF, 0xE4, 0xF6, 0xFC; Spanish
0xA1, 0xBF, 0xC1, 0xC9, 0xCD, 0xDA, 0xE1–0xFC). Unlike AW2 EU, **no Windows-1252 letter** (0x84–0x9F)
occurs: `gbaText` reads them all as they are. The player's name (0x15) occurs 131 times per language
(122 in Spanish; 120 / 112 in the texts the missions use), always where the game prints the name the
player entered; `gbaText` writes the English "Commander" there in every language (as for the US ROM).

**Same game** (`apps/web/test/mission-regions.test.ts`): the 102 ranked missions have the US
leaderboard fingerprints in each language (combined `85f5ef5825d442ea`, as the US). Outside the texts,
every mission equals the US one field by field (maps, units, COs, teams, fog, property goals, powers,
locked meters, AI profiles, par and rank rules, scenes, faces, moments, marks, songs), in every
language, **but one versus map**: `aw1:53` (run index 53, 28 × 30, four players, no units, not
ranked) has 36 tiles of another terrain within columns 9–18, rows 10–19 (the European map has 8 more
sea, 8 more shoal, 4 fewer woods and 12 fewer plains there): another map, no leaderboard concerned. Because the graphics reader learns the autotiling
from the maps, the art kit's `autotile` table differs from the US one by these neighbourhoods (12
keys); every picture is equal. EU English: 5 of 662 lines differ from the US text, no mission name.

**Rules data** compared with the US tables `tools/extract/gba.py` reads (by content, the European
tables found by search): units (24 records, EU `0x082FD658`, 0x6C bytes: the name pointer became three
u16 text ids, the two pointers at the end gone; every rule field equal, carried-unit lists equal),
damage charts (`0x082FE078`, byte-identical), terrain records (`0x082FE800`, 20 bytes: stars and the
word before them equal, now at +0x10 and +0x0C; the name pointer became a text id at +0x08 and the
two other pointers moved to the front), movement charts (`0x082FEBE0`, byte-identical), CO records (12, cost, theme,
power state blocks and the rows and charts they point to equal; power functions equal outside literal
pool addresses): **the rules are the US ones**.

**Soak** (`golden:soak -- --rom AdvanceWars1-EU.gba`, normal level, 8 days): `197 of 197 missions, 0
not playable, 28090 actions, 12 decided`, 0 kinds of problem, exactly the totals of `AdvanceWars1.gba`.

**Client** (single-file build, the European ROM alone, game texts and interface in French): import
without console error, French mission names with accents in the campaign list, French dialogue with
its accents; the first line shows the English "Commander" for the player's name.

## Appendix: probe outputs (09/12/2026)

North American ROMs:

```
file: 4194304 bytes, sha256 72f5ad9283aa709ee9c5f2cc277a281753a86cd73c920d93e7e0f656d1261cdb
header: gba, title "ADVANCEWARS", code AWRE, game aw1, read by readRom today: yes
tile table: 0x080E39C8, 512 bytes
map table: 0x08287428, 175 entries
AI profile tables: records 0x0811A918, selector 0x0828723C, mix rows 0x083B7CF4, last mission map 163
missions: 197 missions, 163 maps
  groups: versus 95, warRoom 20, training 14, campaign 34, campaign hard 34
  playable 197, with issues 0, ranked 102
  names: 197, unnamed (Map n) 0, characters 2337, code points above 0x7E: none
  dialogue: 82 missions, 162 scenes, 662 lines, 70054 characters, code points above 0x7E: none
  leaderboard fingerprints: 102 missions, combined 85f5ef5825d442ea
art: 992 map tiles, 18 unit types, 0 buildings
dialogue portraits: 11 faces
meteor: found
sound (CO table at a US address): 12 CO themes, 15 songs, 53 segments, mix rate 13379
```

```
file: 8388608 bytes, sha256 ef3cc89273f9df88020f07751ea6306b25c39df01893822fe431550eedf9b134
header: gba, title "ADVANCEWARS2", code AW2E, game aw2, read by readRom today: yes
tile table: 0x080C1BC4, 512 bytes
map table: 0x085C77FC, 179 entries
text table (anchor: English "Plain"): 0x08610A38, 3316 pointers in a row
AI profile tables: records 0x085771C4, selector 0x0857690C, mix rows 0x08576908
missions: 205 missions, 213 maps
  groups: versus 107, warRoom 30, campaign 34, campaign hard 34
  playable 205, with issues 0, ranked 98
  names: 205, unnamed (Map n) 0, characters 2297, code points above 0x7E: none
  dialogue: 68 missions, 374 scenes, 2319 lines, 181610 characters, code points above 0x7E: none
  leaderboard fingerprints: 98 missions, combined a882ea4b2db253af
art: 768 map tiles, 19 unit types, 12 buildings
dialogue portraits: 24 faces
meteor: found
sound (CO table at a US address): 19 CO themes, 27 songs, 54 segments, mix rate 13379
```

```
file: 33554432 bytes, sha256 834860dd973b04984f1ed9cfdfb7e5cb0a108dad4ee37902baffb60ab7621743
header: nds, title "ADVANCEWARSE", code AWRE, game awds, read by readRom today: yes
file system: 1799 files; battle 522, bmap 195, boot 3, combat 21, combat_st 5, commo 6, data 1, icon 13, info 7, mapedit 13, mu 78, national 5, ohashi 97, rikiishi 210, syogun 512, sys 5, xinfo 106
  language-tagged files (_lang_X, _cg_X): E 29; /national: national/000 national/001 national/002 national/003 national/004
arm9: 0x02000000, 1528216 bytes unpacked
overlay 0: 0x022AD560, 667072 bytes, text banks 48 (strings of the highest at 0x022FEBC0)
overlay 1: 0x02350560, 172096 bytes
overlay 2: 0x02350560, 112224 bytes
overlay 3: 0x02350560, 87456 bytes
overlay 4: 0x022AD560, 72672 bytes
overlay 5: 0x02350560, 112160 bytes
overlay 6: 0x02350560, 119008 bytes
map table (overlay 0): 0x022DBD28, 257 entries
tile table (bmap/003): 1024 bytes
missions: 253 missions, 253 maps
  groups: versus 138, warRoom 49, campaign 33, campaign hard 33
  playable 253, with issues 34, ranked 100
  names: 253, unnamed (Map n) 0, characters 2983, code points above 0x7E: none
  dialogue: 63 missions, 230 scenes, 2050 lines, 210870 characters, code points above 0x7E: none
  leaderboard fingerprints: 100 missions, combined e151fb6fa78067e1
art: 1680 map tiles, 26 unit types, 0 buildings
unit walk: found
sound: sdat 18904864 bytes, 27 CO themes, 12 songs, 46 effects
battle: 192 textures, 26 unit types, 194 sprites
  faces 27/28, portraits 32/33, quotes 8 lines, 4 bubbles
  powers 27 COs, 26 with both names, 162 quotes, 64 letters, super layers yes, bolt yes
  power texts: code points above 0x7E: none
  hud yes, capture yes, explosions yes, shots yes, weather yes, day yes, labels yes, pipe yes
ui: backdrop yes
```

European ROMs:

```
file: 8388608 bytes, sha256 9cc6db0832d7b7251964cb02538df842f4e13f3f44071465dafa1d507ddf552b
header: gba, title "ADVANCEWARSP", code AWRP, game aw1, read by readRom today: no (gate bypassed below)
tile table: 0x081046C4, 512 bytes
map table: not found
AI profile tables: not found
missions: FAILED tablesNotFound: AW1 map table not found
art: 992 map tiles, 18 unit types, 0 buildings
dialogue portraits: 11 faces
meteor: found
sound (CO table at a US address): not found
```

```
file: 8388608 bytes, sha256 e36e668b008396acb4d65ecb27ccc529cb067cd8c9867704a1e280b13565b88d
header: gba, title "ADVANCEWARS2", code AW2P, game aw2, read by readRom today: yes
languages: en, fr, de, es, it; texts read in en (index 0 of 5)
tile table: 0x080C2750, 512 bytes
map table: 0x08649F10, 179 entries
text table: 0x0877AD5C, 3328 ids × 5 languages
AI profile tables: records 0x085FA648, selector 0x085F9D90, mix rows 0x085F9D8C
missions: 205 missions, 213 maps
  groups: versus 107, warRoom 30, campaign 34, campaign hard 34
  playable 205, with issues 0, ranked 98
  names: 205, unnamed (Map n) 0, characters 2297, code points above 0x7E: none
  dialogue: 68 missions, 374 scenes, 2319 lines, 181614 characters, code points above 0x7E: none
  leaderboard fingerprints: 98 missions, combined a882ea4b2db253af
art: 768 map tiles, 19 unit types, 12 buildings
dialogue portraits: 24 faces
meteor: found
sound: 19 CO themes, 27 songs, 54 segments, mix rate 13379
```

(After the AW2 port; the first measurement had the text table at the wrong base and no portraits or
sound. North American AW2 now prints the same lines with `languages: en`, `text table: 0x08610A38,
3316 ids × 1 language` and `sound: …` as before.)

```
file: 33554432 bytes, sha256 a16d29f4a41748999a573dc24dba1119512ae6fa558645147b42dab5f51ad50b
header: nds, title "ADVANCEWARSP", code AWRP, game awds, read by readRom today: no (gate bypassed below)
file system: 2148 files; battle 526, bmap 201, boot 3, combat 33, combat_st 13, commo 15, data 1, icon 13, info 7, mapedit 29, mu 78, national 53, ohashi 267, rikiishi 286, syogun 512, sys 5, xinfo 106
  language-tagged files (_lang_X, _cg_X): D 31, E 37, F 31, I 31, S 31; /national: 000 to 034 (53 files)
arm9: 0x02000000, 1652344 bytes unpacked
overlay 0: 0x022DB680, 359872 bytes
overlay 1: 0x022DB680, 376992 bytes
overlay 2: 0x022DB680, 380352 bytes
overlay 3: 0x022DB680, 357760 bytes
overlay 4: 0x022DB680, 364672 bytes
overlay 5: 0x023384C0, 270176 bytes
overlay 6: 0x0237A520, 172096 bytes
overlay 7: 0x0237A520, 112832 bytes
overlay 8: 0x0237A520, 89408 bytes
overlay 9: 0x022DB680, 76896 bytes
overlay 10: 0x0237A520, 115584 bytes
overlay 11: 0x0237A520, 119488 bytes
map table (overlay 0): not found
tile table (bmap/003): 1024 bytes
missions: FAILED tablesNotFound: Dual Strike map table not found
art: 1680 map tiles, 26 unit types, 0 buildings
unit walk: not found
sound: not found
battle: 192 textures, 26 unit types, 194 sprites
  faces 27/28, portraits 32/33, quotes absent
  powers absent
  power texts: code points above 0x7E: none
  hud no, capture no, explosions no, shots no, weather no, day no, labels no, pipe yes
ui: backdrop yes
```

(The `/national` list is shortened here; the probe prints every name.)
