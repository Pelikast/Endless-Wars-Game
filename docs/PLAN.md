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
- [ ] Missions des campagnes AW1 / AW2 / DS extraites dans le navigateur depuis la ROM du joueur (rien dans le dépôt), y compris depuis les romhacks (suivre les pointeurs des tables) ; cartes perso des sauvegardes (.sav) ; structures spéciales (Black Cannon, Laser, Minicanons, Obelisk, cristaux, volcans…), conditions et renforts des missions. ROMs de travail : branche `rom-dumps`
- [x] Client PWA jouable (`apps/web`, deux joueurs sur le même appareil) : rendu PixiJS net, caméra glisser/pincer/molette, contrôles tactile, souris, clavier (flèches/ZQSD/WASD) et manette, menus d'actions complets, prévision de dégâts, zones de déplacement et d'attaque, achat d'unités, pouvoirs, brouillard, fin de tour, victoire, fiche d'infos (appui long / clic droit / I / Y), écran « Règles de cette carte », réglages (framerate 30/60/120/144/illimité, langue, compteur d'images), sauvegarde automatique de la partie (setup + actions rejoués), hors ligne (service worker généré au build), 3 cartes de démo dont une en règles personnalisées
- [ ] Extraction des assets côté navigateur depuis la ROM du joueur (sprites, palettes, sons), stockage local (IndexedDB), upscale HD par shader (pixel-art net + filtre optionnel type xBRZ)
- [ ] Éditeur de cartes (terrains, unités, choix des jeux par unité, COs, brouillard, météo, conditions de victoire, règles exactes ou personnalisées)
- [ ] Backend Supabase : comptes, publication/recherche de cartes, notes multicritères, validation des parties, classements par carte
- [~] Traductions de l'interface : fr et en complets (`apps/web/src/i18n`) ; es/de/it/pt à ajouter (copier `en.ts`, le typage signale les clés manquantes)

## Client web (`apps/web`)

- Lancer : `npm install` puis `npm run dev` (http://localhost:5173). Build : `npm run build` (dossier `apps/web/dist`, chemins relatifs, se sert depuis n'importe quel hébergement statique). `npm run build:single -w apps/web` produit une page unique (`dist-single/awm.html`).
- Architecture : `@awm/ai` = options d'action partagées (`options.ts`) et IA (`ai.ts`) ; `game/` = logique sans graphisme (sélection, menus, actions possibles, testée) ; `render/theme.ts` = **seul endroit qui dessine tuiles et unités** (thème provisoire à remplacer par les sprites de la ROM) ; `render/board.ts` = couches, surbrillances, animations à temps réel (indépendantes du framerate) ; `input/` = tactile/souris, clavier, manette, tous branchés sur les mêmes appels du contrôleur ; `ui/` = interface HTML par-dessus le canevas.
- Cartes de démo générées depuis de l'ASCII : `python3 apps/web/scripts/genmaps.py apps/web/src/maps`.
- À reprendre plus tard : le jeu de base choisi sur l'accueil remplace celui de la carte ; pas d'animation de combat ni de son ; menu « Lancer » (silo) sans limite de portée (comme le moteur) ; pas encore d'abandon dans le menu.

## Prochaine étape suggérée

Campagnes (décision du propriétaire : après l'IA) : localiser les tables de cartes et de missions dans les trois ROMs (branche `rom-dumps`), écrire l'extracteur en TypeScript exécuté dans le navigateur, puis ajouter au moteur les structures spéciales et les règles des missions. Ensuite : vrais sprites depuis la ROM (nouveau thème derrière `BoardTheme`), puis éditeur de cartes.
