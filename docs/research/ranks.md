# Banc des rangs : le rang S est-il atteignable contre Normal ?

Décision du propriétaire du 29/10 (chantier « IA fidèle et rangs », points C1 et D1 de `docs/PLAN.md`) : le
rang S doit être **atteignable sur toutes les missions en mode Normal** ; les conditions d'origine (jours cibles
J, formules) ne s'adaptent que là où le banc montre le S hors d'atteinte. Chaque mission finit avec l'une de
ces mentions :

- **S prouvé** : le robot l'obtient ; la graine et le robot redonnent la partie (déterministe) ;
- **S prouvé (par adapté N)** : le robot ne l'obtient qu'avec le par relâché à son meilleur jour mesuré, inscrit
  dans le client (`apps/web/src/game/rank-adjust.ts` ; la fiche de la mission montre « … en N jour(s) ou moins
  (jeu : M) ») ;
- **à la main** : le robot échoue et aucun par ne donnerait le S (défaite, limite de jours, puissance ou
  technique trop basses), mais rien dans l'IA Normal ni dans le moteur ne l'empêche : il faut une stratégie que
  le robot n'a pas (transporter les capteurs, protéger une unité, prendre les bases ennemies) ; **robot** dans
  la campagne difficile : même chose, le robot est la limite (il perd des missions qu'un joueur gagne, comme
  Jake's Trial).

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
  en campagne de DS, toutes sauf le dernier emplacement, `SetupMapRules`) ; l'ennemi est à l'ordinateur en
  **Normal** ; les sièges du joueur sont joués par le **robot** (un niveau de l'IA). Plafond : `DAYS` × par jours
  et 20 000 actions.
- **Score** : `missionScore` de `apps/web/src/game/mission-score.ts`, règles exactes de chaque jeu (DS : vitesse
  + puissance + technique, bonus de technique 20 en campagne, toute l'équipe comptée, puissance du joueur dont
  c'est le tour à la fin, `Player_GetCurrentOrFirstInGame` ; S ≥ 280), avec le par du client (`rankRule` : celui
  du jeu, ou le par adapté).
- **Robot** : Difficile sur toute la campagne (2 graines, plafond 3 × par), puis Impossible (2 ou 3 graines)
  sur les missions sans S. Depuis l'étape 4b, la recherche des niveaux Difficile et au-dessus **vise les
  objectifs de mission** (`packages/ai/src/evaluate.ts`, `objective-moves.ts`) ; Normal ne change pas.
- **Seconds fronts** (cartes 252 à 256) : plus de rang propre depuis l'étape 4b (DS note une bataille sur deux
  fronts une fois, sur sa carte principale) ; ils restent jouables, hors du banc.

## Dual Strike, campagne normale (28 missions classées)

Mesuré le 30/10/2026 (étape 4b) avec le moteur et l'IA de l'étape 4b (événements « cases tenues », alliés au
joueur, robot qui vise les objectifs). Cellules : rang, total (jour, vitesse/puissance/technique), au par du
jeu ; « lost » = défaite, « cap » = aucun vainqueur au plafond. Remplace le tableau de l'étape 4a (alliés à
l'ordinateur, robot sans objectifs, seconds fronts classés).

**Résumé** : **S prouvé : 20** (19 au par du jeu, dont 3 seulement par le robot Impossible : Neverending War,
Lash's Test, Spiral Garden ; **1 au par adapté** : Snow Hunters, par 20 au lieu de 12) ; **à la main : 8**
(Into the Woods, Muck Amok!, Crystal Calamity, Dark Ambition, Pincer Strike, Ring of Fire, For the Future!,
Means to an End). Aucune de ces 8 n'a de par à adapter : 4 ne sont jamais gagnées par le robot (Muck Amok!, Dark
Ambition, Ring of Fire, Means to an End), les 4 autres le sont mais la puissance ou la technique empêchent 280
même au par de leur meilleur jour.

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
| awds:237 | Snow Hunters | 12 | A 273 (J20, 78/100/95), Impossible graine 2 | lost J9 ; lost J12 | B 242 (J26, 62/100/80) ; A 273 (J20, 78/100/95) ; B 212 (J28, 56/100/56) | **S prouvé (par adapté 20)** | Aucune usine ; 23 unités gardent les 3 minicanons à détruire ; le robot les vise (étape 4b) mais doit d'abord user l'armée : meilleure victoire au jour 20 (A 273 au par 12) ; **par adapté 20** → S 295 (Impossible, graine 2, revérifié). |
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

Mesuré le 30/10/2026 (étape 4b), mêmes conditions ; robot Difficile (2 graines) puis Impossible (2 graines) sur
les échecs, sauf les trois cartes les plus lentes (Crystal Calamity, Pincer Strike, For the Future! : 0,3 à 1 s par
coup en Difficile).

