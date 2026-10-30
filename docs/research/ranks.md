# Banc des rangs : le rang S est-il atteignable contre Normal ?

Décision du propriétaire du 29/10 (chantier « IA fidèle et rangs », points C1 et D1 de `docs/PLAN.md`) : le
rang S doit être **atteignable sur toutes les missions en mode Normal** ; les conditions d'origine (jours cibles
J, formules) ne s'adaptent que là où le banc montre le S hors d'atteinte. Chaque mission finit avec l'une de
trois mentions :

- **S prouvé** : le robot l'obtient ; la graine et le robot redonnent la partie (déterministe) ;
- **S à prouver à la main** : le robot échoue, mais rien dans l'IA ni dans la carte ne l'empêche (le S demande
  une stratégie que le robot n'a pas : viser l'objectif de la mission, protéger une unité, aller vite) ;
- **par à adapter** : le par proposé est le meilleur résultat mesuré (le propriétaire tranche ; rien n'est
  changé dans cette étape).

## Méthode

- **Outil** : `apps/web/scripts/ranks.test.ts` (hors de `npm test`). Exemple :
  `RANKS=1 GAME=awds GROUP=campaign SEEDS=3 PLAYER=hard DAYS=3 OUT=table.md npx vitest run scripts/ranks.test.ts`
  (dans `apps/web`). Variables : `GAME` (awds, aw2, aw1), `GROUP` (campaign, hard, training, warRoom),
  `MISSIONS` (liste d'ids à la place du groupe), `SEEDS`, `PLAYER` (niveau du robot), `DAYS` (plafond en
  multiples du par), `ALLIES=1` (le robot commande aussi les armées alliées dont le joueur choisit le CO),
  `LOGS` (dossier où garder chaque partie gagnée : préparation et actions, pour la rejouer), `VERBOSE=1`
  (une ligne par jour : unités, propriétés, fonds de chaque armée, actions de l'ordinateur), `OUT` (le tableau,
  ligne par ligne).
