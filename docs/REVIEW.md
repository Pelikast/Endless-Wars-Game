# Revue complète du dépôt (session de revue, 28/10/2026)

Objectif : un dépôt propre, lisible, sûr et évolutif, **sans changement de comportement visible**
(aucune nouvelle fonctionnalité, aucune modification des règles du jeu). Ce document tient
l'état initial, le plan par lots, les invariants, les bugs trouvés et corrigés, les refactorisations,
les points de sécurité et ce qui reste à faire.

## État initial

- Branche `claude/great-cori-0k20w7` au commit `7fb21ea`. `npm run typecheck` vert, `npm test` vert
  (sans ROM : 38 tests ROM sautés ; avec les ROMs de `roms/` : tout vert aussi).
- Monorepo npm, TypeScript strict (`noUncheckedIndexedAccess`), ≈ 32 600 lignes de TS :
  `packages/engine` 4 635, `packages/ai` 1 550, `packages/rom` 7 522, `packages/online` 1 229,
  `apps/web` 17 486 (dont ≈ 4 550 de traductions), `supabase/functions` 148.
- Dépendances entre paquets : `engine` ← `ai` ← `online` ← `web` ; `rom` ← `web` (`rom` ne dépend que
  d'`engine`). Les fonctions edge embarquent `online` + `ai` + `engine` (`npm run build:functions`).
  Dans `apps/web/src`, le graphe d'imports est en couches (brand, i18n, render, game, editor, rom, ui,
  main) sans cycle repéré.
- Qualité déjà bonne : 10 `any` en tout, aucun `@ts-ignore`, pas de `eslint-disable`, peu de duplication
  (deux fenêtres répétées : `rom/m4a.ts`/`rom/sseq.ts` 605-612/573-581 et `rom/aw1.ts`/`rom/aw2.ts` 46-56/43-54).
- Points faibles repérés :
  - **Fichiers trop gros / responsabilités mêlées** : `apps/web/src/ui/editor-ui.ts` (1 441 lignes, une
    classe ; `key()` fait ≈ 300 lignes), `apps/web/src/main.ts` (1 112 lignes : état global en `let`,
    deux classes d'écran, câblage des ROMs, historique, démarrage), `apps/web/src/render/battle-scene.ts`
    (1 073), `packages/ai/src/ai.ts` (846), `packages/engine/src/game.ts` (751, `doMove` ≈ 140 lignes).
  - **Assertions non nulles** nombreuses (`!`) : `rom/sseq.ts` 44, `engine/game.ts` 32, `ai/ai.ts` 32,
    `rom/m4a.ts` 31… À remplacer quand une garde existe déjà, sans changer le flux.
  - **Exports jamais utilisés ailleurs** (liste brute par nom, à vérifier) : `engine` `tagStars`,
    `combatRole`, `comTowers`, `dialogueCondHolds`, `structureCore`, `structureActsFor`, `spawnUnit`,
    `moveBudget` ; `online` `setupMap`, `MAX_*` ; `rom` `readDsBackdrop`, `blz`, `findTextBanks`,
    `dsFace`, `readDialogueScript`, `checkPlayable` ; `web` `customValue`, `formatTime`, `touchFirst`,
    `pixelUrl`, `frameRows`, `buildEmblem`, `drawMap`, `pingPong`, `mapThumbnail`, `drawArrow`,
    `missionSource`, `clearMissions`, `pickFiles`, `droppedFiles`. Les types exportés font partie de l'API
    et restent.
  - **Sécurité** : client REST Supabase sans SDK (`packages/online/src/supabase.ts`) ; RLS complètes sur
    `profiles`, `maps`, `ratings`, `runs`, `reports` ; fonctions SQL `security definer` ; fonctions edge
    (`publish-map`, `submit-run`) avec la clé service_role côté serveur seulement ; aucun secret dans le
    dépôt (la clé anon de `apps/web/.env.production` est publique par conception). À vérifier en détail :
    validation des entrées des fonctions edge (`cleanMeta(body.meta as never)`), encodage des paramètres
    d'URL PostgREST, `ilike` non échappé dans `search_maps`, limites de taille, CORS.
  - **Chemins coûteux** : IA (`distanceField`, `danger`, `rollout`) ; rendu (`board.ts`, `battle-scene.ts`)
    ; extraction (`art.ts`, `sseq.ts`, `m4a.ts`). Aucune optimisation ne sera revendiquée sans mesure.

## Invariants (à ne jamais casser)

1. **Déterminisme du moteur et de l'IA** : parties classées rejouées et vérifiées sur le serveur
   (`packages/online/src/validate.ts`). Même ordre des appels au générateur aléatoire (`rng.ts`), mêmes
   arrondis, mêmes choix de l'IA. Étalons : `scratchpad/golden/replay.ts` (hachage coup par coup de
   parties IA contre IA sur les cartes de démo et ≈ 30 missions des trois ROMs, 5 graines/niveaux) et
   `scratchpad/golden/extract.ts` (hachage de tout ce que `readRom` renvoie). Toute différence = régression.
