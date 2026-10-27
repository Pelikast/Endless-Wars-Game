# Feuille de route

Objectif : un « Mario Maker » d'Advance Wars en PWA (tactile, souris/clavier, manette), règles fidèles d'AW1, AW2 et Dual Strike mélangeables, éditeur, partage, notes et classements. Principe « apporte ta propre ROM » : aucun asset des jeux dans le dépôt.

Priorités du propriétaire : fidélité des règles > éditeur + partage > classements (les trois sont liés).

## Décisions prises

- **Plateforme** : PWA uniquement (pas d'appli native). Framerate élevé réglable dans les menus (30/60/120/144/illimité).
- **Pile** : monorepo npm, TypeScript partout. Moteur pur et déterministe (`packages/engine`), partagé entre client et serveur. Client Vite + rendu WebGL (PixiJS). Backend Supabase (comptes, cartes, notes, classements, validation des parties).
- **Règles** : chiffres extraits des ROMs US (`tools/extract`, voir `docs/research/README.md`), commités dans `packages/engine/data`. Les ROMs ne sont jamais commitées sur les branches de travail.
- **Mélange des jeux** : une carte choisit un jeu de base (formules, comportement) et peut prendre chaque unité dans n'importe quel jeu ; les COs de tous les jeux sont disponibles (`"jeu:id"`, ex. `awds:sami`).
- **Règles personnalisées** (`packages/engine/src/custom.ts`) : chaque carte est soit en **règles exactes** (AW1, AW2 ou DS, et le jeu de chaque unité), soit en **règles personnalisées** : on part des règles exactes et on modifie ce qu'on veut. Modifiable : réglages généraux (chance, points de capture, réparation par jour, pouvoirs activés ou non, vitesse de la jauge), stats de chaque unité (coût, déplacement, type de déplacement, vision, carburant, munitions, portée, capacité, capture), tableau de dégâts case par case, étoiles et revenus des terrains, coûts de déplacement, et chaque CO (étoiles, bonus par classe d'unité, chance, contre-attaque, coûts, capture, tours…). Tout ce qui n'est pas modifié garde la valeur exacte du jeu.
  - `validateCustomRules` vérifie chaque valeur (bornes dans `LIMITS`, partagées avec l'éditeur) : le serveur doit l'appeler sur toute carte publiée.
  - `describeCustomRules` produit la liste des changements (« Tank, coût : 7000 → 6000 ») : c'est ce qu'affiche l'écran « Règles de cette carte » et le badge « Règles personnalisées » visible avant de jouer.
  - **Ergonomie exigée** (éditeur) : un interrupteur « Règles exactes / Personnalisées » ; des préréglages simples en premier (« Sans chance », « Capture rapide », « Sans pouvoirs ») ; puis des fiches par unité, terrain et CO avec la valeur d'origine affichée à côté, un bouton « rétablir » par champ et par fiche, et les modifications surlignées. Le tableau de dégâts s'édite comme une grille. Côté joueur : badge sur la carte et liste claire des changements, sans jargon.
- **Classements** : une partie = carte + graine + liste d'actions ; le serveur la rejoue avec le même moteur pour valider le score (jours, unités perdues, temps).
- **Traductions** : textes d'interface dans des fichiers de langue (fr, en, es, de, it, pt…). Les textes extraits de la ROM servent seulement de noms par défaut en anglais.

## État

- [x] Extraction des règles AW1 / AW2 / DS depuis les ROMs
- [x] Moteur : combat exact par jeu, déplacement, brouillard, capture, transport, fusion, ravitaillement, plongée, construction, pouvoirs (valeurs DS exactes), météo, victoire, rejouabilité
- [x] Règles personnalisées dans le moteur (application, validation, liste des changements)
- [ ] COs d'AW1 (codés en dur dans le code machine : à extraire du désassemblage)
- [ ] Vérifications listées dans `docs/research/README.md` (« Reste à vérifier »)
- [x] IA adverse v1 (`packages/ai`) : heuristique déterministe et honnête (respecte le brouillard), évalue chaque case et chaque action de chaque unité (attaque avec prévision et riposte, capture, ravitaillement, déplacement vers un objectif en évitant les zones dangereuses, retraite des unités abîmées), joue d'abord le meilleur coup du plateau, utilise les super pouvoirs, déploie ce qui contre le mieux les unités ennemies visibles. Branchée dans le client (Humain / Ordinateur par armée, vitesse réglable, calcul dans un Web Worker). **5 niveaux** : Facile (erreurs volontaires fréquentes, ignore le danger et la riposte, achats au hasard), Moyen (quelques erreurs, prudence partielle), Difficile (joueur glouton complet), Extrême (recherche : ses meilleurs coups sont simulés jusqu'à la fin du tour adverse), Impossible (recherche plus large, plusieurs simulations par coup, ~3 % de petites erreurs). Les simulations ne voient que les unités ennemies visibles et tirent leur propre chance : aucun niveau ne triche. Mesure des niveaux : `npx vitest run packages/ai/scripts/arena.test.ts` (variables PAIRS, SEEDS, TUNE). Résultats IA contre IA sur les 3 petites cartes de démo (camps alternés) : Moyen bat Facile 11/12, Difficile bat Moyen 22/30, Extrême bat Difficile 22,5/30 puis 13,5/18 ; Impossible contre Extrême seulement 10/18 (pas encore nettement au-dessus : à retravailler sur de plus grandes cartes, p. ex. celles des campagnes). À améliorer : transports, plongée, fusions, coordination, et un vrai test contre des joueurs humains pour calibrer
- [~] **Missions des jeux originaux** (`packages/rom`, détails des formats dans `docs/research/README.md`) : le joueur charge sa ROM sur l'accueil (« Charger une ROM », lue sur l'appareil, rien n'est envoyé) ; AW1 et AW2 sont lus (campagne, variantes difficiles / Advance Campaign, entraînement, salle de guerre, cartes versus : 197 cartes AW1, 208 AW2), gardés dans IndexedDB (`apps/web/src/rom/store.ts`), listés par jeu, groupe et chapitre, et lancés contre l'IA au niveau choisi avec la carte, les unités, armées, équipes, COs et brouillard d'origine. Les tables sont retrouvées par leur contenu et les pointeurs suivis (test « romhack »). Chaque mission affiche ce qui n'est pas reproduit ; celles qu'on ne peut pas finir sont marquées « Pas encore jouable ». **Dual Strike** lu aussi (fichier `.nds` : campagne normale et difficile dont les 5 batailles sur deux fronts, salle de guerre, versus : 253 cartes ; COs, partenaires de tag, équipes, météo, brouillard, objectif de propriétés). **Scripts AW2 et DS lus** : conditions de victoire (jours, structures, jointures, cases, type d'unité), production des usines (AW2), météo (DS). Reste : cartes perso des sauvegardes (.sav), modes Survie et Combat de DS, voir l'inventaire ci-dessous
- [x] Client PWA jouable (`apps/web`, deux joueurs sur le même appareil) : rendu PixiJS net, caméra glisser/pincer/molette, contrôles tactile, souris, clavier (flèches/ZQSD/WASD) et manette, menus d'actions complets, prévision de dégâts, zones de déplacement et d'attaque, achat d'unités, pouvoirs, brouillard, fin de tour, victoire, fiche d'infos (appui long / clic droit / I / Y), écran « Règles de cette carte », réglages (framerate 30/60/120/144/illimité, langue, compteur d'images), sauvegarde automatique de la partie (setup + actions rejoués), hors ligne (service worker généré au build), 3 cartes de démo dont une en règles personnalisées
- [ ] Extraction des assets côté navigateur depuis la ROM du joueur (sprites, palettes, sons), stockage local (IndexedDB), upscale HD par shader (pixel-art net + filtre optionnel type xBRZ)
- [ ] Éditeur de cartes (terrains, unités, choix des jeux par unité, COs, brouillard, météo, conditions de victoire, règles exactes ou personnalisées)
- [ ] Backend Supabase : comptes, publication/recherche de cartes, notes multicritères, validation des parties, classements par carte
- [~] Traductions de l'interface : fr et en complets (`apps/web/src/i18n`) ; es/de/it/pt à ajouter (copier `en.ts`, le typage signale les clés manquantes)

## Missions : inventaire de ce qui manque (campagnes normales AW1/AW2)

Moteur : `MapDef.objectives` (détruire des structures, briser les jointures, capturer des cases, atteindre une case, tenir jusqu'au jour N / gagner avant, protéger une unité, éliminer toutes les unités d'un type ; la déroute et la capture du QG comptent toujours) et `MapDef.events` (unités, fonds et météo au début d'un tour donné, éventuellement tous les N jours : renforts, usine). L'IA vise les objectifs (cases à atteindre ou capturer, jointures, structures) et défend ceux de l'ennemi ; le client les affiche (fiche de mission, écran du jour, « Règles de cette carte ») et annonce les arrivées.

- **AW2 : fait.** Les déclencheurs (`+04`) sont lus : conditions de victoire au jour N (Lash Out, Test of Time, T Minus 15, Two-Week Test, Neotanks!?, Sea of Hope, Sinking Feeling, Danger x 9, Final Front), destruction de structures (Andy's Time, Show Stopper, Drake's Dilemma, Foul Play, Sea Fortress, To the Rescue, Hot Pursuit, Final Front), jointures du tuyau (Liberation, Factory Blues, The Hunt's End, Great Sea Battle), cases à capturer (T Minus 15 ; Duty & Honor pour l'ennemi), case à atteindre (Nature Walk ; A Mirror Darkly pour l'ennemi). L'**usine** produit ses unités (table de l'IA). Toutes les missions de campagne AW2 sont jouables. Les « unités déployées par script » n'existaient pas : sans liste, la mission commence sans unités (chaque camp construit) ; les 8 missions de remplacement d'Orange Star ne sont plus listées qu'en difficile.
- **Reste AW2** : Sinking Feeling (« détruire toutes les unités d'un type », signalé ; le moteur a maintenant `eliminateType`, reste à reconnaître la fonction Thumb) ; dialogues (non reproduits, sans effet de jeu) ; fonds de départ (non trouvés : 0, revenu au premier tour).
- **AW1 : pas encore.** Andy Times Two! et The Final Battle! restent « Pas encore jouables » : leur carte n'a que deux camps alors que l'entrée liste 3–4 armées (Black Hole, la dernière, n'a ni unité ni propriété ; le script `0x1F` rend une seconde armée contrôlée par le joueur). Il faut trouver comment le jeu associe les camps de la carte aux armées. Conditions de victoire AW1 (`+34/+38`) non lues ; météo de départ (« Blizzard Battle! ») et fonctions écrivant `réglages+0x31` non identifiées ; COs d'AW1 remplacés par ceux d'AW2.

## Missions de Dual Strike : inventaire

Toutes les missions DS se chargent et se jouent contre l'IA (vérifié dans Chromium : chargement du `.nds`, tour du joueur, tour de l'IA, retour au joueur). Ce qui n'est pas reproduit (affiché avant la partie) :

- **Scripts : lus** (overlay 1, détails dans `docs/research/README.md`). Conditions de victoire et de défaite → `objectives` : jour N (Verdant Hills, Ring of Fire, Surrounded!, Means to an End, seconds fronts compris), structures à détruire (Victory or Death!, Snow Hunters, Omens and Signs, Healing Touch, Crystal Calamity, For the Future!, Means to an End), cases (Muck Amok!, Surrounded!), nouvel objectif `eliminateType` (The New Black : garder de l'infanterie ; Black Boats Ahoy! : garder la barge). Changements de météo à jour fixe → événements (Frozen Fortress, Pincer Strike, Healing Touch). Les scripts DS ne déploient **aucun renfort** et ne fixent pas de fonds (vérifié : aucune commande pour ça). Restent signalés : chronos de temps réel (Reclaim the Skies 30 min, Crystal Calamity 50 min), identifiant 50 de Crystal Calamity, effets (Oozium tous les 6 jours dans Means to an End, arrêt du volcan de Ring of Fire, météo sur condition de Dark Ambition, tâche inconnue de Victory or Death!). Objectif de propriétés lu dans l'en-tête (Spiral Garden : 15).
- **Tag (deux COs)** : le moteur ne joue que le CO de front. Partenaire imposé dans : Tag Battle, Victory or Death!, Lightning Strikes, Frozen Fortress, Verdant Hills, Omens and Signs, Into the Woods, Muck Amok!, Healing Touch, Crystal Calamity, Dark Ambition, Pincer Strike, Ring of Fire, Surrounded!, Means to an End, The Long March ; salle de guerre : Jelly Island, Whiplash, Silo Nation, Risky Duo, Helix Peninsula et leurs versions « DS ».
- **Deux fronts** (les deux cartes sont listées et se jouent séparément) : Victory or Death!, Lightning Strikes, Omens and Signs, Ring of Fire, Means to an End.
- **Structures** : **faites** (minicanons, Black Cannon, Black Crystal et Black Obelisk qui soignent, volcan de Ring of Fire). Grand Bolt : ses points faibles s'attaquent et se détruisent (objectif de Means to an End), ses tirs ne sont pas reproduits (ils ne viennent pas des scripts de carte : origine à trouver dans le code). Missions concernées : minicanons (Max Attacks difficile, Neverending War difficile, Snow Hunters, Omens and Signs, Muck Amok!, Dark Ambition, For the Future!, second front de Victory or Death!, salle de guerre Watery Downs et Fortress Isle), Black Crystal (Victory or Death!, Healing Touch, For the Future!, second front de Means to an End), Black Cannon et Black Obelisk (Crystal Calamity ; Obelisk aussi For the Future!), volcan (Ring of Fire), Grand Bolt (Means to an End). Plates-formes de missiles et forteresses : décor sans PV dans le jeu aussi.
- **Unités omises** : Oozium (absent du moteur ; Into the Woods, Muck Amok!, Crystal Calamity, Ring of Fire, Means to an End, et en difficile Pincer Strike, For the Future!) ; unités dans un transport (Omens and Signs 7, Pincer Strike 1).
- **Risky Vale** (salle de guerre) : jouable ; les ennemis n'ont au départ que des bases, construisent, et sont mis en déroute à la perte de leur dernière unité (cas limite non géré : si le joueur prend toutes leurs bases avant qu'ils aient construit, la partie ne se termine pas).
- Non listés : Survie (36 cartes, règles propres), Combat (mini-jeu), salles de création (sauvegarde).

## Client web (`apps/web`)

- Lancer : `npm install` puis `npm run dev` (http://localhost:5173). Build : `npm run build` (dossier `apps/web/dist`, chemins relatifs, se sert depuis n'importe quel hébergement statique). `npm run build:single -w apps/web` produit une page unique (`dist-single/awm.html`).
- Architecture : `@awm/ai` = options d'action partagées (`options.ts`) et IA (`ai.ts`) ; `game/` = logique sans graphisme (sélection, menus, actions possibles, testée) ; `render/theme.ts` = **seul endroit qui dessine tuiles et unités** (thème provisoire à remplacer par les sprites de la ROM) ; `render/board.ts` = couches, surbrillances, animations à temps réel (indépendantes du framerate) ; `input/` = tactile/souris, clavier, manette, tous branchés sur les mêmes appels du contrôleur ; `ui/` = interface HTML par-dessus le canevas.
- Cartes de démo générées depuis de l'ASCII : `python3 apps/web/scripts/genmaps.py apps/web/src/maps`.
- À reprendre plus tard : le jeu de base choisi sur l'accueil remplace celui de la carte ; pas d'animation de combat ni de son ; menu « Lancer » (silo) sans limite de portée (comme le moteur) ; pas encore d'abandon dans le menu.

## Prochaine étape suggérée

Missions : (1) ~~scripts de Dual Strike~~ (fait, session 1) ; (2) AW1 : armées d'Andy Times Two! et The Final Battle!, conditions `+34/+38` ; (3) tag battles DS et Oozium dans le moteur ; (4) cartes perso des sauvegardes. Pour tester : ROMs dans `roms/` (ignoré par git), `npx vitest run` dans `packages/rom`. Ensuite : vrais sprites depuis la ROM (nouveau thème derrière `BoardTheme`), puis éditeur de cartes.

## Journal des sessions (mode autonome, budget : voir CLAUDE.md)

Coûts estimés à partir du 27/10/2026 (il restait alors ≈ 177 $ sur 250 $ ; s'arrêter vers 190 $ cumulés).

| # | Date | Travail | Coût estimé | Cumul |
|---|---|---|---|---|
| 0 | 27/10/2026 | Scripts AW2 (objectifs, usine), moteur objectifs/événements, IA, client | (avant le mode autonome) | 0 $ |
| 1 | 27/10/2026 | Scripts DS (overlay 1) → objectifs et météo ; objectif `eliminateType`, événements de météo ; Risky Vale jouable | ≈ 12 $ | ≈ 12 $ |

Ordre de travail prévu (à ajuster) :
1. ~~Scripts de Dual Strike~~ (fait en session 1 ; restent les chronos de temps réel, l'Oozium, l'arrêt du volcan, les tirs du Grand Bolt).
2. AW1 : armées d'Andy Times Two! / The Final Battle!, conditions de victoire `+34/+38`, météo de départ ; COs d'AW1 (désassemblage).
3. Tag battles de DS (deux COs, pouvoir de tag) et Oozium dans le moteur.
4. Cartes perso des sauvegardes (.sav) AW1/AW2/DS.
5. Assets depuis la ROM du joueur (sprites, palettes) dans un nouveau thème derrière `BoardTheme`.
6. Éditeur de cartes (terrains, unités, structures, objectifs, événements, règles).
7. Backend (comptes, publication, notes, classements) : demander au propriétaire le service et les identifiants avant de commencer.
8. Traductions es/de/it/pt.

