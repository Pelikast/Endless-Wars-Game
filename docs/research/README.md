# Recherche : règles extraites des ROMs

Toutes les règles chiffrées du moteur (`packages/engine/data/*.json`) sont **extraites des ROMs US** par `tools/extract/`, jamais recopiées à la main. Aucun texte, graphisme ni son n'est extrait ici.

| Jeu | ROM (SHA-1) | Source des structures |
|---|---|---|
| AW1 (`AWRE`) | `d0a0a4cfe9b95ac7118f7ef476f014ca0242eb65` | Analyse directe de la ROM (le désassemblage n'a pas de symboles) |
| AW2 (`AW2E`) | `14dd0b22c894865867aff89e8116b2dffae25605` | Décompilation [aw2bhr](https://github.com/npiriou/aw2bhr) (63 %) + comparaison avec DS |
| Dual Strike (`AWRE`) | `5a8d22d41caa2c0ff41fb4a2b885a6be607e22d9` | Décompilation [sturmds](https://github.com/sturmds/advance-wars-dual-strike-decomp) (CC0, extraits dans `awds/`) |

Régénérer :

```sh
python3 tools/extract/awds.py DS.nds <décompilation DS> /tmp/awds.raw.json packages/engine/data/awds.json
python3 tools/extract/gba.py AW1.gba AW2.gba packages/engine/data
```

## Formule de combat (arithmétique entière des cartouches)

PV internes 0–100, PV affichés = arrondi supérieur (1–10). Toutes les divisions tronquent.

**Dual Strike** (`Combatant_CalcDamage`, `ScaleChartDamage`, `Combatant_TakeHit`) :
1. base = ⌊tableau × (100 + bonus feu) / 100⌋, au moins 1 si l'arme peut toucher ;
2. défense = 100 + bonus déf. + ⌊étoiles×10 × PV affichés défenseur / 10⌋, **plafonnée à 200** ;
3. en contre-attaque : base × (100 + bonus contre) / 100 ;
4. chance : + (aléa mod bonneChance) − (aléa mod mauvaiseChance), minimum 0 ;
5. PV perdus = ⌊(200 − défense) × ⌊dégâts × PV affichés attaquant / 10⌋ / 100⌋.

**AW2** (`sub_08024C58`, `sub_08024DDC`) : même structure, mais le bonus feu et le bonus contre sont additionnés puis appliqués une seule fois au tableau, **sans minimum de 1**, et la défense **n'est pas plafonnée**.

**AW1** : formule d'AW2 en attendant la vérification dans le désassemblage.

## Tables trouvées

- **DS** : `Ov000_gUnitStats` (0x022f4fb8, 0x6c/unité), `Ov000_gTerrainStats`, 5 tableaux de déplacement (défaut, Prairie Dog, Pathfinder, les deux, « libre »), `gCoTable` (main 0x0215360c, 0x220/CO, un bloc par état de pouvoir). La neige double la consommation de carburant (sauf Olaf) au lieu de changer les coûts.
- **AW2** : unités à 0x085D5ABC (0x5c/unité, mêmes numéros que DS, tableau de dégâts 2×26 colonnes dont « Sub plongé »), terrains à 0x085D5848 (20 o/terrain), COs à 0x085D3DD0 (0x104/CO : en-tête + 3 blocs de 0x44 avec 3 tableaux de déplacement clair/neige/pluie et 8 lignes de stats). 7 tableaux de déplacement distincts (normal, neige, pluie, « tout à 1 » de Sturm/Lash).
- **AW1** : unités à 0x08283044 (0x70/unité, numéro DS − 1, ligne de coûts de déplacement intégrée à +0x44, terrains de réparation à +0x1C), tableaux de dégâts 24×24 à 0x08283ABC (arme principale) et 0x08283CFC (secondaire).

## Différences notables entre les jeux (extraites)

- DS a rééquilibré le naval et l'anti-aérien : Anti-Air vs hélicos 120 → 105, Croiseur vs avions/hélicos, Artillerie/Roquettes/Bombardier vs Croiseur, Croiseur peut toucher Cuirassé/Croiseur/Barge.
- AW1 : les roues coûtent 4 en forêt (3 ensuite) ; Md Tank vs Croiseur 55 (45 en AW2, 30 en DS).

## Cartes et missions (AW1, AW2, DS)

Lues dans le navigateur par `packages/rom` depuis la ROM du joueur ; rien de ces tables n'est commité. Adresses de la ROM US, mais l'extracteur **retrouve chaque table par son contenu et suit les pointeurs** (un romhack qui déplace les tables ou les cartes reste lisible ; test « romhack » dans `packages/rom/test`).

**Commun aux deux jeux**
- Carte = données **LZ77 du BIOS GBA** (type 0x10). AW2 : `u8 largeur, u8 hauteur`, puis `u16` par case ; AW1 : `u16 largeur, u16 hauteur`, puis `u16` par case.
- Les `u16` sont des numéros de **tuiles graphiques** (variantes d'ombre, de rivage, de route…). Une table de 512 octets les convertit en **octet de terrain** : 5 bits bas = code de terrain, 3 bits hauts = emplacement du propriétaire (1–4, 0 = neutre). AW2 : 0x080C1BC4 (une copie courte sans structures à 0x080B7464) ; AW1 : 0x080E39C8. Repérée par sa ligne de propriétés (tuiles 0x1C0–0x1D8 : `08 0E 06 0A 0B 28 2E…`).
- Codes de terrain : 1 plaine, 2 rivière, 3 montagne, 4 bois, 5 route, 6 ville, 7 mer, 8 QG, 9 corps de structure, 10 aéroport, 11 port, 12 pont, 13 haut-fond, 14 base, 15 tuyau, 16 jointure, 17 silo, 18 silo vide, 19 récif, 20 labo ; structures (code sur la case « cœur ») : 21–24 minicanon (4 orientations), 25 laser, 26–27 Black Cannon (2 orientations, 3×3), 28 volcan (4×4), 29 usine (3×4), 30 (3×3) et 31 (4×4, tuiles 0x1AB et 0x1AF) nommés « Deathray » par la table des terrains (0x085D5848 : id de texte, étoiles…). Le détail 30/31 reste à confirmer. Tailles d'après les fonctions de création `sub_0803E108`…`sub_0803E310` appelées par `sub_0803E3D8`.
- Liste d'unités : enregistrements de 12 octets ; `FE n` ouvre la section de l'emplacement n, `FF` termine ; sinon `x, y, type (numérotation DS, 1 = Infantry), 0, PV (0–100), munitions, carburant, 0, 0, mode d'IA (0–6), 0, 0`.
- Armées : 1 Orange Star, 2 Blue Moon, 3 Green Earth, 4 Yellow Comet, 5 Black Hole. COs : ordre d'AW2 (0 Nell, 1 Andy, 2 Max, 3 Olaf, 4 Sami, 5 Grit, 6 Kanbei, 7 Sonja, 8 Eagle, 9 Drake, 10 Sturm, 11 Flak, 12 Lash, 13 Adder, 14 Hawke, 15 Hachi, 16 Colin, 17 Jess, 18 Sensei), AW1 compris.
- Brouillard : octet `+0x0D` de la structure des réglages de partie (AW2 `gUnknown_03003FC0.unk0d`, AW1 0x03004310), testé avant chaque mise à jour de la vision.

**AW2** : table à 0x085C77A0, 0x5C octets par entrée, entrée 0 vide, 179 entrées (structure `Unk085C77A0` d'aw2bhr).
`+04` déclencheurs d'événements (6 listes d'enregistrements de 8 octets : 0 = condition joueur/jour, 7 = lancer un script…) · `+08`/`+0C` scripts d'ouverture · `+10` fonction propre à la mission · `+14 u16` id du nom (table de textes = adresse du pointeur vers « Plain » − 0x92C×4) · `+17` brouillard · `+18` nombre d'armées · `+1A u16` catégorie (1 campagne, 2–6 versus par taille, 7 salle de guerre) · `+1C/+1E` paramètres des structures (emplacement propriétaire…) · `+20/+22` seuils de jours (normal/difficile, rang de vitesse) · `+24 u16` limite de jours · `+27` numéro de mission · `+2C/+30` carte normale/difficile (0 = la même) · `+34/+38` unités normale/difficile (choisies par `sub_0803866C` : mode campagne et drapeau 0x60) · `+3C` CO par emplacement (0xFF = choisi par le joueur) · `+40` armée par emplacement · `+44` équipe par emplacement · `+48…+57` réglages d'IA par emplacement · `+58` armée du chapitre.
Campagne : entrées 138–179 (42 missions, dont 172–179 = remplaçantes d'Orange Star en campagne difficile). 9 missions n'ont pas d'unités pour le mode normal dans la table : elles sont déployées par script (non lu ; l'extracteur prend la liste difficile et le signale).

**AW1** : table à 0x08287404, 0x3C octets par entrée, 175 entrées.
`+00` pointeur du nom (ASCII) · `+04 u16` nombre d'armées · `+06 u16` catégorie (0 entraînement, 1 campagne, 2–6 versus, 7 salle de guerre, 8 éditeur) · `+0B` thème/musique · `+18` CO par emplacement (0 = choisi par le joueur) · `+1C` armées · `+20` équipes · `+28` carte · `+2C` script de mise en place · `+30` script d'introduction · `+34/+38` fonctions de conditions de victoire/défaite (0x0802285D par défaut).
Script : commandes de 16 octets `u32 op, u32 pointeur, u32, u32` ; `0x0D` = déployer la liste d'unités pointée, `0x1E` = branchement si la fonction (0x08037EE5 : campagne avancée) répond vrai, `0x1D` = saut, `0x00` = appel de fonction. Brouillard = appel de 0x08037F8D (`strb 1, [réglages+0x0D]`, reconnue par ses 8 octets). Les fonctions qui écrivent `réglages+0x31` (0x0C, 0x0F, 0x10 ; « Sniper! », « Sonja's Goal! »…) restent à identifier.

**Dual Strike** (`packages/rom/src/ds.ts`, `nds.ts`) : d'après la décompilation sturmds (`include/game/map_header.h`, `predeployed_unit.h`, `docs/maps.md`, `docs/map-terrain.md`, `docs/text.md`).
- Le lecteur NDS suit l'en-tête : table des noms de fichiers (FNT, `+0x40`) et table d'allocation (FAT, `+0x48`) pour lire les fichiers **par chemin**, table des overlays ARM9 (`+0x50`, 32 octets par overlay : id, adresse RAM, …, `+0x18` numéro de fichier, `+0x1C` bit 24 = compressé en BLZ).
- Les cartes ne sont **pas des fichiers** : en-têtes, cartes et unités sont des données de l'**overlay 0** (US : table `Ov000_gMapHeaders` à 0x022DBD28, 0x10D entrées de 0xA0 octets, indexées par numéro de carte). L'extracteur la retrouve par son contenu (plus longue suite d'en-têtes valides ; la carte 0 a la catégorie 0xFFFF) et suit les pointeurs (adresses RAM de l'overlay).
- En-tête : `+00` script d'événements (overlay 1) · `+04/+08` scripts « Conditions » / « Astuce » · `+0C` fichier `/bmap` d'objets supplémentaires · `+10 u16[2]` cartes liées (`[0]` = seconde carte d'une bataille sur deux fronts) · `+14 u32` id du nom (texte) · `+1A` décor · `+1B` météo (0 clair, 1 neige, 2 pluie, 3 sable) · `+1C` brouillard · `+20` liste de COs proposés · `+24` nombre de joueurs · `+26 u16` catégorie (0 campagne, 1 seconde carte d'une mission sur deux fronts, 2–6 versus, 7 salle de guerre, 8 salle de guerre « DS », 9 survie, 10 salles de création, 0xFFFF carte 0) · `+30 u16[2]` limite de jours (normal/difficile) · `+34 u16[2]` objectif de propriétés (normal/difficile ; lus tous deux par `SetupMapRules`) · `+44/+48` carte normale/difficile (0 = la même) · `+4C/+50` unités normale/difficile · `+54` 2 COs par emplacement (front, partenaire de tag ; ligne 0 inutilisée ; 0x1C = choisi par le joueur ; bit 7 = clone de Black Hole) · `+60` compétences de l'IA · `+88` armée (couleur) par emplacement · `+8D` équipe · `+92` drapeaux par emplacement · `+9C` style des tuiles.
- Carte : LZ77 type 0x10, `u8 largeur, u8 hauteur`, puis `u16` par case. Table code → octet de terrain : fichier **`/bmap/003`** (LZ77, 0x400 octets ; même ligne de propriétés qu'AW2). Means to an End utilise `/bmap/002` (le jeu le choisit par numéro de carte ; l'extracteur reconnaît la carte à ses points faibles du Grand Bolt, au moins 2 cases).
- Codes de terrain DS : 1–20 comme AW2, 21 minicanon (bits de propriétaire = orientation : 0 bas, 1 haut, 2 gauche, 3 droite), 22 tour de communication, 23 Black Crystal, 24 point faible du Grand Bolt, 25 laser (aucune carte), 26 Black Cannon (bits = orientation), 27 corps du Grand Bolt, 28 volcan, 29 Black Obelisk, 30 Deathray (aucune carte), 31 plate-forme de missiles / forteresse (décor sans PV, rendu comme case bloquée).
- Unités : enregistrements de **13 octets** `x, y, type, drapeaux, PV, munitions, carburant, cargaison[2], ordre d'IA, ?, cible x, cible y` ; `x = FE` ouvre l'emplacement `y`, `FF` termine. Drapeau 0x08 = transportée (omise pour l'instant). Types : numérotation commune (26 = Oozium, présent dans 7 missions de campagne, absent du moteur : omis et signalé).
- Noms : banques de textes `gTextBanks` de l'overlay 0 (`{u32 premier id, pointeurs}` triées par id décroissant ; `Text_Get` prend la première banque ≤ id et indexe avec les 24 bits bas). Latin-1.
- Campagne : mission n = carte 0xE0 + n (28 missions, dont 5 sur deux fronts : la seconde carte est l'entrée de catégorie 1 liée par `+10`). Toutes ont une liste d'unités difficile ; 4 ont une carte difficile. Fonds de départ et objectifs propres : dans les scripts (overlay 1, non lus).

## Structures spéciales (AW2, DS)

Chiffres extraits par `tools/extract` dans `structures` de `aw2.json` / `awds.json` ; comportement codé dans `packages/engine/src/structures.ts`. Les deux jeux ont le même modèle d'objets (AW2 `sub_0803E088`, DS `Map_AddObject` : position, taille, type, PV, compte à rebours `state`, intervalle `startState`, variante, dégâts `unk_07`).

| Structure | Taille | PV | Dégâts (PV internes) | Tir | Lu dans |
|---|---|---|---|---|---|
| Minicanon | 1×1 | 99 | 30 | cône de 4 lignes, 4 orientations | AW2 `sub_0803E260`, DS `Map_AddMinicannonObject` ; cônes `gUnknown_0849F6B8` / `gMapObjectConeLengths`, origines `gUnknown_0849F698` / `gMinicannonShotOrigins` |
| Black Cannon | 3×3 | 99 | 50 | cône de 10 lignes, bas ou haut | `sub_0803E208`, `Map_AddBlackCannonObject` ; origines `gUnknown_0849F688` / `gBlackCannonShotOrigins` |
| Laser (AW2) | 1×1 | 99 | 50 | toute sa ligne et sa colonne, **toutes armées** | `sub_0803E158`, tir `sub_0803E594` |
| Deathray (AW2) | 3×3 | 99 | 80 | les 3 colonnes sous elle jusqu'au bas de la carte, sauf Black Hole ; compte à rebours 7/7 | `sub_0803E2B8`, tir `sub_0803E6C4` (asm) |
| Volcan | 4×4 | — | 50 | cases fixes ; tour du **premier joueur** ; 2/1 | `sub_0803E1B0` / `Map_AddVolcanoObject`, `Map_DrawSpecialTerrain` |
| Usine (AW2) | 3×4 | — | — | déploie des unités par script (non reproduit) | `sub_0803E310` |
| Black Crystal (DS) | 1×1 | 99 | soin 2 PV, rayon 2 | soigne et ravitaille gratuitement les unités Black Hole | `Map_AddBlackCrystalObject`, `ObjectHealScan_StartNext` |
| Black Obelisk (DS) | 3×3 | 99 | soin 2 PV, rayon 4 | idem, autour de sa case centrale | `Map_AddBlackObeliskObject` |
| Point faible du Grand Bolt (DS) | 1×1 | 99 | — | ses tirs viennent du script (non reproduits) | `Map_AddGrandBoltWeakPointObject` |

- **Quand** : au début du tour de chaque armée Black Hole (`MapObjects_TickCountdowns`, AW2 `sub_0803EAD0`) : si le compte est à 0 il repart de l'intervalle, puis il baisse de 1 ; à 0 la structure tire. Le volcan compte au tour du joueur 1. Les canons et le laser prennent compte et intervalle dans l'entrée de carte (AW2 `+0x1C/+0x1E`, DS `+0x28/+0x2A`) ; AW2 donne l'intervalle 2 aux Black Cannons tournés vers le haut (`sub_0803E3D8`). Crystal et Obelisk soignent au début du tour Black Hole (`GameState12_BlackHoleCheck`).
- **Cible des canons** (`Cannon_AddBestTarget`, `sub_0803E808`) : l'ennemi visible (brouillard compris, pas de sous-marin plongé) au plus grand PV × coût/100 dans le cône (`RangeMap_FillCone` : 1 case à la pointe, 2 de plus par ligne), égalité à la dernière case dans l'ordre ligne par ligne. DS : −20 avec la compétence Cannon Guard (absente du moteur).
- **Dégâts** (`Unit_DamageAtTile`, ARM désassemblé) : une arme de carte **ne détruit jamais** (il reste 1 PV interne) ; les unités transportées et l'Oozium sont épargnés.
- **Volcan** : AW2 alterne deux listes de cases selon la parité du jour (`gUnknown_0849F728[jour & 1]`, Rain of Fire) ; DS a une liste par variante (bits de propriétaire de la case ; `data_02167e98` dans l'ARM9 principal ; variante 0 : aucune case). Ces listes sont des données de carte : `packages/rom` les retrouve par leur contenu, rien n'est commité.
- **Attaque** : sur sa case (1×1) ou la case du bas au centre (3×3, `MapObject_GetTargetTile`) ; sans terrain, sans CO, sans riposte, comme une jointure. Colonne du tableau de dégâts : AW2 celle du **Md Tank** (`sub_080251D8` → `sub_080433F8(type, 3, 1)`) ; DS `DAMAGE_COLUMN_OBJECT_A` (mêmes valeurs ; `OBJECT_B` sert sur l'écran du haut des batailles sur deux fronts), les points faibles celle de l'Oozium.
- **Destruction** : les structures 1×1 laissent une plaine (`MapObject_DestroyMinicannon`, `…DestroyBlackCrystal`), le point faible devient corps du Grand Bolt ; DS n'a pas de fonction de destruction pour les grandes : elles restent en épave infranchissable (supposé identique dans AW2).
- **Code 31 d'AW2** : objet de type 8 (`sub_0803E108`, 4×4, 0 PV), décor comme les plates-formes de DS, et non une Deathray.
- **Victoire** : une armée sans QG ni labo qui possède des structures attaquables continue tant qu'il lui en reste (AW2 Andy's Time : détruire le Black Cannon).

## Reste à vérifier

- **COs d'AW1** : codés en dur dans le code machine, pas en table ; non extraits pour l'instant. Les cartes basées sur AW1 utilisent les COs d'AW2/DS en attendant.
- AW1 : étoiles de terrain et coûts en neige repris d'AW2 ; formule de combat et jauge de pouvoir d'AW1 supposées identiques à AW2.
- AW2 : jauge de pouvoir (9000 fonds/étoile, +20 %/utilisation) et bonus +10 % des pouvoirs supposés comme DS ; effets lancés par l'identité du CO (soins d'Andy, Eagle, Jess, Colin) ajoutés à la main.
- Structures : épave des grandes structures détruites dans AW2 ; Deathray de DS (jamais placée ni tirée) laissée de côté.
- Missions : sens exact des limites de jours (DS `+30` : la campagne laisse probablement le script décider), modes Survie et Combat de DS (non listés) (victoire avant / tenir jusqu'à), scripts de renforts et d'objectifs (AW2 `+04`, AW1 `+30`), météo de départ d'AW1, codes de structure 30/31 d'AW2.
- Ordre exact des étapes de début de tour, transfert des propriétés à la défaite, dégâts de la Black Bomb (5 PV, rayon 3).