2. **Données des joueurs** : formats de sauvegarde (`awm.settings`, `awm.save` du localStorage,
   `awm-online-local`, `awm-online-session`, `awm-published`), IndexedDB `awm-maps` et `awm-rom`
   (magasins `roms`, `romBytes`), OPFS, identifiants `@awm/*`, format `MapDef` / `.awm.json`
   (`formatVersion`). Si l'extraction des ROMs change de résultat : incrémenter la version du lecteur
   concerné (`EXTRACT_VERSION`).
3. **Base de données** : jamais de suppression de données ; toute modification du schéma = nouvelle
   migration `supabase/migrations/<horodatage>_<nom>.sql`.
4. **Points d'accroche des tests et outils** : `window.awm` (et `awmMusic`, `awmOnline`, `awmEditor`),
   `.romfile`, `[data-cmd="play"]`, `[data-entry=…]`, `.ew-progress` (+ classe `busy`), `.mapcard`, les
   104 valeurs `data-cmd`, les `data-*` lus par les tests ; titre, menu, écran d'importation.
5. **iOS** : pas d'attribut `accept` sur les champs de fichier (`acceptAttr` dans `ui/import-screen.ts`).
6. Jamais de ROM ni de données extraites dans le dépôt ; jamais rien des branches privées du dépôt d'origine.
7. Pas de nouvelle dépendance lourde ; pas de pull request ; pas de push sur `production`.
8. Si le moteur, l'IA ou `packages/online` changent : **redéployer les fonctions edge**.

## Lots (ordre), consignes communes et critères d'acceptation

Consignes communes à chaque lot : d'abord les bugs, puis la structure, puis le style ; comportement
visible inchangé ; pas de renommage d'export public sans mettre à jour tous les appelants du dépôt
(`grep -rn` sur tout le monorepo) ; commentaires en anglais, précis, sans paraphrase du code ; aucune
dépendance ajoutée ; `npm run typecheck` et les tests du paquet verts ; rapport : changements et raisons,
points vus non corrigés, résultats des vérifications.

| Lot | Périmètre | Vérifications propres |
| --- | --- | --- |
| A | `packages/engine` | tests du paquet ; étalon `replay.ts` identique |
| B | `packages/rom` | tests du paquet avec ROMs ; étalon `extract.ts` identique (sinon version du lecteur) |
| C | `packages/online` + `supabase/` (fonctions edge, migrations) | tests du paquet ; `npm run build:functions` ; nouvelle migration seulement si nécessaire |
| D | `packages/ai` (après A) | tests du paquet ; étalon `replay.ts` identique |
| E | `apps/web` rendu et audio (`render/`, `audio/`, `brand/`) | typecheck, tests web |
| F | `apps/web` interface et démarrage (`ui/` sauf éditeur, `main.ts`, `settings.ts`, `game/`, `rom/`, `online/`, `input/`) | typecheck, tests web, essai Playwright |
| G | `apps/web` éditeur (`editor/`, `ui/editor-ui.ts`, `render/editor-board.ts`) | typecheck, tests web |
| H | Fin : suite complète, builds, essai en vrai, documentation | `npm test`, `npm run build`, `build:single`, `build:functions`, Playwright |

Critères d'acceptation d'un lot : typecheck et tests verts ; étalons identiques (A, B, D) ; diff relu par
l'orchestrateur (régressions, hors périmètre, choix discutables) ; un commit par lot, poussé.

## Risques

- Une « simplification » du moteur ou de l'IA qui change l'ordre des tirages ou un arrondi : couverte par
  les étalons et les tests de rejeu, mais seulement sur les positions jouées ; relecture attentive des
  diffs de `combat.ts`, `game.ts`, `powers.ts`, `ai.ts`.
- Une refonte de `main.ts` qui casse l'historique du navigateur ou les points d'accroche Playwright :
  essai en vrai en fin de session.
- Les agents travaillent dans des copies (worktrees) : conflits à l'intégration limités par des périmètres
  disjoints.

## Bugs trouvés et corrigés

### Lot A — `packages/engine` (commit `cb8df07`, fusion `599b51b`)

- **Mineur, `applyAction`** : un type d'action inconnu était ignoré en silence et un `then` inconnu
  valait « attendre » ; les actions venant du réseau (parties classées) passaient donc comme des coups
  nuls. Les deux lèvent `ActionError` (test ajouté).
- **Mineur, `validateCustomRules`** : un `null` dans `custom.units.X` ou `custom.cos.X` faisait planter
  `parseMapFile` (`TypeError` au lieu de `MapFileError`, donc plantage de l'import dans l'éditeur).
  Signalé comme erreur « must be an object » (test ajouté).
