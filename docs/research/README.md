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

## Reste à vérifier

- **COs d'AW1** : codés en dur dans le code machine, pas en table ; non extraits pour l'instant. Les cartes basées sur AW1 utilisent les COs d'AW2/DS en attendant.
- AW1 : étoiles de terrain et coûts en neige repris d'AW2 ; formule de combat et jauge de pouvoir d'AW1 supposées identiques à AW2.
- AW2 : jauge de pouvoir (9000 fonds/étoile, +20 %/utilisation) et bonus +10 % des pouvoirs supposés comme DS ; effets lancés par l'identité du CO (soins d'Andy, Eagle, Jess, Colin) ajoutés à la main.
- Ordre exact des étapes de début de tour, transfert des propriétés à la défaite, dégâts de la Black Bomb (5 PV, rayon 3).
