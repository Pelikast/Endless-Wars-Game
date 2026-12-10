# Règles d'ingénierie — Endless Wars

Document de référence, **à lire avant tout changement de code** (CLAUDE.md l'impose). Il fixe le niveau de
qualité rétabli lors de la revue du 28/10/2026 (`docs/REVIEW.md`) et la façon de le garder au fil des
demandes du propriétaire. Les règles sont écrites pour un développeur senior exigeant : on ne les
contourne pas « pour aller vite ». Quand une demande du propriétaire semble les contredire, on le lui dit
en une phrase et on propose la façon propre de faire ; on ne dégrade pas l'architecture en silence.

## 1. Architecture (ce qui va où)

Monorepo npm, TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`,
`noUnusedParameters`), modules ES, pas de `any`.

| Paquet | Rôle | Dépend de | Règle clé |
| --- | --- | --- | --- |
| `packages/engine` | règles du jeu, état, actions, moteur pur et déterministe ; score de fin de bataille des jeux (`score.ts`, que le serveur recalcule) | rien | aucune dépendance au DOM, au réseau, au temps ou à `Math.random` |
| `packages/ai` | adversaire ordinateur, options d'action partagées avec l'interface | engine | déterministe : même état → même action, à tous les niveaux |
| `packages/rom` | lecture des ROMs GBA/DS (cartes, scripts, graphismes, son, sauvegardes) | engine (types et règles) | pur sur un `Uint8Array` ; rien n'est envoyé ; robuste aux ROMs modifiées |
| `packages/online` | service en ligne (interface `OnlineService`), vérifications partagées client/serveur, rejeu | engine, ai | tout ce que le serveur accepte passe par `validate.ts` ; le client fait les mêmes vérifications avant d'envoyer |
| `supabase/` | schéma SQL, RLS, fonctions edge (Deno) | online (bundle `_shared/awm.js`) | écritures sensibles seulement par fonctions edge ; RLS complète sur chaque table |
| `apps/web` | client PWA (Pixi.js, DOM) | tous | couches : `brand`, `i18n`, `render`, `audio`, `game`, `editor`, `rom`, `online`, `ui`, `main.ts` |

Dans `apps/web/src` :

- `render/theme.ts` et `render/rom-theme.ts` sont **les seuls** endroits qui dessinent tuiles et unités. Le thème d'une ROM **mélange** les ROMs du joueur : ce que les graphismes choisis n'ont pas (cristal, obélisque, tour de com et Grand Bolt de Dual Strike sur ceux de la GBA ; laser, rayon mortel et usine d'AW2 sur ceux de Dual Strike ; tuyaux, labos, silos et structures d'AW2 sur ceux d'AW1) vient de la première autre ROM qui l'a, dessiné comme dans son jeu ; les dessins intégrés ne montrent plus que ce qu'aucune ROM importée n'a. Le choix est pur et testé (`render/kit-mix.ts`) ; `rom-theme.ts` en fait les images.
- `render/diorama/` dessine aussi le plateau, en 3D (HD-2D, three.js chargé à la demande) : il relève la scène du plateau plat (`BoardView.scene`), qui continue de tout décider et animer, sans jamais dessiner lui-même une tuile ou une unité : le décor debout du thème et les unités et effets deviennent des cartes de leurs propres images tournées vers la caméra (`cards.ts` pour le décor, `billboard.ts`) : vu de dessus, où le plateau commence, il est l'image du plateau Classique pixel pour pixel (même échelle, même place, presque plus de perspective : `rig.ts`, `topness`, testé) ; les volumes de pixels (`voxels.ts`, pur et testé ; `scenery.ts`) ne servent plus qu'aux socles des combats (`billboard.ts`), la caméra est en perspective à longue focale (`rig.ts`, pur et testé), et le joueur la tourne, de la vue de dessus où elle commence jusqu'au plateau vu de côté (`orbit.ts`, pur et testé ; son orbe `orb.ts`, dessiné dans le canvas de la maquette, touché par un bouton transparent ; les unités se retournent quand la caméra passe de l'autre côté et se tiennent au bord de leur case le plus proche d'elle, `facing.ts`, pur et testé) . HD-2D est le plateau par défaut ; sans graphismes de ROM ou sans WebGL, le plateau Classique prend la place. Ses combats (`render/diorama/battle/`) : la chronologie de l'écran de combat de DS (`render/battle-scene.ts`) joue sans peindre (`BattleScene.advance`) et dit ce qu'elle montre (`BattleScene.view`, que lit aussi le peintre de l'écran 2D, `render/battle/paint.ts`) ; la maquette en fait deux socles (petites cartes dessinées par le thème et relevées comme le plateau : `Terrain`, `Scenery`, `Water` ; plan pur et testé dans `layout.ts`), des toiles peintes des fonds du combat, des panneaux pour les figures, et peint par-dessus les panneaux de PV avec le peintre 2D ; `choice.ts` (pur) choisit l'écran (HD-2D ou celui de DS) sans charger three.js.
- `game/` (sélection, menus, actions possibles) et `editor/` (document, commandes, annulation) sont de la
  logique **sans graphisme ni DOM**, testée en Node.
- `ui/` produit du HTML (fonctions « état → html » pures autant que possible) et branche les événements ;
  un écran = un module ; `ui/boot.ts` tient la machine à états des écrans et l'historique.
- `main.ts` ne fait que **câbler** : création des écrans, transitions, réglages, ROMs. Pas de logique
  métier dedans. Toute nouvelle fonctionnalité va dans un module dédié, importé par `main.ts`.
- Textes visibles : uniquement via `t('clé')` ; chaque clé existe dans les 6 langues (test `i18n.test.ts`).

Taille : un fichier de plus de **≈ 600 lignes** ou une fonction de plus de **≈ 80 lignes** se découpe
(modules internes nommés par responsabilité, comme `engine/turn.ts`, `engine/attack.ts`,
`rom/gbaart.ts`, `rom/dsart.ts`). Un fichier ne mélange pas deux responsabilités.

## 2. Invariants (jamais cassés, même sur demande)

1. **Déterminisme moteur + IA.** Les parties classées enregistrées sont rejouées sur le serveur
   (`packages/online/src/validate.ts`) : même ordre des appels au générateur (`rng.ts`), mêmes arrondis
   entiers, même ordre d'itération (tableaux et `Map` en ordre d'insertion), mêmes choix de l'IA (ordre des
   candidats, égalités, flottants). Tout changement volontaire des règles ou de l'IA :
   - est une **décision du propriétaire**, notée dans `docs/PLAN.md` (« Décisions prises ») ;
   - **invalide les parties classées en cours** (à dire au propriétaire) ;
   - impose de **redéployer les fonctions edge** (`CLAUDE.md`, « Production »).
   Avant de toucher `engine`, `ai` ou `online` : relancer les étalons (§ 4).
2. **Données des joueurs.** Formats stockés sur l'appareil : `localStorage` `awm.settings`, `awm.save`
   (`SavedGame` ; champ facultatif `scenes` depuis le 04/12/2026 : les scènes de dialogue déjà montrées),
   `awm-online-local`, `awm-online-session`, `awm-published`, `awm.missionRun` (ticket d'une partie de
   mission classée en cours), `awm-install-hint` (conseil d'installation déjà fermé) ; IndexedDB `awm-maps`, `awm-rom`
   (`roms`, `romBytes`) ; OPFS ; `MapDef`/`.awm.json` (`formatVersion`) ; `GameState` (sauvegarde et
   point de reprise serveur `runs.checkpoint`) ; kits de ROM (`ArtKit`, `SoundKit`, `BattleKit`,
   `UiKit`, `RomMission`). On n'enlève ni ne renomme un champ ; on ajoute un champ **facultatif** avec une
   valeur par défaut à la lecture ; une rupture de format passe par une version et une migration à la
   lecture. Si l'extraction des ROMs change de résultat : incrémenter la version du lecteur concerné
   (`ROM_READER_VERSION`, `ART_VERSION`, `SOUND_VERSION`, `BATTLE_VERSION`, `UI_VERSION`).
3. **Base de données.** Jamais de suppression de données ; tout changement de schéma = **nouvelle**
   migration `supabase/migrations/<horodatage>_<nom>.sql` (jamais modifier une migration existante),
   RLS pour chaque verbe de chaque table, fonctions `security definer` avec `set search_path = public`,
   `grant`/`revoke` explicites, test dans `supabase/tests/tests.sql`. La migration s'applique **avant** de
   publier un client qui en dépend ; le client doit marcher avec l'ancien et le nouveau schéma pendant la
   transition.
4. **Sécurité.** Aucun secret dans le dépôt ni dans le chat (la clé anon est publique, la clé
   service_role jamais). Les fonctions edge valident **chaque champ** du corps (type, taille, UUID,
   longueur des listes), répondent par des codes (`error`, `reason`) et jamais par une trace. Côté
   client, toute valeur insérée dans une URL PostgREST passe par `encodeURIComponent` ; tout HTML
   construit passe par `esc()`. Pas de `innerHTML` avec du texte non échappé.
5. **Points d'accroche des essais** (Playwright et tests) : `window.awm`, `window.awmEditor`,
   `window.awmOnline`, `window.awmMusic`, `.romfile`, `.ew-progress` (+ `busy`), `.mapcard`,
   `[data-cmd=…]`, `[data-entry=…]`, `?dev=norom`. On ne les renomme pas.
6. **iOS** : pas d'attribut `accept` sur les champs de fichier (`acceptAttr`).
7. **Jamais** de ROM, de données extraites (hors chiffres de règles `packages/engine/data` et `packages/ai/data`) ni de la
   branche `rom-dumps` dans une branche de travail, et jamais rien de cette branche dans le dépôt public
   (`CLAUDE.md` : le dépôt d'origine, qui la porte, reste privé). Pas de pull request, pas de push sur
   `production` sans demande du propriétaire.
8. **Pas de nouvelle dépendance** sans raison solide écrite dans `docs/PLAN.md` ; jamais de SDK lourd là
   où `fetch` suffit (le client Supabase est en `fetch` pur).

## 3. Qualité du code (règles de style contraignantes)

- **Types** : pas de `any` (hors `Row` PostgREST localisé), pas de `as unknown as` pour contourner un
  type, pas de `@ts-ignore`. Les `!` (assertion non nulle) ne sont tolérés que sur des tableaux typés dans
  une boucle chaude ou quand la garde existe deux lignes plus haut ; sinon une garde, une aide (`tileAt`,
  `currentPlayer`) ou `?? valeurParDéfaut`.
- **Pureté** : les fonctions de `engine`, `ai`, `rom`, `online/validate` et `web/game`, `web/editor`
  ne touchent ni DOM, ni temps, ni réseau. Les effets de bord (stockage, audio, réseau) sont dans des
  modules dédiés et injectables (`http: typeof fetch`, `clock`, `store`).
- **Pas de duplication** : avant d'écrire une boucle de lecture d'octets, un parcours de cases, une
  conversion, chercher l'aide existante (`bytes.ts` : `u16s`, `lz77Stream`, `longestRun` ;
  `state.ts` : `tileAt`, `unitAt`, `unitById` ; `query.ts` ; `ui/dom.ts` ; `ui/console.ts`).
  Deux occurrences = on factorise, en gardant un résultat prouvé identique.
- **Nommage** : anglais, précis, cohérent avec le fichier (`readX` lit, `findX` cherche par contenu,
  `checkX` renvoie une raison, `canX` répond vrai/faux, `doX` applique une action). Pas d'abréviation
  nouvelle.
- **Commentaires** : en anglais, ils expliquent le **pourquoi** et la règle tirée de la ROM (nom de la
  fonction décompilée, adresse), jamais la paraphrase du code ; un commentaire périmé se supprime.
  En-tête de module d'une phrase pour tout nouveau fichier.
- **Erreurs** : le moteur lève `ActionError` pour un coup refusé, `MapFileError` pour un fichier de carte,
  `RomError` (code) pour une ROM ; `online` renvoie des raisons (`Checked<T>`), ne lève `OnlineError`
  qu'avec un code connu du client. Une exception inattendue n'est jamais avalée sans commentaire qui
  dit pourquoi.
- **Performance** : aucune optimisation sans mesure avant/après notée dans le commit ou `docs/PLAN.md`.
  Les chemins chauds connus : `render/board.ts` (chaque image), `ai/ds/`, `ai/gba/` et `ai/search.ts` (chaque coup), les
  synthétiseurs `sseq.ts`/`m4a.ts`, `art.ts` (importation). Pas d'allocation par image dans le rendu.
- **Tests** : tout bug corrigé a un test qui le reproduit (qui échouait avant) ; toute fonction pure
  nouvelle a un test ; les tests ROM utilisent `roms/` et se sautent sans. Les tests restent rapides
  (l'arène IA est la seule exception, ≈ 90 s).
- **Interface** : HTML produit par des fonctions pures, événements par délégation `data-cmd`,
  focus conservé lors d'un nouveau rendu, rôles ARIA existants gardés, textes via `t()`, règles de
  pixel art de `.claude/skills/pixel-art-ui/SKILL.md` pour tout dessin.

## 4. Vérifications obligatoires avant tout commit

```sh
npm run typecheck                     # tout le monorepo et les scripts (`scripts/tsconfig.json`), zéro erreur
npm run check:code                    # la part mécanique du § 3 (tailles, `any`, casts, exports sans utilisateur) : zéro constat
npm test -w packages/<paquet touché>  # et apps/web si le client change
```

Selon le périmètre touché, en plus :

| Touché | En plus |
| --- | --- |
| `engine`, `ai`, `online` | **étalon de rejeu** `scripts/golden/replay.ts` (voir ci-dessous) identique à la référence ; sinon c'est une régression, ou un changement de règles décidé par le propriétaire (alors : nouvelle référence, note dans `docs/PLAN.md`, redéploiement des fonctions edge) |
| `rom` | tests avec les trois ROMs (et, facultatives, les trois européennes `roms/AdvanceWars1-EU.gba`, `roms/AdvanceWars2-EU.gba`, `roms/AdvanceWars3-EU.nds` : les tests qui en ont besoin se sautent sans elles ; mêmes sources que les ROMs US) (depuis le dépôt privé d'origine : `git fetch <dépôt privé> rom-dumps` puis `git show FETCH_HEAD:<fichier> > roms/<fichier>`) ; **étalon d'extraction** `scripts/golden/extract.ts` identique, sinon version du lecteur incrémentée |
| `supabase/` | `npm run test:sql` (PostgreSQL 16 local) ; `npm run build:functions` |
| `apps/web` | `npm run build:single -w apps/web`, essai Playwright (`scripts/e2e/run.cjs`, sur les deux plateaux : sans argument HD-2D, avec `classic` le plateau Classique) sans erreur console ; captures dans le scratchpad seulement |
| fin de session | `npm test` complet, `npm run build`, republication de `awm-embed.html` sur l'artifact (CLAUDE.md) |

Les étalons (`scripts/golden/*.ts`) hachent les parties IA contre IA et le résultat de `readRom` ; leurs
références sont dans `scripts/golden/reference/` (texte, sans donnée de ROM). Commande :
`npm run -s golden:replay > /tmp/replay.txt && diff scripts/golden/reference/replay.txt /tmp/replay.txt`
(idem `golden:extract` / `extract.txt`). Rejeu ≈ 15 min (les niveaux qui cherchent), extraction ≈ 5 s.

## 5. Méthode pour toute demande du propriétaire

1. Lire `CLAUDE.md`, ce document, `docs/PLAN.md` (« Décisions prises », « Prochaine étape ») et, si le
   sujet le demande, `docs/research/README.md` et `docs/REVIEW.md` (« Reste à faire »).
2. Situer la demande dans l'architecture (§ 1) : quel paquet, quel module ; s'il n'existe pas, le créer
   plutôt que grossir un fichier existant.
3. Chercher l'existant avant d'écrire (`grep -rn`), réutiliser les aides, ne pas dupliquer.
4. Écrire le test (ou l'étalon) d'abord quand c'est un bug ; coder ; relancer § 4.
5. Relire son propre diff comme un relecteur hostile : régression de déterminisme, format de données,
   point d'accroche, texte sans `t()`, `!` ajouté, fichier qui grossit, commentaire paraphrase.
6. Commit en anglais, message clair (quoi et pourquoi) ; `docs/PLAN.md` mis à jour (état, décisions,
   journal avec coût estimé) ; résumé en français au propriétaire : ce qui a changé, les risques, s'il
   faut redéployer les fonctions edge ou appliquer une migration, ce qu'il doit tester.

## 6. Ce qu'on ne fait pas

- Pas de « correction rapide » dans `main.ts` ou `editor-ui.ts` qui ajoute un cas particulier : on passe
  par le module responsable.
- Pas de `setTimeout` pour masquer une course ; on corrige l'ordre ou l'état.
- Pas de `console.log` laissé ; `console.error` seulement dans les gardes d'erreurs inattendues.
- Pas de code mort gardé « au cas où » ; pas d'`export` sans utilisateur hors du fichier.
- Pas de changement de règle du jeu ou de l'IA « parce que ça paraît mieux » : c'est une décision du
  propriétaire, documentée, avec ses conséquences (§ 2.1).
- Pas de refactorisation d'un module sans son étalon ou ses tests verts avant et après.