- Vu, non corrigé (décisions de règles ou de format, hors périmètre d'une revue) : `parseMapFile` garde
  `objectives` et `structures.targets` presque tels quels (un objectif `capture` sans `tiles` fait lever
  un `TypeError` dans `mapIssues`) ; la déroute n'est vérifiée qu'après un combat ou un engloutissement
  (une dernière unité perdue par carburant, Black Bomb ou fusion ne fait pas perdre) ; l'attaque d'une
  jointure n'émet pas d'événement ; un type d'unité inconnu lève `Error` et non `ActionError`.

### Lot B — `packages/rom` (commit `4d19274`, fusion `d07d572`)

Aucun résultat d'extraction ne change (étalons `extract.ts` et rendu des aides client identiques,
`EXTRACT_VERSION` inchangé) : les corrections ne concernent que des ROMs abîmées ou modifiées.

- **Majeur, `sound.ts` `Sdat`** : les compteurs d'entrées de l'archive étaient crus sur parole ; un
  compteur abîmé construisait un tableau de 4 milliards d'entrées (plantage mémoire que le `try/catch`
  de `readRom` ne rattrape pas). Compteurs bornés à ce que l'archive peut contenir.
- **Majeur, `sseq.ts`** : une piste qui saute ou boucle sans jamais attendre tournait sans fin dans un
  seul tick (gel du synthétiseur). Garde de 10 000 commandes par tick (comme `renderM4a`).
- **Mineur** : `nds.ts` `arm9()` (adresse de fin incohérente → découpe négative ou tampon de 16 Mo) ;
  `bytes.ts` `u16/u32` à décalage négatif (`RangeError` au lieu de 0, comme `u8`) ; `ui.ts` `resParts`
  (flux LZ77 tronqué rempli de zéros → `null`) ; `thumb.ts` (`mov pc, rm` traité comme écriture de
  registre et non comme retour) ; `m4a.ts` `SparseMemory` triait en place le tableau `segments` du kit
  stocké (copie triée).
- 8 tests de robustesse ajoutés (`test/robustness.test.ts`), tous en échec sur l'ancien code.
- Vu, non corrigé : les cartes perso d'AW1 lues d'une sauvegarde reçoivent des COs `aw2:*` (corriger
  change le résultat de `readSave` → version du lecteur à incrémenter, et perte des cartes déjà
  importées) ; adresses US codées en dur dans `sound.ts` ; clé `"…:undefined"` possible dans `dsart.ts`
  pour les bits propriétaire 4-7 ; arrondi `* 8.226` de `paintBattleFrame` différent selon le type de
  tableau ; tableaux partagés entre variantes normale/difficile d'AW1.

### Lot D — `packages/ai` (commits `0e54cb9`, `901a1c4`, `44381fe`, fusion `e725ca9`)

