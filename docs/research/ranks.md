# Banc des rangs : le rang S est-il atteignable contre Normal ?

> **Décision du propriétaire du 04/11/2026, qui remplace celle du 29/10 ci-dessous** : en Normal, chaque jeu joue
> son IA d'origine, donc **les rangs gardent exactement les conditions du jeu d'origine** (par, formules), comme
> dans le jeu. Aucun par n'est adapté : les « pars proposés » de ce document sont **abandonnés** et
> `rank-adjust.ts` est retiré. Un robot qui n'obtient pas le S montre la limite du robot, pas celle du par. Le
> banc ne sert plus qu'à vérifier la fidélité : un S **démontré impossible** (pas seulement manqué par le robot)
> signalerait un écart de fidélité à corriger (règles, IA, score), jamais un par à changer.

Décision du propriétaire du 29/10 (chantier « IA fidèle et rangs », points C1 et D1 de `docs/PLAN.md`) : le
rang S doit être **atteignable sur toutes les missions en mode Normal** ; les conditions d'origine (jours cibles
J, formules) ne s'adaptent que là où le banc montre le S hors d'atteinte. Chaque mission finit avec l'une de
ces mentions :

- **S prouvé** : le robot l'obtient ; la graine et le robot redonnent la partie (déterministe) ;
- **S au par proposé N** (écrit « S prouvé (par adapté N) » avant la décision de l'orchestrateur de la nuit du 29
  au 30/10) : le robot ne l'obtient qu'avec le par relâché à son meilleur jour mesuré ; ce par est une
  **proposition** de `apps/web/src/game/rank-adjust.ts` (`confirmed` absent), **non appliquée** tant que le
  propriétaire ne l'a pas confirmée (la fiche montrerait alors « … en N jour(s) ou moins (jeu : M) ») ; au par du
  jeu, la mission reste **à prouver à la main** ;
