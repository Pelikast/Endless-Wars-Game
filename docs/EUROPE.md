# ROMs européennes et langue des textes du jeu — plan (session 62, 09/12/2026)

Demande du propriétaire (09/12/2026) : pouvoir importer les **ROMs européennes** des trois jeux, et
**choisir la langue des dialogues** (missions, etc.) parmi celles de la ROM. Avant de relier Netlify,
de régler le dépôt public et de publier le message Reddit (`docs/RELEASE.md` § 5).

## 1. État de départ (lu dans le code le 09/12/2026)

- `packages/rom/src/index.ts` reconnaît un jeu par son en-tête et **refuse** tout ce qui n'est pas la
  version nord-américaine (`TESTED_CODES` : `AWRE`, `AW2E`, `AWRE` pour DS ; erreur `unsupported`).
- Les lecteurs retrouvent déjà beaucoup de tables **par leur contenu** (table des cartes, pointeurs),
  mais il reste ≈ 100 adresses écrites en dur, réparties dans une vingtaine de fichiers (dialogues GBA,
  AW1, images et sons, animations de DS), et des repères **en anglais** (la table des textes d'AW2
  est retrouvée par la chaîne « Plain »).
- Textes venant de la ROM : noms des missions, dialogues, et quelques images qui portent du texte
  (répliques de combat, carte de capture, étiquettes « TRAP! / SUPPLY », bandeau des pouvoirs de DS).
  La ROM américaine de DS ne contient que les fichiers `_lang_E`. Les noms d'unités, de terrains et de
  CO viennent de l'interface (six langues), pas de la ROM.
- Le client **garde la ROM sur l'appareil** et la relit seul quand un lecteur change
  (`apps/web/src/rom/import.ts`, `staleRoms`) : le même mécanisme peut servir à changer de langue.
- Classements des missions : la carte est réduite à ce qui se joue (`romFreeMap`, sans texte) puis
  hachée ; le classement montre l'empreinte **de la majorité des joueurs**. Deux régions dont la carte
  est identique partagent donc leur classement ; une carte différente en Europe en serait écartée.
- Les règles chiffrées (`packages/engine/data`) sont celles des ROMs américaines et servent au
  serveur : elles ne dépendent pas de la ROM du joueur.

## 2. Ce que le propriétaire doit fournir

Les ROMs européennes, **une par jeu** (on peut commencer dès la première ; chaque jeu est traité à part) :

| Jeu | Fichier à déposer | Code d'en-tête attendu |
| --- | --- | --- |
| Advance Wars (Europe) | `AdvanceWars1-EU.gba` | `AWRP` (à confirmer) |
| Advance Wars 2 (Europe) | `AdvanceWars2-EU.gba` | `AW2P` (à confirmer) |
| Advance Wars: Dual Strike (Europe) | `AdvanceWars3-EU.nds` | `AWRP` (à confirmer) |

- **Où** : branche `rom-dumps` du dépôt **privé** `Pelikast/Endless-Wars` (« Add file » → « Upload
  files », en vérifiant le nom du dépôt et la branche). **Jamais dans le dépôt public
  `Endless-Wars-Game`.**
- Un fichier de plus de 25 Mo ne passe pas par le navigateur : le déposer en `.zip` (comme
  `AdvanceWars3.zip`).
- Facultatif : une sauvegarde `.sav` de chaque version européenne (cartes du Design Room).
- Les versions japonaises restent hors du chantier.

## 3. Décisions proposées (réversibles ; à confirmer par le propriétaire si l'une gêne)

1. **Une ROM par jeu sur l'appareil.** Importer la version européenne d'un jeu remplace la version
   américaine du même jeu, et inversement. La progression et les records sont gardés (mêmes missions).
2. **Réglage « Langue des textes du jeu »** dans Options (onglet Essentiel) : « Automatique » (la
   langue de l'interface si la ROM l'a, sinon l'anglais) ou une langue de la ROM. La ligne n'apparaît
   que si une ROM importée a plusieurs langues. Changer de langue relit la ROM sur l'appareil (quelques
   secondes) ; une partie en cours garde les textes avec lesquels elle a commencé.
3. **Portugais** : aucune de ces ROMs ne l'a (à confirmer) ; l'interface reste en portugais, les
   dialogues en anglais.
4. **Règles et classements inchangés** : les chiffres restent ceux du dépôt. Si une ROM européenne a
   d'autres chiffres ou une carte différente, c'est noté et soumis au propriétaire, rien n'est changé
   d'office.