Aucune décision ne change (étalon de rejeu identique ; nouveau test qui épingle les premiers coups de
chaque niveau sur la carte d'essai : toute dérive casserait la vérification des parties classées).

- **Mineur** : commentaire d'en-tête faux (« aucun hasard » : les erreurs des niveaux faibles et la
  chance des recherches viennent de générateurs dérivés de l'état) ; commentaire de `Context` sur le
  mauvais champ ; paramètres jamais passés (`danger(ignore)`, `aiRandom(salt)`) ; `fogSafe` plantait sur
  une unité inconnue (laissée au moteur maintenant) ; `objectiveUnits[i]!`.
- Vu, non corrigé (changerait les décisions) : `quickTurn` garde un seul contexte pour tout un tour
  simulé (ennemis morts encore ciblés) ; clé de cache FNV 32 bits de `distanceField` (collision
  théorique) ; `rollout` avale toute exception ; la cargaison des transports ennemis visibles est comptée
  dans le brouillard ; `visibleUnitAt` linéaire par case (`options.ts`, partagé avec l'interface).

### Lot G — éditeur de cartes (commits `b6656e5`, `d2bfdfb`, `d2e4501`, `f1b4240`, fusion `b432461`)

- **Majeur** : le pinceau pouvait désigner un joueur disparu (joueur retiré, ajout annulé) ; peindre
  une propriété écrivait ce propriétaire et `parseMapFile` refusait ensuite le fichier exporté.
  `Editor.fitToMap()` après chaque changement : propriétaires, calque d'événement, objectif pointé,
  curseur ramenés dans la carte.
- **Majeur** : carte nouvelle ou chargée avec le pinceau QG → QG neutre (le pinceau n'offre pas de QG
  neutre) ; propriétaire 0 maintenant.
- **Mineur** : `removePlayer` ignorait le joueur `of` des scènes jauge/pouvoir ; Ctrl+Z pendant un
  glisser perdait le trait en cours ; lire un calque d'événement ajoutait `units: []` hors de tout pas
  d'annulation ; `putMap` copiait la carte à l'ouverture d'IndexedDB et non à l'appel ; focus perdu quand
  un `select` changeait au clavier/manette ; retirer un objectif pendant le pointage passait au suivant ;
  champ de taille vide → carte réduite au minimum ; jour d'événement > 999 perdu à l'export (borné
  1-99) ; indices du panneau Dialogues après suppression/déplacement ; `accept` codé en dur sur le champ
  de fichier de carte (→ `acceptAttr`, règle iOS) ; minuterie du toast non effacée par `destroy()`.
- 12 tests ajoutés (32 dans `editor.test.ts`). Harnais temporaire à faux DOM : 135 états
  (HTML, carte, état) identiques avant/après la refonte.
- Vu, non corrigé : Échap n'atteint pas un champ de panneau ayant le focus (`input/keyboard.ts`
  ignore les touches dans INPUT/SELECT/TEXTAREA) ; l'annulation peut changer l'objectif pointé ;
  bornes des champs objectif/événement non appliquées (le format les accepte) ; `mirrorMap` laisse
  objectifs, renforts et dialogues en place (documenté).

### Lot E — client : `render/`, `audio/`, `brand/`, `scripts/` (fusion `2fd7d9c`)

- **Majeur, `audio/music.ts` `load()`** : un rechargement (import d'une ROM, nouveau chargement au
  démarrage pendant qu'un rendu était en cours) tuait l'ancien worker mais gardait sa liste d'attente ;
  toute demande suivante du même morceau ou bruitage rejoignait cette liste et restait muette jusqu'au
  rechargement de la page. Les attentes sont soldées (`null`) et vidées quand le worker est remplacé.
- **Mineur, `audio/music.ts`** : mauvais son au tir d'une structure (`s.structures[e.structure]` alors
  que `e.structure` est un identifiant = indice + 1 : son de la structure suivante, ou `cannon` pour la
  dernière). Logique déplacée dans `audio/effects.ts` (pure, testée). **Seul changement audible du lot.**
- **Mineur, `brand/logo-view.ts`** : onglet masqué pendant l'entrée du logo → brillance sur un logo à
  moitié dessiné ; masqué entre l'entrée et la première brillance → plus de brillances du tout.
  Logo redessiné une fois par pas d'animation (83 ms) au lieu de chaque image (60-144 par s).
- Vu, non corrigé : les textures de `rom-theme.ts` ne sont pas détruites quand le thème change
  (fuite GPU à chaque changement du réglage graphismes ; demande un `destroy` sur `BoardTheme` appelé par
  `main.ts`) ; `BoardView` sans `destroy()` (le `root` Pixi est détruit avec ses enfants) ; `Music.load()`
  ne relance que le morceau nommé, pas celui de la partie en cours.

### Lot F — client : `main.ts`, `ui/`, `game/`, `rom/`, `online/`, `input/`, `settings.ts` (fusion `8917c37`)

- **Mineur (connu)** : la page unique enregistrait un service worker `sw.js` inexistant (erreur 404 dans
  la console à chaque chargement) ; enregistré seulement hors mode `single`.
- **Majeur** : une réponse tardive de l'écran « En ligne » (Retour pendant le chargement de la liste)
  redessinait dans la racine partagée et effaçait le menu ; garde `closed` sur `OnlineScreen`, l'écran
  d'importation (import encore en cours) et `GameUI` (résultat classé tardif).
- **Majeur** : un réglage stocké abîmé (`aiSpeed: "toString"`, test par `in`) donnait une fonction comme
  pause de l'IA : l'ordinateur ne jouait plus jamais ; même défaut pour `lang`. `loadSettings` valide
  chaque champ ; `loadGame` refuse une sauvegarde sans la forme d'une partie (avant : « Continuer »
  affiché puis plantage) ; `awm-published` abîmé ne lève plus de `TypeError`.
- **Majeur** : une archive zip abîmée pouvait laisser une ROM tronquée sur l'appareil (entrée coupée,
  hors archive, qui ne se décompresse pas ou de taille fausse → `RomError('unknown')` maintenant).
- **Mineur** : scène de dialogue dont toutes les répliques échouent à leurs conditions → fenêtre vide
  qui bloquait la partie jusqu'à un toucher (passe comme vue) ; connexions IndexedDB laissées ouvertes
  dans `rom/store.ts` après une transaction en échec (bloquaient la prochaine montée de version) →
  `rom/db.ts` commun à `files.ts` et `store.ts`, `transact()` ferme toujours, plus d'enregistrement
  caché « importer store.ts d'abord » ; courses entre écrans (titre/menu asynchrones apparaissant
  par-dessus un écran ouvert entre-temps ; « Continuer » de l'importation attend le rechargement des
  kits) ; sauvegarde illisible : le menu reste et l'erreur est journalisée ; sauvegarde tardive de
  l'éditeur écrasant la carte ouverte ensuite ; promesses sans `catch` (erreurs de stockage affichées
  sur la ligne d'état des ROMs) ; minuterie d'appui long non effacée au changement d'écran ; `rank` du
  classement non échappé ; sélecteur de focus via `CSS.escape`.
- 15 tests ajoutés (`settings.test.ts`, `rom-db.test.ts`, `history.test.ts`, zips abîmés, scène vide) ;
  essais Playwright : scénario complet sans erreur console, Retour partie → menu → titre, Continuer,
  `?dev=norom`, réglage conservé après rechargement, page En ligne.
- Vu, non corrigé : `confirm()` pour retirer une ROM ou supprimer une carte (bloqué par certaines pages
  hôtes) ; `Session.apply` copie tout l'état à chaque action (non mesuré) ; tout changement de réglage
  recharge tous les kits graphiques ; `querySelector(...)!` sur un balisage construit deux lignes plus
  haut (titre, menu, dialogue).

