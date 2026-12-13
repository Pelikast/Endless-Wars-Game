# Powers and shots that strike the map: original animations (session 57)

What the games draw on the map when a CO Power or a structure strikes tiles, what is extracted from
the ROMs and where the client plays it. Sources: decompilation of Dual Strike
([sturmds](https://github.com/sturmds/advance-wars-dual-strike-decomp), symbols of
`config/AWRE/arm9/symbols.txt`, task scripts read from the US ROM) and decompilation of AW2
(`aw2bhr`, US ROM `14dd0b22…`).

## Von Bolt, Ex Machina (DS)

- `ExMachina` launches `gExMachinaScript` (0x02168A88): `ExMachina_PickTarget`
  (`Strike_FindBestSite`), scroll to the square, then `ExMachinaBolt_Start` (`func_020e4e98`)
  launches `gExMachinaBoltScript` (0x02168AD0).
- Bolt script: wait, `ExMachinaBolt_ScrollPicture`, sound 0xE4 (`SE_S_BREAK_HAGEVOLT3`), screen flash
  `ScreenFlash_Start(4, 0, 2)` (`func_020e4e7c`), 6 frames, second flash, 30 frames, sound 0xE5
  (`SE_S_BREAK_HAGEVOLT1`), `ExMachinaBolt_LoadGraphics`, `_StartFlash` (`ScreenFlash_Start(4, 0,
  20)`, `ScreenShake_Start(2, 90)`), `_FadeIn` (5 frames), 20 frames, `_PlayAnim` (the impact),
  `BlendFadeOut_Update` (80 frames), then `func_020e4700`: 3 HP and paralysis on the diamond of
  radius 2.
- Images: the bolt is a **BG layer** `/syogun/1fe` (tiles), `1fd` (32×32 map), `1ff` (palette), added to
  the map (EVA = EVB = 16); the struck square falls at pixel (40, 208) of the layer. The impact is the
  sprite animation `data_02134d68` with `/syogun/1fb` (tiles) and `1fc` (palette), at the centre of the
  square. All of it is read by `packages/rom/src/dsbolt.ts` (`PowerKit.bolt`, `BATTLE_VERSION` 10); the
  two sounds are named in `sound.ts` (`bolt:charge`, `bolt`, `SOUND_VERSION` 9).

## Rachel, Covering Fire (DS)

- `gCoveringFireScript` (0x02168A18): three times (infantry site, funds, HP), `CoveringFire_StartBlast`
  launches `data_0216928c`: music lowered, scroll to the square, `TileEffectTask_StartMissileFall` →
  `SiloMissileFall_Start`: **the silo missile** falling from the top of the view (8 pixels per frame),
  then `SiloMissile_Explode` (blast, sound 0xAC), 40 frames of waiting. Each missile waits for the end of
  the previous one.
- Nothing new to extract: the silo images (`ShotKit.silo`) already are; without DS, our drawn missile.

## Sturm, Meteor Strike (AW1, AW2)

- AW2: `sub_08044A88` (8 HP; `sub_08044AA0` 4 HP) launches proc 0x084A0858: site, scroll,
  `sub_08044968` → `sub_0806AA80` (GBA sound 0xC5, not played: no GBA sound effects extracted), wait
  for the end of proc 0x0858168C, damage (`sub_08044994`, diamond of radius 2), return of the white
  (`PROC 0x26`, 64).
- `sub_0806A6F0` loads a **64×64 meteor** (affine OBJ, double size; tiles 0x0817B150, palette
  0x0817B950; AW1: 0x0812C278 and 0x0812CA78, same bytes): it starts at (240 − x, y − 128) on screen and
  flies in a straight line to the centre of the square in 0x33 frames (`sub_0806A7B4`), its affine size
  going from 0x200 to 0x200 − 5 × 51 (twice its size → real size); it stays put while the map shakes
  (`sub_0806A8E4`, 65 offsets of `gUnknown_08581608` played every other frame), then disappears. Read by
  `packages/rom/src/gbameteor.ts` (found through the literal pool of the function that loads it;
  `ArtKit.meteor`, `ART_VERSION` 5).
- Simplified: the semi-transparent shadow of the last frames (`sub_0806A534`) and the palette ramp
  towards white (`gUnknown_085815E8`) are not reproduced; the start "240 − x" is the square's mirror
  about the middle of the view, clamped to the GBA screen.
- Dual Strike has no Sturm. It has a "strike" with a ray of light (`MissileStrike_*`, `/bmap/089`–`08d`,
  8 HP, player 4, two-front battles, `func_020f1f38`): not used (no two fronts here).

## Where and how the client plays them

- The engine does not keep the strike sites: `apps/web/src/game/strikes.ts` re-reads them from what
  they did (HP lost); for a strike, it is exactly the square of `Strike_FindBestSite` (first best
  square row by row); for Rachel, a coverage of the three. Always shown (the game scrolls to them even
  in the fog), HP displayed only for the units seen.
- After the power scene, `app/map-shots.ts` plays them like shots: Von Bolt (bolt, impact, screen
  flashes, shake), Rachel (three falls of the silo missile), Sturm (meteor, shake). On both boards
  (the effects are lifted in HD-2D; the additive bolt becomes an image whose opacity follows the
  brightness).
- Without the ROM: Sturm takes the DS bolt if it is there, otherwise our explosion; Von Bolt without DS:
  our explosion; Rachel without DS: our drawn missile.
- The kept ROMs are re-read by themselves (versions incremented): nothing to reload.

## Other shots on the map

| Effect | Original in-flight animation | Status |
| --- | --- | --- |
| Silo (DS): launch, fall, blast | yes (`SiloMissile*`) | extracted (`dsshots.ts`) |
| Black Cannon, Minicannon (DS) | muzzle flash and impact, no shell in flight (the game does not draw one) | extracted |
| Volcano (DS) | eruption, falling rocks | extracted |
| Black Bomb (DS) | blast | extracted |
| Black Laser, Deathray (AW2) | rays specific to AW2 | **not extracted** (Black Cannon impact instead) |
| Silo, AW1/AW2 cannons | GBA-specific images | not extracted (DS images or drawing) |
| Hawke, Drake, Olaf… | no target: effect on each unit (DS) | unchanged |