5. **Images qui portent du texte** : elles suivent la langue choisie quand la ROM les a par langue.
6. Le message de refus reste pour les versions japonaises (« pas encore prise en charge »).
7. **Mission dont la carte diffère en Europe** (décision du propriétaire, 09/12/2026) : **un classement
   par version de la carte** (`awds:160` et `awds:172`) ; les autres missions ont la même empreinte
   dans les deux versions, donc un classement commun.

## 4. Plan par étapes, agents et niveaux d'effort

L'orchestrateur (cette session) découpe, relit chaque diff en adversaire, fusionne, lance les
vérifications complètes et publie. Les agents travaillent chacun dans son arbre de travail.

### Étape 0 — sans ROM européenne (commencée le 09/12/2026)

| Lot | Agent | Travail |
| --- | --- | --- |
| 0a | Opus, effort élevé, lecture seule | **Inventaire de ce qui dépend de la région** dans `packages/rom` : chaque adresse en dur, chaque repère en anglais, chaque hypothèse d'encodage ou de langue, fichier par fichier, avec la façon de le retrouver par le contenu. Résultat : `docs/research/regions.md`, la liste de contrôle des étapes 1 à 3. |
| 0b | Sonnet, effort élevé | **Langue des textes, du lecteur à l'écran** : `RomInfo.languages`, option de langue de `readRom`, langue gardée avec la ROM, réglage, relecture quand il change, ligne des Options, textes dans les six langues, tests. Avec les ROMs américaines : une seule langue, ligne cachée, extraction identique. |

### Étapes 1 à 3 — une par jeu, à l'arrivée de sa ROM (en parallèle si les trois arrivent ensemble)