**Résumé** : **S prouvé : 9** (8 au par du jeu : Max Attacks, Reclaim the Skies, Victory or Death!, Black Boats
Ahoy!, Frozen Fortress, Verdant Hills, Omens and Signs, Healing Touch ; **1 au par adapté** : Fog Rolls In, par
29 au lieu de 10) ; **robot : 19** (A : Tag Battle, Lightning Strikes, Into the Woods ; B : Lash's Test ; C : For
the Future!, Means to an End, Spiral Garden ; aucune victoire : 12). La campagne difficile dépasse nettement le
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
| awds:230:hard | Fog Rolls In | 10 | B 219 (J29, 37/95/87), Difficile graine 1 | B 219 (J29, 37/95/87) ; C 192 (J30, 34/86/72) | B 219 (J29, 37/100/82) ; B 206 (J29, 37/86/83) | **S prouvé (par adapté 29)** | Guerre d'usure dans le brouillard : victoires aux jours 29-30 seulement (vitesse 34-37 au par 10), puissance 86-100, technique 72-87. **Par adapté 29** → S 282 (Difficile graine 1, revérifié ; Impossible graine 1 aussi). |
| awds:231:hard | Tag Battle | 19 | A 261 (J25, 90/100/71), Difficile graine 2 | B 236 (J27, 86/86/64) ; A 261 (J25, 90/100/71) | B 231 (J29, 83/84/64) ; A 255 (J25, 90/100/65) | robot | A au mieux (technique 64-71) ; même au par du meilleur jour (J25) : 271. |
| awds:232:hard | Victory or Death! | 21 | S 286 (J11, 100/100/86), Impossible graine 1 | A 279 (J8, 100/100/79) ; A 263 (J21, 100/100/63) | S 286 (J11, 100/100/86) ; S 280 (J16, 100/100/80) | **S prouvé** | Difficile : A ; Impossible : S. |
| awds:233:hard | Black Boats Ahoy! | 12 | S 300 (J11, 100/100/100), Impossible graine 2 | cap J37 ; cap J37 | S 289 (J16, 89/100/100) ; S 300 (J11, 100/100/100) | **S prouvé** | Difficile : barge immobile (deux cuirassés gardent le détroit) ; Impossible : S 300. |
| awds:234:hard | Lightning Strikes | 19 | A 267 (J23, 93/100/74), Impossible graine 2 | B 243 (J25, 90/93/60) ; lost J26 | lost J21 ; A 267 (J23, 93/100/74) | robot | A au mieux (J23, technique 74) ; au par du meilleur jour : 274. |
| awds:235:hard | Frozen Fortress | 21 | S 297 (J14, 100/100/97), Impossible graine 2 | B 230 (J21, 100/61/69) ; cap J64 | S 291 (J15, 100/100/91) ; S 297 (J14, 100/100/97) | **S prouvé** | Allié au robot : Difficile B ; Impossible S. |
| awds:236:hard | Verdant Hills | 16 | S 289 (J13, 100/100/89), Impossible graine 2 | B 246 (J13, 100/85/61) ; B 237 (J14, 100/66/71) | A 264 (J14, 100/100/64) ; S 289 (J13, 100/100/89) | **S prouvé** | Allié au robot : Difficile B ; Impossible S. |
| awds:237:hard | Snow Hunters | 15 | — | lost J8 ; lost J7 | lost J9 ; lost J6 | robot | Défaites J6-J9 : l'armée (Piperunners, bombardier) écrase le robot avant qu'il atteigne les minicanons. |
| awds:238:hard | Omens and Signs | 18 | S 289 (J17, 100/100/89), Impossible graine 2 | cap J55 ; cap J55 | cap J55 ; S 289 (J17, 100/100/89) | **S prouvé** | Impossible, une graine sur deux. |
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


## AW1, entraînement « Troop Orders » (`aw1:115`)

Formule d'AW1 : `5 × vitesse + 2 × puissance + 3 × technique`, S à 950, J = 3. Avec 2 fantassins contre 2,
sans perte : puissance 100 (une unité détruite en un tour = 1000 / 2 ≥ 100), technique 100 (110 − 0, bornée),
donc total = 500 + 5 × vitesse : **jour 3 → 999 (S)**, jour 4 → 945 (A : vitesse 89), jour 5 → 890 (A),
jour 6 → 835 (B). Vérifié avec `missionScore` (test `apps/web/test/score.test.ts`).

**Banc** (robot Difficile et Impossible, 10 graines chacun) : **S 999 au jour 3 sur les 20 parties**, sans perte.
Le S y est donc **prouvé** : pas de par à adapter. Il tient à l'écart déjà décidé en session 44 (sur une carte
sans propriété à prendre, les fantassins de l'IA marchent vers l'ennemi au lieu d'attendre comme dans DS) :
les fantassins ennemis s'avancent dès le jour 1, le robot les détruit au jour 3 (le dernier en
riposte, pendant le tour ennemi du jour 3). Si cet écart était retiré, le par proposé serait 5 (la ligne de
jeu du test `packages/ai/test/ds/troop-orders.test.ts` gagne au jour 4 ou 5).


## Reste à mesurer (prochains agents)

- AW2 campagne normale et difficile, AW1 campagne (et Advance Campaign), entraînements d'AW1, War Room d'AW1,
  d'AW2 et de DS ;
- DS : parties à la main des 8 missions « à la main » de la campagne normale ; Impossible sur Crystal Calamity,
  Pincer Strike et For the Future! difficiles (lents) ;
- décisions du propriétaire : pars adaptés (Snow Hunters 20, Fog Rolls In difficile 29), seconds fronts sans
  rang, volcan de Ring of Fire.
