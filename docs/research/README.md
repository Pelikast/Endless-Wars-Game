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

## Cartes et missions (AW1, AW2)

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

**Dual Strike** : reconnu par l'en-tête (`AWRE` sur NDS) mais pas encore lu. Prochaine étape : localiser les cartes dans le système de fichiers NDS et la décompilation sturmds.

## Reste à vérifier

- **COs d'AW1** : codés en dur dans le code machine, pas en table ; non extraits pour l'instant. Les cartes basées sur AW1 utilisent les COs d'AW2/DS en attendant.
- AW1 : étoiles de terrain et coûts en neige repris d'AW2 ; formule de combat et jauge de pouvoir d'AW1 supposées identiques à AW2.
- AW2 : jauge de pouvoir (9000 fonds/étoile, +20 %/utilisation) et bonus +10 % des pouvoirs supposés comme DS ; effets lancés par l'identité du CO (soins d'Andy, Eagle, Jess, Colin) ajoutés à la main.
- Missions : sens exact des limites de jours (victoire avant / tenir jusqu'à), scripts de renforts et d'objectifs (AW2 `+04`, AW1 `+30`), météo de départ d'AW1, codes de structure 30/31 d'AW2.
- Ordre exact des étapes de début de tour, transfert des propriétés à la défaite, dégâts de la Black Bomb (5 PV, rayon 3).