Ordre conseillé si elles arrivent une à une : **AW2** (décompilation disponible, textes par numéro),
puis **Dual Strike** (fichiers par langue, mais la décompilation est celle de la version américaine),
puis **AW1** (aucun symbole ; la version européenne, sortie un an après, est sans doute bâtie
autrement que l'américaine : c'est l'inconnue du chantier).

Chaque agent de jeu (**Opus, effort élevé** ; très élevé pour AW1 si l'étape de reconnaissance montre
un autre moteur) suit la même marche :

1. **Reconnaissance** (rien n'est modifié) : en-tête, taille, langues présentes, tables retrouvées ou
   non par les lecteurs actuels, chiffres de règles comparés à ceux du dépôt (`tools/extract`), cartes
   comparées une à une avec la version américaine (empreintes `romFreeMap`). Compte rendu à
   l'orchestrateur avant d'écrire du code : s'il y a une différence de règles ou de cartes, elle
   remonte au propriétaire.
2. **Lecteurs indépendants de la région** : remplacer adresses et repères anglais par des repères de
   contenu, sans rien changer pour la ROM américaine (étalon d'extraction **identique**, tests verts).
3. **Textes** : tables par langue, encodage des lettres accentuées vers Unicode, noms de missions,
   dialogues ; puis les images à texte.
4. **Le reste des kits** sur la ROM européenne : graphismes, son, combats, interface, sauvegardes.
5. **Preuves** : tests avec la ROM européenne (ignorés sans elle), lignes ajoutées à l'étalon
   d'extraction, toutes les missions jouées ordinateur contre ordinateur (`golden:soak`), version du
   lecteur incrémentée.

### Étape 4 — intégration (orchestrateur, plus un agent Sonnet effort moyen pour les textes)

Message de refus et aide de l'écran d'importation (six langues), `README.md` et `CONTRIBUTING.md`
(versions prises en charge), `docs/research/README.md`, `docs/ENGINEERING.md` (noms des ROMs d'essai),
vérification automatique inchangée (sans ROM).

### Étape 5 — essais (un agent testeur, Opus effort moyen, navigateur tactile)

Importer chaque ROM européenne, passer d'une langue à l'autre, jouer une mission de chaque jeu en
français, allemand, espagnol et italien, vérifier les accents, les retours à la ligne des dialogues
et les images à texte ; téléphone tenu droit et couché ; ROM américaine remplacée par l'européenne et
inversement, partie en cours comprise.

### Étape 6 — publication

`npm test`, typecheck, étalons, scénarios de bout en bout ; `production` et `main` dans les deux dépôts,
artifact. **Base et fonctions edge** (depuis la décision 7 du § 3) : appliquer d'abord la migration
`20261209120000_mission_leaderboard_by_content.sql` (les anciens clients continuent de marcher), puis
redéployer `submit-mission-run`, puis publier le client.

## 5. Risques

- **AW1 Europe** : probablement un autre état du moteur que la version américaine ; le lecteur d'AW1,
  écrit sur le désassemblage sans symboles, est celui qui a le plus d'adresses en dur.
- **Encodage des textes** : chaque jeu a sa table de caractères ; une lettre accentuée mal traduite se
  voit tout de suite, d'où l'étape d'essais langue par langue.
- **Cartes différentes en Europe** : elles sortiraient du classement commun (§ 1) ; décision du
  propriétaire si le cas se présente.
- **Dual Strike Europe** : overlays et données déplacés par rapport à la décompilation américaine ;
  les reconnaisseurs de fonctions ARM devront tenir sur un autre binaire.
- **Coût** : de l'ordre de trois à cinq sessions d'agent par jeu dans le pire cas (AW1), une à deux
  pour AW2 ; à préciser après chaque reconnaissance.

## 6. Avancement

- 09/12/2026 : plan écrit ; lots 0a et 0b lancés. En attente des ROMs européennes.
- 09/12/2026 : **lot 0b fusionné** (réglage `romLang`, `RomInfo.languages` / `language`, option `language` de `readRom`, relecture quand la langue voulue change, ligne des Options cachée tant qu'aucune ROM n'a plusieurs langues ; étalon d'extraction identique, 94 tests du lecteur et 367 du client verts). Un lecteur de jeu n'a plus qu'à remplir `languagesOf` (`packages/rom/src/index.ts`) et à passer la langue choisie à ses lecteurs de textes. **Pas encore regardé à l'écran** : la ligne des Options avec une ROM à plusieurs langues, et la relecture pendant une partie (à faire à l'étape 5, quand une telle ROM existe). Non publié : rien de visible ne change avec les ROMs américaines.
- 09/12/2026 : **les trois ROMs européennes sont arrivées** (`AWRP` 8 Mo, `AW2P` 8 Mo, `AWRP` nds 32 Mo), copiées dans `roms/` (ignoré par git) sous les noms du § 2. **Lot 0a fusionné** : `docs/research/regions.md` (inventaire, puis § 8 « premiers constats » sur les trois ROMs européennes) et l'outil `npm run -s rom:probe -- <rom>`. Constats : les trois jeux rangent les langues côte à côte dans une même table de textes (anglais, français, allemand, espagnol, italien ; **pas d'italien dans AW1**), en Latin-1 ; AW2 : les 98 missions classées ont la même empreinte qu'en version américaine ; AW1 : mêmes cartes à une carte Versus près ; DS : 5 cartes Versus retouchées et **deux cartes de War Room (160 et 172) différentes**, donc deux classements qui se sépareraient par région (**décision du propriétaire à prendre**). Difficulté estimée : AW2 petite, AW1 moyenne (moins que craint), DS moyenne à grande.
- 09/12/2026 : la table `VERSIONS` de `packages/rom/src/index.ts` réunit les versions lues et leurs langues (dans l'ordre de l'indice de langue du jeu) : ouvrir une version, c'est y ajouter une ligne. Agents AW2 et Dual Strike lancés en parallèle ; AW1 partira du travail d'AW2 (mêmes fichiers).

- 09/12/2026 : **AW2 Europe fusionné** (`AW2P`, cinq langues) : missions égales champ par champ à la version américaine, 98 empreintes classées identiques dans chaque langue, portraits, son, 205 missions jouées ordinateur contre ordinateur avec les mêmes totaux que la version américaine, essai à l'écran en français. Nouveaux modules `gbatext.ts` (table de textes trouvée par le contenu, langues côte à côte), `gbastate.ts`, `gbaportraits.ts`. Chiffres de règles égaux à ceux du dépôt.
- 09/12/2026 : **Dual Strike Europe fusionné pour l'essentiel** (`AWRP`, cinq langues) : missions, dialogues, son, kit de combat, répliques, pouvoirs, marche ; 253 missions jouées sans problème. Modules trouvés par le contenu (`dsmodules.ts`, `dstext.ts`, `dscos.ts`, `armsig.ts`). **Restent à porter** (absents plutôt que faux sur la ROM européenne, garde `hasUsLayout`) : capture, étiquettes, explosions, tirs, météo, éclair, bandeau du jour (15 images dont 5 de texte en Europe : format du kit à étendre), fond d'écran par langue. **Décision du propriétaire en attente** : cartes de War Room `awds:160` (une colonne de plus en Europe) et `awds:172` (deux colonnes de mer de plus), dont les classements se séparent par région ; rien n'est changé d'ici là.
- 09/12/2026 : étalon d'extraction unifié (une seule boucle sur les cinq ROMs lues, 56 lignes, les 22 lignes américaines inchangées). Agents lancés en parallèle : **AW1 Europe** (Opus, effort élevé) et **kits restants de Dual Strike** (Opus, effort élevé). Défauts d'interface relevés pour l'étape 4 : valeurs de la ligne « Textes du jeu » collées à leurs flèches, dernière ligne de l'aide coupée, ligne orpheline dans un dialogue quand le retour à la ligne de la ROM s'ajoute à celui du client, nom du locuteur dans la langue de l'interface, écran d'importation qui dit encore « versions nord-américaines seulement ».
- 09/12/2026 : **décision du propriétaire pour `awds:160` et `awds:172` : un classement par version de la carte.** Fait sur la branche de travail : migration `20261209120000_mission_leaderboard_by_content.sql` (`p_map_hash` facultatif), service en ligne (`MissionBoardQuery`), fenêtre de classement du client (empreinte de la mission de la ROM du joueur), fonction edge `submit-mission-run` (place du joueur dans le classement de sa version) ; tests SQL, du service et du client. **À la publication** : migration, puis redéploiement de `submit-mission-run`, puis client.
- 09/12/2026 : **AW1 Europe fusionné** (`AWRP`, quatre langues : anglais, français, allemand, espagnol) : 197 missions, les 102 classées avec la même empreinte que la version américaine dans chaque langue, dialogues (162 scènes, 662 lignes), portraits, son (table des CO retrouvée par le lecteur de musique de ses thèmes), profils d'IA ; chiffres de règles égaux à ceux du dépôt ; une seule carte diffère (`aw1:53`, Versus, non classée) ; 197 missions jouées ordinateur contre ordinateur, mêmes totaux que la version américaine. Non mesuré : la lecture d'une sauvegarde européenne (aucune sauvegarde d'essai). **Nom du joueur** dans les dialogues GBA (code 0x15) : écrit dans la langue lue (« Commandant », « Kommandant », « Comandante »). Agent des textes d'intégration lancé (Sonnet, effort moyen) ; l'agent des kits de Dual Strike travaille encore.
- 09/12/2026 : **kits restants de Dual Strike Europe fusionnés** : capture, étiquettes, explosions, tirs, météo, éclair, bandeau du jour et fond d'écran sont lus sur `AWRP` dans les cinq langues, par signature de code (`armsig.ts` : `followCode`, `literalLoads`) ; la garde `hasUsLayout` a disparu. Explosions, tirs, météo et éclair : empreintes égales à la version américaine ; capture, étiquettes, bandeau et fond d'écran : par langue. **Bandeau du jour** : champ facultatif `DayKit.word` (nombre d'images du mot) ; quand il est là, le client dessine le mot sur sa propre ligne au-dessus du nombre, comme le jeu européen (`daySpots`, `render/day/timeline.ts`) ; sans lui (ROM américaine), rien ne change. Étalon : seules les cinq lignes `battle` de la ROM européenne changent. **Limite connue** : en italien, le bandeau de capture de trois sortes de propriétés (8, 10, 11) a une autre terminaison dans le jeu (`/national/01e`) ; le kit garde un seul mot (`01d`). **Textes d'intégration fusionnés** (écran d'importation, message de refus, README, guide de contribution, `docs/ENGINEERING.md`). Étape 5 lancée : agent testeur (Opus, effort moyen) sur les trois ROMs européennes ; suite de tests complète en arrière-plan.
- 09/12/2026 : **étape 5 faite** (agent testeur, téléphone tactile, tenu droit et couché) : importation de chaque ROM européenne, chaque langue de la ligne « Textes du jeu », « Automatique » (français, portugais → anglais, italien → AW1 en anglais), dialogues, images de Dual Strike (bandeau du jour, capture, combat, pouvoir), partie en cours pendant un changement de langue, remplacement US ↔ Europe, trois ROMs ensemble : **aucun défaut propre aux ROMs européennes**, aucune erreur dans la console. Défaut ancien corrigé au passage : le dialogue sur téléphone tenu droit (`unbrokenPage`, la boîte replie elle-même la page quand une ligne du jeu ne tient pas). Défauts anciens laissés, notés dans `docs/PLAN.md` (« Prochaine étape »). **Étape 6 : publication** (voir le journal de `docs/PLAN.md`, session 62).
