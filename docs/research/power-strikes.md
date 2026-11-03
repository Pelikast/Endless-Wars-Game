# Pouvoirs et tirs qui frappent la carte : animations d'origine (session 57)

Ce que les jeux dessinent sur la carte quand un pouvoir ou une structure frappe des cases, ce qui est
extrait des ROMs et où le client le joue. Sources : décompilation de Dual Strike
([sturmds](https://github.com/sturmds/advance-wars-dual-strike-decomp), symboles de
`config/AWRE/arm9/symbols.txt`, scripts de tâches lus dans la ROM US) et décompilation d'AW2
(`aw2bhr`, ROM US `14dd0b22…`).

## Von Bolt, Ex Machina (DS)

- `ExMachina` lance `gExMachinaScript` (0x02168A88) : `ExMachina_PickTarget` (`Strike_FindBestSite`),
  défilement vers la case, puis `ExMachinaBolt_Start` (`func_020e4e98`) lance `gExMachinaBoltScript`
  (0x02168AD0).
- Script de l'éclair : attente, `ExMachinaBolt_ScrollPicture`, son 0xE4 (`SE_S_BREAK_HAGEVOLT3`),
  éclair d'écran `ScreenFlash_Start(4, 0, 2)` (`func_020e4e7c`), 6 images, second éclair, 30 images,
  son 0xE5 (`SE_S_BREAK_HAGEVOLT1`), `ExMachinaBolt_LoadGraphics`, `_StartFlash`
  (`ScreenFlash_Start(4, 0, 20)`, `ScreenShake_Start(2, 90)`), `_FadeIn` (5 images), 20 images,
  `_PlayAnim` (l'impact), `BlendFadeOut_Update` (80 images), puis `func_020e4700` : 3 PV et paralysie
  sur le losange de rayon 2.
- Images : l'éclair est un **calque BG** `/syogun/1fe` (tuiles), `1fd` (carte 32×32), `1ff` (palette),
  ajouté à la carte (EVA = EVB = 16) ; la case frappée tombe au pixel (40, 208) du calque. L'impact est
  l'animation de sprites `data_02134d68` avec `/syogun/1fb` (tuiles) et `1fc` (palette), au centre de la
  case. Tout est lu par `packages/rom/src/dsbolt.ts` (`PowerKit.bolt`, `BATTLE_VERSION` 10) ; les deux
  sons sont nommés dans `sound.ts` (`bolt:charge`, `bolt`, `SOUND_VERSION` 9).

## Rachel, Covering Fire (DS)

- `gCoveringFireScript` (0x02168A18) : trois fois (site infanterie, fonds, PV), `CoveringFire_StartBlast`
  lance `data_0216928c` : musique baissée, défilement vers la case, `TileEffectTask_StartMissileFall`
  → `SiloMissileFall_Start` : **le missile du silo** qui tombe du haut de la vue (8 pixels par image),
  puis `SiloMissile_Explode` (souffle, son 0xAC), 40 images d'attente. Chaque missile attend la fin du
  précédent.
- Rien de nouveau à extraire : les images du silo (`ShotKit.silo`) le sont déjà ; sans DS, notre missile
  dessiné.

## Sturm, Meteor Strike (AW1, AW2)

- AW2 : `sub_08044A88` (8 PV ; `sub_08044AA0` 4 PV) lance le proc 0x084A0858 : site, défilement,
  `sub_08044968` → `sub_0806AA80` (son 0xC5 du GBA, non joué : pas d'effets sonores GBA extraits),
  attente de la fin du proc 0x0858168C, dégâts (`sub_08044994`, losange de rayon 2), retour du blanc
  (`PROC 0x26`, 64).
- `sub_0806A6F0` charge un **météore 64×64** (OBJ affine, double taille ; tuiles 0x0817B150, palette
  0x0817B950 ; AW1 : 0x0812C278 et 0x0812CA78, mêmes octets) : il part de (240 − x, y − 128) à l'écran
  et vole en ligne droite vers le centre de la case en 0x33 images (`sub_0806A7B4`), sa taille affine
  passant de 0x200 à 0x200 − 5 × 51 (deux fois sa taille → taille réelle) ; il reste posé pendant que la
  carte tremble (`sub_0806A8E4`, 65 décalages de `gUnknown_08581608` joués une image sur deux), puis
  disparaît. Lu par `packages/rom/src/gbameteor.ts` (trouvé par la réserve de littéraux de la fonction
  qui le charge ; `ArtKit.meteor`, `ART_VERSION` 5).
- Simplifié : l'ombre semi-transparente des dernières images (`sub_0806A534`) et la rampe de palette
  vers le blanc (`gUnknown_085815E8`) ne sont pas reproduites ; le départ « 240 − x » est le miroir de la
  case par rapport au milieu de la vue, borné à l'écran du GBA.
- Dual Strike n'a pas Sturm. Il a un « coup » au rayon de lumière (`MissileStrike_*`, `/bmap/089`–`08d`,
  8 PV, joueur 4, combats à deux fronts, `func_020f1f38`) : non utilisé (pas de deux fronts chez nous).

## Où et comment le client les joue

- Le moteur ne garde pas les sites des frappes : `apps/web/src/game/strikes.ts` les relit dans ce
  qu'elles ont fait (PV perdus) ; pour une frappe, c'est exactement la case de `Strike_FindBestSite`
  (première meilleure case ligne par ligne) ; pour Rachel, une couverture des trois. Toujours montrées
  (le jeu défile vers elles même dans le brouillard), PV affichés seulement pour les unités vues.
- Après la scène du pouvoir, `app/map-shots.ts` les joue comme les tirs : Von Bolt (éclair, impact,
  éclairs d'écran, secousse), Rachel (trois chutes du missile du silo), Sturm (météore, secousse). Sur
  les deux plateaux (les effets sont relevés en HD-2D ; l'éclair additif devient une image dont
  l'opacité suit la luminosité).
- Sans la ROM : Sturm prend l'éclair de DS s'il est là, sinon notre explosion ; Von Bolt sans DS : notre
  explosion ; Rachel sans DS : notre missile dessiné.
- Les ROMs gardées sont relues seules (versions incrémentées) : rien à recharger.

## Autres tirs sur la carte

| Effet | Animation d'origine en vol | État |
| --- | --- | --- |
| Silo (DS) : départ, chute, souffle | oui (`SiloMissile*`) | extrait (`dsshots.ts`) |
| Black Cannon, Minicannon (DS) | éclair de bouche et impact, pas d'obus en vol (le jeu n'en dessine pas) | extrait |
| Volcan (DS) | éruption, rochers qui tombent | extrait |
| Black Bomb (DS) | souffle | extrait |
| Black Laser, Deathray (AW2) | rayons propres à AW2 | **non extrait** (impact du Black Cannon à la place) |
| Silo, canons d'AW1/AW2 | images propres aux GBA | non extraites (images de DS ou dessin) |
| Hawke, Drake, Olaf… | pas de cible : effet sur chaque unité (DS) | inchangé |