### Lot C — `packages/online`, `supabase/` (commits `47b1415`, `d8b91b6`, `848b83c`, `4e01cc7`)

- **Majeur, SQL** : un joueur pouvait noter sa propre carte (la règle d'insertion l'interdisait, mais la
  règle de mise à jour ne vérifiait que `user_id` : noter une autre carte puis déplacer la note sur la
  sienne). Migration `20261028200000_review_fixes.sql` : la règle de mise à jour refuse aussi sa carte.
- **Mineur, SQL** : moyennes périmées quand une note changeait de carte (`refresh_map_ratings` ne
  rafraîchissait qu'une carte) ; `search_maps` : `%` et `_` tapés par l'utilisateur agissaient comme
  jokers, texte non borné (coupé à 200 caractères maintenant).
- **Majeur, `validate.ts`** : une action mal formée (`move` sans `then`, chemin qui n'est pas un tableau)
  faisait planter `verifyRun` (500 côté serveur, partie laissée `started`, lot `verify:pending`
  interrompu) ; renvoie `illegal` désormais.
- **Mineur, `validate.ts`** : clés héritées (`constructor`, `toString`) acceptées comme CO.
- **Majeur, `submit-run`** : courses entre appels parallèles (actions écrasées après un point de reprise),
  erreurs d'écriture ignorées (réponse `ok:true` sans rien d'enregistré si la limite de 4 Mio était
  dépassée). La première requête prend la partie en une écriture conditionnelle (`started → pending`),
  les suivantes n'écrivent que tant qu'elle est `pending`, chaque erreur est remontée.
- **Mineur, fonctions edge** : `runId`/`id` doivent être des UUID (avant : un `id` non texte créait une
  nouvelle carte en silence), listes de COs bornées (16), corps JSON obligatoirement un objet, corps > 16 Mio
  refusé (413), carte trop grosse → `invalid/size` au lieu d'un 500, compteur journalier avant les
  vérifications coûteuses.
- **Mineur, `verify-pending.ts`** : écriture conditionnée à `status=pending` (plus de course avec la
  fonction), `finished_at` renseigné (le classement affichait `at` nul), une partie cassée n'arrête plus
  le lot, lignes typées, ids encodés, script inclus dans le typecheck.
- **Mineur, `SupabaseService`** : rafraîchissement du jeton partagé entre appels concurrents (un jeton de
  rafraîchissement ne se dépense qu'une fois), panne réseau/serveur pendant le rafraîchissement ne
  déconnecte plus, session stockée validée à la lecture, `verifyCode` ne laisse plus d'état à moitié
  connecté, ids encodés dans toutes les requêtes, second signalement d'une carte ignoré (409) au lieu d'un
  message brut « duplicate key ». Décision de l'orchestrateur : le client n'utilise pas `on_conflict`
  (qui aurait exigé la nouvelle politique avant toute publication) ; il ignore le 409.

## Refactorisations

- **Lot A** : `game.ts` 751 → 443 lignes ; modules internes `turn.ts` (début/fin de tour : carburant,
  revenus, réparations, ravitaillement, événements), `outcome.ts` (déroute, défaite, objectifs, limites),
  `attack.ts`, `units.ts`, `errors.ts` ; suites de `doMove` en fonctions nommées ; doublons retirés
  (`fuelRateFor` = `fuelRate`, `unitOn` = `unitAt`, « cible inerte » des jointures et structures →
  `objectTarget`) ; `tileAt` ; `export` retiré de neuf noms utilisés dans leur seul fichier ; la plupart
  des `!` de `game.ts` remplacés par des gardes existantes.
- **Lot D** : `ai.ts` 846 lignes → `levels.ts`, `context.ts`, `goals.ts`, `moves.ts`, `build.ts`,
  `ai.ts` (évaluation, rollouts, décision) ; déplacement pur (seuls imports et `export` diffèrent).
- **Lot G** : `ui/editor-ui.ts` 1 441 → ≈ 520 lignes (façade) ; `ui/editor/view.ts`, `bars.ts`,
  `panels.ts`, `goals-panel.ts`, `rules-panel.ts`, `talk-panel.ts` (fonctions « état → html » pures,
  classes `RulesPanel` et `TalkPanel`) ; gestion des clics par zone avec un résultat `Handled`.
- **Lot E** : `render/battle-scene.ts` 1 073 → 805 lignes, `render/battle/{spec,script,co,pictures,
  background,panel,screen}.ts` ; pixels écrits directement dans l'`ImageData` (plus de tableau par
  pixel) ; `music.ts` : un objet de graphe audio au lieu de trois champs nullables, messages du worker
  typés (`MusicRequest`/`MusicReply`), code mort retiré ; `board.ts` : plus de chaîne ni de tableau
  construit par image ; `title-scene.ts` : un canevas de travail par taille au lieu d'un par tuile ;
  `inline.mjs` échoue clairement si une balise n'est pas intégrée (sortie identique octet pour octet) ;
  harnais temporaire (234 scènes de combat, visages, scènes de titre des 3 ROMs) identique avant/après.
- **Lot F** : `main.ts` 1 112 → 96 lignes (Pixi, boucle d'images, mise en page, premier écran, service
  worker) ; `apps/web/src/app/` : `context.ts` (racines, `music`, état `app` typé, déclaration `Window`
  des accroches), `history.ts` (`enter`, `followHistory`, logique identique), `screens.ts` (tous les
  `show…`), `game-screen.ts`, `editor-screen.ts` (avec interfaces de hooks), `roms.ts`, `apply-settings.ts` ;
  `ROM_GUARD` mort retiré, commandes inutilisées de `HomeScreen` retirées, `!` et `as unknown as` retirés
  des fichiers du périmètre, `export` retiré de dix noms.
- **Lot B** : `art.ts` 692 → ≈255 lignes, lecteurs déplacés dans `gbaart.ts` et `dsart.ts` ; aides
  partagées `bytes.ts` (`longestRun`, `lz77Stream`, `u16s`, `u16le`) et `gba.ts` (`validArmies`,
  `mapTileIds`) ; `finishRender` commun aux deux synthétiseurs ; `unitSprites` commun AW1/AW2 ;
  `DS_COS` défini une fois ; ARM9 décompressé une fois (7 fois avant), ligne `gCoGraphics` et scènes
  AW2 lues une fois ; 22 `!` de `thumb.ts` remplacés par `reg()` ; `export` retiré de neuf noms.
- **Lot C** : `isEmail` et `MAX_REPORT` partagés par `local.ts` et `supabase.ts` (`service.ts`) ;
  `export` retiré de `setupMap`, `MAX_DESCRIPTION`, `MAX_TAGS`, `MAX_TAG_LENGTH`, `MAX_DAYS`, `MAX_NAME`
  (utilisés dans leur seul fichier) ; `RATING_KEYS` réutilisé ; 409 PostgREST → `invalid/duplicate`.

## Sécurité

- **Vérifié (lot C)** : RLS sur les cinq tables, fonctions `security definer` avec `search_path`,
  `start_run` réservé aux connectés et limité (60/h), clé service_role seulement côté fonctions edge,
  aucun secret dans le dépôt, CORS `*` justifié (jeton porteur, jamais de cookie).
- **Corrigé** : voir lot C ci-dessus (note sur sa propre carte, validation des entrées, courses).
- **Vu, non corrigé (décisions produit)** : les mises à jour d'une même carte ne sont pas limitées (chaque
  version remet son classement à zéro) ; course possible sur le numéro de version d'une carte ; taille d'une
  carte bornée seulement par le corps (16 Mio) et la colonne (1 Mio compressé) ; la graine d'une partie
  classée est connue du client avant de jouer (chance reconnaissable hors ligne, inhérent au modèle) ;
  5 comptes jetables cachent n'importe quelle carte, notes gonflables de même ; `count_play` peut compter
  deux fois sous course ; classement public des cartes cachées ; `LocalService` ne cache pas une carte à
  5 signalements.

