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
Campagne : entrées 138–179 (42 missions, dont 172–179 = remplaçantes d'Orange Star en campagne difficile, listées seulement en difficile : le chapitre revient à Orange Star après Black Hole). Une liste d'unités nulle veut dire **aucune unité au départ** dans ce mode (`sub_080196C0` ne déploie rien et aucun script de campagne ne déploie d'unités) : chaque camp construit (Toy Box, Two-Week Test, Final Front… en normal).

**Scripts de mission AW2** (lus par `packages/rom/src/aw2script.ts`, rien n'est commité) :
- `+04` pointe vers 6 listes de déclencheurs, enregistrements de 8 octets `type, arg, u16 jour, u32 ptr` lus par `sub_08074484` : les conditions précèdent un enregistrement 7 (lancer le script `ptr`, puis lever le drapeau `arg` sauf 0xFF ; un drapeau levé saute le groupe) ; 8 termine la liste. Conditions : 0 = joueur `arg` (1–4, 0 : tous) et jour (0 : tous), 1 = type d'unité, 2/3 = drapeau levé / baissé, 4 = code d'événement, 5/6 = la fonction `ptr` répond 1 / 0. Liste 0 : début de chaque tour (`sub_08074460`) ; 1 : dialogues de début de tour ; 2 : première utilisation d'un type d'unité ; 3 : après chaque action (`sub_080743E8`) ; 4 : événements codés (capture…) ; 5 : fin de partie (dialogues de victoire, `sub_0807443C`).
- Scripts (`+08/+0C`, déclencheurs) : commandes de 16 octets `u32 op, u32 ptr, u32 a, u32 b`, même moteur qu'AW1, table des 76 gestionnaires à 0x0848A244. `0x04` fin, `0x0D` déployer la liste `ptr` (`sub_08017B08` → `sub_080281D8`), `0x1D` saut, `0x1E` saut si la fonction `b` répond vrai (0x0803866D : campagne difficile), `0x3E` sous-script, `0x40 a` = **le joueur `a` gagne** (`sub_08018FB4`), `0x17/0x19/0x38/0x18` dialogues (portrait, texte `a`, attente, fin), `0x46 x,y` caméra. `+08` est le briefing (textes d'objectif), `+10` les graphismes de la Deathray (décompressés par `sub_0803FD80`), pas une fonction.
- Conditions de victoire : un groupe de la liste 0 « joueur p, jour d » suivi d'un script `0x40 n` = le joueur n gagne au début du tour de p au jour d (Lash Out : Black Hole au jour 7 ; Two-Week Test : le joueur au jour 15) ; un groupe de la liste 3 « fonction f » suivi de `0x40 n`. Les fonctions sont de deux formes : `return !sub_0803E388(N)` (plus aucun objet de type N : 1 laser, 2 volcan, 3 Black Cannon, 4 minicanon, 5 Deathray), `return !sub_08045650()` (plus aucune jointure de tuyau : grille de PV remplie par `sub_080455CC`), ou des tests de cases de la carte (`gUnknown_08499590` : table des lignes à +0x417A, grille de terrain à +0x1432 avec le propriétaire dans les 3 bits hauts, grille des unités à +0x12 avec le joueur = case >> 6) : capturer des cases (T Minus 15 : 8 cases ; Duty & Honor : Black Hole gagne s'il prend 3 cases), atteindre une case (Nature Walk ; A Mirror Darkly pour l'ennemi). Reconnues par un petit lecteur de Thumb (`packages/rom/src/thumb.ts`) qui suit chaque chemin jusqu'à `return 1`. Non reconnue : Sinking Feeling (« plus aucune unité d'un type » : boucle sur les unités d'un joueur).
- **Usine** (`sub_080607E8`, appelée par `sub_08061868` au début de chaque tour Black Hole) : sur chacune des 3 cases sous l'usine (x à x+2, y+4), si elle est libre, une unité du type `table[(jour & 31) × 3 + colonne]` (numérotation des listes d'unités, 0 : rien). La table est dans les fiches de mission de l'IA (0x08615194, 0x30 octets par mission de campagne dans l'ordre de la table des cartes : `+00` numéro de carte, `+24` table normale, `+28` difficile). L'usine n'a pas de PV ; la mission se gagne en brisant les jointures du tuyau (Liberation, Factory Blues, The Hunt's End, Great Sea Battle).
- Les jointures de tuyau d'AW2 : le tableau de dégâts n'a pas de colonne « tuyau » ; comme les objets, elles prennent celle du Md Tank (`sub_080251D8`).



**AW1** : table à 0x08287404, 0x3C octets par entrée, 175 entrées.
`+00` pointeur du nom (ASCII) · `+04 u16` nombre d'armées · `+06 u16` catégorie (0 entraînement, 1 campagne, 2–6 versus, 7 salle de guerre, 8 éditeur) · `+0B` thème/musique · `+18` CO par emplacement (0 = choisi par le joueur) · `+1C` armées · `+20` équipes · `+28` carte · `+2C` script de mise en place · `+30` script d'introduction · `+34/+38` fonctions de conditions de victoire/défaite (0x0802285D par défaut).
Script : commandes de 16 octets `u32 op, u32 pointeur, u32, u32` (table de 63 gestionnaires à 0x08281B14) ; `0x0D` = déployer la liste d'unités pointée, `0x1E` = branchement si la fonction (0x08037EE5 : campagne avancée) répond vrai, `0x1D` = saut, `0x00` = appel de fonction, `0x1F a` = met l'octet +0x1B du joueur `a & 0xFF` (1-based) à `a >> 16` (2 : contrôlé par le joueur humain ; Andy Times Two!, The Final Battle! : on y commande deux armées). Dans ces deux missions, la carte et la liste d'unités n'ont que deux camps alors que l'entrée liste 3 ou 4 armées (Black Hole, en dernier, n'a ni unité ni propriété) : la correspondance camp de la carte → armée reste à trouver (non résolu). Brouillard = appel de 0x08037F8D (`strb 1, [réglages+0x0D]`, reconnue par ses 8 octets). Les fonctions qui écrivent `réglages+0x31` (0x0C, 0x0F, 0x10 ; « Sniper! », « Sonja's Goal! »…) restent à identifier.

**Dual Strike** (`packages/rom/src/ds.ts`, `nds.ts`) : d'après la décompilation sturmds (`include/game/map_header.h`, `predeployed_unit.h`, `docs/maps.md`, `docs/map-terrain.md`, `docs/text.md`).
- Le lecteur NDS suit l'en-tête : table des noms de fichiers (FNT, `+0x40`) et table d'allocation (FAT, `+0x48`) pour lire les fichiers **par chemin**, table des overlays ARM9 (`+0x50`, 32 octets par overlay : id, adresse RAM, …, `+0x18` numéro de fichier, `+0x1C` bit 24 = compressé en BLZ).
- Les cartes ne sont **pas des fichiers** : en-têtes, cartes et unités sont des données de l'**overlay 0** (US : table `Ov000_gMapHeaders` à 0x022DBD28, 0x10D entrées de 0xA0 octets, indexées par numéro de carte). L'extracteur la retrouve par son contenu (plus longue suite d'en-têtes valides ; la carte 0 a la catégorie 0xFFFF) et suit les pointeurs (adresses RAM de l'overlay).
- En-tête : `+00` script d'événements (overlay 1) · `+04/+08` scripts « Conditions » / « Astuce » · `+0C` fichier `/bmap` d'objets supplémentaires · `+10 u16[2]` cartes liées (`[0]` = seconde carte d'une bataille sur deux fronts) · `+14 u32` id du nom (texte) · `+1A` décor · `+1B` météo (0 clair, 1 neige, 2 pluie, 3 sable) · `+1C` brouillard · `+20` liste de COs proposés · `+24` nombre de joueurs · `+26 u16` catégorie (0 campagne, 1 seconde carte d'une mission sur deux fronts, 2–6 versus, 7 salle de guerre, 8 salle de guerre « DS », 9 survie, 10 salles de création, 0xFFFF carte 0) · `+30 u16[2]` limite de jours (normal/difficile) · `+34 u16[2]` objectif de propriétés (normal/difficile ; lus tous deux par `SetupMapRules`) · `+44/+48` carte normale/difficile (0 = la même) · `+4C/+50` unités normale/difficile · `+54` 2 COs par emplacement (front, partenaire de tag ; ligne 0 inutilisée ; 0x1C = choisi par le joueur ; bit 7 = clone de Black Hole) · `+60` compétences de l'IA · `+88` armée (couleur) par emplacement · `+8D` équipe · `+92` drapeaux par emplacement · `+9C` style des tuiles.
- Carte : LZ77 type 0x10, `u8 largeur, u8 hauteur`, puis `u16` par case. Table code → octet de terrain : fichier **`/bmap/003`** (LZ77, 0x400 octets ; même ligne de propriétés qu'AW2). Means to an End utilise `/bmap/002` (le jeu le choisit par numéro de carte ; l'extracteur reconnaît la carte à ses points faibles du Grand Bolt, au moins 2 cases).
- Codes de terrain DS : 1–20 comme AW2, 21 minicanon (bits de propriétaire = orientation : 0 bas, 1 haut, 2 gauche, 3 droite), 22 tour de communication, 23 Black Crystal, 24 point faible du Grand Bolt, 25 laser (aucune carte), 26 Black Cannon (bits = orientation), 27 corps du Grand Bolt, 28 volcan, 29 Black Obelisk, 30 Deathray (aucune carte), 31 plate-forme de missiles / forteresse (décor sans PV, rendu comme case bloquée).
- Unités : enregistrements de **13 octets** `x, y, type, drapeaux, PV, munitions, carburant, cargaison[2], ordre d'IA, ?, cible x, cible y` ; `x = FE` ouvre l'emplacement `y`, `FF` termine. Drapeau 0x08 = transportée (omise pour l'instant). Types : numérotation commune (26 = Oozium, présent dans 7 missions de campagne, absent du moteur : omis et signalé).
- Noms : banques de textes `gTextBanks` de l'overlay 0 (`{u32 premier id, pointeurs}` triées par id décroissant ; `Text_Get` prend la première banque ≤ id et indexe avec les 24 bits bas). Latin-1.
- Campagne : mission n = carte 0xE0 + n (28 missions, dont 5 sur deux fronts : la seconde carte est l'entrée de catégorie 1 liée par `+10`). Toutes ont une liste d'unités difficile ; 4 ont une carte difficile.

**Scripts de mission DS** (lus par `packages/rom/src/dsscript.ts` et `arm.ts`, rien n'est commité ; sturmds `include/game/map_script.h`, `event_script.h`) :
- L'en-tête `+00` pointe dans l'**overlay 1** vers 7 listes de déclencheurs (`MapScript`, 0x1C octets). Liste 0 : début de tour ; 4 : début de tour, un peu plus tard (état 11) ; 8 : unité sélectionnée ; 12 : après chaque action ; 16 : identifiants de menu (fin de tour…) ; 20 : fin de partie (dialogues seulement) ; 24 : tic du chrono de temps réel.
- Enregistrements de 8 octets `u8 type, u8 param, u16 jour, u32 ptr`. Les conditions vont par trois (première carte, seconde carte d'une bataille sur deux fronts, les deux) : 0 joueur `param` (1–4, 0 : tous) et jour (0xFFFF : tous), 3 type d'unité, 6/9 drapeau levé/baissé, 12 identifiant, 15/18 la fonction `ptr` répond 1/0 ; 21/22 campagne normale/difficile (les groupes « normal » seuls sont les tutoriels et dialogues) ; 23/24/25 lancer le script `ptr` (puis lever le drapeau `param` sauf 0xFF) ; 26 fin.
- Scripts : commandes de 16 octets `u8 op, u32 ptr, s16 a, s16 b, u32 arg`, table des 93 gestionnaires `data_021585c0` (ARM9). 0 appel de `ptr`, 4 fin, 29 saut, 30/63/64/78 sauts conditionnels, **65/66 l'équipe du joueur `a` gagne**, **67/68 l'équipe du joueur `a` perd** (66/68 servent sur la seconde carte), **90/91 chrono de temps réel** (`arg` images à 60/s) posé/retiré, 77/78 et la plupart des autres : dialogues, caméra, musique. Aucune commande ne crée d'unité ni ne change les fonds : **pas de renforts ni de fonds de départ dans les scripts DS** ; les tirs du Grand Bolt n'y sont pas non plus.
- Fonctions de test (ARM, overlay 1), reconnues par leur forme : `MapObjects_HasKind(k)` niée (k : 4 minicanon, 9 Black Crystal, 10 Black Obelisk, 11–13 points faibles du Grand Bolt) → détruire ces structures ; « le joueur p n'a plus d'unité de type t » (premier emplacement d'unité `ldrh [table, #2p]`, 50 emplacements, `cmp #t`) → nouvel objectif `eliminateType` ; propriétaire de cases (`TILE_OWNER(x, y)` : ligne y lue à +0x4168 + 2y de l'état de carte, `add #x`, terrain à +0x1420, propriétaire = 3 bits hauts) → capture. Muck Amok! élimine le joueur 3 par un appel direct (`LinkPlayerDefeatTask_Create(3, 2)`, enveloppe `mov r0, #a; mov r1, #b; bx ip`) après la prise de son QG.
- Météo : enveloppes `ldr ip, =Weather_Change; mov r0, #météo; bx ip` ; `Weather_Change` (ARM9) se reconnaît à ses écritures de l'octet aux +0x3D, +0x3A et +0x3C des réglages. Un groupe « joueur p, jour d » qui l'appelle devient un événement de météo (Frozen Fortress : neige au jour 3, Pincer Strike : pluie au jour 3, Healing Touch : beau temps au jour 4).
- Résultat sur la campagne US : victoire au jour N pour l'ennemi (Verdant Hills 15, Ring of Fire 18, Surrounded! 24, Means to an End 24 : les limites de jours de l'en-tête), structures à détruire (Victory or Death!, Snow Hunters, Omens and Signs, Healing Touch, Crystal Calamity, For the Future!, Means to an End, et les seconds fronts), cases (Muck Amok!, Surrounded! : prendre les 4 tours de communication), perdre toute son infanterie (The New Black) ou sa barge (Black Boats Ahoy!). Non reproduits (signalés) : chronos de temps réel (Reclaim the Skies 30 min, Crystal Calamity 50 min), l'identifiant de menu 50 de Crystal Calamity, et d'autres actions (apparitions d'Oozium de Means to an End tous les 6 jours, arrêt du volcan de Ring of Fire quand le joueur tient 4 villes, beau temps de Dark Ambition après la prise de 2 cases, tâche inconnue de Victory or Death!).

## Structures spéciales (AW2, DS)

Chiffres extraits par `tools/extract` dans `structures` de `aw2.json` / `awds.json` ; comportement codé dans `packages/engine/src/structures.ts`. Les deux jeux ont le même modèle d'objets (AW2 `sub_0803E088`, DS `Map_AddObject` : position, taille, type, PV, compte à rebours `state`, intervalle `startState`, variante, dégâts `unk_07`).

| Structure | Taille | PV | Dégâts (PV internes) | Tir | Lu dans |
|---|---|---|---|---|---|
| Minicanon | 1×1 | 99 | 30 | cône de 4 lignes, 4 orientations | AW2 `sub_0803E260`, DS `Map_AddMinicannonObject` ; cônes `gUnknown_0849F6B8` / `gMapObjectConeLengths`, origines `gUnknown_0849F698` / `gMinicannonShotOrigins` |
| Black Cannon | 3×3 | 99 | 50 | cône de 10 lignes, bas ou haut | `sub_0803E208`, `Map_AddBlackCannonObject` ; origines `gUnknown_0849F688` / `gBlackCannonShotOrigins` |
| Laser (AW2) | 1×1 | 99 | 50 | toute sa ligne et sa colonne, **toutes armées** | `sub_0803E158`, tir `sub_0803E594` |
| Deathray (AW2) | 3×3 | 99 | 80 | les 3 colonnes sous elle jusqu'au bas de la carte, sauf Black Hole ; compte à rebours 7/7 | `sub_0803E2B8`, tir `sub_0803E6C4` (asm) |
| Volcan | 4×4 | — | 50 | cases fixes ; tour du **premier joueur** ; 2/1 | `sub_0803E1B0` / `Map_AddVolcanoObject`, `Map_DrawSpecialTerrain` |
| Usine (AW2) | 3×4 | — | — | fait sortir jusqu'à 3 unités par jour sous elle (table par mission, voir « Scripts de mission AW2 ») | `sub_0803E310`, `sub_080607E8` |
| Black Crystal (DS) | 1×1 | 99 | soin 2 PV, rayon 2 | soigne et ravitaille gratuitement les unités Black Hole | `Map_AddBlackCrystalObject`, `ObjectHealScan_StartNext` |
| Black Obelisk (DS) | 3×3 | 99 | soin 2 PV, rayon 4 | idem, autour de sa case centrale | `Map_AddBlackObeliskObject` |
| Point faible du Grand Bolt (DS) | 1×1 | 99 | — | ses tirs ne viennent pas des scripts de carte (origine à trouver, non reproduits) | `Map_AddGrandBoltWeakPointObject` |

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
- Missions : scripts de DS : chronos de temps réel, apparitions d'Oozium, arrêt du volcan ; scripts d'AW1 (conditions `+34/+38`, armées d'Andy Times Two! / The Final Battle!) non lus ; AW2 Sinking Feeling (« détruire toutes les unités d'un type ») ; fonds de départ (AW2 : non trouvés, 0) ; modes Survie et Combat de DS ; météo de départ d'AW1 ; codes de structure 30/31 d'AW2.
- Ordre exact des étapes de début de tour, transfert des propriétés à la défaite, dégâts de la Black Bomb (5 PV, rayon 3).