- **Partie** : comme dans le client (`draftFor` + `computerArmies`) : le joueur a le CO de la mission (ou le CO
  par défaut quand il le choisit, `coChoice`), les armées alliées et ennemies sont à l'ordinateur en
  **Normal** ; le siège du joueur est joué par le **robot** (un niveau de l'IA). Plafond : `DAYS` × par jours
  (au-delà de 1,6 × par, la vitesse tombe sous 80 et le S n'est plus possible) et 20 000 actions.
- **Score** : `missionScore` de `apps/web/src/game/mission-score.ts`, avec les règles exactes de chaque jeu
  (DS : vitesse + puissance + technique, bonus de technique 20 en campagne, toute l'équipe comptée ; S ≥ 280).
  Rien n'est déplacé hors du client : le banc vit dans `apps/web`, qui dépend de tout.
- **Robot** : mesuré sur deux missions (Jake's Trial, Verdant Hills) : Difficile et Impossible donnent le même
  rang (S) ; sur toute la campagne (avant les corrections ci-dessous, 3 graines), Impossible est nettement plus
  fort sur les missions dures (Neverending War S au lieu de A, Spiral Garden S au lieu de C, Snow Hunters A au lieu
  de B, Into the Woods A au lieu d'aucune victoire) pour ≈ 2 à 3 fois le temps (jusqu'à 1,3 s par coup sur
  For the Future!, la plus grande armée).
  **Retenu** : **Difficile** sur toute la campagne (3 graines, ≈ 1 h de calcul), puis **Impossible** (3 graines)
  sur les missions où Difficile n'obtient pas le S.

## Dual Strike, campagne normale (33 cartes)

Mesuré les 29 et 30/10/2026 avec l'IA corrigée (commits « enemy Oozium make their neighbouring tiles deadly » et
« a loaded Lander tries every shore group »). Robot Difficile : 3 graines, plafond 3 × par ; robot Impossible :
3 graines, plafond 3 × par, sur les missions sans S en Difficile. Cellules : rang, total (jour,
vitesse/puissance/technique) ; « lost » = défaite, « cap » = aucun vainqueur au plafond.

**Résumé** : **S prouvé : 20** (dont 2 seulement par le robot Impossible : Neverending War, Spiral Garden) ; **S à prouver à la main : 9** (Snow Hunters, Into the Woods, Muck Amok!, Crystal Calamity, Dark Ambition, Pincer Strike, Ring of Fire, For the Future!, Means to an End) ; **par à adapter : 4** (les seconds fronts 252 à 255 : proposition « pas de rang propre »). Le robot gagne au moins une partie sur 25 des 33 cartes (A ou mieux sur 22) ; il ne gagne jamais Muck Amok!, Dark Ambition, Ring of Fire, Means to an End ni les quatre seconds fronts 252 à 255.

| Mission | Nom | Par | Meilleur résultat (robot, graine) | Robot Difficile (graines 1, 2, 3) | Robot Impossible (graines 1, 2, 3) | État | Par proposé | Analyse |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224 | Jake's Trial | 7 | S 300 (J3, 100/100/100), Difficile graine 1 | S 300 (J3, 100/100/100) ; S 300 (J3, 100/100/100) ; S 300 (J4, 100/100/100) |  | **S prouvé** |  |  |
| awds:225 | The New Black | 8 | S 300 (J4, 100/100/100), Difficile graine 1 | S 300 (J4, 100/100/100) ; S 300 (J4, 100/100/100) ; S 300 (J4, 100/100/100) |  | **S prouvé** |  |  |
| awds:226 | Max Attacks | 7 | S 280 (J7, 100/100/80), Difficile graine 2 | A 266 (J8, 96/100/70) ; S 280 (J7, 100/100/80) ; A 261 (J9, 91/100/70) |  | **S prouvé** |  | S de justesse (280) sur 1 graine sur 3 (4 pertes). |
| awds:227 | Reclaim the Skies | 8 | S 300 (J3, 100/100/100), Difficile graine 1 | S 300 (J3, 100/100/100) ; S 300 (J3, 100/100/100) ; S 300 (J3, 100/100/100) |  | **S prouvé** |  |  |
| awds:228 | Neverending War | 9 | S 281 (J13, 86/100/95), Impossible graine 1 | A 262 (J13, 86/100/76) ; A 270 (J11, 93/100/77) ; A 269 (J12, 89/100/80) | S 281 (J13, 86/100/95) ; A 279 (J14, 82/100/97) ; A 272 (J13, 86/100/86) | **S prouvé** |  | Difficile : A au mieux (10 pertes, technique 77) ; Impossible : S. |
| awds:229 | The Ocean Blue | 8 | S 300 (J8, 100/100/100), Difficile graine 1 | S 300 (J8, 100/100/100) ; S 284 (J12, 84/100/100) ; cap J25 |  | **S prouvé** |  |  |
| awds:230 | Fog Rolls In | 7 | S 296 (J8, 96/100/100), Difficile graine 3 | A 262 (J15, 62/100/100) ; S 291 (J9, 91/100/100) ; S 296 (J8, 96/100/100) |  | **S prouvé** |  |  |
| awds:231 | Tag Battle | 16 | S 297 (J15, 100/100/97), Difficile graine 3 | S 291 (J17, 98/100/93) ; S 288 (J17, 98/100/90) ; S 297 (J15, 100/100/97) |  | **S prouvé** |  |  |
| awds:232 | Victory or Death! | 18 | S 293 (J12, 100/100/93), Difficile graine 2 | S 289 (J15, 100/100/89) ; S 293 (J12, 100/100/93) ; S 293 (J12, 100/100/93) |  | **S prouvé** |  |  |
| awds:233 | Black Boats Ahoy! | 9 | S 286 (J13, 86/100/100), Difficile graine 1 | S 286 (J13, 86/100/100) ; A 270 (J16, 75/100/95) ; A 278 (J15, 78/100/100) |  | **S prouvé** |  | Gagnée seulement depuis la correction des barges (avant : la barge chargée ne partait jamais, aucune victoire en 28 jours). |
| awds:234 | Lightning Strikes | 16 | S 285 (J16, 100/100/85), Difficile graine 2 | A 259 (J27, 78/97/84) ; S 285 (J16, 100/100/85) ; A 258 (J24, 84/100/74) |  | **S prouvé** |  |  |
| awds:235 | Frozen Fortress | 18 | S 283 (J12, 100/83/100), Difficile graine 1 | S 283 (J12, 100/83/100) ; A 262 (J11, 100/62/100) ; A 271 (J13, 100/71/100) |  | **S prouvé** |  |  |
| awds:236 | Verdant Hills | 14 | S 296 (J13, 100/100/96), Difficile graine 3 | S 292 (J11, 100/100/92) ; S 292 (J11, 100/100/92) ; S 296 (J13, 100/100/96) |  | **S prouvé** |  |  |
| awds:237 | Snow Hunters | 12 | A 264 (J21, 75/100/89), Impossible graine 2 | lost J13 ; B 239 (J27, 59/100/80) ; lost J14 | lost J11 ; A 264 (J21, 75/100/89) ; lost J15 | **à la main** | 21 | Aucune usine ; objectif : détruire les 3 minicanons de l'ouest. Le robot (comme l'IA de DS) ignore l'objectif et affronte toute l'armée (23 unités, Piperunners, bombardier) : 2 défaites sur 3. Une attaque directe des canons (la barge du joueur le permet) devrait aller plus vite. |
| awds:238 | Omens and Signs | 15 | S 300 (J15, 100/100/100), Difficile graine 1 | S 300 (J15, 100/100/100) ; S 288 (J20, 89/100/99) ; S 290 (J18, 94/100/96) |  | **S prouvé** |  |  |
| awds:239 | Into the Woods | 15 | A 263 (J18, 94/100/69), Impossible graine 1 | B 227 (J29, 69/100/58) ; cap J46 ; lost J22 | A 263 (J18, 94/100/69) ; cap J46 ; lost J21 | **à la main** | — (technique) | Aucune usine ; l'allié Blue Moon (Normal) perd beaucoup d'unités et DS compte les pertes de toute l'équipe : technique 69 au mieux. Le par n'y peut rien. Avec le robot aux commandes des alliés (`ALLIES=1`, Difficile) : 3 défaites. |
| awds:240 | Muck Amok! | 12 | — | cap J37 ; cap J37 ; cap J37 | cap J37 ; cap J37 ; cap J37 | **à la main** | — | Objectif : prendre le QG de Koal (14,1) ; seuls deux Mechs peuvent capturer et il n'y a pas d'usine. Avant la correction des Oozium, tout le camp était englouti au jour 7 ; depuis, le robot survit mais ne mène jamais un Mech au QG (l'IA ignore l'objectif). |
| awds:241 | Healing Touch | 12 | S 293 (J13, 98/100/95), Difficile graine 1 | S 293 (J13, 98/100/95) ; S 290 (J14, 95/100/95) ; S 286 (J12, 100/100/86) |  | **S prouvé** |  |  |
| awds:242 | Crystal Calamity | 16 | B 211 (J27, 78/55/78), Difficile graine 2 | C 144 (J43, 44/29/71) ; B 211 (J27, 78/55/78) ; C 178 (J34, 63/35/80) | C 161 (J35, 61/31/69) ; C 182 (J28, 75/34/73) ; C 189 (J30, 71/40/78) | **à la main** | 27 | Objectif : détruire le Black Obelisk, qui soigne Black Hole ; le robot ne le vise pas et use ses unités (63 à 88 pertes). Le chrono de 50 minutes de l'original n'est pas reproduit. Avec les alliés au robot : B 201 au mieux. |
| awds:243 | Dark Ambition | 13 | — | lost J23 ; cap J40 ; cap J40 | lost J23 ; cap J40 ; cap J40 | **à la main** | — | Le joueur n'a que 1 fantassin, 1 Mech et 2 APC ; la bataille est menée par les alliés Blue Moon et Green Earth (Normal), qui perdent ; partie bloquée (Black Hole sans usine, 261 000 G). Avec les alliés au robot (Difficile) : défaites aussi. |
| awds:244 | Pincer Strike | 16 | B 207 (J30, 71/57/79), Impossible graine 1 | B 205 (J30, 71/58/76) ; lost J20 ; lost J26 | B 207 (J30, 71/57/79) ; cap J49 ; lost J34 | **à la main** | 30 | Victoire lente (J29-30) même avec les alliés au robot (B 223, Difficile, graine 2) : vitesse 71-73. Même avec un par de 30, puissance et technique (≈ 57-86 / 66-80) ne donnent pas 280 : la carte demande une meilleure ligne. |
| awds:245 | Ring of Fire | 20 | — | lost J18 ; lost J18 ; lost J18 | lost J18 ; lost J18 ; lost J18 | **à la main** | — (limite J18) | Défaite au jour 18 à chaque partie (la limite de jours de l'en-tête : l'ennemi gagne), le robot à 2-3 unités ennemies de la victoire. **Écart de fidélité du moteur** : l'arrêt du volcan quand le joueur tient 4 villes (effet de script, signalé `scriptEffects`) n'est pas reproduit, la carte est plus dure que dans DS. Le par (20) dépasse la limite (18) : toute victoire a vitesse 100. À reprendre après le volcan. |
| awds:246 | Surrounded! | 15 | S 300 (J13, 100/100/100), Difficile graine 1 | S 300 (J13, 100/100/100) ; A 264 (J14, 100/64/100) ; S 293 (J9, 100/100/93) |  | **S prouvé** |  |  |
| awds:247 | For the Future! | 15 | C 197 (J40, 45/63/89), Impossible graine 1 | C 188 (J36, 54/52/82) ; C 156 (J41, 43/35/78) ; C 181 (J35, 56/42/83) | C 197 (J40, 45/63/89) ; C 180 (J30, 67/33/80) ; C 157 (J39, 47/38/72) | **à la main** | 30 | Objectif : détruire les structures ; armée alliée à trois, la plus lente du banc (0,6 s par coup en Difficile, 1,3 s en Impossible). Victoires aux jours 30-41 avec 64 à 83 pertes : le robot ne vise pas l'objectif. Avec les alliés au robot : aucune victoire en 46 jours. |
| awds:248 | Means to an End | 22 | — | lost J23 ; lost J24 ; lost J24 | lost J24 ; lost J24 ; lost J24 | **à la main** | — | Le joueur part sans unité ; objectif : détruire les points faibles du Grand Bolt avant le jour 24 (sinon défaite). Le robot construit et se bat mais ne vise pas l'objectif : défaite au jour 24 à chaque partie. Les tirs du Grand Bolt et les Oozium qui apparaissent tous les 6 jours ne sont pas reproduits (la carte est plutôt plus facile que dans DS). |
| awds:249 | The Long March | 12 | S 298 (J13, 98/100/100), Difficile graine 1 | S 298 (J13, 98/100/100) ; A 260 (J16, 89/76/95) ; S 298 (J13, 98/100/100) |  | **S prouvé** |  |  |
| awds:250 | Lash's Test | 10 | S 281 (J11, 97/100/84), Difficile graine 3 | A 272 (J11, 97/100/75) ; A 259 (J14, 87/100/72) ; S 281 (J11, 97/100/84) |  | **S prouvé** |  |  |
| awds:251 | Spiral Garden | 19 | S 288 (J23, 93/100/95), Impossible graine 1 | cap J58 ; C 176 (J43, 58/64/54) ; C 139 (J57, 34/53/52) | S 288 (J23, 93/100/95) ; A 254 (J29, 83/100/71) ; B 217 (J36, 71/73/73) | **S prouvé** |  | Difficile : C au mieux ; Impossible : S sur 1 graine sur 3. |
| awds:252 | Victory or Death! | 18 | — | lost J2 ; lost J2 ; lost J2 | lost J8 ; lost J8 ; lost J8 | **par à adapter** | sans rang | Second front (3 chasseurs contre 6 chasseurs et 4 minicanons) : dans DS il se joue en même temps que le front principal, par l'ordinateur allié ; seul, il est perdu au jour 2 à 8. |
| awds:253 | Lightning Strikes | 16 | — | lost J4 ; lost J5 ; lost J5 | lost J4 ; lost J5 ; lost J5 | **par à adapter** | sans rang | Second front (8 unités contre 4 Mechs et 6 B-Copters) : perdu aux jours 4-5. |
| awds:254 | Omens and Signs | 10 | — | lost J4 ; lost J5 ; lost J5 | cap J31 ; lost J6 ; cap J31 | **par à adapter** | sans rang | Second front : perdu au jour 4-6 (Difficile), tenu sans vainqueur jusqu'au jour 31 (Impossible). |
| awds:255 | Ring of Fire | 20 | — | lost J6 ; lost J6 ; lost J5 | lost J6 ; lost J6 ; lost J6 | **par à adapter** | sans rang | Second front : perdu aux jours 5-6. |
| awds:256 | Means to an End | 22 | S 281 (J14, 100/100/81), Difficile graine 1 | S 281 (J14, 100/100/81) ; A 279 (J12, 100/100/79) ; A 279 (J14, 100/100/79) |  | **S prouvé** |  | Second front de Means to an End, gagné seul. |

### Analyse des échecs

Les notes par mission sont dans la dernière colonne du tableau. Ce qui revient :

- **Objectifs de mission ignorés** (Snow Hunters, Muck Amok!, Crystal Calamity, For the Future!, Means to an
  End) : l'IA de DS ne connaît pas les objectifs (détruire une structure, prendre une case : c'est fidèle,
  `docs/PLAN.md`, session 44 étape 3) ; le robot, qui est cette IA, se bat contre toute l'armée au lieu de
  viser la cible. Rien n'y empêche un joueur : **S à prouver à la main**.
- **Armées alliées** (Into the Woods, Dark Ambition, Crystal Calamity, Pincer Strike, For the Future!) : le
  client les donne à l'ordinateur (Normal) ; DS compte les pertes de **toute l'équipe** dans la technique. Le
  robot aux commandes des alliés (`ALLIES=1`, Difficile) ne fait pas mieux. Dans ces missions, le joueur choisit
  le CO de ces armées (`coChoice`) : à vérifier dans DS si le joueur les commande aussi (alors le client
  devrait les lui donner par défaut) ; décision au propriétaire.
- **Seconds fronts** (cartes 252 à 255, la seconde carte des batailles sur deux fronts) : dans DS, elles se
  jouent en même temps que le front principal, par l'ordinateur allié, et ne sont pas classées seules ; jouées
  seules, elles sont perdues en quelques jours (3 chasseurs contre 6 et 4 minicanons…). **Proposition** : pas
  de rang propre pour ces cartes (le rang de la mission est celui du front principal), ou les jouer avec le
  front principal le jour où le client saura le faire. Means to an End (256) se gagne seule, avec S.
- **Fidélité du moteur** : Ring of Fire est perdue au jour 18 (limite de jours) avec la victoire à portée ;
  l'arrêt du volcan quand le joueur tient 4 villes n'est pas reproduit (signalé à l'import, `scriptEffects`) :
  la carte est plus dure que dans DS. À reprendre avant de juger (moteur et lecteur de ROM, hors de cette étape).
- **Normal** : aucune autre absurdité vue dans les journaux (`VERBOSE=1`) : pouvoirs utilisés, transports
  chargés et déchargés, achats ; Black Hole garde ses fonds sur les cartes où il n'a pas d'usine (normal).
  Deux défauts de portage trouvés et corrigés (ci-dessous). Remarque sur le robot : en Difficile il garde
  parfois 15 000 à 20 000 G sans acheter (Means to an End) ; non examiné (c'est le robot, pas Normal).
- **Pars** : aucun « par à adapter » n'est prouvé sur les missions jouables seules ; la colonne « par proposé »
  donne, pour les missions à prouver à la main, le meilleur jour mesuré (au cas où la partie à la main
  échouerait) ; « — » quand le par n'est pas en cause (défaite, technique, limite de jours).

### Corrections de l'IA trouvées par le banc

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

## Dual Strike, campagne difficile (premier passage)

Robot Difficile, 2 graines, plafond 3 × par, le 30/10/2026, IA corrigée ; pas encore de second avis Impossible
ni d'analyse. **Résumé** : S sur 5 (Max Attacks, Reclaim the Skies, Victory or Death!, Frozen Fortress, Healing
Touch), A sur 3, B sur 2, C sur 1, aucune victoire sur 22. Premières observations : The New Black perdue au jour 2
(le robot ne protège pas son fantassin, condition de défaite), Black Boats Ahoy! sans vainqueur (deux cuirassés
d'ordre 7 gardent le détroit, la barge vide attend, le joueur n'a pas d'usine).

| Mission | Nom | Par | Meilleur jour | Pertes | Meilleur rang | Rang par graine (total, jour, vitesse/puissance/technique) | Temps (robot par coup) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224:hard | Jake's Trial | 15 | — | — | — | lost J18 ; lost J20 | 7 s (22 ms) |
| awds:225:hard | The New Black | 11 | — | — | — | lost J2 ; lost J2 | 1 s (16 ms) |
| awds:226:hard | Max Attacks | 10 | 13 | 4 | S | cap J31 ; S 284 (J13, 90/100/94) | 5 s (19 ms) |
| awds:227:hard | Reclaim the Skies | 11 | 2 | 2 | S | S 300 (J2, 100/100/100) ; S 297 (J3, 100/100/97) | 1 s (17 ms) |
| awds:228:hard | Neverending War | 16 | — | — | — | lost J17 ; lost J19 | 27 s (67 ms) |
| awds:229:hard | The Ocean Blue | 11 | — | — | — | cap J34 ; cap J34 | 3 s (14 ms) |
| awds:230:hard | Fog Rolls In | 10 | 29 | 23 | B | B 219 (J29, 37/95/87) ; C 192 (J30, 34/86/72) | 59 s (63 ms) |
| awds:231:hard | Tag Battle | 19 | 25 | 29 | A | B 236 (J27, 86/86/64) ; A 261 (J25, 90/100/71) | 44 s (55 ms) |
| awds:232:hard | Victory or Death! | 21 | 16 | 14 | S | S 287 (J16, 100/100/87) ; A 254 (J28, 89/100/65) | 52 s (77 ms) |
| awds:233:hard | Black Boats Ahoy! | 12 | — | — | — | cap J37 ; cap J37 | 12 s (31 ms) |
| awds:234:hard | Lightning Strikes | 19 | 25 | 36 | B | B 243 (J25, 90/93/60) ; lost J26 | 27 s (45 ms) |
| awds:235:hard | Frozen Fortress | 21 | 15 | 24 | S | A 279 (J19, 100/100/79) ; S 286 (J15, 100/100/86) | 48 s (84 ms) |
| awds:236:hard | Verdant Hills | 16 | 13 | 27 | A | C 199 (J15, 100/52/47) ; A 266 (J13, 100/100/66) | 16 s (52 ms) |
| awds:237:hard | Snow Hunters | 15 | — | — | — | lost J8 ; lost J8 | 30 s (147 ms) |
| awds:238:hard | Omens and Signs | 18 | — | — | — | cap J55 ; cap J55 | 167 s (132 ms) |
| awds:239:hard | Into the Woods | 18 | — | — | — | cap J55 ; lost J25 | 14 s (41 ms) |
| awds:240:hard | Muck Amok! | 15 | — | — | — | cap J46 ; cap J46 | 28 s (55 ms) |
| awds:241:hard | Healing Touch | 15 | 9 | 5 | S | S 300 (J10, 100/100/100) ; S 300 (J9, 100/100/100) | 13 s (60 ms) |
| awds:242:hard | Crystal Calamity | 19 | — | — | — | lost J14 ; lost J21 | 57 s (191 ms) |
| awds:243:hard | Dark Ambition | 16 | — | — | — | lost J9 ; lost J8 | 9 s (138 ms) |
| awds:244:hard | Pincer Strike | 19 | — | — | — | lost J28 ; lost J23 | 156 s (259 ms) |
| awds:245:hard | Ring of Fire | 23 | — | — | — | lost J18 ; lost J18 | 102 s (133 ms) |
| awds:246:hard | Surrounded! | 18 | — | — | — | lost J10 ; lost J8 | 13 s (73 ms) |
| awds:247:hard | For the Future! | 18 | 44 | 131 | C | C 153 (J44, 52/30/71) ; lost J41 | 482 s (494 ms) |
| awds:248:hard | Means to an End | 24 | — | — | — | lost J24 ; lost J24 | 68 s (108 ms) |
| awds:249:hard | The Long March | 15 | — | — | — | cap J46 ; cap J46 | 26 s (86 ms) |
| awds:250:hard | Lash's Test | 13 | — | — | — | lost J20 ; lost J9 | 29 s (99 ms) |
| awds:251:hard | Spiral Garden | 22 | — | — | — | lost J48 ; lost J20 | 75 s (85 ms) |
| awds:252:hard | Victory or Death! | 21 | — | — | — | lost J3 ; lost J2 | 0 s (5 ms) |
| awds:253:hard | Lightning Strikes | 19 | — | — | — | lost J4 ; lost J3 | 2 s (26 ms) |
| awds:254:hard | Omens and Signs | 13 | — | — | — | lost J3 ; lost J3 | 1 s (25 ms) |
| awds:255:hard | Ring of Fire | 23 | — | — | — | lost J4 ; lost J3 | 1 s (29 ms) |
| awds:256:hard | Means to an End | 24 | 15 | 19 | A | A 263 (J15, 100/100/63) ; A 274 (J18, 100/100/74) | 15 s (40 ms) |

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

- DS campagne difficile : à finir (robot Impossible sur les échecs de Difficile) et à analyser ;
- AW2 campagne normale et difficile, AW1 campagne (et Advance Campaign), entraînements d'AW1, War Room d'AW1,
  d'AW2 et de DS ;
- missions à prouver à la main (liste ci-dessus) ;
- décisions du propriétaire : pars proposés, seconds fronts, commandement des alliés dont le joueur choisit le
  CO (le client les donne à l'ordinateur ; dans DS, voir l'analyse).