## État final (28/10/2026, commit de fin de session)

| Mesure | Avant | Après |
| --- | --- | --- |
| Lignes TS (hors `i18n`) | ≈ 28 100 | ≈ 30 000 (modules découpés, tests, étalons) |
| Plus gros fichier source | `ui/editor-ui.ts` 1 441 | `render/battle-scene.ts` 802 |
| Fichiers > 1 000 lignes | 3 | 0 |
| Lignes avec assertion non nulle `!` (sources) | 111 | 53 |
| `as unknown as` (sources) | 9 | 6 (interfaces non standard du navigateur) |
| `any` | 10 | 9 (lignes `Row` PostgREST et types Deno) |
| Cas de test | 56 | 211 (236 tests exécutés avec les ROMs) |
| Étalons de non-régression | aucun | `scripts/golden/` (rejeu IA, extraction ROM) + `scripts/e2e/` |

`npm run typecheck`, `npm test` (236 tests, 3 scripts sautés), `npm run build`, `build:single`,
`build:functions`, `test:sql` et le scénario Playwright sont verts ; étalons de rejeu et d'extraction
identiques à la version de départ.

## Mesures

- **Lot E** : boucle de mise à jour de l'écran de combat (Node, canevas factices, 60 scènes,
  18 800 images) 440-445 µs → 403-410 µs par image (≈ 8 %) ; ailleurs seules les allocations baissent.
- **Lot D** (banc `aw2:28`, jour 15, 20 coups par niveau, machine chargée) : extrême 3,9-4,5 s →
  2,8-3,4 s ; impossible 11,4-12,2 s → 7,8-7,9 s (cartes de menace construites à la demande, entrées de
  `bestBuild` calculées une fois par décision) ; difficile : pas de gain mesurable.
- **Lot B** : `readRom` de Dual Strike 0,72-0,99 s → 0,55-0,63 s (médiane de 5, à chaud) grâce à la
  mémoïsation de l'ARM9 ; AW1 et AW2 inchangés au bruit près.

