# Feuille de route

Objectif : un « Mario Maker » d'Advance Wars en PWA (tactile, souris/clavier, manette), règles fidèles d'AW1, AW2 et Dual Strike mélangeables, éditeur, partage, notes et classements. Principe « apporte ta propre ROM » : aucun asset des jeux dans le dépôt.

Priorités du propriétaire : fidélité des règles > éditeur + partage > classements (les trois sont liés).

## Décisions prises

- **Plateforme** : PWA uniquement (pas d'appli native). Framerate élevé réglable dans les menus (30/60/120/144/illimité).
- **Pile** : monorepo npm, TypeScript partout. Moteur pur et déterministe (`packages/engine`), partagé entre client et serveur. Client Vite + rendu WebGL (PixiJS). Backend Supabase (comptes, cartes, notes, classements, validation des parties).
- **Règles** : chiffres extraits des ROMs US (`tools/extract`, voir `docs/research/README.md`), commités dans `packages/engine/data`. Les ROMs ne sont jamais commitées sur les branches de travail.
- **Mélange des jeux** : une carte choisit un jeu de base (formules, comportement) et peut prendre chaque unité dans n'importe quel jeu ; les COs de tous les jeux sont disponibles (`"jeu:id"`, ex. `awds:sami`).
- **Classements** : une partie = carte + graine + liste d'actions ; le serveur la rejoue avec le même moteur pour valider le score (jours, unités perdues, temps).
- **Traductions** : textes d'interface dans des fichiers de langue (fr, en, es, de, it, pt…). Les textes extraits de la ROM servent seulement de noms par défaut en anglais.

## État

- [x] Extraction des règles AW1 / AW2 / DS depuis les ROMs
- [x] Moteur : combat exact par jeu, déplacement, brouillard, capture, transport, fusion, ravitaillement, plongée, construction, pouvoirs (valeurs DS exactes), météo, victoire, rejouabilité
- [ ] COs d'AW1 (codés en dur dans le code machine : à extraire du désassemblage)
- [ ] Vérifications listées dans `docs/research/README.md` (« Reste à vérifier »)
- [ ] IA adverse (indispensable pour jouer les cartes en solo et pour les classements)
- [ ] Client PWA : rendu de la carte, contrôles tactile/souris/clavier/manette, menus, réglage du framerate
- [ ] Extraction des assets côté navigateur depuis la ROM du joueur (sprites, palettes, sons), stockage local (IndexedDB), upscale HD par shader (pixel-art net + filtre optionnel type xBRZ)
- [ ] Éditeur de cartes (terrains, unités, choix des jeux par unité, COs, brouillard, météo, conditions de victoire)
- [ ] Backend Supabase : comptes, publication/recherche de cartes, notes multicritères, validation des parties, classements par carte
- [ ] Traductions de l'interface

## Prochaine étape suggérée

Client PWA jouable (rendu, contrôles, menus) sur des sprites provisoires simples, puis extraction des vrais sprites depuis la ROM du joueur.