- **à la main** : le robot échoue et aucun par ne donnerait le S (défaite, limite de jours, puissance ou
  technique trop basses), mais rien dans l'IA Normal ni dans le moteur ne l'empêche : il faut une stratégie que
  le robot n'a pas (transporter les capteurs, protéger une unité, prendre les bases ennemies) ; **robot** dans
  la campagne difficile : même chose, le robot est la limite (il perd des missions qu'un joueur gagne, comme
  Jake's Trial).

**Exception d'AW1** (étape 4d) : l'entraînement d'AW1 ne donne jamais S (0x0803978C : A au mieux) ; ses cartes
finissent donc en « **A prouvé** », « A au par proposé N » ou « à la main ».

**États en bref** (meilleur rang du jeu prouvé au par du jeu / au par proposé, non appliqué / à la main ou robot ; AW1 et AW2
remesurés à la session 57 contre l'IA GBA, robot Extreme puis Impossible, DS inchangé) :
DS normale 19 / 0 / 9 ; DS difficile 7 / 1 / 20 ; AW2 normale 17 / 3 / 14 ; AW2 difficile 6 / 2 / 26 ; AW1 campagne
1 / 12 / 21 ; AW1 Advance Campaign 1 / 4 / 29 ; AW1 entraînement (A) 9 / 3 / 2 ; War Room de DS 2 / 2 / 33 (+ 7 non
mesurées) ; War Room d'AW2 4 / 4 / 22 ; War Room d'AW1 1 / 3 / 16.

## Méthode

- **Outil** : `apps/web/scripts/ranks.test.ts` (hors de `npm test`). Exemple :
  `RANKS=1 GAME=awds GROUP=campaign SEEDS=3 PLAYER=hard DAYS=3 OUT=table.md npx vitest run scripts/ranks.test.ts`
  (dans `apps/web`). Variables : `GAME` (awds, aw2, aw1), `GROUP` (campaign, hard, training, warRoom),
  `MISSIONS` (liste d'ids à la place du groupe), `SEEDS`, `PLAYER` (niveau du robot), `DAYS` (plafond en
  multiples du par du jeu), `ALLIES=1` (le robot commande aussi les armées alliées dont le joueur choisit le
  CO ; sans effet en DS depuis l'étape 4b, où le joueur les commande toutes), `LOGS` (dossier où garder chaque
  partie gagnée : préparation et actions, pour la rejouer), `VERBOSE=1` (une ligne par jour : unités,
  propriétés, fonds de chaque armée, actions de l'ordinateur), `OUT` (le tableau, ligne par ligne).
- **Partie** : comme dans le client (`draftFor` + `computerArmies`) : le joueur a le CO de la mission (ou le CO
  par défaut quand il le choisit, `coChoice`) et **toutes les armées que le jeu lui donne** (`RomMission.humans` :
  en campagne de DS, toutes sauf le dernier emplacement, `SetupMapRules` ; en campagne d'AW2, toutes sauf Black
  Hole, `sub_080346FC` ; dans AW1, celles que le script de mise en place met au contrôleur 1 : les alliés de The
  Final Battle!, et l'armée **ennemie** d'Olaf dans Troop Orders, Terrain Intel et Base Capture) ; l'ennemi est à
  l'ordinateur en **Normal** ; les sièges du joueur sont joués par le **robot** (un niveau de l'IA), sauf une armée
  ennemie donnée au joueur, dont le robot passe seulement les tours (étape 4d). Plafond : `DAYS` × par jours et
  20 000 actions.
- **Score** : `missionScore` de `apps/web/src/game/mission-score.ts`, règles exactes de chaque jeu (DS : vitesse
  + puissance + technique, bonus de technique 20 en campagne, toute l'équipe comptée, puissance du joueur dont
  c'est le tour à la fin, `Player_GetCurrentOrFirstInGame` ; AW2 : la même somme, mais seules les unités de
  l'armée notée, la première encore en jeu, `sub_0807A908` ; S ≥ 280 ; AW1 : `5 × vitesse + 2 × puissance + 3 ×
  technique`, S ≥ 950, **pas de S à l'entraînement** (A au mieux, 0x0803978C), Advance Campaign : puissance et
  technique valent 100), avec le par du client (`rankRule` : celui du jeu, un par proposé n'étant appliqué
  qu'une fois confirmé).
- **Robot** : Difficile sur toute la campagne (2 graines, plafond 3 × par), puis Impossible (2 ou 3 graines)
  sur les missions sans S. Depuis l'étape 4b, la recherche des niveaux Difficile et au-dessus **vise les
  objectifs de mission** (`packages/ai/src/evaluate.ts`, `objective-moves.ts`) ; Normal ne change pas.
- **Seconds fronts** (cartes 252 à 256) : plus de rang propre depuis l'étape 4b (DS note une bataille sur deux
  fronts une fois, sur sa carte principale) ; ils restent jouables, hors du banc. Idem depuis l'étape 4d pour les
  cinq seconds fronts de la War Room de DS (183 à 187, « … DS »).

## Session 57 : remesure contre l'IA GBA (AW1, AW2)

> **À ne pas refaire** tant que l'IA ne change pas (`AI_REVISION = 1`, demande du propriétaire du 03/11/2026) :
> tableaux bruts dans `docs/research/ranks-bench/2026-11-03-ai-revision-1/` ; arène des niveaux à la même
> révision dans `docs/research/gba-ai/design.md` § 12.

Les sessions 54 à 57 ont remplacé l'IA Normal de l'ordinateur sur les cartes d'AW1 et d'AW2 par un portage de
l'IA d'origine de la GBA (révision d'IA 1). Les mesures d'AW1 et d'AW2 de ce document (sections plus bas) datent
de l'IA de Dual Strike et sont **périmées** : cette section les remplace. **Dual Strike n'a pas changé** (Normal ni
robot Difficile) : ses chiffres restent valables, sans remesure.

**Conditions** (mesuré le 03/11/2026, session 57) : robot **Extreme** (sur AW1/AW2 le niveau Difficile joue
désormais l'IA GBA, qui attend et ne garde pas son QG ; Extreme a la force de l'ancien robot), 2 graines, plafond
3 × par, 15 minutes par partie (`SEEDS=2 DAYS=3 MINUTES=15 PLAYER=extreme`, adversaire Normal par défaut). Puis
**Impossible, 3 graines** (mêmes plafond et limite de temps) sur toutes les missions sans le meilleur rang au par du
jeu, sauf dans les War Rooms (voir plus bas). Un « par proposé N » est le meilleur jour de victoire du robot,
quand la victoire donne le meilleur rang avec ce par (calcul avec `missionScore`, jamais plus laxiste que la
mesure) ; il est **proposé** dans `apps/web/src/game/rank-adjust.ts` (`confirmed` absent), pas appliqué. Aucune
partie n'a fini en erreur du moteur ni exception de l'IA (les « time » sont la limite de 15 minutes). Les cellules
« lost / cap / time Jn » sont des parties sans victoire (défaite, plafond de jours, limite de temps).

**Résultats** (meilleur rang du jeu prouvé au par du jeu / au par proposé / à la main ou robot ; entre parenthèses
les chiffres de l'IA de DS, avant) :

| Groupe | Au par du jeu | Au par proposé | À la main / robot |
| --- | --- | --- | --- |
| AW2 campagne normale | 17 (8) | 3 (3) | 14 (23) |
| AW2 campagne difficile | 6 (0) | 2 (1) | 26 (33) |
| AW2 War Room (30) | 4 (0) | 4 (1) | 22 (29) |
| AW1 campagne | 1 (1) | 12 (7) | 21 (26) |
| AW1 Advance Campaign | 1 (0) | 4 (1) | 29 (33) |
| AW1 entraînement (A) | 9 (7) | 3 (2) | 2 (5) |
| AW1 War Room (20) | 1 (0) | 3 (0) | 16 (20) |

### AW2, campagne normale (34 missions)

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:138 | Cleanup | 8 | S 300 (J5, 100/100/100) ; S 300 (J5, 100/100/100) |  | **S prouvé** | Extreme graine 1 : S 300 (J5, 100/100/100). |
| aw2:139 | Border Skirmish | 8 | A 263 (J17, 63/100/100) ; S 288 (J11, 88/100/100) |  | **S prouvé** | Extreme graine 2 : S 288 (J11, 88/100/100). |
| aw2:140 | Orange Dawn | 6 | S 300 (J5, 100/100/100) ; S 300 (J5, 100/100/100) |  | **S prouvé** | Extreme graine 1 : S 300 (J5, 100/100/100). |
| aw2:141 | Flak Attack | 8 | cap J25 ; A 275 (J4, 100/100/75) | cap J25 ; A 275 (J4, 100/100/75) ; S 284 (J6, 100/100/84) | **S prouvé** | Impossible graine 3 : S 284 (J6, 100/100/84). |
| aw2:142 | Lash Out | 7 | lost J7 ; lost J7 | S 300 (J7, 100/100/100) ; lost J7 ; S 300 (J6, 100/100/100) | **S prouvé** | Impossible graine 3 : S 300 (J6, 100/100/100). |
| aw2:143 | Andy's Time | 12 | S 300 (J10, 100/100/100) ; S 300 (J8, 100/100/100) |  | **S prouvé** | Extreme graine 2 : S 300 (J8, 100/100/100). |
| aw2:144 | Test of Time | 7 | lost J7 ; lost J7 | lost J7 ; lost J7 ; lost J7 | à la main | Jamais gagnée par le robot. |
| aw2:145 | Liberation | 17 | B 222 (J19, 97/62/63) ; A 274 (J14, 100/100/74) | A 274 (J15, 100/100/74) ; B 230 (J23, 89/88/53) ; S 289 (J19, 97/100/92) | **S prouvé** | Impossible graine 3 : S 289 (J19, 97/100/92). |
| aw2:146 | Toy Box | 20 | S 294 (J19, 100/100/94) ; S 300 (J19, 100/100/100) |  | **S prouvé** | Extreme graine 1 : S 294 (J19, 100/100/94). |
| aw2:147 | Tanks!!! | 8 | cap J25 ; cap J25 | cap J25 ; S 292 (J10, 92/100/100) ; cap J25 | **S prouvé** | Impossible graine 2 : S 292 (J10, 92/100/100). |
| aw2:148 | Reclamation | 17 | S 300 (J17, 100/100/100) ; S 300 (J16, 100/100/100) |  | **S prouvé** | Extreme graine 2 : S 300 (J16, 100/100/100). |
| aw2:149 | T Minus 15 | 15 | S 300 (J14, 100/100/100) ; lost J15 |  | **S prouvé** | Extreme graine 1 : S 300 (J14, 100/100/100). |
| aw2:150 | Two-Week Test | 15 | B 230 (J15, 100/57/73) ; A 268 (J15, 100/100/68) | A 253 (J15, 100/81/72) ; A 251 (J15, 100/88/63) ; A 262 (J15, 100/100/62) | à la main | Meilleur : A 268 (J15, 100/100/68) (technique ou puissance trop basse même au par du jour). |
| aw2:151 | Nature Walk | 15 | lost J16 ; lost J23 | lost J16 ; lost J25 ; lost J25 | à la main | Jamais gagnée par le robot. |
| aw2:152 | Neotanks!? | 14 | lost J15 ; lost J15 | lost J15 ; lost J15 ; lost J15 | à la main | Jamais gagnée par le robot. |
| aw2:153 | Factory Blues | 15 | A 265 (J21, 87/78/100) ; A 264 (J18, 94/88/82) | S 282 (J22, 85/100/97) ; A 274 (J18, 94/85/95) ; B 202 (J42, 40/96/66) | **S prouvé** | Impossible graine 1 : S 282 (J22, 85/100/97). |
| aw2:154 | Silo Scramble | 19 | S 299 (J20, 99/100/100) ; S 295 (J22, 95/100/100) |  | **S prouvé** | Extreme graine 1 : S 299 (J20, 99/100/100). |
| aw2:155 | Show Stopper | 23 | A 275 (J34, 85/100/90) ; A 252 (J38, 79/90/83) | A 276 (J30, 90/100/86) ; B 203 (J34, 85/58/60) ; B 241 (J38, 79/85/77) | **S au par proposé 30** | Impossible graine 1 : A 276 (J30, 90/100/86) ; S 286 au par 30. |
| aw2:156 | Sensei's Return | 18 | S 286 (J26, 86/100/100) ; B 219 (J38, 63/75/81) |  | **S prouvé** | Extreme graine 1 : S 286 (J26, 86/100/100). |
| aw2:157 | Duty & Honor | 14 | lost J10 ; lost J9 | lost J9 ; lost J9 ; lost J9 | à la main | Jamais gagnée par le robot. |
| aw2:158 | A Mirror Darkly | 12 | lost J6 ; lost J5 | lost J5 ; lost J5 ; lost J5 | à la main | Jamais gagnée par le robot. |
| aw2:159 | Foul Play | 12 | lost J10 ; B 235 (J23, 70/89/76) | lost J11 ; A 270 (J18, 84/100/86) ; lost J18 | **S au par proposé 18** | Impossible graine 2 : A 270 (J18, 84/100/86) ; S 286 au par 18. |
| aw2:160 | Sea of Hope | 18 | lost J18 ; lost J18 | lost J18 ; lost J18 ; lost J18 | à la main | Jamais gagnée par le robot. |
| aw2:161 | The Hunt's End | 21 | time J33 ; time J50 | time J30 ; time J34 ; time J37 | à la main | Jamais gagnée par le robot. |
| aw2:162 | Sea Fortress | 8 | S 300 (J8, 100/100/100) ; cap J25 |  | **S prouvé** | Extreme graine 1 : S 300 (J8, 100/100/100). |
| aw2:163 | Drake's Dilemma | 22 | time J25 ; time J28 | time J23 ; time J30 ; time J21 | à la main | Jamais gagnée par le robot. |
| aw2:164 | Sinking Feeling | 15 | lost J17 ; lost J17 | lost J17 ; lost J17 ; lost J17 | à la main | Jamais gagnée par le robot. |
| aw2:165 | To the Rescue | 11 | B 225 (J19, 76/66/83) ; A 259 (J18, 79/100/80) | A 266 (J15, 88/78/100) ; B 242 (J21, 70/89/83) ; A 253 (J24, 61/100/92) | **S au par proposé 18** | Extreme graine 2 : A 259 (J18, 79/100/80) ; S 280 au par 18. |
| aw2:166 | Navy Vs. Air | 28 | cap J85 ; S 293 (J29, 99/94/100) |  | **S prouvé** | Extreme graine 2 : S 293 (J29, 99/94/100). |
| aw2:167 | Rain of Fire | 22 | S 297 (J23, 99/100/98) ; S 300 (J20, 100/100/100) |  | **S prouvé** | Extreme graine 2 : S 300 (J20, 100/100/100). |
| aw2:168 | Danger x 9 | 9 | lost J9 ; lost J9 | lost J9 ; lost J9 ; lost J9 | à la main | Jamais gagnée par le robot. |
| aw2:169 | Great Sea Battle | 25 | time J23 ; time J25 | time J19 ; time J21 ; time J19 | à la main | Jamais gagnée par le robot. |
| aw2:170 | Hot Pursuit | 21 | time J31 ; time J32 | time J27 ; time J23 ; time J20 | à la main | Jamais gagnée par le robot. |
| aw2:171 | Final Front | 25 | time J14 ; time J15 | time J14 ; time J14 ; time J13 | à la main | Jamais gagnée par le robot. |

**Résumé** : S prouvé 17 au par du jeu (Cleanup, Border Skirmish, Orange Dawn, Flak Attack, Lash Out, Andy's Time,
Liberation, Toy Box, Tanks!!!, Reclamation, T Minus 15, Factory Blues, Silo Scramble, Sensei's Return, Sea Fortress,
Navy Vs. Air, Rain of Fire) ; S au par proposé : Show Stopper 23 → 30, Foul Play 12 → 18, To the Rescue 11 → 18 ;
à la main : 14 (13 jamais gagnées : Test of Time, Nature Walk, Neotanks!?, Duty & Honor, A Mirror Darkly, Sea of
Hope, The Hunt's End, Drake's Dilemma, Sinking Feeling, Danger x 9, Great Sea Battle, Hot Pursuit, Final Front ;
Two-Week Test gagnée sans S, A 268, la technique manque).

### AW2, campagne difficile (34 missions)

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:146:hard | Toy Box | 27 | A 255 (J36, 89/84/82) ; S 282 (J29, 98/96/88) |  | **S prouvé** | Extreme graine 2 : S 282 (J29, 98/96/88). |
| aw2:147:hard | Tanks!!! | 7 | A 278 (J10, 86/100/92) ; B 245 (J14, 67/100/78) | cap J22 ; B 219 (J21, 34/100/85) ; A 273 (J11, 81/100/92) | **S au par proposé 10** | Extreme graine 1 : A 278 (J10, 86/100/92) ; S 292 au par 10. |
| aw2:148:hard | Reclamation | 20 | S 283 (J28, 87/100/96) ; A 269 (J30, 84/100/85) |  | **S prouvé** | Extreme graine 1 : S 283 (J28, 87/100/96). |
| aw2:149:hard | T Minus 15 | 12 | lost J15 ; lost J15 | lost J15 ; lost J15 ; lost J15 | robot | Jamais gagnée par le robot. |
| aw2:150:hard | Two-Week Test | 15 | C 193 (J15, 100/46/47) ; B 210 (J15, 100/71/39) | lost J13 ; lost J14 ; B 210 (J15, 100/76/34) | robot | Meilleur : B 210 (J15, 100/71/39) (technique ou puissance trop basse même au par du jour). |
| aw2:151:hard | Nature Walk | 14 | lost J11 ; lost J14 | lost J12 ; lost J14 ; lost J15 | robot | Jamais gagnée par le robot. |
| aw2:152:hard | Neotanks!? | 14 | lost J10 ; lost J15 | lost J15 ; lost J15 ; lost J15 | robot | Jamais gagnée par le robot. |
| aw2:153:hard | Factory Blues | 21 | lost J23 ; lost J32 | lost J34 ; lost J32 ; lost J38 | robot | Jamais gagnée par le robot. |
| aw2:154:hard | Silo Scramble | 18 | S 280 (J29, 80/100/100) ; S 291 (J23, 91/100/100) |  | **S prouvé** | Extreme graine 2 : S 291 (J23, 91/100/100). |
| aw2:155:hard | Show Stopper | 38 | A 251 (J48, 92/92/67) ; A 260 (J50, 90/100/70) | A 256 (J34, 100/75/81) ; B 232 (J47, 93/61/78) ; A 253 (J45, 94/86/73) | robot | Meilleur : A 260 (J50, 90/100/70) (technique ou puissance trop basse même au par du jour). |
| aw2:156:hard | Sensei's Return | 27 | C 100 (J73, 44/34/22) ; B 245 (J34, 92/100/53) | C 176 (J50, 72/63/41) ; B 232 (J34, 92/84/56) ; B 238 (J36, 89/98/51) | robot | Meilleur : B 245 (J34, 92/100/53) (technique ou puissance trop basse même au par du jour). |
| aw2:157:hard | Duty & Honor | 17 | lost J12 ; lost J10 | lost J10 ; lost J10 ; lost J11 | robot | Jamais gagnée par le robot. |
| aw2:158:hard | A Mirror Darkly | 9 | lost J3 ; lost J4 | lost J3 ; lost J5 ; lost J4 | robot | Jamais gagnée par le robot. |
| aw2:159:hard | Foul Play | 13 | lost J6 ; lost J11 | lost J10 ; lost J8 ; lost J11 | robot | Jamais gagnée par le robot. |
| aw2:160:hard | Sea of Hope | 18 | lost J18 ; lost J18 | lost J18 ; lost J18 ; lost J18 | robot | Jamais gagnée par le robot. |
| aw2:161:hard | The Hunt's End | 25 | time J36 ; time J36 | time J27 ; time J23 ; time J29 | robot | Jamais gagnée par le robot. |
| aw2:162:hard | Sea Fortress | 10 | cap J31 ; cap J31 | cap J31 ; cap J31 ; cap J31 | robot | Jamais gagnée par le robot. |
| aw2:163:hard | Drake's Dilemma | 16 | time J22 ; time J22 | time J19 ; time J21 ; time J19 | robot | Jamais gagnée par le robot. |
| aw2:164:hard | Sinking Feeling | 15 | lost J17 ; lost J17 | lost J17 ; lost J17 ; lost J17 | robot | Jamais gagnée par le robot. |
| aw2:165:hard | To the Rescue | 11 | A 251 (J24, 61/100/90) ; time J32 | B 235 (J24, 61/100/74) ; time J20 ; time J29 | **S au par proposé 24** | Extreme graine 1 : A 251 (J24, 61/100/90) ; S 290 au par 24. |
| aw2:166:hard | Navy Vs. Air | 28 | lost J78 ; lost J62 | cap J85 ; B 215 (J45, 80/52/83) ; lost J81 | robot | Meilleur : B 215 (J45, 80/52/83) (technique ou puissance trop basse même au par du jour). |
| aw2:167:hard | Rain of Fire | 21 | B 218 (J35, 78/65/75) ; B 206 (J39, 72/58/76) | B 226 (J34, 80/67/79) ; C 197 (J49, 56/70/71) ; B 227 (J38, 74/70/83) | robot | Meilleur : B 227 (J38, 74/70/83) (technique ou puissance trop basse même au par du jour). |
| aw2:168:hard | Danger x 9 | 9 | lost J9 ; lost J9 | lost J9 ; lost J9 ; lost J9 | robot | Jamais gagnée par le robot. |
| aw2:169:hard | Great Sea Battle | 21 | time J17 ; time J17 | time J16 ; time J16 ; time J17 | robot | Jamais gagnée par le robot. |
| aw2:170:hard | Hot Pursuit | 20 | time J30 ; time J24 | time J29 ; time J28 ; time J29 | robot | Jamais gagnée par le robot. |
| aw2:171:hard | Final Front | 30 | time J11 ; time J11 | time J10 ; time J10 ; time J10 | robot | Jamais gagnée par le robot. |
| aw2:172:hard | Border Skirmish | 9 | lost J10 ; lost J9 | lost J18 ; A 270 (J5, 100/100/70) ; lost J13 | robot | Meilleur : A 270 (J5, 100/100/70) (technique ou puissance trop basse même au par du jour). |
| aw2:173:hard | Orange Dawn | 34 | C 173 (J89, 47/38/88) ; C 173 (J83, 52/42/79) | time J95 ; B 248 (J49, 86/62/100) ; time J92 | robot | Meilleur : B 248 (J49, 86/62/100) (technique ou puissance trop basse même au par du jour). |
| aw2:174:hard | Andy's Time | 17 | S 286 (J20, 95/100/91) ; S 297 (J19, 97/100/100) |  | **S prouvé** | Extreme graine 2 : S 297 (J19, 97/100/100). |
| aw2:175:hard | Mountain Ops | 23 | A 251 (J32, 87/66/98) ; S 296 (J26, 96/100/100) |  | **S prouvé** | Extreme graine 2 : S 296 (J26, 96/100/100). |
| aw2:176:hard | Sea for All | 12 | S 280 (J7, 100/100/80) ; A 269 (J17, 87/100/82) |  | **S prouvé** | Extreme graine 1 : S 280 (J7, 100/100/80). |
| aw2:177:hard | POW Rescue | 22 | cap J67 ; lost J31 | cap J67 ; lost J13 ; cap J67 | robot | Jamais gagnée par le robot. |
| aw2:178:hard | Test of Time | 7 | lost J7 ; lost J7 | lost J7 ; lost J7 ; lost J7 | robot | Jamais gagnée par le robot. |
| aw2:179:hard | Liberation | 15 | lost J16 ; lost J15 | lost J17 ; lost J23 ; B 226 (J16, 98/81/47) | robot | Meilleur : B 226 (J16, 98/81/47) (technique ou puissance trop basse même au par du jour). |

**Résumé** : S prouvé 6 au par du jeu (Toy Box, Reclamation, Silo Scramble, Andy's Time, Mountain Ops, Sea for
All) ; S au par proposé : Tanks!!! 7 → 10, To the Rescue 11 → 24 ; robot : 26 (18 jamais gagnées, 8 gagnées sans S).

### AW2, War Room (30 cartes)

L'Impossible n'a tourné (3 graines) que sur les 16 cartes que Extreme avait gagnées sans S ; les 14 autres ne
sont jamais gagnées par Extreme (2 graines) et n'ont pas reçu de second passage.

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:108 | Spann Island | 10 | A 276 (J15, 84/100/92) ; A 265 (J16, 80/100/85) | A 278 (J15, 84/100/94) ; A 264 (J16, 80/100/84) ; B 241 (J20, 67/100/74) | **S au par proposé 15** | Extreme graine 1 : A 276 (J15, 84/100/92) ; S 292 au par 15. |
| aw2:109 | Moji Island | 14 | A 272 (J19, 89/100/83) ; A 268 (J19, 89/100/79) | A 259 (J21, 84/100/75) ; A 255 (J23, 79/100/76) ; A 274 (J22, 81/100/93) | **S au par proposé 19** | Extreme graine 1 : A 272 (J19, 89/100/83) ; S 283 au par 19. |
| aw2:110 | Duo Falls | 16 | A 276 (J21, 90/100/86) ; A 262 (J25, 82/92/88) | A 271 (J22, 88/100/83) ; A 251 (J24, 84/81/86) ; A 276 (J21, 90/100/86) | **S au par proposé 21** | Extreme graine 1 : A 276 (J21, 90/100/86) ; S 286 au par 21. |
| aw2:111 | Sole Harbor | 18 | B 216 (J37, 65/77/74) ; B 242 (J29, 80/83/79) | B 245 (J33, 73/100/72) ; B 216 (J37, 65/73/78) ; C 181 (J43, 54/60/67) | à la main | Meilleur : B 245 (J33, 73/100/72) (technique ou puissance trop basse même au par du jour). |
| aw2:112 | Pivot Isle | 15 | A 272 (J20, 89/100/83) ; B 214 (J35, 56/75/83) | A 261 (J27, 74/100/87) ; cap J46 ; cap J46 | **S au par proposé 20** | Extreme graine 1 : A 272 (J20, 89/100/83) ; S 283 au par 20. |
| aw2:113 | Land's End | 15 | B 224 (J30, 67/82/75) ; lost J25 | lost J18 ; B 244 (J29, 69/95/80) ; B 228 (J30, 67/82/79) | à la main | Meilleur : B 244 (J29, 69/95/80) (technique ou puissance trop basse même au par du jour). |
| aw2:114 | Kita Straight | 25 | B 202 (J44, 75/58/69) ; B 218 (J41, 79/64/75) | B 239 (J36, 86/69/84) ; A 252 (J36, 86/83/83) ; time J43 | à la main | Meilleur : A 252 (J36, 86/83/83) (technique ou puissance trop basse même au par du jour). |
| aw2:115 | Point Stormy | 15 | C 179 (J39, 47/60/72) ; B 242 (J32, 63/93/86) | B 210 (J34, 58/68/84) ; B 213 (J36, 54/80/79) ; B 215 (J34, 58/75/82) | à la main | Meilleur : B 242 (J32, 63/93/86) (technique ou puissance trop basse même au par du jour). |
| aw2:116 | Ridge Island | 12 | B 217 (J26, 62/96/59) ; C 192 (J30, 50/93/49) | C 182 (J29, 53/80/49) ; B 225 (J26, 62/100/63) ; B 223 (J26, 62/100/61) | à la main | Meilleur : B 225 (J26, 62/100/63) (technique ou puissance trop basse même au par du jour). |
| aw2:117 | Mial's Hope | 25 | time J22 ; time J22 |  | à la main | Jamais gagnée par le robot. |
| aw2:118 | Bounty River | 27 | time J60 ; time J72 |  | à la main | Jamais gagnée par le robot. |
| aw2:119 | Toil Ferry | 20 | cap J61 ; C 169 (J49, 52/54/63) | cap J61 ; C 149 (J52, 47/47/55) ; cap J61 | à la main | Meilleur : C 169 (J49, 52/54/63) (technique ou puissance trop basse même au par du jour). |
| aw2:120 | Twin Isle | 20 | C 189 (J37, 72/70/47) ; lost J35 | B 200 (J35, 75/72/53) ; lost J28 ; lost J22 | à la main | Meilleur : B 200 (J35, 75/72/53) (technique ou puissance trop basse même au par du jour). |
| aw2:121 | Dire Range | 32 | time J30 ; time J26 |  | à la main | Jamais gagnée par le robot. |
| aw2:122 | Egg Islands | 40 | time J46 ; time J44 |  | à la main | Jamais gagnée par le robot. |
| aw2:123 | Terra Maw | 32 | lost J24 ; lost J20 |  | à la main | Jamais gagnée par le robot. |
| aw2:124 | Stamp Islands | 15 | C 163 (J42, 40/58/65) ; cap J46 | C 174 (J41, 43/61/70) ; time J42 ; cap J46 | à la main | Meilleur : C 174 (J41, 43/61/70) (technique ou puissance trop basse même au par du jour). |
| aw2:125 | Rivers Four | 20 | lost J35 ; lost J33 |  | à la main | Jamais gagnée par le robot. |
| aw2:126 | Ring Islands | 26 | time J33 ; time J30 |  | à la main | Jamais gagnée par le robot. |
| aw2:127 | Last Mission | 30 | lost J32 ; lost J32 |  | à la main | Jamais gagnée par le robot. |
| aw2:128 | Pay Dirt | 22 | B 226 (J41, 72/77/77) ; B 233 (J36, 79/79/75) | A 264 (J26, 94/90/80) ; S 280 (J21, 100/100/80) ; S 296 (J25, 96/100/100) | **S prouvé** | Impossible graine 2 : S 280 (J21, 100/100/80). |
| aw2:129 | Long Road | 24 | A 277 (J32, 89/100/88) ; A 251 (J34, 87/93/71) | S 284 (J27, 96/100/88) ; B 243 (J20, 100/57/86) ; cap J73 | **S prouvé** | Impossible graine 1 : S 284 (J27, 96/100/88). |
| aw2:130 | Nest Egg | 30 | S 280 (J27, 100/100/80) ; lost J47 |  | **S prouvé** | Extreme graine 1 : S 280 (J27, 100/100/80). |
| aw2:131 | The Trident | 25 | cap J76 ; cap J76 |  | à la main | Jamais gagnée par le robot. |
| aw2:132 | Banker Hills | 21 | S 292 (J19, 100/100/92) ; A 279 (J23, 97/100/82) |  | **S prouvé** | Extreme graine 1 : S 292 (J19, 100/100/92). |
| aw2:133 | Missile Plains | 15 | C 192 (J35, 56/73/63) ; lost J18 | cap J46 ; lost J18 ; cap J46 | à la main | Meilleur : C 192 (J35, 56/73/63) (technique ou puissance trop basse même au par du jour). |
| aw2:134 | Lost Basin | 40 | B 233 (J43, 98/69/66) ; time J62 | B 212 (J42, 99/47/66) ; C 188 (J53, 90/41/57) ; time J43 | à la main | Meilleur : B 233 (J43, 98/69/66) (technique ou puissance trop basse même au par du jour). |
| aw2:135 | Risky Vale | 23 | lost J8 ; lost J16 |  | à la main | Jamais gagnée par le robot. |
| aw2:136 | The Ring | 35 | time J46 ; time J41 |  | à la main | Jamais gagnée par le robot. |
| aw2:137 | Strong Land | 30 | cap J91 ; cap J91 |  | à la main | Jamais gagnée par le robot. |

**Résumé** : S prouvé 4 au par du jeu (Pay Dirt, Long Road, Nest Egg, Banker Hills) ; S au par proposé : Spann Island
10 → 15, Moji Island 14 → 19, Duo Falls 16 → 21, Pivot Isle 15 → 20 ; à la main : 22.

### AW1, campagne (34 missions)

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129 | It's War! | 8 | cap J25 ; B 661 (J19, 55/100/62) | B 725 (J17, 63/100/70) ; B 705 (J18, 59/100/70) ; lost J10 | à la main | Meilleur : B 725 (J17, 63/100/70) (technique ou puissance trop basse même au par du jour). |
| aw1:130 | Gunfighter! | 10 | A 923 (J14, 87/100/96) ; B 805 (J19, 70/100/85) | A 923 (J14, 87/100/96) ; B 825 (J18, 74/100/85) ; B 840 (J17, 77/100/85) | **S au par proposé 14** | Extreme graine 1 : A 923 (J14, 87/100/96) ; S 988 au par 14. |
| aw1:131 | Air Ace! | 6 | C 649 (J18, 34/100/93) ; cap J19 | cap J19 ; cap J19 ; cap J19 | **S au par proposé 18** | Extreme graine 1 : C 649 (J18, 34/100/93) ; S 979 au par 18. |
| aw1:132 | Max Strikes! | 7 | B 712 (J19, 43/100/99) ; B 700 (J19, 43/100/95) | B 715 (J19, 43/100/100) ; cap J22 ; B 695 (J20, 39/100/100) | **S au par proposé 19** | Extreme graine 1 : B 712 (J19, 43/100/99) ; S 997 au par 19. |
| aw1:133 | Max's Folly? | 6 | lost J4 ; cap J19 | cap J19 ; cap J19 ; lost J4 | à la main | Jamais gagnée par le robot. |
| aw1:134 | Olaf's Navy | 7 | cap J22 ; cap J22 | lost J19 ; cap J22 ; lost J12 | à la main | Jamais gagnée par le robot. |
| aw1:135 | Olaf's Sea Strike! | 9 | cap J28 ; cap J28 | cap J28 ; cap J28 ; cap J28 | à la main | Jamais gagnée par le robot. |
| aw1:136 | Max Strikes! | 5 | A 935 (J7, 87/100/100) ; A 870 (J9, 74/100/100) | A 935 (J7, 87/100/100) ; A 870 (J9, 74/100/100) ; B 800 (J11, 60/100/100) | **S au par proposé 7** | Extreme graine 1 : A 935 (J7, 87/100/100) ; S 999 au par 7. |
| aw1:137 | Sniper! | 7 | cap J22 ; cap J22 | cap J22 ; cap J22 ; cap J22 | à la main | Jamais gagnée par le robot. |
| aw1:138 | Blizzard Battle! | 6 | lost J10 ; lost J12 | lost J8 ; lost J10 ; lost J13 | à la main | Jamais gagnée par le robot. |
| aw1:139 | History Lesson! | 9 | cap J28 ; cap J28 | cap J28 ; cap J28 ; cap J28 | à la main | Jamais gagnée par le robot. |
| aw1:140 | Sami's Debut! | 9 | A 915 (J13, 86/100/95) ; B 785 (J16, 75/100/70) | B 806 (J16, 75/100/77) ; cap J28 ; B 694 (J23, 49/100/83) | **S au par proposé 13** | Extreme graine 1 : A 915 (J13, 86/100/95) ; S 985 au par 13. |
| aw1:141 | Kanbei Arrives! | 5 | C 556 (J15, 34/100/62) ; A 855 (J9, 74/100/95) | B 796 (J10, 67/100/87) ; C 645 (J13, 47/100/70) ; B 761 (J11, 60/100/87) | **S au par proposé 9** | Extreme graine 2 : A 855 (J9, 74/100/95) ; S 985 au par 9. |
| aw1:142 | Mighty Kanbei! | 7 | B 711 (J17, 53/100/82) ; B 762 (J15, 62/100/84) | B 735 (J15, 62/100/75) ; B 750 (J15, 62/100/80) ; B 760 (J14, 67/100/75) | **S au par proposé 15** | Extreme graine 2 : B 762 (J15, 62/100/84) ; S 952 au par 15. |
| aw1:143 | Kanbei's Error? | 10 | lost J7 ; lost J7 | lost J7 ; lost J7 ; lost J7 | à la main | Jamais gagnée par le robot. |
| aw1:144 | Divide & Conquer! | 12 | A 850 (J22, 73/100/95) ; cap J37 | A 921 (J15, 92/100/87) ; cap J37 ; B 751 (J22, 73/100/62) | **S au par proposé 15** | Impossible graine 1 : A 921 (J15, 92/100/87) ; S 961 au par 15. |
| aw1:145 | Sami Marches On! | 10 | B 744 (J17, 77/76/69) ; A 875 (J14, 87/76/96) | B 745 (J17, 77/69/74) ; A 875 (J14, 87/76/96) ; A 937 (J12, 94/88/97) | **S au par proposé 12** | Impossible graine 3 : A 937 (J12, 94/88/97) ; S 967 au par 12. |
| aw1:146 | Sonja's Goal! | 14 | cap J43 ; cap J43 | cap J43 ; cap J43 ; cap J43 | à la main | Jamais gagnée par le robot. |
| aw1:147 | Captain Drake! | 11 | B 798 (J18, 79/74/85) ; A 872 (J18, 79/96/95) | A 924 (J15, 88/95/98) ; A 862 (J19, 76/100/94) ; A 940 (J15, 88/100/100) | **S au par proposé 15** | Impossible graine 1 : A 924 (J15, 88/95/98) ; S 984 au par 15. |
| aw1:148 | Captain Drake! | 7 | cap J22 ; cap J22 | cap J22 ; cap J22 ; cap J22 | à la main | Jamais gagnée par le robot. |
| aw1:149 | Captain Drake! | 12 | A 877 (J15, 92/90/79) ; lost J15 | A 905 (J16, 89/95/90) ; C 452 (J33, 42/52/46) ; B 652 (J26, 62/51/80) | **S au par proposé 16** | Impossible graine 1 : A 905 (J16, 89/95/90) ; S 960 au par 16. |
| aw1:150 | Naval Clash! | 10 | cap J31 ; cap J31 | cap J31 ; cap J31 ; cap J31 | à la main | Jamais gagnée par le robot. |
| aw1:151 | Naval Clash! | 12 | cap J37 ; cap J37 | cap J37 ; lost J17 ; cap J37 | à la main | Jamais gagnée par le robot. |
| aw1:152 | Naval Clash! | 10 | cap J31 ; cap J31 | cap J31 ; cap J31 ; cap J31 | à la main | Jamais gagnée par le robot. |
| aw1:153 | Wings of Victory! | 7 | cap J22 ; C 614 (J18, 48/100/58) | cap J22 ; cap J22 ; C 562 (J21, 34/100/64) | à la main | Meilleur : C 614 (J18, 48/100/58) (technique ou puissance trop basse même au par du jour). |
| aw1:154 | Wings of Victory! | 7 | S 999 (J7, 100/100/100) ; A 876 (J10, 86/100/82) |  | **S prouvé** | Extreme graine 1 : S 999 (J7, 100/100/100). |
| aw1:155 | Wings of Victory! | 8 | cap J25 ; cap J25 | cap J25 ; cap J25 ; cap J25 | à la main | Jamais gagnée par le robot. |
| aw1:156 | Battle Mystery! | 9 | cap J28 ; cap J28 | cap J28 ; cap J28 ; cap J28 | à la main | Jamais gagnée par le robot. |
| aw1:157 | Battle Mystery! | 9 | cap J28 ; cap J28 | cap J28 ; cap J28 ; cap J28 | à la main | Jamais gagnée par le robot. |
| aw1:158 | Battle Mystery! | 8 | cap J25 ; cap J25 | cap J25 ; cap J25 ; cap J25 | à la main | Jamais gagnée par le robot. |
| aw1:159 | Andy Times Two! | 5 | cap J16 ; cap J16 | cap J16 ; C 531 (J15, 34/95/57) ; B 760 (J12, 54/95/100) | **S au par proposé 12** | Impossible graine 3 : B 760 (J12, 54/95/100) ; S 990 au par 12. |
| aw1:160 | Enigma | 16 | C 632 (J37, 57/61/75) ; B 673 (J38, 55/64/90) | C 602 (J41, 48/58/82) ; C 618 (J40, 50/64/80) ; C 518 (J47, 36/64/70) | à la main | Meilleur : B 673 (J38, 55/64/90) (technique ou puissance trop basse même au par du jour). |
| aw1:161 | The Final Battle! | 14 | time J42 ; C 515 (J34, 53/32/62) | time J17 ; time J28 ; time J20 | à la main | Meilleur : C 515 (J34, 53/32/62) (technique ou puissance trop basse même au par du jour). |
| aw1:162 | Rivals! | 20 | lost J22 ; lost J32 | lost J33 ; lost J31 ; lost J43 | à la main | Jamais gagnée par le robot. |

**Résumé** : S prouvé 1 au par du jeu (Wings of Victory! (2e), S 999 au jour 7) ; S au par proposé 12 : Gunfighter! 10 → 14,
Air Ace! 6 → 18, Max Strikes! (1re) 7 → 19, Max Strikes! (2e) 5 → 7, Sami's Debut! 9 → 13, Kanbei Arrives! 5 → 9,
Mighty Kanbei! 7 → 15, Divide & Conquer! 12 → 15, Sami Marches On! 10 → 12, Captain Drake! (1re) 11 → 15, Captain
Drake! (3e) 12 → 16, Andy Times Two! 5 → 12 ; à la main : 21 (17 jamais gagnées, 4 gagnées sans S : It's War! B 725,
Wings of Victory! (1re) C 614, Enigma B 673, The Final Battle! C 515).

### AW1, Advance Campaign (34 missions)

Puissance et technique valent 100 (0x08024944, 0x08024A1C) : le S demande une victoire au jour du par, à un jour près.

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129:hard | It's War! | 5 | lost J13 ; lost J10 | lost J11 ; lost J10 ; lost J10 | robot | Jamais gagnée par le robot. |
| aw1:130:hard | Gunfighter! | 10 | B 735 (J26, 47/100/100) ; B 670 (J30, 34/100/100) | A 850 (J19, 70/100/100) ; B 720 (J27, 44/100/100) ; B 785 (J23, 57/100/100) | **S au par proposé 19** | Impossible graine 1 : A 850 (J19, 70/100/100) ; S 999 au par 19. |
| aw1:131:hard | Air Ace! | 5 | cap J16 ; cap J16 | cap J16 ; cap J16 ; cap J16 | robot | Jamais gagnée par le robot. |
| aw1:132:hard | Max Strikes! | 5 | cap J16 ; cap J16 | cap J16 ; cap J16 ; cap J16 | robot | Jamais gagnée par le robot. |
| aw1:133:hard | Max's Folly? | 6 | lost J4 ; lost J4 | lost J4 ; lost J4 ; lost J4 | robot | Jamais gagnée par le robot. |
| aw1:134:hard | Olaf's Navy | 5 | cap J16 ; cap J16 | cap J16 ; cap J16 ; cap J16 | robot | Jamais gagnée par le robot. |
| aw1:135:hard | Olaf's Sea Strike! | 9 | cap J28 ; cap J28 | cap J28 ; cap J28 ; cap J28 | robot | Jamais gagnée par le robot. |
| aw1:136:hard | Max Strikes! | 4 | cap J13 ; cap J13 | cap J13 ; cap J13 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:137:hard | Sniper! | 4 | cap J13 ; cap J13 | cap J13 ; lost J8 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:138:hard | Blizzard Battle! | 8 | lost J17 ; B 795 (J18, 59/100/100) | B 835 (J16, 67/100/100) ; A 875 (J14, 75/100/100) ; A 855 (J15, 71/100/100) | **S au par proposé 14** | Impossible graine 2 : A 875 (J14, 75/100/100) ; S 999 au par 14. |
| aw1:139:hard | History Lesson! | 4 | cap J13 ; cap J13 | cap J13 ; cap J13 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:140:hard | Sami's Debut! | 14 | lost J11 ; cap J43 | lost J11 ; cap J43 ; cap J43 | robot | Jamais gagnée par le robot. |
| aw1:141:hard | Kanbei Arrives! | 4 | cap J13 ; cap J13 | cap J13 ; cap J13 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:142:hard | Mighty Kanbei! | 6 | B 670 (J18, 34/100/100) ; cap J19 | cap J19 ; cap J19 ; cap J19 | **S au par proposé 18** | Extreme graine 1 : B 670 (J18, 34/100/100) ; S 999 au par 18. |
| aw1:143:hard | Kanbei's Error? | 9 | lost J6 ; lost J6 | lost J6 ; lost J6 ; lost J6 | robot | Jamais gagnée par le robot. |
| aw1:144:hard | Divide & Conquer! | 7 | lost J12 ; cap J22 | cap J22 ; cap J22 ; cap J22 | robot | Jamais gagnée par le robot. |
| aw1:145:hard | Sami Marches On! | 6 | lost J4 ; lost J4 | lost J4 ; lost J4 ; lost J4 | robot | Jamais gagnée par le robot. |
| aw1:146:hard | Sonja's Goal! | 7 | cap J22 ; cap J22 | cap J22 ; cap J22 ; cap J22 | robot | Jamais gagnée par le robot. |
| aw1:147:hard | Captain Drake! | 11 | A 880 (J19, 76/100/100) ; S 970 (J13, 94/100/100) |  | **S prouvé** | Extreme graine 2 : S 970 (J13, 94/100/100). |
| aw1:148:hard | Captain Drake! | 4 | cap J13 ; cap J13 | cap J13 ; cap J13 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:149:hard | Captain Drake! | 9 | lost J7 ; lost J8 | lost J7 ; lost J8 ; lost J10 | robot | Jamais gagnée par le robot. |
| aw1:150:hard | Naval Clash! | 10 | cap J31 ; cap J31 | cap J31 ; cap J31 ; cap J31 | robot | Jamais gagnée par le robot. |
| aw1:151:hard | Naval Clash! | 6 | cap J19 ; cap J19 | cap J19 ; cap J19 ; cap J19 | robot | Jamais gagnée par le robot. |
| aw1:152:hard | Naval Clash! | 10 | cap J31 ; cap J31 | cap J31 ; cap J31 ; cap J31 | robot | Jamais gagnée par le robot. |
| aw1:153:hard | Wings of Victory! | 7 | cap J22 ; cap J22 | cap J22 ; cap J22 ; lost J10 | robot | Jamais gagnée par le robot. |
| aw1:154:hard | Wings of Victory! | 6 | cap J19 ; cap J19 | cap J19 ; cap J19 ; cap J19 | robot | Jamais gagnée par le robot. |
| aw1:155:hard | Wings of Victory! | 5 | lost J10 ; cap J16 | lost J10 ; cap J16 ; cap J16 | robot | Jamais gagnée par le robot. |
| aw1:156:hard | Battle Mystery! | 4 | cap J13 ; cap J13 | cap J13 ; cap J13 ; cap J13 | robot | Jamais gagnée par le robot. |
| aw1:157:hard | Battle Mystery! | 7 | cap J22 ; cap J22 | lost J21 ; cap J22 ; cap J22 | robot | Jamais gagnée par le robot. |
| aw1:158:hard | Battle Mystery! | 8 | cap J25 ; cap J25 | cap J25 ; cap J25 ; cap J25 | robot | Jamais gagnée par le robot. |
| aw1:159:hard | Andy Times Two! | 5 | cap J16 ; cap J16 | cap J16 ; cap J16 ; cap J16 | robot | Jamais gagnée par le robot. |
| aw1:160:hard | Enigma | 21 | cap J64 ; cap J64 | lost J54 ; cap J64 ; B 685 (J61, 37/100/100) | **S au par proposé 61** | Impossible graine 3 : B 685 (J61, 37/100/100) ; S 999 au par 61. |
| aw1:161:hard | The Final Battle! | 10 | cap J31 ; cap J31 | time J24 ; time J25 ; time J25 | robot | Jamais gagnée par le robot. |
| aw1:162:hard | Rivals! | 25 | lost J16 ; lost J16 | lost J16 ; lost J16 ; lost J16 | robot | Jamais gagnée par le robot. |

**Résumé** : S prouvé 1 au par du jeu (Captain Drake! (1re) : S 970 au jour 13, Extreme graine 2) ; S au
par proposé 4 : Gunfighter! 10 → 19, Blizzard Battle! 8 → 14, Mighty Kanbei! 6 → 18, Enigma 21 → 61 (un par à 61
jours n'a plus de sens : à écarter) ; robot : 29 (aucune autre victoire).

### AW1, entraînement (14 cartes, A au mieux)

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:115 | Troop Orders | 3 | B 835 (J6, 67/100/100) ; B 835 (J6, 67/100/100) | B 835 (J6, 67/100/100) ; B 835 (J6, 67/100/100) ; B 835 (J6, 67/100/100) | à la main | L'armée d'Olaf est au joueur : le robot passe ses tours et gagne au jour 6 (B 835 ; A 999 au par 6, mais ce n'est pas un par à proposer). Avancer les deux fantassins au contact donnait A au jour 3 contre l'IA de DS ; à reprouver contre l'IA GBA. |
| aw1:116 | Terrain Intel | 3 | A 945 (J4, 89/100/100) ; A 945 (J4, 89/100/100) |  | **A prouvé** | Extreme graine 1 : A 945 (J4, 89/100/100). |
| aw1:117 | Base Capture | 9 | A 985 (J10, 97/100/100) ; A 967 (J10, 97/100/94) |  | **A prouvé** | Extreme graine 1 : A 985 (J10, 97/100/100). |
| aw1:118 | Unit Repair | 5 | lost J8 ; lost J7 | lost J8 ; lost J7 ; lost J7 | à la main | Jamais gagnée par le robot. |
| aw1:119 | APC ABCs | 6 | C 560 (J17, 39/100/55) ; A 876 (J8, 89/100/77) |  | **A prouvé** | Extreme graine 2 : A 876 (J8, 89/100/77). |
| aw1:120 | Tank Ops | 7 | A 882 (J12, 77/100/99) ; A 882 (J12, 77/100/99) |  | **A prouvé** | Extreme graine 1 : A 882 (J12, 77/100/99). |
| aw1:121 | Copter Tactics | 3 | A 999 (J3, 100/100/100) ; A 976 (J3, 100/100/92) |  | **A prouvé** | Extreme graine 1 : A 999 (J3, 100/100/100). |
| aw1:122 | Air Assault | 7 | lost J13 ; B 722 (J13, 72/100/54) | cap J22 ; B 747 (J12, 77/100/54) ; C 595 (J16, 58/100/35) | **A au par proposé 12** | Impossible graine 2 : B 747 (J12, 77/100/54) ; A 862 au par 12. |
| aw1:123 | Air Defense | 5 | C 645 (J13, 47/100/70) ; B 680 (J12, 54/100/70) | B 701 (J12, 54/100/77) ; B 845 (J7, 87/100/70) ; B 787 (J10, 67/100/84) | **A au par proposé 7** | Impossible graine 2 : B 845 (J7, 87/100/70) ; A 910 au par 7. |
| aw1:124 | Dogfights | 3 | A 999 (J3, 100/100/100) ; A 999 (J3, 100/100/100) |  | **A prouvé** | Extreme graine 1 : A 999 (J3, 100/100/100). |
| aw1:125 | Naval Forces | 7 | A 867 (J12, 77/100/94) ; B 776 (J13, 72/100/72) |  | **A prouvé** | Extreme graine 1 : A 867 (J12, 77/100/94). |
| aw1:126 | Climate Status | 8 | cap J25 ; B 666 (J18, 59/100/57) | cap J25 ; C 562 (J21, 46/100/44) ; C 621 (J20, 50/100/57) | **A au par proposé 18** | Extreme graine 2 : B 666 (J18, 59/100/57) ; A 871 au par 18. |
| aw1:127 | Fog of War | 6 | B 825 (J8, 89/100/60) ; A 851 (J9, 84/100/77) |  | **A prouvé** | Extreme graine 2 : A 851 (J9, 84/100/77). |
| aw1:128 | Special Intel | 3 | A 890 (J5, 78/100/100) ; A 890 (J5, 78/100/100) |  | **A prouvé** | Extreme graine 1 : A 890 (J5, 78/100/100). |

**Résumé** : A prouvé 9 au par du jeu (Terrain Intel, Base Capture, APC ABCs, Tank Ops, Copter Tactics, Dogfights,
Naval Forces, Fog of War, Special Intel) ; A au par proposé 3 : Air Assault 7 → 12, Air Defense 5 → 7, Climate Status
8 → 18 ; à la main : 2 (Unit Repair, jamais gagnée ; Troop Orders, voir sa ligne).

### AW1, War Room (20 cartes)

L'Impossible n'a tourné (3 graines) que sur les 10 cartes que Extreme avait gagnées ; les 10 autres n'ont pas reçu
de second passage (jamais gagnées en 2 graines, 3 × par, 15 minutes).

| Mission | Nom | Par (jeu) | Robot Extreme (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:95 | Spann Island | 10 | B 849 (J16, 80/100/83) ; B 834 (J16, 80/100/78) | A 869 (J15, 84/100/83) ; A 888 (J16, 80/100/96) ; A 920 (J15, 84/100/100) | **S au par proposé 15** | Impossible graine 3 : A 920 (J15, 84/100/100) ; S 999 au par 15. |
| aw1:96 | Moji Island | 14 | A 913 (J18, 91/100/86) ; A 861 (J20, 86/100/77) | S 977 (J16, 96/100/99) ; A 918 (J19, 89/100/91) ; B 705 (J30, 62/100/65) | **S prouvé** | Impossible graine 1 : S 977 (J16, 96/100/99). |
| aw1:97 | Duo Falls | 13 | C 499 (J39, 34/61/69) ; B 740 (J27, 65/89/79) | B 714 (J28, 62/85/78) ; B 757 (J26, 67/100/74) ; B 696 (J27, 65/76/73) | à la main | Meilleur : B 757 (J26, 67/100/74) (technique ou puissance trop basse même au par du jour). |
| aw1:98 | Sole Harbor | 18 | B 826 (J29, 80/96/78) ; A 905 (J24, 89/95/90) | B 705 (J36, 67/74/74) ; B 790 (J30, 78/71/86) ; A 912 (J24, 89/100/89) | **S au par proposé 24** | Extreme graine 2 : A 905 (J24, 89/95/90) ; S 960 au par 24. |
| aw1:99 | Pivot Isle | 15 | cap J46 ; C 612 (J37, 52/71/70) | cap J46 ; cap J46 ; A 885 (J23, 83/100/90) | **S au par proposé 23** | Impossible graine 3 : A 885 (J23, 83/100/90) ; S 970 au par 23. |
| aw1:100 | Land's End | 12 | cap J37 ; cap J37 |  | à la main | Jamais gagnée par le robot. |
| aw1:101 | Kita Straight | 25 | C 615 (J54, 62/58/63) ; time J70 | time J45 ; time J45 ; time J43 | à la main | Meilleur : C 615 (J54, 62/58/63) (technique ou puissance trop basse même au par du jour). |
| aw1:102 | Point Stormy | 15 | C 493 (J45, 34/61/67) ; B 776 (J29, 69/76/93) | C 641 (J35, 56/80/67) ; cap J46 ; C 522 (J43, 38/61/70) | à la main | Meilleur : B 776 (J29, 69/76/93) (technique ou puissance trop basse même au par du jour). |
| aw1:103 | Ridge Island | 9 | cap J28 ; cap J28 |  | à la main | Jamais gagnée par le robot. |
| aw1:104 | Mial's Hope | 14 | cap J43 ; B 677 (J32, 58/75/79) | lost J38 ; B 688 (J30, 62/81/72) ; cap J43 | à la main | Meilleur : B 688 (J30, 62/81/72) (technique ou puissance trop basse même au par du jour). |
| aw1:105 | Bounty River | 22 | cap J67 ; cap J67 |  | à la main | Jamais gagnée par le robot. |
| aw1:106 | Toil Ferry | 17 | cap J52 ; B 661 (J39, 57/83/70) | C 636 (J42, 51/84/71) ; C 626 (J39, 57/67/69) ; B 739 (J32, 71/72/80) | à la main | Meilleur : B 739 (J32, 71/72/80) (technique ou puissance trop basse même au par du jour). |
| aw1:107 | Twin Isle | 20 | lost J18 ; lost J26 |  | à la main | Jamais gagnée par le robot. |
| aw1:108 | Dire Range | 13 | lost J34 ; lost J21 |  | à la main | Jamais gagnée par le robot. |
| aw1:109 | Egg Islands | 22 | time J59 ; time J41 |  | à la main | Jamais gagnée par le robot. |
| aw1:110 | Terra Maw | 19 | lost J6 ; lost J6 |  | à la main | Jamais gagnée par le robot. |
| aw1:111 | Stamp Islands | 13 | cap J40 ; C 500 (J38, 36/55/70) | cap J40 ; cap J40 ; C 519 (J39, 34/56/79) | à la main | Meilleur : C 519 (J39, 34/56/79) (technique ou puissance trop basse même au par du jour). |
| aw1:112 | Rivers Four | 20 | lost J19 ; lost J18 |  | à la main | Jamais gagnée par le robot. |
| aw1:113 | Ring Islands | 26 | lost J32 ; time J32 |  | à la main | Jamais gagnée par le robot. |
| aw1:114 | Last Mission | 30 | lost J34 ; lost J28 |  | à la main | Jamais gagnée par le robot. |

**Résumé** : S prouvé 1 au par du jeu (Moji Island, Impossible graine 1 : S 977 au jour 16) ; S au par proposé 3 :
Spann Island 10 → 15, Sole Harbor 18 → 24, Pivot Isle 15 → 23 ; à la main : 16.

### Commandes pour reproduire

`cd apps/web && RANKS=1 GAME=aw1 GROUP=campaign SEEDS=2 DAYS=3 MINUTES=15 PLAYER=extreme npx vitest run scripts/ranks.test.ts`
(GROUP : campaign, hard, training, warRoom ; GAME : aw1, aw2), puis `PLAYER=impossible SEEDS=3 MISSIONS=aw1:130,…`
pour le second passage (ids de la campagne difficile avec le suffixe `:hard`).

## Dual Strike, campagne normale (28 missions classées)

> **Pars proposés, non appliqués** (décision de l'orchestrateur, nuit du 29 au 30/10, à confirmer par le
> propriétaire) : les « pars adaptés » de ce tableau sont des **propositions** de `apps/web/src/game/rank-adjust.ts`
> (`confirmed` absent) : le jeu note toujours avec le par d'origine. Au par du jeu, les missions « S au par proposé »
> sont donc des missions **à prouver à la main** ; le propriétaire coche `confirmed: true` sur celles qu'il retient.

Mesuré le 30/10/2026 (étape 4b) avec le moteur et l'IA de l'étape 4b (événements « cases tenues », alliés au
joueur, robot qui vise les objectifs). Cellules : rang, total (jour, vitesse/puissance/technique), au par du
jeu ; « lost » = défaite, « cap » = aucun vainqueur au plafond. Remplace le tableau de l'étape 4a (alliés à
l'ordinateur, robot sans objectifs, seconds fronts classés).

**Résumé** (revu à l'étape 4c) : **S prouvé : 19** (au par du jeu, dont 3 seulement par le robot Impossible :
Neverending War, Lash's Test, Spiral Garden) ; **à la main : 9** (Into the Woods, Snow Hunters, Muck Amok!,
Crystal Calamity, Dark Ambition, Pincer Strike, Ring of Fire, For the Future!, Means to an End). Snow Hunters
perd sa preuve à l'étape 4c : son S 295 (par adapté 20) venait de Black Hole qui cassait ses propres jointures
(infidélité corrigée, voir « Étape 4c ») ; le robot n'y fait plus que B 236 (J20). Son par proposé (20) reste une
proposition non appliquée. 4 missions ne sont jamais gagnées par le robot (Muck Amok!, Dark Ambition,
Ring of Fire, Means to an End), les 5 autres le sont mais la puissance ou la technique empêchent 280 même au par
de leur meilleur jour.

| Mission | Nom | Par (jeu) | Meilleur résultat (robot, graine) | Robot Difficile (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224 | Jake's Trial | 7 | S 300 (J3, 100/100/100), Difficile graine 1 | S 300 (J3, 100/100/100) ; S 300 (J3, 100/100/100) |  | **S prouvé** |  |
| awds:225 | The New Black | 8 | S 300 (J4, 100/100/100), Difficile graine 1 | S 300 (J4, 100/100/100) ; S 300 (J4, 100/100/100) |  | **S prouvé** |  |
| awds:226 | Max Attacks | 7 | S 280 (J7, 100/100/80), Difficile graine 2 | A 266 (J8, 96/100/70) ; S 280 (J7, 100/100/80) |  | **S prouvé** | S de justesse (4 pertes). |
| awds:227 | Reclaim the Skies | 8 | S 300 (J3, 100/100/100), Difficile graine 1 | S 300 (J3, 100/100/100) ; S 300 (J3, 100/100/100) |  | **S prouvé** |  |
| awds:228 | Neverending War | 9 | S 281 (J13, 86/100/95), Impossible graine 1 | A 262 (J13, 86/100/76) ; A 270 (J11, 93/100/77) | S 281 (J13, 86/100/95) ; A 279 (J14, 82/100/97) ; A 272 (J13, 86/100/86) | **S prouvé** | Difficile : A (technique 76-77) ; Impossible : S. |
| awds:229 | The Ocean Blue | 8 | S 300 (J8, 100/100/100), Difficile graine 1 | S 300 (J8, 100/100/100) ; S 284 (J12, 84/100/100) |  | **S prouvé** |  |
| awds:230 | Fog Rolls In | 7 | S 291 (J9, 91/100/100), Difficile graine 2 | A 262 (J15, 62/100/100) ; S 291 (J9, 91/100/100) |  | **S prouvé** |  |
| awds:231 | Tag Battle | 16 | S 291 (J17, 98/100/93), Difficile graine 1 | S 291 (J17, 98/100/93) ; S 288 (J17, 98/100/90) |  | **S prouvé** |  |
| awds:232 | Victory or Death! | 18 | S 286 (J13, 100/100/86), Difficile graine 2 | S 286 (J15, 100/100/86) ; S 286 (J13, 100/100/86) |  | **S prouvé** |  |
| awds:233 | Black Boats Ahoy! | 9 | S 286 (J13, 86/100/100), Difficile graine 1 | S 286 (J13, 86/100/100) ; A 270 (J16, 75/100/95) |  | **S prouvé** |  |
| awds:234 | Lightning Strikes | 16 | S 285 (J16, 100/100/85), Difficile graine 2 | A 259 (J27, 78/97/84) ; S 285 (J16, 100/100/85) |  | **S prouvé** |  |
| awds:235 | Frozen Fortress | 18 | S 300 (J12, 100/100/100), Difficile graine 1 | S 300 (J12, 100/100/100) ; S 300 (J12, 100/100/100) |  | **S prouvé** | Allié au robot depuis 4b. |
| awds:236 | Verdant Hills | 14 | S 300 (J11, 100/100/100), Difficile graine 1 | S 300 (J11, 100/100/100) ; S 299 (J11, 100/100/99) |  | **S prouvé** | Allié au robot depuis 4b. |
| awds:237 | Snow Hunters | 12 | A 273 (J20, 78/100/95), Impossible graine 2 | lost J9 ; lost J12 | B 242 (J26, 62/100/80) ; A 273 (J20, 78/100/95) ; B 212 (J28, 56/100/56) | **à la main** (par adapté 20 gardé) | Aucune usine ; 23 unités gardent les 3 minicanons à détruire ; le robot les vise (étape 4b) mais doit d'abord user l'armée : meilleure victoire au jour 20 (A 273 au par 12) ; **par adapté 20** → S 295 (Impossible, graine 2) à l'étape 4b. **Étape 4c** : ce S venait des 8 coups de Black Hole sur ses jointures (Normal frappait les jointures de campagne, ce que DS ne fait pas) ; corrigé, Impossible (graines 1, 2) : B 236 (J20, 100/71/65), B 223 (J18, 100/78/45) au par adapté. |
| awds:238 | Omens and Signs | 15 | S 296 (J17, 96/100/100), Difficile graine 1 | S 296 (J17, 96/100/100) ; S 295 (J15, 100/100/95) |  | **S prouvé** |  |
| awds:239 | Into the Woods | 15 | A 251 (J20, 89/100/62), Impossible graine 1 | lost J17 ; lost J22 | A 251 (J20, 89/100/62) ; B 239 (J18, 94/80/65) ; B 241 (J14, 100/80/61) | **à la main** | Allié Blue Moon commandé par le joueur (DS), donc par le robot : victoires A/B, la **technique** (61-65 : pertes de toute l'équipe) bloque, pas la vitesse ; un par adapté n'y peut rien. |
| awds:240 | Muck Amok! | 12 | — | cap J37 ; cap J37 | cap J37 ; cap J37 ; cap J37 | **à la main** | Prendre le QG de Koal (14,1), occupé par des Missiles, derrière des tuyaux et 17 Oozium ; seuls 2 Mechs capturent, aucune usine. Le robot (même avec les coups vers l'objectif) perd ses Mechs ou ne les amène jamais : il faudrait les transporter (T-Copter) et casser une jointure. Aucune victoire. |
| awds:241 | Healing Touch | 12 | S 288 (J6, 100/88/100), Difficile graine 1 | S 288 (J6, 100/88/100) ; S 284 (J10, 100/100/84) |  | **S prouvé** | Allié au robot depuis 4b. |
| awds:242 | Crystal Calamity | 16 | B 233 (J24, 84/63/86), Impossible graine 3 | C 130 (J45, 40/25/65) ; C 133 (J39, 53/19/61) | B 209 (J27, 78/57/74) ; C 194 (J24, 84/42/68) ; B 233 (J24, 84/63/86) | **à la main** | Détruire le Black Obelisk ; deux armées alliées au robot ; victoires J24-J45 mais **puissance** 19-63 et technique 61-86 : jamais 280, même au par du meilleur jour (J24 → 249). |
| awds:243 | Dark Ambition | 13 | — | lost J13 ; cap J40 | cap J40 ; lost J30 ; cap J40 | **à la main** | Le joueur (4 unités) et ses deux alliés (au robot) contre Black Hole (Kindle, 261 000 G sans usine) : les alliés s'effondrent vers les jours 7-10 ; défaite ou partie sans vainqueur. La neige s'arrête désormais comme dans DS ((8,2) et (8,15) tenues), sans changer le résultat. |
| awds:244 | Pincer Strike | 16 | B 220 (J26, 80/68/72), Impossible graine 2 | lost J24 ; C 180 (J30, 71/43/66) | cap J49 ; B 220 (J26, 80/68/72) ; C 167 (J37, 57/45/65) | **à la main** | Victoires J26-J37, puissance 43-68, technique 65-72 : B au mieux, même au par du meilleur jour (J26 → 240). |
| awds:245 | Ring of Fire | 20 | — | lost J18 ; lost J18 | lost J18 ; lost J18 ; lost J18 | **à la main** | Défaite au jour 18 (limite de l'en-tête) à chaque partie, même avec le volcan qui se tait (4 villes tenues, étape 4b) : il reste 2-3 unités de Black Hole, qui en achète encore une par jour sur ses bases ; il faudrait prendre ses bases. Le par (20) n'est pas en cause. |
| awds:246 | Surrounded! | 15 | S 294 (J7, 100/100/94), Difficile graine 1 | S 294 (J7, 100/100/94) ; A 262 (J14, 100/62/100) |  | **S prouvé** | Allié au robot depuis 4b. |
| awds:247 | For the Future! | 15 | C 149 (J41, 43/37/69), Difficile graine 2 | C 136 (J44, 36/33/67) ; C 149 (J41, 43/37/69) |  | **à la main** | Détruire les structures ; deux armées alliées ; victoires J41-J44 avec 125 pertes (C). Impossible non relancé (1,3 s par coup ; étape 4a : C 197 au mieux). |
| awds:248 | Means to an End | 22 | — | lost J24 ; lost J24 | lost J24 ; lost J24 | **à la main** | Le joueur part sans unité ; détruire les 3 points faibles du Grand Bolt avant le jour 24 : défaite au jour 24 à chaque partie, Difficile comme Impossible (les points faibles sont visés, trop tard). |
| awds:249 | The Long March | 12 | S 298 (J13, 98/100/100), Difficile graine 1 | S 298 (J13, 98/100/100) ; S 286 (J16, 89/100/97) |  | **S prouvé** | Allié au robot depuis 4b. |
| awds:250 | Lash's Test | 10 | S 300 (J8, 100/100/100), Impossible graine 2 | A 272 (J11, 97/100/75) ; A 259 (J14, 87/100/72) | A 274 (J12, 94/100/80) ; S 300 (J8, 100/100/100) ; A 275 (J13, 90/100/85) | **S prouvé** | Impossible : S 300 au jour 8. |
| awds:251 | Spiral Garden | 19 | S 288 (J23, 93/100/95), Impossible graine 1 | cap J58 ; C 176 (J43, 58/64/54) | S 288 (J23, 93/100/95) ; A 254 (J29, 83/100/71) ; B 217 (J36, 71/73/73) | **S prouvé** | Difficile : C ; Impossible : S. |

## Dual Strike, campagne difficile (28 missions classées)

> **Pars proposés, non appliqués** (décision de l'orchestrateur, nuit du 29 au 30/10, à confirmer par le
> propriétaire) : les « pars adaptés » de ce tableau sont des **propositions** de `apps/web/src/game/rank-adjust.ts`
> (`confirmed` absent) : le jeu note toujours avec le par d'origine. Au par du jeu, les missions « S au par proposé »
> sont donc des missions **à prouver à la main** ; le propriétaire coche `confirmed: true` sur celles qu'il retient.

Mesuré le 30/10/2026 (étape 4b), mêmes conditions ; robot Difficile (2 graines) puis Impossible (2 graines) sur
les échecs, sauf les trois cartes les plus lentes (Crystal Calamity, Pincer Strike, For the Future! : 0,3 à 1 s par
coup en Difficile).

**Résumé** (revu à l'étape 4c ; pars proposés non appliqués depuis l'étape 4d) : **S prouvé : 7** au par du jeu (Max Attacks, Reclaim the Skies, Victory or
Death!, Black Boats Ahoy!, Frozen Fortress, Verdant Hills, Healing Touch) et **1 au par proposé** (non appliqué, donc à la main au par du jeu : Fog Rolls In, par
29 au lieu de 10) ; **robot : 20** (A : Tag Battle, Lightning Strikes, Into the Woods ; B : Lash's Test ; C : For
the Future!, Means to an End, Spiral Garden ; aucune victoire : 13, dont Omens and Signs depuis l'étape 4c : son S
venait de Black Hole qui cassait ses jointures). La campagne difficile dépasse nettement le
robot (il perd Jake's Trial, la première mission) : ces 19 missions ne montrent pas un S impossible, seulement la
limite du robot ; aucune n'a de par adapté (il n'y donnerait pas le S : défaites, ou puissance et technique trop
basses).

| Mission | Nom | Par (jeu) | Meilleur résultat (robot, graine) | Robot Difficile (graines 1, 2) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224:hard | Jake's Trial | 15 | — | lost J18 ; lost J20 | lost J19 ; lost J20 | robot | Première mission, sans objectif : le robot perd (J18-J20), Difficile comme Impossible. Un joueur gagne cette carte : c'est la limite du robot. |
| awds:225:hard | The New Black | 11 | — | lost J2 ; lost J2 | lost J2 ; lost J2 | robot | Condition de défaite : perdre son seul fantassin (5,1), à portée de Mechs, Md Tanks et Néotanks dès le jour 1 ; le robot ne l'abrite pas (défaite au jour 2). |
| awds:226:hard | Max Attacks | 10 | S 284 (J13, 90/100/94), Difficile graine 2 | cap J31 ; S 284 (J13, 90/100/94) |  | **S prouvé** |  |
| awds:227:hard | Reclaim the Skies | 11 | S 300 (J2, 100/100/100), Difficile graine 1 | S 300 (J2, 100/100/100) ; S 297 (J3, 100/100/97) |  | **S prouvé** |  |
| awds:228:hard | Neverending War | 16 | — | lost J17 ; lost J19 | lost J19 ; lost J24 | robot | Défaites J17-J24. |
| awds:229:hard | The Ocean Blue | 11 | — | cap J34 ; cap J34 | cap J34 ; cap J34 | robot | Le robot perd sa barge, puis garde 150 000 G sans usine ni moyen d'atteindre l'île ennemie (croiseurs, Néotank) : partie sans vainqueur. |
| awds:230:hard | Fog Rolls In | 10 | B 219 (J29, 37/95/87), Difficile graine 1 | B 219 (J29, 37/95/87) ; C 192 (J30, 34/86/72) | B 219 (J29, 37/100/82) ; B 206 (J29, 37/86/83) | **S au par proposé (29)** | Guerre d'usure dans le brouillard : victoires aux jours 29-30 seulement (vitesse 34-37 au par 10), puissance 86-100, technique 72-87. **Par adapté 29** → S 282 (Difficile graine 1, revérifié ; Impossible graine 1 aussi). |
| awds:231:hard | Tag Battle | 19 | A 261 (J25, 90/100/71), Difficile graine 2 | B 236 (J27, 86/86/64) ; A 261 (J25, 90/100/71) | B 231 (J29, 83/84/64) ; A 255 (J25, 90/100/65) | robot | A au mieux (technique 64-71) ; même au par du meilleur jour (J25) : 271. |
| awds:232:hard | Victory or Death! | 21 | S 286 (J11, 100/100/86), Impossible graine 1 | A 279 (J8, 100/100/79) ; A 263 (J21, 100/100/63) | S 286 (J11, 100/100/86) ; S 280 (J16, 100/100/80) | **S prouvé** | Difficile : A ; Impossible : S. |
| awds:233:hard | Black Boats Ahoy! | 12 | S 300 (J11, 100/100/100), Impossible graine 2 | cap J37 ; cap J37 | S 289 (J16, 89/100/100) ; S 300 (J11, 100/100/100) | **S prouvé** | Difficile : barge immobile (deux cuirassés gardent le détroit) ; Impossible : S 300. |
| awds:234:hard | Lightning Strikes | 19 | A 267 (J23, 93/100/74), Impossible graine 2 | B 243 (J25, 90/93/60) ; lost J26 | lost J21 ; A 267 (J23, 93/100/74) | robot | A au mieux (J23, technique 74) ; au par du meilleur jour : 274. |
| awds:235:hard | Frozen Fortress | 21 | S 297 (J14, 100/100/97), Impossible graine 2 | B 230 (J21, 100/61/69) ; cap J64 | S 291 (J15, 100/100/91) ; S 297 (J14, 100/100/97) | **S prouvé** | Allié au robot : Difficile B ; Impossible S. |
| awds:236:hard | Verdant Hills | 16 | S 289 (J13, 100/100/89), Impossible graine 2 | B 246 (J13, 100/85/61) ; B 237 (J14, 100/66/71) | A 264 (J14, 100/100/64) ; S 289 (J13, 100/100/89) | **S prouvé** | Allié au robot : Difficile B ; Impossible S. |
| awds:237:hard | Snow Hunters | 15 | — | lost J8 ; lost J7 | lost J9 ; lost J6 | robot | Défaites J6-J9 : l'armée (Piperunners, bombardier) écrase le robot avant qu'il atteigne les minicanons. |
| awds:238:hard | Omens and Signs | 18 | S 289 (J17, 100/100/89), Impossible graine 2 | cap J55 ; cap J55 | cap J55 ; S 289 (J17, 100/100/89) | robot | Étape 4b : S avec Impossible graine 2, mais Black Hole y frappait ses jointures 13 fois ; corrigé (étape 4c), Impossible graines 1 et 2 : cap J55. |
| awds:239:hard | Into the Woods | 18 | A 251 (J15, 100/96/55), Impossible graine 2 | lost J9 ; lost J6 | lost J10 ; A 251 (J15, 100/96/55) | robot | A 251 au mieux (technique 55). |
| awds:240:hard | Muck Amok! | 15 | — | cap J46 ; cap J46 | cap J46 ; cap J46 | robot | Comme en normal : aucune victoire. |
| awds:241:hard | Healing Touch | 15 | S 295 (J7, 100/100/95), Difficile graine 2 | S 291 (J7, 100/100/91) ; S 295 (J7, 100/100/95) |  | **S prouvé** |  |
| awds:242:hard | Crystal Calamity | 19 | — | lost J18 ; lost J25 |  | robot | Défaites J18-J25 (Difficile ; Impossible non relancé : 0,5 s par coup en Difficile). |
| awds:243:hard | Dark Ambition | 16 | — | lost J8 ; lost J10 | lost J8 ; lost J9 | robot | Défaites J8-J10. |
| awds:244:hard | Pincer Strike | 19 | — | lost J23 ; lost J28 |  | robot | Défaites J23-J28 (Difficile ; Impossible non relancé). |
| awds:245:hard | Ring of Fire | 23 | — | lost J18 ; lost J18 | lost J18 ; lost J18 | robot | Défaite au jour 18 (limite). |
| awds:246:hard | Surrounded! | 18 | — | lost J10 ; lost J10 | lost J12 ; lost J13 | robot | Défaites J10-J13. |
| awds:247:hard | For the Future! | 18 | C 189 (J29, 80/28/81), Difficile graine 2 | C 169 (J39, 62/31/76) ; C 189 (J29, 80/28/81) |  | robot | C au mieux, 75 pertes (Difficile ; Impossible non relancé : 1 s par coup). |
| awds:248:hard | Means to an End | 24 | C 197 (J18, 100/62/35), Impossible graine 2 | lost J24 ; lost J18 | lost J24 ; C 197 (J18, 100/62/35) | robot | C 197 au mieux (technique 35). |
| awds:249:hard | The Long March | 15 | — | cap J46 ; cap J46 | cap J46 ; cap J46 | robot | Partie sans vainqueur au plafond (J46). |
| awds:250:hard | Lash's Test | 13 | B 247 (J22, 77/100/70), Impossible graine 2 | lost J20 ; lost J9 | lost J11 ; B 247 (J22, 77/100/70) | robot | B 247 au mieux (J22) ; au par du meilleur jour : 270. |
| awds:251:hard | Spiral Garden | 22 | C 142 (J52, 55/40/47), Impossible graine 1 | lost J48 ; lost J20 | C 142 (J52, 55/40/47) ; lost J18 | robot | C au mieux. |

## Étape 4b : décisions et corrections

- **Alliés de la campagne de DS** (sturmds `SetupMapRules`, `Players_ApplyBattleSetup`, `Map_InitBattle`) : en
  campagne, l'ordinateur ne joue que **le dernier emplacement** de la carte (« AI for the slot that equals the
  map's player count, else human ») et aucun script de campagne ne change un contrôleur (commande 31,
  `EventCmd_SetPlayerController`, absente des 33 cartes). Le joueur commande donc **toutes les armées alliées**
  (Into the Woods, Crystal Calamity, Dark Ambition, Pincer Strike, For the Future!, mais aussi Frozen Fortress,
  Verdant Hills, Muck Amok! (Hawke), Healing Touch, Surrounded!, The Long March) : le lecteur de la ROM les met
  dans `RomMission.humans`, le client les donne au joueur (qui peut les rendre à l'ordinateur dans la fenêtre de
  préparation). Le rang compte les pertes de **toute l'équipe** (technique, déjà fait) et la puissance du joueur
  dont c'est le tour à la fin (`Player_GetCurrentOrFirstInGame` : `scoringPlayer`). Effet au banc : Frozen
  Fortress, Verdant Hills difficiles moins bien jouées par Difficile (B, contre S et A à l’étape 4a), S retrouvé par Impossible.
- **Seconds fronts** (252 à 256) : pas de rang propre (`withRank` sauté sur les cartes de catégorie 1) : la
  campagne n'a d'entrée que pour la carte principale (0xE0 + n), `BattleScore_Compute` note la bataille une
  fois. **À confirmer par le propriétaire.**
- **Ring of Fire et Dark Ambition** (scripts « cases tenues », `docs/research/README.md`) : Dark Ambition, la
  neige cesse quand Orange Star tient (8,2) et (8,15) ; Ring of Fire, les 4 villes autour du volcan le font taire
  (dans DS elles font taire celui de **l'autre** front : raccourci pour un front joué seul, **à confirmer par le
  propriétaire**). Ring of Fire reste perdue au jour 18.
- **Robot** : la recherche note les objectifs (structures, cases à prendre, case à atteindre, unité à protéger,
  type d'unité à éliminer) et ajoute pour chacun le coup qui en rapproche le plus ; gains visibles : Snow Hunters
  (A au lieu de défaites, S au par adapté), Victory or Death! et Black Boats Ahoy! difficiles (S
  avec Impossible), Means to an End difficile (une victoire).
- **Pars adaptés** (`rank-adjust.ts`, **à confirmer par le propriétaire**) : `awds:237` Snow Hunters 12 → 20 ;
  `awds:230:hard` Fog Rolls In (difficile) 10 → 29. Chacun = le meilleur jour de victoire du robot, revérifié
  avec la table en place (S 295 et S 282).
- **Arène** : sur les cartes de démo (sans objectif) les niveaux ne changent pas (`npm test` : Normal–Facile
  11/12, Difficile–Normal 7/12, Extrême–Difficile 6/12, Impossible–Extrême 7/12) ; sur trois cartes de campagne à
  objectifs (`awds:232`, `awds:237`, `awds:225`, 2 graines, deux côtés, 20 jours) : Normal–Facile 8/12,
  Difficile–Normal 6/12, Extrême–Difficile 6/12, Impossible–Extrême 7/12 : l'ordre tient (au moins la moitié à
  chaque marche).

### Corrections de l'IA trouvées par le banc (étape 4a)

1. **Menace des Oozium** (`Ai_AddOoziumThreat`, `ai_threat.c`) : non portée ; les unités marchaient à côté des
   Oozium et se faisaient engloutir une à une (Muck Amok! : le joueur et l'allié Normal anéantis au jour 7 sur
   chaque graine). Portée dans `packages/ai/src/ds/threat.ts` (cases voisines d'un Oozium ennemi visible où
   un Oozium peut entrer : `threatSum` 255, pour toutes les cartes de menace, Assaut compris), test
   `test/ds/threat.test.ts`.
2. **Barges chargées** (`AiSeaTransport_ScoreUnloadTiles`, `ai_unload.c`) : quand le premier groupe de rives
   échouait au test de la cargaison, notre portage rayait **toutes** les rives que la barge atteint au lieu
   de celles de ce groupe : une barge dont la côte de départ ne convenait pas ne partait jamais (Black Boats
   Ahoy! : la barge restait chargée vingt jours, la mission ne se gagnait pas). Corrigé dans
   `packages/ai/src/ds/sea-unload.ts`, test `test/ds/sea.test.ts` ; la mission passe en S.

Les deux changent Normal (et les autres niveaux, qui jouent la même IA) : étalon de rejeu régénéré (21 parties
changent, toutes sur des cartes à barges et îles : AW1 Deer Harbor, Star Islands, Channel City, History
Lesson! ; DS Ruby Keys, Rapid Ferry, Patriot Cove) ; empreintes de `test/ai.test.ts` inchangées ; **fonctions
edge à redéployer**.


## Étape 4c : corrections et revérifications

Trois défauts trouvés par le banc d'AW2, chacun avec son test ; les deux derniers touchent aussi Dual Strike.

1. **Alliés d'AW2 au joueur** (`sub_080346FC`) : en campagne, chaque armée qui n'est pas Black Hole est au joueur
   (contrôleur 1), les alliés compris ; le lecteur les met dans `RomMission.humans` (version 14). Le score d'AW2 est
   celui de la première armée encore en jeu (`sub_0807A908`, `scoringPlayer`). Le banc fait jouer les alliés par
   le robot (T Minus 15, Factory Blues, Sea of Hope, The Hunt's End, Drake's Dilemma, To the Rescue, Great Sea
   Battle, Hot Pursuit, Final Front).
2. **Déroute** (DS `Player_HasUnitsLeft`, AW2 `sub_080271CC`) : une armée qui a eu une unité et n'en a plus est en
   déroute, **même si elle garde des structures** ; le moteur la gardait en jeu tant qu'une structure attaquable
   tenait (une armée sans QG ni labo). Effet : Andy's Time et Nature Walk (« or defeat all enemy units »)
   peuvent se gagner en détruisant l'armée ; étalon inchangé.
3. **Jointures** (`func_0209dec0` → `AI_TARGET_FLAGS->attackTiles`) : l'IA de DS ne frappe jamais une jointure sur
   une carte dont l'en-tête a le bit 0 de `unk_42` (toutes les cartes de campagne sauf Dark Ambition, et Watery
   Downs) ; notre portage les frappait partout. Lu dans `MapDef.aiSparesSeams` (version 15) ; posé sur toute la
   campagne d'AW2 (ses jointures sont l'objectif du joueur ; Black Hole y cassait la sienne au jour 2 de The
   Hunt's End difficile, au jour 3 de Factory Blues difficile, au jour 5 de Great Sea Battle : victoires sans
   combat). Les niveaux qui cherchent visent désormais l'objectif « briser les jointures » (`evaluate.ts`,
   `objective-moves.ts`), comme les autres objectifs. Étalon : mêmes coups, seules les empreintes d'état de
   Drake's Dilemma changent (le nouveau champ) ; nouvelle référence.

**Revérifié sur Dual Strike** (cartes de campagne à jointures, avec la correction 3) : Omens and Signs (S 300 J12
×2), Healing Touch (S 281, S 300), Healing Touch difficile (S 295, S 291), Surrounded! (S 293, S 300) gardent leur S
(Difficile, 2 graines) ; **Snow Hunters** (Impossible : B 236, B 223) et **Omens and Signs difficile** (Impossible :
cap J55 ×2) le perdent : leurs S de l'étape 4b venaient de Black Hole qui frappait ses jointures (8 et 13 coups,
vérifié en rejouant la graine avec l'ancien comportement : S 295 et S 289). Muck Amok! et Crystal Calamity
(déjà « à la main ») ne sont pas remesurées.

## AW2, campagne normale (34 missions)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

> **Pars proposés, non appliqués** (décision de l'orchestrateur, nuit du 29 au 30/10, à confirmer par le
> propriétaire) : les « pars adaptés » de ce tableau sont des **propositions** de `apps/web/src/game/rank-adjust.ts`
> (`confirmed` absent) : le jeu note toujours avec le par d'origine. Au par du jeu, les missions « S au par proposé »
> sont donc des missions **à prouver à la main** ; le propriétaire coche `confirmed: true` sur celles qu'il retient.

Mesuré le 30/10/2026 (étape 4c) avec les corrections de l'étape 4c (alliés au joueur, déroute fidèle, jointures
épargnées par l'ordinateur sur les cartes de campagne). Robot Difficile (3 graines, plafond 3 × par), puis
Impossible (3 graines ; 2 sur Liberation et Factory Blues, 1 sur Final Front) sur les échecs, sauf les cartes les
plus lentes (Silo Scramble, Foul Play, Drake's Dilemma, To the Rescue, Hot Pursuit, Final Front : 0,3 à 1,2 s par
coup en Difficile). Le score d'AW2 est celui de la **première armée encore en jeu** (`sub_0807A908`) : la
puissance et la technique ne comptent que ses unités, pas celles des alliés.

**Résumé** (pars proposés non appliqués depuis l'étape 4d) : **S prouvé : 8** au par du jeu (Cleanup, Orange Dawn, Flak Attack (Impossible), Andy's Time,
Test of Time, Toy Box, Reclamation, Danger x 9) et **3 au par proposé** (non appliqué, donc à la main au par du jeu : Tanks!!! 8 → 10, Factory Blues 15 → 24, To
the Rescue 11 → 21) ; **à la main : 23** (26 au par du jeu, avec les 3 au par proposé), dont 4 gagnées sans S (Liberation A 278, Sensei's Return A 259,
Two-Week Test B 249, Foul Play C 170 : technique ou puissance) et 19 jamais gagnées par le robot (missions à
délai : Lash Out, T Minus 15, Neotanks!?, Sea of Hope, Sinking Feeling ; défense : A Mirror Darkly, Duty &
Honor, Show Stopper ; Great Sea Battle, The Hunt's End, Final Front…). Les journaux examinés (`VERBOSE`, traces
coup par coup) ne montrent plus de défaut de Normal après les trois corrections ; les échecs sont ceux du robot :
il ne court pas vers un QG ou un labo à prendre en N jours (Lash Out, Neotanks!?), ne tient pas une case
(A Mirror Darkly : garer une unité sur son QG suffirait), ne coule pas des cuirassés enfermés (Sinking Feeling :
il faut d'abord prendre une base ou un aéroport neutre), garde ses fonds (Reclamation difficile).

| Mission | Nom | Par (jeu) | Meilleur résultat (robot, graine) | Robot Difficile (graines 1, 2, 3) | Robot Impossible | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw2:138 | Cleanup | 8 | S 300 (J4, 100/100/100), Difficile graine 1 | S 300 (J4) ×3 |  | **S prouvé** |  |
| aw2:139 | Border Skirmish | 8 | — | cap J25 ×3 | cap J25 ; cap J25 ; lost J14 | **à la main** | Aucune base : après l'échange, le robot ne poursuit pas le dernier APC de Black Hole (ses unités tirent un ordre défensif) et manque d'infanterie pour le QG. |
| aw2:140 | Orange Dawn | 6 | S 300 (J5), Difficile graine 3 | A 256 (J11) ; S 300 (J6) ; S 300 (J5) |  | **S prouvé** |  |
| aw2:141 | Flak Attack | 8 | S 284 (J8, 100/100/84), Impossible graine 2 | A 257 (J7, 100/100/57) ; A 257 (J7) ; B 216 (J20) | A 275 (J8) ; S 284 (J8) ; B 238 (J17) | **S prouvé** | Difficile : A (technique 57) ; Impossible : S. |
| aw2:142 | Lash Out | 7 | — | lost J7 ×3 | lost J7 ×3 | **à la main** | « Capture Lash's HQ within 7 days » : le robot n'amène pas d'infanterie au QG (8,1) à temps (T-Copter, APC). |
| aw2:143 | Andy's Time | 12 | S 300 (J11), Difficile graine 1 | S 300 (J11) ; S 298 (J13) ; S 300 (J11) |  | **S prouvé** | Déroute fidèle : détruire toutes les unités construites par Black Hole suffit aussi. |
| aw2:144 | Test of Time | 7 | S 298 (J6, 100/100/98), Difficile graine 2 | lost J7 ; S 298 (J6) ; lost J7 |  | **S prouvé** |  |
| aw2:145 | Liberation | 17 | A 278 (J14, 100/100/78), Impossible graine 1 | lost J25-27 ×3 | A 278 (J14) ; lost J33 | **à la main** | Casser la jointure (12,1) pendant que l'usine produit ; la **technique** (78) manque, pas la vitesse. Avant l'étape 4c, Black Hole cassait lui-même sa jointure (A 275). |
| aw2:146 | Toy Box | 20 | S 290 (J21, 99/100/91), Difficile graine 3 | S 286 (J20) ; S 281 (J25) ; S 290 (J21) |  | **S prouvé** |  |
| aw2:147 | Tanks!!! | 8 | S 287 (J10, 100/100/87) au par adapté, Difficile graine 3 | lost J20 ; A 254 (J12) ; A 279 (J10, 92/100/87) | C 196 ; A 254 ; A 271 (J10) | **S au par proposé (10)** | Brouillard, 10 Md Tanks ; meilleure victoire au jour 10 (A 279 au par 8, 1 point du S) ; **par adapté 10** → S 287 (revérifié). |
| aw2:148 | Reclamation | 17 | S 293 (J17), Difficile graine 3 | A 277 (J25) ; S 290 (J20) ; S 293 (J17) |  | **S prouvé** |  |
| aw2:149 | T Minus 15 | 15 | — | lost J15 ×3 | lost J15 ×3 | **à la main** | Prendre 8 villes autour du silo géant en 15 jours ; le robot n'y arrive pas (Andy, allié au joueur, n'a pas d'infanterie). |
| aw2:150 | Two-Week Test | 15 | B 249 (J15, 100/100/49), Impossible graine 2 | B 210 ; B 225 ; B 231 (J15, 100/51/80) | B 242 ; B 249 ; B 209 | **à la main** | Tenir 15 jours (victoire au jour 15) : vitesse 100, la puissance ou la technique manquent. |
| aw2:151 | Nature Walk | 15 | — | lost J22-27 | lost J20-23 | **à la main** | Amener une unité sur son QG à l'autre bout de la carte (brouillard, 3 Black Cannons) ou détruire l'armée (la déroute compte désormais, structures ou non). |
| aw2:152 | Neotanks!? | 14 | — | lost J15 ×3 | lost J15 ×3 | **à la main** | « Capture the enemy lab or defeat all the enemy forces within 15 days » : le labo (14,1) est à 18 lignes des bases ; le robot ne le vise pas. |
| aw2:153 | Factory Blues | 15 | S 286 (J24, 100/100/86) au par adapté, Impossible graine 1 | lost J26-27 ×3 | A 266 (J24, 80/100/86) ; lost J23 | **S au par proposé (24)** | Avant l'étape 4c, Black Hole cassait sa propre jointure au jour 10 (S « gratuit ») ; désormais seule victoire au jour 24 ; **par adapté 24** → S 286 (revérifié). |
| aw2:154 | Silo Scramble | 19 | — | cap J58 ; lost J53 ; cap J58 |  | **à la main** | Guerre d'usure sans fin (0,3 s par coup ; Impossible non lancé). |
| aw2:155 | Show Stopper | 23 | — | lost J8 ; lost J5 ; lost J6 | lost J6-7 | **à la main** | Le joueur part sans unité ; 26 unités de Black Hole (13 en modes 3 et 5 d'AW2 : vers les propriétés ennemies) prennent sa base : déroute au jour 5-8. Le robot éparpille ses achats. |
| aw2:156 | Sensei's Return | 18 | A 259 (J29, 80/100/79), Difficile graine 2 | B 229 (J36) ; A 259 (J29) ; cap J55 | C 185 ; B 216 ; A 250 (J31) | **à la main** | Au par du meilleur jour : 279 (technique 79). |
| aw2:157 | Duty & Honor | 14 | — | lost J9-10 | lost J9-11 | **à la main** | Protéger 10 villes : Black Hole les prend toutes (condition lue dans la ROM : toutes les 10). |
| aw2:158 | A Mirror Darkly | 12 | — | lost J5 ×3 | lost J4-5 | **à la main** | 31 unités (mode 1 d'AW2 = ordre 2, marcher sur le QG) atteignent le QG (12,1) au jour 4-5 ; le robot ne bloque pas les routes. |
| aw2:159 | Foul Play | 12 | C 170 (J32, 45/61/64), Difficile graine 1 | C 170 (J32) ; lost J16 ; lost J14 |  | **à la main** | Avant l'étape 4c : B 227 (J22). Lent (0,4 s par coup). |
| aw2:160 | Sea of Hope | 18 | — | lost J18 ×3 | lost J18 ×3 | **à la main** | Prendre le labo de Black Hole ou le battre en 18 jours. |
| aw2:161 | The Hunt's End | 21 | — | lost J46-55 |  | **à la main** | Avant l'étape 4c, Black Hole cassait sa jointure (B 200 au jour 8). 0,6 s par coup : Impossible non lancé. |
| aw2:162 | Sea Fortress | 8 | — | lost J9-10 | lost J11 ; cap J25 ; lost J12 | **à la main** | Aviation seule contre DCA et Missiles, sans propriété : déroute. |
| aw2:163 | Drake's Dilemma | 22 | — | cap J67 ; lost J52 ; lost J39 |  | **à la main** | 0,5 s par coup. |
| aw2:164 | Sinking Feeling | 15 | — | lost J17 ×3 | lost J17 ×3 | **à la main** | Couler 9 cuirassés entourés de ponts en 17 jours : aucun n'est touché (il faut prendre une base ou l'aéroport neutres). |
| aw2:165 | To the Rescue | 11 | S 287 (J21, 100/96/91) au par adapté, Difficile graine 1 | A 257 (J21, 70/96/91) ; C 186 ; A 257 (J21) |  | **S au par proposé (21)** | 4 lasers sur 28 × 28 ; meilleure victoire au jour 21 ; **par adapté 21** → S 287 (revérifié). |
| aw2:166 | Navy Vs. Air | 28 | — | lost J42-58 |  | **à la main** |  |
| aw2:167 | Rain of Fire | 22 | — | lost J34-52 |  | **à la main** |  |
| aw2:168 | Danger x 9 | 9 | S 300 (J9), Difficile graine 2 | lost J9 ; S 300 (J9) ; lost J9 |  | **S prouvé** |  |
| aw2:169 | Great Sea Battle | 25 | — | cap J76 ×3 |  | **à la main** | Briser les jointures sous le feu de 13 canons et de l'usine ; 0,8 s par coup (1 h pour 3 parties). Avant l'étape 4c, Black Hole cassait sa jointure (B 200 au jour 5). |
| aw2:170 | Hot Pursuit | 21 | — | cap J64 ×3 |  | **à la main** | 1,1 s par coup (83 min pour 3 parties) ; mesuré avant la correction des jointures. |
| aw2:171 | Final Front | 25 | — | lost J30 (1 graine) |  | **à la main** | Détruire la Deathray en 30 jours ; 0,6 s par coup, une seule graine. |

## AW2, campagne difficile (34 missions)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

> **Pars proposés, non appliqués** (décision de l'orchestrateur, nuit du 29 au 30/10, à confirmer par le
> propriétaire) : les « pars adaptés » de ce tableau sont des **propositions** de `apps/web/src/game/rank-adjust.ts`
> (`confirmed` absent) : le jeu note toujours avec le par d'origine. Au par du jeu, les missions « S au par proposé »
> sont donc des missions **à prouver à la main** ; le propriétaire coche `confirmed: true` sur celles qu'il retient.

Mesuré le 30/10/2026 (étape 4c), mêmes conditions ; robot Difficile (3 graines), puis Impossible **une seule
graine** sur les échecs (réduit pour tenir le temps de calcul), sauf les cartes lentes et les 8 missions
remplaçantes (172-179, Difficile seul). La campagne difficile d'AW2 (Advance Campaign) dépasse nettement le
robot : il perd 31 missions sur 34, Impossible compris.

**Résumé** (pars proposés non appliqués depuis l'étape 4d) : **S prouvé : 0** au par du jeu, **1 au par proposé** (Tanks!!!, 7 → 10, non appliqué) ; **robot : 33** (victoires sans S :
Reclamation B 206, Orange Dawn C 166 ; aucune victoire : 31). Aucun par adapté de plus : partout ailleurs le
robot perd ou la puissance et la technique manquent.

| Mission | Nom | Par (jeu) | Robot Difficile (graines 1, 2, 3) | Robot Impossible (graine 1) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:146:hard | Toy Box | 27 | lost J18 ; lost J38 ; lost J20 | lost J28 | robot | Le robot garde 5 000 à 11 000 G sans acheter. |
| aw2:147:hard | Tanks!!! | 7 | S 285 (J10, 100/100/85) ; lost J17 ; S 292 (J10, 100/100/92) au par adapté |  | **S au par proposé (10)** | Au par du jeu : A 271 et A 278 (J10). |
| aw2:148:hard | Reclamation | 20 | B 206 (J39, 69/61/76) ; cap J61 ; cap J61 |  | robot | Guerre d'usure ; les deux camps gardent 8 000 à 13 000 G. |
| aw2:149:hard | T Minus 15 | 12 | lost J15 ×3 | lost J15 | robot |  |
| aw2:150:hard | Two-Week Test | 15 | lost J11-14 | lost J14 | robot |  |
| aw2:151:hard | Nature Walk | 14 | lost J11-23 | lost J13 | robot |  |
| aw2:152:hard | Neotanks!? | 14 | lost J15 ×3 | lost J15 | robot |  |
| aw2:153:hard | Factory Blues | 21 | lost J7-12 | lost J8 | robot | Avant l'étape 4c : B 200 au jour 3 (Black Hole cassait sa jointure). |
| aw2:154:hard | Silo Scramble | 18 | lost J43 ; cap J55 ; lost J53 |  | robot | Lent (0,3 s par coup). |
| aw2:155:hard | Show Stopper | 38 | lost J5-6 | lost J6 | robot |  |
| aw2:156:hard | Sensei's Return | 27 | lost J25-50 | lost J28 | robot |  |
| aw2:157:hard | Duty & Honor | 17 | lost J11 ×3 | lost J10 | robot |  |
| aw2:158:hard | A Mirror Darkly | 9 | lost J4-5 | lost J5 | robot |  |
| aw2:159:hard | Foul Play | 13 | lost J9-13 |  | robot |  |
| aw2:160:hard | Sea of Hope | 18 | lost J18 ×3 | lost J18 | robot |  |
| aw2:161:hard | The Hunt's End | 25 | lost J24-29 | lost J23 | robot | Avant l'étape 4c : B 200 au jour 2 (Black Hole cassait sa jointure). |
| aw2:162:hard | Sea Fortress | 10 | lost J6-7 | lost J9 | robot |  |
| aw2:163:hard | Drake's Dilemma | 16 | lost J30 ; cap J49 ; cap J49 |  | robot |  |
| aw2:164:hard | Sinking Feeling | 15 | lost J17 ×3 | lost J17 | robot |  |
| aw2:165:hard | To the Rescue | 11 | cap J34 ×3 |  | robot | 0,7 s par coup. |
| aw2:166:hard | Navy Vs. Air | 28 | lost J36-55 | lost J48 | robot |  |
| aw2:167:hard | Rain of Fire | 21 | lost J20-23 | lost J19 | robot |  |
| aw2:168:hard | Danger x 9 | 9 | lost J9 ×3 | lost J9 | robot |  |
| aw2:169:hard | Great Sea Battle | 21 | non remesuré |  | robot | Arrêté (≈ 1 h de calcul de plus) ; avant l'étape 4c : B 200-230 au jour 5, Black Hole cassait sa jointure. |
| aw2:170:hard | Hot Pursuit | 20 | cap J61 ; lost J29 ; lost J36 |  | robot | 0,8 s par coup ; mesuré avant la correction des jointures. |
| aw2:171:hard | Final Front | 30 | lost J30 ×3 |  | robot | Mesuré avant la correction des jointures. |
| aw2:172:hard | Border Skirmish | 9 | lost J6-9 | lost J6 | robot |  |
| aw2:173:hard | Orange Dawn | 34 | cap J103 ; C 166 (J97, 39/36/91) ; cap J103 |  | robot | Laser au centre ; 0,4 s par coup. |
| aw2:174:hard | Andy's Time | 17 | lost J47 ; cap J52 ; cap J52 |  | robot |  |
| aw2:175:hard | Mountain Ops | 23 | lost J36-54 |  | robot |  |
| aw2:176:hard | Sea for All | 12 | lost J11-14 |  | robot | Aéroports et ports seulement ; les deux camps n'achètent qu'une unité par jour (étapes d'achat de DS). |
| aw2:177:hard | POW Rescue | 22 | lost J15-17 |  | robot |  |
| aw2:178:hard | Test of Time | 7 | lost J5-7 |  | robot |  |
| aw2:179:hard | Liberation | 15 | lost J13-15 |  | robot |  |


## Étape 4d : corrections (AW1, War Room de DS)

Défauts de fidélité trouvés en examinant les parties perdues ou absurdes d'AW1 (`VERBOSE`, sonde coup par coup)
et le désassemblage d'AW1 (détail des adresses dans `docs/research/README.md`), chacun avec son test :

1. **Pas de S à l'entraînement d'AW1** : le rang (0x0803978C) ne donne 5 (S) que hors du mode de jeu 0, que pose
   l'entrée « Field Training » du menu (0x08038900) ; l'entraînement plafonne donc à **A** (la médaille d'or de
   l'entraînement demande A sur les 14 cartes, celle de la War Room S sur les 20). `rankOf` le reproduit
   (`apps/web/test/score.test.ts`). Le « S 999 » de Troop Orders de l'étape 4a est un A.
2. **Pouvoirs coupés à l'entraînement** : `réglages+7` ouvre la jauge et le menu du pouvoir ; la préparation de
   partie ne l'allume qu'en War Room et en versus ; les scripts de campagne l'allument, ceux de l'entraînement
   jamais. Les 14 cartes d'entraînement se jouent sans pouvoirs (`powerLocked` de chaque armée, lecteur v17).
3. **Enigma : pouvoir de Sturm bloqué** : son script met la jauge de Sturm à −1 (0x0803804C), que le jeu ne
   remplit plus jamais (normal et Advance Campaign) : `MapDef.players[].powerLocked`, le moteur ne charge jamais
   une jauge négative (`packages/engine/test/meter.test.ts`). Effet au banc : nul (Enigma reste perdue).
4. **Brouillard de l'Advance Campaign** : la branche Advance Campaign de six scripts allume le brouillard
   (Kanbei's Error?, Wings of Victory! ×2, Battle Mystery! (2e), Enigma, Rivals!) ; ces missions difficiles
   étaient jouées sans brouillard.
5. **Armée d'Olaf au joueur** dans Troop Orders, Terrain Intel et Base Capture (contrôleur 1, état « joueur »
   au début du tour, 0x08035034) : c'était déjà le cas dans le client (`RomMission.humans`), mais le banc la
   faisait jouer par le robot **pour gagner** contre le joueur (Base Capture « perdue », Troop Orders gagnée au
   jour 3 parce que les fantassins d'Olaf, joués par le robot, venaient au contact). Le banc ne fait plus que
   passer les tours d'une armée ennemie donnée au joueur.
6. **Seconds fronts de la War Room de DS** : « Jelly Island DS », « Whiplash DS », « Silo Nation DS », « Risky Duo
   DS » et « Helix DS » (catégorie 8, par 1) sont les secondes cartes des cinq batailles sur deux fronts de la War
   Room (178-182) : plus de rang propre, comme les seconds fronts de la campagne.

Lecteur : `ROM_READER_VERSION` 15 → 17 (étalon d'extraction : seules les missions d'AW1 et de DS changent à
version égale) ; moteur : `powerLocked` (champ facultatif), étalon de rejeu identique ; IA inchangée.
Vérifié sans écart : la formule d'AW1 (`5 × vitesse + 2 × puissance + 3 × technique`, plafond 999, 0x08024880),
la vitesse (0x080248BC, par de l'Advance Campaign tiré de sa table), la puissance (0x08024944 : unités eues par les
équipes ennemies, record du tour × 1000, Special Intel et Advance Campaign à 100), la technique (0x08024A1C :
bonus 20 en mode campagne, 10 ailleurs, 100 en Advance Campaign), seuls les pertes et unités du joueur noté ;
alliés d'AW1 : seul The Final Battle! donne ses alliés au joueur (Andy Times Two! met Eagle à l'ordinateur,
contrôleur 2), comme le lit le lecteur.

**Pourquoi tant d'échecs** : les missions d'AW1 ont été réglées contre l'IA d'AW1, bien plus passive ; Endless
Wars joue l'IA de DS en Normal (décision A1). Les journaux examinés ne montrent pas d'autre défaut : le robot
laisse prendre son QG (Max's Folly? : un fantassin le prend au jour 4 sous le nez de trois tanks), perd la
course aux 12 propriétés de Blizzard Battle! (Olaf les a au jour 6), garde ses fonds (Enigma : 20 000 à 29 000 G
non dépensés), éparpille ses achats (Rivals!), ne finit pas une armée affaiblie (Air Ace!, Battle Mystery! :
parties sans vainqueur au plafond). Non vérifié : l'arrondi des réparations d'AW1 (le moteur répare comme DS, aux
PV affichés + 2) ; la pluie qui finit la démonstration de Climate Status (sans doute le premier jour) n'est pas
reprise.

## AW1, campagne (34 missions)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

Mesuré le 30/10/2026 (étape 4d), moteur et lecteur de l'étape 4d (Enigma : pouvoir de Sturm bloqué ; Hard
relancé). Robot Difficile (3 graines, plafond 3 × par), puis Impossible (3 graines) sur toutes les missions sans S.
Rang d'AW1 : S ≥ 950 avec `5 × vitesse + 2 × puissance + 3 × technique` ; la vitesse pèse 5 : au par du jeu, il faut
encore technique ≥ 84 (vitesse et puissance à 100), et un jour de retard sur un par de 7 coûte déjà 25 points.

**Résumé** : **S prouvé : 1** (Captain Drake! (2e), S 980 au jour 8) ; **S au par proposé : 7** (propositions non
appliquées, donc à la main au par du jeu : Gunfighter! 10 → 14, Olaf's Navy 7 → 9, Max Strikes! (2e) 5 → 7, History
Lesson! 9 → 12, Naval Clash! (3e) 10 → 20, Battle Mystery! (1re) 9 → 25, Andy Times Two! 5 → 7 ; chaque fois le
meilleur jour d'une victoire dont le S ne manque que par la vitesse, calculé avec `missionScore`) ; **à la main :
26**, dont 8 gagnées sans S, la technique manquant (It's War! C 517, Olaf's Sea Strike! B 707, Sniper! B 807,
Sami's Debut! A 949 — à 1 point, Kanbei Arrives! C 607, Divide & Conquer! A 912, Naval Clash! (2e) B 776, Wings of
Victory! (2e) B 712) et 18 jamais gagnées par le robot.

| Mission | Nom | Par (jeu) | Robot Difficile (graines 1, 2, 3) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129 | It's War! | 8 | lost J10 ; C 517 (J21, 46/100/29) ; lost J10 | cap J25 ; lost J14 ; lost J22 | à la main | Première mission ; 15 unités de chaque côté, aucune base : le robot perd ses blindés un à un. |
| aw1:130 | Gunfighter! | 10 | B 769 (J19) ; B 754 (J19) ; B 798 (J18) | A 935 (J14, 87/100/100) ; A 863 (J14) ; A 896 (J14) | **S au par proposé 14** | Sans perte au jour 14 : S 999 au par 14. |
| aw1:131 | Air Ace! | 6 | cap J19 ×3 | cap J19 ×3 | à la main | Le robot prend l'avantage (16 propriétés contre 5) mais ne finit pas Eagle avant le plafond. |
| aw1:132 | Max Strikes! | 7 | cap J22 ×3 | cap J22 ×3 | à la main | Parties sans vainqueur. |
| aw1:133 | Max's Folly? | 6 | lost J11 ; lost J4 ; lost J4 | lost J7 ; lost J4 ; lost J4 | à la main | Le QG du joueur (8,6) est au milieu des villes ennemies : un fantassin le prend au jour 4 ; le robot ne l'en empêche pas. |
| aw1:134 | Olaf's Navy | 7 | B 839 (J10) ; B 791 (J13) ; B 814 (J8, 96/71/64) | A 922 (J9, 91/100/89) ; A 890 (J11) ; B 687 (J14) | **S au par proposé 9** | Brouillard ; S 967 au par 9. |
| aw1:135 | Olaf's Sea Strike! | 9 | cap J28 ×3 | cap ; cap ; B 707 (J19, 63/100/64) | à la main | Technique 64 : 892 au par du jour 19. |
| aw1:136 | Max Strikes! | 5 | C 580 (J14) ; C 610 (J15) ; cap J16 | B 817 (J10) ; B 800 (J11) ; A 935 (J7, 87/100/100) | **S au par proposé 7** | Sans perte au jour 7 : S 999 au par 7. |
| aw1:137 | Sniper! | 7 | cap ; C 536 (J20) ; B 736 (J14) | B 652 (J16) ; lost J15 ; B 807 (J12, 77/100/74) | à la main | Technique 74 : 922 au par du jour 12. |
| aw1:138 | Blizzard Battle! | 6 | lost J6 ×3 | lost J6 ×3 | à la main | Objectif de 12 propriétés (lu dans la ROM, pour les deux camps : 0x08028A14) : Olaf les a au jour 6 (APC, achats) ; il faudrait lui reprendre ou bloquer ses villes. |
| aw1:139 | History Lesson! | 9 | B 742 (J22) ; A 855 (J17) ; cap J28 | A 910 (J14) ; A 945 (J12, 89/100/100) ; cap J28 | **S au par proposé 12** | Sans perte au jour 12 : S 999 au par 12. |
| aw1:140 | Sami's Debut! | 9 | B 824 (J16) ; lost J7 ; lost J9 | A 857 (J15) ; lost J17 ; A 949 (J7, 100/100/83) | à la main | **À 1 point du S** au jour 7 (technique 83) : le par n'y est pour rien. |
| aw1:141 | Kanbei Arrives! | 5 | C 597 (J13) ; cap ; cap | C 607 (J15, 34/100/79) ; cap ; cap | à la main | Technique 54-79. |
| aw1:142 | Mighty Kanbei! | 7 | lost J8 ; lost J5 ; lost J8 | lost J15 ; lost J8 ; lost J9 | à la main |  |
| aw1:143 | Kanbei's Error? | 10 | lost J7 ; lost J10 ; lost J10 | lost J9 ; lost J15 ; lost J10 | à la main | Objectif de 15 propriétés : Kanbei y arrive le premier. |
| aw1:144 | Divide & Conquer! | 12 | A 897 (J15) ; A 912 (J14, 95/100/79) ; cap J37 | B 830 (J18) ; B 722 (J17) ; cap J37 | à la main | Technique 79 : 937 au par du jour 14. |
| aw1:145 | Sami Marches On! | 10 | lost J9 ; lost J10 ; lost J11 | lost J8 ; lost J9 ; lost J11 | à la main | Objectif de 16 propriétés, brouillard. |
| aw1:146 | Sonja's Goal! | 14 | lost J16 ; lost J27 ; lost J30 | lost J41 ; lost J28 ; cap J43 | à la main |  |
| aw1:147 | Captain Drake! | 11 | lost J12 ; lost J22 ; lost J8 | lost J10 ; cap J34 ; lost J8 | à la main | Objectif de 12 propriétés. |
| aw1:148 | Captain Drake! | 7 | S 980 (J8, 96/100/100) ; B 770 (J13) ; B 746 (J13) |  | **S prouvé** |  |
| aw1:149 | Captain Drake! | 12 | lost J13 ; lost J7 ; lost J12 | lost J14 ; lost J7 ; lost J11 | à la main | Objectif de 15 propriétés, brouillard. |
| aw1:150 | Naval Clash! | 10 | lost J9 ; lost J8 ; lost J6 | lost J9 ; lost J8 ; cap J31 | à la main |  |
| aw1:151 | Naval Clash! | 12 | B 776 (J21, 75/100/67) ; lost J27 ; cap J37 | B 700 (J25) ; lost J17 ; B 711 (J26) | à la main | Technique 60-67. |
| aw1:152 | Naval Clash! | 10 | B 796 (J20, 67/100/87) ; cap J31 ; C 479 (J26) | cap J31 ; B 822 (J16, 80/100/74) ; cap J31 | **S au par proposé 20** | S 961 au par 20 (la victoire du jour 16 manque de technique). |
| aw1:153 | Wings of Victory! | 7 | lost J12 ; lost J7 ; lost J10 | lost J11 ; lost J8 ; lost J12 | à la main |  |
| aw1:154 | Wings of Victory! | 7 | lost J6 ; lost J9 ; lost J12 | lost J18 ; B 712 (J14, 67/100/59) ; lost J16 | à la main | Technique 59. |
| aw1:155 | Wings of Victory! | 8 | lost J11 ; lost J9 ; lost J6 | lost J8 ; lost J8 ; lost J9 | à la main |  |
| aw1:156 | Battle Mystery! | 9 | B 685 (J25, 41/90/100) ; cap J28 ; cap J28 | cap J28 ×3 | **S au par proposé 25** | Seule victoire au jour 25 (S 980 au par 25) : proposition faible (près de 3 × par). |
| aw1:157 | Battle Mystery! | 9 | lost J16 ; lost J22 ; cap J28 | cap J28 ×3 | à la main |  |
| aw1:158 | Battle Mystery! | 8 | cap J25 ×3 | cap J25 ×3 | à la main |  |
| aw1:159 | Andy Times Two! | 5 | cap J16 ; A 904 (J7, 87/95/93) ; cap J16 | cap J16 ; A 904 (J7) ; cap J16 | **S au par proposé 7** | Eagle allié, à l'ordinateur (script : contrôleur 2) ; S 969 au par 7. |
| aw1:160 | Enigma | 16 | lost J10 ; lost J14 ; lost J12 | lost J10 ; lost J18 ; lost J21 | à la main | Pouvoir de Sturm bloqué (étape 4d) ; le robot garde 20 000 à 29 000 G sans acheter et s'effondre. |
| aw1:161 | The Final Battle! | 14 | lost J14 ; lost J14 ; lost J20 | lost J24 ; lost J19 ; lost J26 | à la main | Trois armées au robot (alliés au joueur, unités selon le CO) contre Sturm et son météore ; 0,3 s par coup en Difficile, 0,9 s en Impossible. |
| aw1:162 | Rivals! | 20 | lost J15 ; lost J14 ; lost J22 | lost J19 ; lost J15 ; lost J18 | à la main | Partie à bases : Eagle double ses propriétés (32 contre 9) ; le robot éparpille ses achats. |

## AW1, Advance Campaign (34 missions)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

Mesuré le 30/10/2026 (étape 4d), mêmes conditions (brouillard de la branche Advance Campaign lu) ; robot
Difficile (3 graines), puis Impossible (**une graine**, sauf The Final Battle!, trop lente). En Advance Campaign,
puissance et technique valent 100 (0x08024944, 0x08024A1C) : total = 500 + 5 × vitesse, le S demande une
victoire au par, à un jour près.

**Résumé** : **S prouvé : 0** ; **S au par proposé : 1** (Max Strikes! (2e) 4 → 10, non appliqué) ; **robot : 33**
(aucune victoire). L'Advance Campaign écrase le robot (défaites dès les jours 4 à 6 : cinq bombardiers d'Eagle
dans Sami's Debut!, QG pris dans Max's Folly?), Impossible compris : c'est sa limite, pas un S impossible.

| Mission | Nom | Par (jeu) | Robot Difficile (graines 1, 2, 3) | Robot Impossible (graine 1) | État |
| --- | --- | --- | --- | --- | --- |
| aw1:129:hard | It's War! | 5 | lost J5 ; lost J6 ; lost J5 | lost J6 | robot |
| aw1:130:hard | Gunfighter! | 10 | lost J6 ×3 | lost J12 | robot |
| aw1:131:hard | Air Ace! | 5 | cap J16 ; cap J16 ; lost J10 | cap J16 | robot |
| aw1:132:hard | Max Strikes! | 5 | lost J13 ; cap J16 ; lost J14 | cap J16 | robot |
| aw1:133:hard | Max's Folly? | 6 | lost J4 ×3 | lost J4 | robot |
| aw1:134:hard | Olaf's Navy | 5 | lost J10 ; lost J6 ; lost J7 | lost J10 | robot |
| aw1:135:hard | Olaf's Sea Strike! | 9 | cap J28 ×3 | cap J28 | robot |
| aw1:136:hard | Max Strikes! | 4 | B 750 (J10, 50/100/100) ; cap J13 ; B 750 (J10, 50/100/100) | cap J13 | **S au par proposé 10** |
| aw1:137:hard | Sniper! | 4 | lost J10 ; lost J7 ; lost J9 | lost J7 | robot |
| aw1:138:hard | Blizzard Battle! | 8 | lost J4 ; lost J3 ; lost J5 | lost J4 | robot |
| aw1:139:hard | History Lesson! | 4 | lost J9 ; lost J9 ; lost J8 | lost J10 | robot |
| aw1:140:hard | Sami's Debut! | 14 | lost J4 ; lost J5 ; lost J5 | lost J5 | robot |
| aw1:141:hard | Kanbei Arrives! | 4 | lost J5 ; lost J5 ; lost J7 | lost J6 | robot |
| aw1:142:hard | Mighty Kanbei! | 6 | lost J6 ; lost J7 ; lost J6 | lost J8 | robot |
| aw1:143:hard | Kanbei's Error? | 9 | lost J6 ; lost J6 ; lost J7 | lost J6 | robot |
| aw1:144:hard | Divide & Conquer! | 7 | lost J6 ; lost J8 ; lost J13 | lost J6 | robot |
| aw1:145:hard | Sami Marches On! | 6 | lost J4 ×3 | lost J4 | robot |
| aw1:146:hard | Sonja's Goal! | 7 | lost J6 ; lost J7 ; lost J8 | lost J13 | robot |
| aw1:147:hard | Captain Drake! | 11 | lost J11 ; lost J15 ; lost J12 | lost J16 | robot |
| aw1:148:hard | Captain Drake! | 4 | cap J13 ×3 | cap J13 | robot |
| aw1:149:hard | Captain Drake! | 9 | lost J8 ; lost J9 ; lost J6 | lost J8 | robot |
| aw1:150:hard | Naval Clash! | 10 | lost J6 ; lost J6 ; lost J8 | lost J6 | robot |
| aw1:151:hard | Naval Clash! | 6 | cap J19 ; cap J19 ; lost J18 | cap J19 | robot |
| aw1:152:hard | Naval Clash! | 10 | lost J20 ; cap J31 ; cap J31 | lost J12 | robot |
| aw1:153:hard | Wings of Victory! | 7 | lost J7 ; lost J7 ; lost J9 | lost J7 | robot |
| aw1:154:hard | Wings of Victory! | 6 | lost J12 ; lost J9 ; lost J8 | lost J7 | robot |
| aw1:155:hard | Wings of Victory! | 5 | lost J8 ; lost J5 ; lost J5 | lost J5 | robot |
| aw1:156:hard | Battle Mystery! | 4 | cap J13 ×3 | cap J13 | robot |
| aw1:157:hard | Battle Mystery! | 7 | lost J17 ; lost J21 ; cap J22 | lost J19 | robot |
| aw1:158:hard | Battle Mystery! | 8 | cap J25 ; lost J12 ; cap J25 | lost J10 | robot |
| aw1:159:hard | Andy Times Two! | 5 | lost J8 ; lost J6 ; cap J16 | lost J9 | robot |
| aw1:160:hard | Enigma | 21 | lost J12 ; lost J13 ; lost J12 | lost J11 | robot |
| aw1:161:hard | The Final Battle! | 10 | lost J13 ; lost J12 ; lost J10 | non mesuré (lent) | robot |
| aw1:162:hard | Rivals! | 25 | lost J9 ; lost J5 ; lost J5 | lost J6 | robot |

## AW1, entraînement (14 cartes)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

Mesuré le 30/10/2026 (étape 4d) avec les corrections 1, 2 et 5 (pas de S, pas de pouvoirs, armée d'Olaf au joueur
dans les trois premières cartes) ; robot Difficile puis Impossible, 3 graines chacun, plafond 3 × par. **Le meilleur
rang du jeu est A** (≥ 850) : c'est lui qu'on cherche ici ; la technique y prend le bonus 10.

**Résumé** : **A prouvé : 7** (Troop Orders, Terrain Intel, Base Capture, Copter Tactics, Dogfights, Naval Forces, Fog
of War) ; **A au par proposé : 2** (non appliqué : APC ABCs 6 → 10, Special Intel 3 → 7) ; **à la main : 5**, jamais
gagnées par le robot (Unit Repair, Tank Ops, Air Assault, Air Defense, Climate Status : des armées égales, réglées
pour l'IA d'AW1, contre l'IA de DS).

| Mission | Nom | Par (jeu) | Robot Difficile (graines 1, 2, 3) | Robot Impossible (graines 1, 2, 3) | État | Analyse |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:115 | Troop Orders | 3 | B 835 (J6, 67/100/100) ×3 | B 835 (J6) ×3 | **A prouvé** | L'armée d'Olaf est au joueur (contrôleur 1) : en passant ses tours, victoire au jour 6 (B) ; en avançant ses deux fantassins au contact (ce que faisait le robot qui la jouait à l'étape 4a), victoire sans perte au jour 3 : 999, **A** (le S n'existe pas à l'entraînement). La ligne de `packages/ai/test/ds/troop-orders.test.ts` (Olaf à l'IA) gagne au jour 5 : A. |
| aw1:116 | Terrain Intel | 3 | A 945 (J4, 89/100/100) ×3 | A 945 (J4) ×3 | **A prouvé** | Armée d'Olaf au joueur, tours passés. |
| aw1:117 | Base Capture | 9 | A 985 (J10) ; A 947 (J11) ; A 999 (J9) | A 985 (J10) ; A 999 (J9) ; B 800 (J8, 100/0/100) | **A prouvé** | Armée d'Olaf au joueur (à l'étape 4a, le robot la jouait pour gagner : « défaites »). |
| aw1:118 | Unit Repair | 5 | lost J6 ; lost J5 ; lost J7 | lost J8 ; lost J6 ; lost J6 | à la main | Deux tanks blessés à réparer sur les villes ; les tanks pleins de l'ordinateur les achèvent. |
| aw1:119 | APC ABCs | 6 | B 763 (J11) ; lost J14 ; lost J12 | B 821 (J10, 78/100/77) ; lost J11 ; C 469 (J18) | **A au par proposé 10** | A 931 au par 10. |
| aw1:120 | Tank Ops | 7 | lost J8 ; lost J9 ; lost J9 | lost J11 ×3 | à la main |  |
| aw1:121 | Copter Tactics | 3 | A 999 (J3) ; A 861 (J3) ; A 999 (J3) | A 999 (J3) ; A 915 (J3) ; A 999 (J3) | **A prouvé** |  |
| aw1:122 | Air Assault | 7 | lost J12 ; lost J6 ; lost J7 | lost J7 ; lost J6 ; lost J6 | à la main |  |
| aw1:123 | Air Defense | 5 | lost J7 ; lost J9 ; lost J10 | lost J10 ; cap J16 ; cap J16 | à la main |  |
| aw1:124 | Dogfights | 3 | A 999 (J3) ; A 890 (J5) ; A 945 (J4) | A 945 (J4) ; A 930 (J4) ; A 945 (J4) | **A prouvé** |  |
| aw1:125 | Naval Forces | 7 | A 886 (J9) ; cap J22 ; B 754 (J16) | cap J22 ; B 832 (J14) ; A 912 (J10) | **A prouvé** |  |
| aw1:126 | Climate Status | 8 | lost J6 ; lost J7 ; lost J7 | lost J9 ; cap J25 ; lost J8 | à la main | La démonstration du script (pouvoir d'Olaf, beau temps, pluie) n'est pas rejouée ; pouvoirs coupés ensuite, comme dans le jeu. |
| aw1:127 | Fog of War | 6 | A 852 (J8) ; A 930 (J7) ; A 957 (J7) | B 825 (J8) ; A 930 (J7) ; A 876 (J8) | **A prouvé** |  |
| aw1:128 | Special Intel | 3 | B 695 (J8) ; B 716 (J8) ; B 765 (J7, 56/100/95) | B 695 ; B 716 ; B 725 (J8) | **A au par proposé 7** | Une unité de chaque côté dans le brouillard, puissance comptée 100 (0x08024944) : la trouver prend 7 jours au robot ; A 985 au par 7. |


## War Rooms (DS, AW2, AW1)

Mesuré le 30/10/2026 (étape 4d). Grandes cartes sans unités au départ (sauf Missile Plains et Long Road) : un
robot Difficile y coûte 5 à 30 min par partie (jusqu'à 1,6 s par coup sur Mial's Hope, 45 × 28). **Réduction**
(budget ≈ 3 h pour AW1 et les War Rooms) : **une graine** (deux sur les premières cartes mesurées) et **plafond
2 × par** au lieu de 3 × par ; un plafond de 2 × par ne cache aucun S (il demande une victoire avant 1,6 × par en
DS et AW2, vitesse ≥ 80, et avant 1,3 × par en AW1), seulement des victoires A à C tardives. Puis Impossible (une
graine) sur quelques petites cartes perdues. La War Room n'a pas de bonus de technique de campagne (10).
Colonnes : joueurs, par du jeu ; « cap » = aucun vainqueur au plafond.

**Pourquoi le robot y perd** : les journaux examinés (Land's End d'AW1 et d'AW2 perdues au jour 8, Max's Folly?)
montrent le même trou : un fantassin ennemi, souvent largué par un T-Copter, prend le QG du robot qui ne le
garde pas ; ailleurs, guerres d'usure où l'ordinateur (CO de la carte, IA de DS) capture plus vite. Aucun défaut
de Normal ni du moteur trouvé. Dans les jeux d'origine, la médaille de la War Room d'AW1 demande S sur les 20
cartes : le S y est atteignable contre l'IA d'AW1.


### War Room de DS (44 cartes classées)

**Résumé** : **S prouvé : 2** (Spann Island, Duo Falls) ; **S au par proposé : 2** (non appliqué : Sole Harbor 18 → 28, Pivot Isle 15 → 22) ; **à la main : 33** (5 gagnées sans S : Moji Island A, Kita Straight A, Rivers Four A, Nest Egg A, Fortress Isle B ; 28 jamais gagnées) ; **non mesurées : 7** (Bounty River à Lost Basin, 149-155 : la plus lente, Bounty River, dépassait 30 min pour une partie). Les cinq seconds fronts (183-187) n'ont plus de rang.

| Mission | Nom | Taille | Joueurs | Par (jeu) | Robot Difficile | Robot Impossible (1 graine, 2 × par) | État |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:139 | Spann Island | 16x12 | 2 | 12 | S 295 (J13, 98/100/97) ; A 263 (J18, 84/100/79) (2 graines, 3 × par) |  | **S prouvé** |
| awds:140 | Moji Island | 26x22 | 2 | 16 | A 254 (J26, 80/100/74) ; A 260 (J24, 84/100/76) (2 graines, 3 × par) |  | à la main |
| awds:141 | Duo Falls | 33x13 | 2 | 16 | S 293 (J16, 100/100/93) ; A 275 (J18, 96/100/79) (2 graines, 3 × par) |  | **S prouvé** |
| awds:142 | Sole Harbor | 22x15 | 2 | 18 | A 264 (J28, 82/100/82) ; C 190 (J35, 69/54/67) (2 graines, 2 × par) |  | **S au par proposé 28** |
| awds:143 | Pivot Isle | 21x14 | 2 | 15 | A 270 (J22, 85/100/85) (1 graine, 2 × par) |  | **S au par proposé 22** |
| awds:144 | Land's End | 32x27 | 2 | 15 | cap J31 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:145 | Kita Straight | 27x35 | 2 | 25 | A 259 (J33, 90/91/78) (1 graine, 2 × par) |  | à la main |
| awds:146 | Point Stormy | 25x22 | 2 | 20 | lost J40 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:147 | Ridge Island | 19x16 | 2 | 12 | cap J25 (1 graine, 2 × par) | cap J25 | à la main (jamais gagnée) |
| awds:148 | Mial's Hope | 45x28 | 2 | 25 | cap J51 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:149 | Bounty River | 28x22 | 2 | 33 | non mesuré |  | non mesuré |
| awds:150 | Toil Ferry | 26x16 | 2 | 24 | non mesuré |  | non mesuré |
| awds:151 | Twin Isle | 22x16 | 2 | 27 | non mesuré |  | non mesuré |
| awds:152 | Dire Range | 37x25 | 2 | 32 | non mesuré |  | non mesuré |
| awds:153 | Egg Islands | 42x28 | 2 | 23 | non mesuré |  | non mesuré |
| awds:154 | Terra Maw | 32x28 | 2 | 32 | non mesuré |  | non mesuré |
| awds:155 | Lost Basin | 22x15 | 3 | 40 | non mesuré |  | non mesuré |
| awds:156 | Rivers Four | 25x16 | 3 | 28 | A 272 (J24, 100/98/74) (1 graine, 2 × par) |  | à la main |
| awds:157 | Ring Islands | 33x35 | 3 | 29 | lost J31 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:158 | Last Mission | 26x20 | 3 | 30 | lost J24 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:159 | Pay Dirt | 16x12 | 2 | 26 | lost J23 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:160 | Long Road | 15x20 | 2 | 24 | lost J44 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:161 | Nest Egg | 18x12 | 2 | 30 | A 267 (J29, 100/100/67) (1 graine, 2 × par) |  | à la main |
| awds:162 | The Trident | 19x19 | 2 | 22 | cap J45 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:163 | Banker Hills | 18x13 | 2 | 21 | lost J32 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:164 | Missile Plains | 20x20 | 2 | 15 | lost J7 ; lost J6 (2 graines, 3 × par) |  | à la main (jamais gagnée) |
| awds:165 | Stamp Islands | 27x22 | 3 | 22 | cap J45 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:166 | Risky Vale | 18x12 | 3 | 23 | lost J15 (1 graine, 2 × par) | lost J17 | à la main (jamais gagnée) |
| awds:167 | The Ring | 19x18 | 4 | 35 | lost J34 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:168 | Strong Land | 18x12 | 4 | 30 | lost J22 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:169 | Little Lion | 18x18 | 2 | 28 | lost J26 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:170 | Megalopolis | 26x12 | 2 | 25 | lost J15 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:171 | Pipeline | 27x22 | 2 | 25 | lost J32 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:172 | Rabbit Island | 15x28 | 3 | 22 | cap J45 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:173 | Watery Downs | 24x12 | 3 | 34 | lost J37 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:174 | Fortress Isle | 27x17 | 3 | 20 | B 246 (J26, 90/79/77) (1 graine, 2 × par) |  | à la main |
| awds:175 | Treble Ridge | 16x12 | 4 | 20 | lost J29 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:176 | Four Acres | 26x26 | 4 | 26 | lost J40 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:177 | Final Battle | 16x12 | 4 | 13 | lost J9 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:178 | Jelly Island | 16x12 | 2 | 18 | cap J37 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:179 | Whiplash | 16x16 | 2 | 23 | lost J22 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:180 | Silo Nation | 20x12 | 2 | 18 | lost J29 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:181 | Risky Duo | 17x17 | 2 | 16 | lost J13 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| awds:182 | Helix Peninsula | 20x20 | 2 | 22 | lost J22 (1 graine, 2 × par) |  | à la main (jamais gagnée) |


### War Room d'AW2 (30 cartes)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

**Résumé** : **S prouvé : 0** ; **S au par proposé : 1** (non appliqué : Moji Island 14 → 21) ; **à la main : 29** (2 gagnées sans S : Spann Island C, Duo Falls C ; 27 jamais gagnées).

| Mission | Nom | Taille | Joueurs | Par (jeu) | Robot Difficile | Robot Impossible (1 graine, 2 × par) | État |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw2:108 | Spann Island | 15x10 | 2 | 10 | C 198 (J26, 47/86/65) ; cap J31 (2 graines, 3 × par) | cap J21 | à la main |
| aw2:109 | Moji Island | 26x22 | 2 | 14 | C 163 (J33, 55/48/60) ; A 272 (J21, 84/100/88) (2 graines, 3 × par) |  | **S au par proposé 21** |
| aw2:110 | Duo Falls | 33x13 | 2 | 16 | lost J24 ; C 186 (J33, 65/64/57) (2 graines, 3 × par) |  | à la main |
| aw2:111 | Sole Harbor | 22x15 | 2 | 18 | cap J37 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:112 | Pivot Isle | 21x14 | 2 | 15 | lost J23 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:113 | Land's End | 32x27 | 2 | 15 | lost J8 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:114 | Kita Straight | 27x35 | 2 | 25 | cap J51 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:115 | Point Stormy | 25x22 | 2 | 15 | lost J30 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:116 | Ridge Island | 19x16 | 2 | 12 | cap J25 (1 graine, 2 × par) | cap J25 | à la main (jamais gagnée) |
| aw2:117 | Mial's Hope | 45x28 | 2 | 25 | cap J51 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:118 | Bounty River | 28x22 | 2 | 27 | cap J55 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:119 | Toil Ferry | 26x16 | 2 | 20 | lost J37 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:120 | Twin Isle | 22x16 | 2 | 20 | lost J19 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:121 | Dire Range | 37x25 | 2 | 32 | lost J50 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:122 | Egg Islands | 42x28 | 2 | 40 | lost J27 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:123 | Terra Maw | 32x28 | 2 | 32 | lost J12 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:124 | Stamp Islands | 27x22 | 3 | 15 | lost J27 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:125 | Rivers Four | 25x16 | 3 | 20 | lost J25 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:126 | Ring Islands | 33x35 | 3 | 26 | lost J26 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:127 | Last Mission | 26x20 | 3 | 30 | lost J15 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:128 | Pay Dirt | 16x12 | 2 | 22 | lost J16 (1 graine, 2 × par) | lost J15 | à la main (jamais gagnée) |
| aw2:129 | Long Road | 15x20 | 2 | 24 | cap J49 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:130 | Nest Egg | 18x11 | 2 | 30 | lost J23 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:131 | The Trident | 19x19 | 2 | 25 | cap J51 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:132 | Banker Hills | 18x13 | 2 | 21 | lost J15 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:133 | Missile Plains | 20x20 | 2 | 15 | lost J5 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:134 | Lost Basin | 22x15 | 3 | 40 | lost J49 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:135 | Risky Vale | 18x12 | 3 | 23 | lost J7 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:136 | The Ring | 19x18 | 4 | 35 | cap J71 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw2:137 | Strong Land | 18x12 | 4 | 30 | lost J27 (1 graine, 2 × par) |  | à la main (jamais gagnée) |


### War Room d'AW1 (20 cartes)

> **Mesuré contre l'IA de Dual Strike** (avant la session 57) : périmé pour AW1 et AW2, remplacé par la section « Session 57 : remesure contre l'IA GBA ». Conservé pour l'historique.

**Résumé** : **S prouvé : 0** ; **à la main : 20** (une victoire : Spann Island, B 796 au jour 19 par Impossible, technique 82 : 946 au par du jour 19, à 4 points du S ; 19 jamais gagnées). La médaille de la War Room d'AW1 demande S sur les 20 cartes : atteignable contre l'IA d'AW1, pas montré par le robot contre celle de DS.

| Mission | Nom | Taille | Joueurs | Par (jeu) | Robot Difficile | Robot Impossible (1 graine, 2 × par) | État |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw1:95 | Spann Island | 15x10 | 2 | 10 | cap J31 ; cap J31 (2 graines, 3 × par) | B 796 (J19, 70/100/82) | à la main |
| aw1:96 | Moji Island | 26x22 | 2 | 14 | cap J29 ; cap J29 (2 graines, 2 × par) |  | à la main (jamais gagnée) |
| aw1:97 | Duo Falls | 33x13 | 2 | 13 | cap J27 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:98 | Sole Harbor | 22x15 | 2 | 18 | lost J34 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:99 | Pivot Isle | 21x14 | 2 | 15 | lost J23 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:100 | Land's End | 32x27 | 2 | 12 | lost J8 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:101 | Kita Straight | 27x35 | 2 | 25 | cap J51 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:102 | Point Stormy | 25x22 | 2 | 15 | cap J31 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:103 | Ridge Island | 19x16 | 2 | 9 | cap J19 (1 graine, 2 × par) | cap J19 | à la main (jamais gagnée) |
| aw1:104 | Mial's Hope | 45x28 | 2 | 14 | lost J25 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:105 | Bounty River | 28x22 | 2 | 22 | cap J45 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:106 | Toil Ferry | 26x16 | 2 | 17 | cap J35 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:107 | Twin Isle | 22x16 | 2 | 20 | lost J21 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:108 | Dire Range | 37x25 | 2 | 13 | lost J22 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:109 | Egg Islands | 42x28 | 2 | 22 | lost J24 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:110 | Terra Maw | 32x28 | 2 | 19 | lost J17 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:111 | Stamp Islands | 27x22 | 3 | 13 | cap J27 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:112 | Rivers Four | 25x16 | 3 | 20 | lost J21 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:113 | Ring Islands | 33x35 | 3 | 26 | lost J25 (1 graine, 2 × par) |  | à la main (jamais gagnée) |
| aw1:114 | Last Mission | 26x20 | 3 | 30 | lost J14 (1 graine, 2 × par) |  | à la main (jamais gagnée) |


## Reste à mesurer (prochains agents)

> Session 57 : les listes d'AW1 et d'AW2 ci-dessous (parties à la main, pars proposés) sont celles de l'IA de DS ; les chiffres à jour sont dans la section « Session 57 : remesure contre l'IA GBA ».

- **War Room de DS** : Bounty River, Toil Ferry, Twin Isle, Dire Range, Egg Islands, Terra Maw, Lost Basin (149-155),
  non mesurées (≥ 30 min par partie) ; les War Rooms n'ont qu'une graine (deux sur les premières cartes) et un
  plafond de 2 × par ; Impossible n'y a tourné que sur 7 petites cartes ;
- **robot** : il laisse prendre son QG (AW1, War Rooms) ; un coup « défendre le QG » dans les candidats de la
  recherche (`packages/ai/src/objective-moves.ts`, niveaux Difficile et au-dessus, étalon et arène à refaire)
  rendrait le banc plus juste avant de remesurer AW1 et les War Rooms ;
- **parties à la main** : DS 9, AW2 26 (au par du jeu), AW1 campagne 33, Advance Campaign 34, entraînement d'AW1 7
  (5 jamais gagnées + 2 au par proposé), War Rooms 85 ;
- DS : Impossible sur Crystal Calamity, Pincer Strike et For the Future! difficiles (lents) ; AW2 : Impossible sur
  les cartes lentes (Silo Scramble, Foul Play, The Hunt's End, Drake's Dilemma, Hot Pursuit, Final Front) et sur la
  campagne difficile (une seule graine faite) ; Great Sea Battle difficile, Hot Pursuit et Final Front difficile
  après la correction des jointures ;
- **décisions du propriétaire** : pars proposés (`rank-adjust.ts` : DS Snow Hunters 20 (sans preuve), Fog Rolls In
  difficile 29, War Room Sole Harbor 28, Pivot Isle 22 ; AW2 Tanks!!! 10 et difficile 10, Factory Blues 24, To the
  Rescue 21, War Room Moji Island 21 ; AW1 Gunfighter! 14, Olaf's Navy 9, Max Strikes! (2e) 7 et Advance 10,
  History Lesson! 12, Naval Clash! (3e) 20, Battle Mystery! (1re) 25, Andy Times Two! 7, entraînement APC ABCs 10
  et Special Intel 7) ; seconds fronts sans rang (campagne et War Room de DS) ; volcan de Ring of Fire ; pas de S à
  l'entraînement d'AW1 (règle du jeu, contraire à « S partout ») ; armée d'Olaf au joueur dans les trois premiers
  entraînements d'AW1 (règle du jeu, déjà dans le client).