## Déploiement fait en fin de session

- Migration `20261028200000_review_fixes.sql` appliquée en production et enregistrée.
- Fonctions edge `publish-map` et `submit-run` redéployées (version 7) avec le bundle des paquets revus.
- Artifact claude.ai republié (`awm-embed.html`). Le site Netlify (`production`) n'a **pas** été mis à
  jour (sur demande du propriétaire seulement) : `git push origin claude/great-cori-0k20w7:production`.

## Reste à faire

Points vus pendant la revue et laissés (décisions de produit, de règles ou de format) :

1. **Format de carte** : `parseMapFile` ne valide pas complètement `objectives` ni `structures.targets`
   (un objectif `capture` sans `tiles` fait lever un `TypeError` dans `mapIssues`, donc dans
   `checkPublish`) ; borner la taille d'une carte publiée (aujourd'hui : corps 16 Mio, colonne 1 Mio).
2. **Règles** : déroute vérifiée seulement après combat/engloutissement ; attaque de jointure sans
   événement ; cartes perso d'AW1 lues d'une sauvegarde avec des COs `aw2:*` (version du lecteur à
   incrémenter) ; adresses US codées en dur dans `rom/sound.ts`.
3. **En ligne** : limite des mises à jour d'une même carte ; course sur le numéro de version ; comptes
   jetables (5 signalements cachent une carte) ; `LocalService` ne cache pas une carte signalée 5 fois.
4. **Client** : textures de `rom-theme.ts` non détruites au changement de thème ; `Session.apply` copie
   tout l'état ; `confirm()` ; Échap n'atteint pas un champ de panneau de l'éditeur qui a le focus ;
   `Music.load()` ne relance pas le morceau de la partie en cours ; `online.reasons.size` à ajouter dans
   les 6 langues (nouvelle raison `size` des fonctions edge, affichée par le repli générique).
5. **IA** : `quickTurn` garde un contexte pour tout un tour simulé ; `visibleUnitAt` linéaire par case.

---

# Seconde revue : ménage avant le partage en open source (09/12/2026)

Demande du propriétaire (09/12/2026) : « faire du propre dans le dépôt » pour que le code partagé soit
très propre, compréhensible, bien sécurisé et bien factorisé. Même contrat que la première revue :
**aucun changement de comportement visible, aucune règle ni aucun chiffre modifié** ; étalons de rejeu
et d'extraction identiques. Travail réparti sur cinq agents (copies séparées du dépôt, à partir de
`15c92cf`), relus et fusionnés par l'orchestrateur.

## Ce qui garde ce niveau désormais : `npm run check:code`

`scripts/check-code.ts` vérifie la part mécanique de `docs/ENGINEERING.md` § 3 sur les sources des paquets
et du client (fichiers de langue exclus : ce sont des données) : fichier de plus de 600 lignes, fonction
de plus de 80 lignes, type `any`, `as unknown as`, `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`,
`console.log|debug|info`, fonction, classe ou constante exportée qu'aucun autre fichier n'utilise (les
fichiers d'entrée `index.ts` et `server.ts` sont la surface publique d'un paquet). Il sort en erreur au
premier constat ; la vérification automatique de GitHub le lance sur chaque pull request. Le jour de sa
création : 54 constats ; à la fin de la revue : **399 fichiers, zéro constat, aucune exception**.

## Refactorisations (résultat prouvé identique)

- **`packages/rom`** (17 commits) : synthétiseurs découpés en pilote, séquenceur et mixeur (`renderM4a`
  393 lignes → 25, `renderSequence` 384 → 24 ; `m4a.ts` 698 → 214, `sseq.ts` 612 → 164 ; `synth.ts`
  porte ce qu'ils partagent ; son produit haché identique pour les trois jeux, pas plus lent), lecteur
  des kits de combat découpé par ce qu'il lit (`battle.ts` 706 → 336 ; `readDsBattle` 255 → 22), lecteurs
  d'entrées de cartes, de dialogues (`dialogue.ts` commun aux GBA et à la DS), d'images de carte et
  marcheur Thumb découpés ; `GbaRom.findAll` remplace 17 boucles de recherche écrites à la main,
  `lz77File(null)` une vingtaine de gardes copiées, `lz77StreamAt` / `lz77HeaderSize` quatre en-têtes LZ77
  décodés à la main ; le lecteur de portraits d'AW2 ne décompresse plus chaque image deux fois ; `!`
  sans garde remplacés par de vraies gardes (`aw1.ts`, `arm.ts`, `save.ts`).
- **`packages/engine`, `ai`, `online`** (11 commits) : tables de règles chargées par un lecteur vérifié
  (plus de double cast), `playerAt` / `tileAt` à la place des index non vérifiés, `parseMapFile` découpé en
  un lecteur par partie de la carte (112 lignes → 37 ; 200 000 cartes altérées comparées à l'ancien
  lecteur : aucune différence), `activateEffects` et `doMove` découpés, un seul `damageArea` pour les
  frappes de pouvoir, la Bombe noire et le silo, `supplyAdjacent`, `objectiveStructures` partagé avec
  l'IA ; réponses de Supabase typées (`supabase-rows.ts`, plus aucun `any`), `signedIn` / `validOrThrow`
  communs aux deux services ; passes de la carte de menace et zones du Bateau noir factorisées dans l'IA.
- **`apps/web`** (18 commits) : contrôleur de partie allégé (`game/modes.ts`, `game/cursor.ts`,
  `game/tile-modes.ts` ; 655 lignes → 581), `romTheme` (218 lignes) découpé en cache de textures et étapes
  nommées, pointeur du plateau (fermeture de 155 lignes) devenu une classe de gestes, panneau des
  dialogues de l'éditeur découpé (`editor/dialogues.ts`), composition du logo découpée (images identiques
  au pixel près), accès typé aux champs de règles (plus de `as unknown as`) ; une seule aide pour chaque
  chose répétée : `Toast`, ouverture d'IndexedDB (`idb.ts`), horloge des scènes (`render/scene-clock.ts`),
  relecture de pixels (`render/readback.ts`), ouverture d'une page des menus (`enterPage`, 8 copies),
  garde `isObject` des lecteurs de sauvegardes ; 16 exports sans utilisateur retirés, CSS morte supprimée ;
  ce que les champs des formulaires de l'éditeur changent dans la carte quitte `ui/editor/` pour
  `editor/form.ts` et `editor/dialogues.ts` (logique sans graphisme, comme le veut l'architecture).
- **Compilateur** : `noUnusedLocals` et `noUnusedParameters` activés pour tous les paquets ; `npm run
  typecheck` compile aussi `scripts/` et `packages/ai/scripts`, que rien ne vérifiait (l'outil de sondage
  des ROMs passait une langue sans son code depuis le chantier européen : corrigé).
- **Outils** : `vitest` 2 → 5 et `vite` 5 → 7 (`npm audit` : 6 alertes → 0 ; le jeu livré n'était pas
  touché), `vite-node` déclaré (vitest 5 ne l'apporte plus) ; Node 22.12 minimum.

## Sécurité (audit du 09/12/2026)

**Corrigé** (chaque correctif a son test) :

1. **Vie privée (moyenne)** : la règle « profiles are public » laissait n'importe qui lister tous les
   profils (identifiant, date d'inscription, nom), et le nom par défaut d'un compte est le début de son
   adresse e-mail. Migration `20261209180000_profile_reads.sql` : un profil n'est lu que par son
   propriétaire, ou quand il est l'auteur d'une carte visible ; les classements nomment toujours leurs
   joueurs (fonctions `security definer`). Aucune ligne modifiée.
2. **Archive zip piégée** : `apps/web/src/rom/zip.ts` cesse de décompresser une entrée au-delà de la
   taille qu'elle annonce.
3. **Listes de COs d'une partie classée** bornées et vérifiées avant d'être gardées (`isCoList`,
   `submit-run` et `submit-mission-run`).
4. **Pied BLZ d'une ROM DS** refusé s'il annonce plus qu'il ne peut décompresser (`nds.ts`).
5. **Outils du mainteneur** (`scripts/moderate.sh`, `scripts/replay-report.ts`) : les textes des joueurs
   sont affichés sans leurs caractères de contrôle (séquences de terminal).
6. **Vérification automatique** : actions GitHub épinglées à un commit, jeton du dépôt non laissé dans
   `.git/config`.
7. **Site** : en-têtes de sécurité dans `netlify.toml` (politique de contenu limitée au site et à
   Supabase, `X-Content-Type-Options`, `Referrer-Policy`, pas d'affichage dans un cadre). `'unsafe-eval'`
   est gardé pour le moteur de rendu (Pixi compile ses programmes).

**Décidé par le propriétaire le 10/12/2026** : un nouveau compte s'appelle « Player » suivi de six
caractères de son identifiant, et plus le début de son adresse (migration
`20261210090000_default_player_name.sql`) ; pas de CAPTCHA sur la demande de code de connexion (la
connexion doit rester simple : le risque d'envoi d'e-mails en masse est accepté).

**Vu, laissé au propriétaire (décisions de produit)** : durée de partie (`timeMs`) déclarée par le client et utilisée pour départager deux scores égaux ;
reprise sans limite d'une vérification en attente et signalements anonymes de problème (quota des
fonctions) ; actions gardées des parties refusées ; cinq comptes jetables cachent toujours une carte
(choix d'origine).

## Mesures

| Mesure | Avant (`15c92cf`) | Après |
| --- | --- | --- |
| Constats de `check:code` | 54 | 0 |
| Plus gros fichier source | `rom/battle.ts` 706 | `game/controller.ts` 581 |
| Plus longue fonction | `renderM4a` 393 lignes | 80 au plus, partout |
| `as unknown as` (sources) | 6 | 0 |
| Type `any` (sources) | 3 | 0 |
| Lignes avec assertion non nulle `!` (sources) | ≈ 635 | ≈ 533 |
| Alertes `npm audit` | 6 (outils seulement) | 0 |
