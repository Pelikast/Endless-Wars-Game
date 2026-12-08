# Vers la version publique — bilan et plan (session 59, 03/12/2026)

Demande du propriétaire : « où en est-on avant une version publique ? Tout paraît fouillis, les menus
complexes, et il y a pas mal de bugs. Que ferais-tu ? Fais-moi un plan complet. »

Ce document donne le bilan (ce qui a été regardé, ce qui a été trouvé) puis le plan par lots. Rien n'est
commencé le 03/12 au soir, sur les décisions du propriétaire (§ 3). `docs/PLAN.md` y renvoie.

## 1. Bilan

### 1.1 Ce qui a été regardé

Version examinée : `production` (commit `9fe253a`, session 58 du 04/11/2026), celle du site.

| Vérification | Résultat |
| --- | --- |
| `npm run typecheck` | sans erreur |
| `npm test` (5 paquets) | 684 tests passés, 4 ignorés |
| Scénario `scripts/e2e/run.cjs` (import des 3 ROMs, titre, menu, mission, annuler, recommencer, éditeur) | passe, aucune erreur console |
| Toutes les missions des 3 ROMs (655), ordinateur contre ordinateur au niveau Normal, 8 jours chacune | 124 714 actions, aucune exception, aucun état incohérent |
| Parcours à la main dans Chromium, en français : téléphone tenu droit 393×852 (toucher, écran ×3) et ordinateur 1280×800 | constats ci-dessous |

**Limites de cet examen** : pas de vrai iPhone (Safari, son, installation en appli, performances du
plateau HD-2D), pas de ROM européenne ou japonaise, serveur non joint depuis la page d'essai (les écrans
en ligne ont été vus vides). Les essais automatiques ne voient ni un son en retard ni une animation
laide : ils trouvent les plantages, pas l'inconfort.

### 1.2 Verdict

Le **fond est solide et rare** : règles fidèles des trois jeux, 655 missions lues des ROMs avec leurs
dialogues, l'IA d'origine, rangs, éditeur complet, cartes en ligne, classements vérifiés par le serveur,
sauvegarde cloud, six langues, et une base de code tenue (tests, étalons, règles écrites).

La **forme n'est pas prête pour le public**. Le jeu est une **alpha technique** : tout existe, mais
58 sessions ont ajouté des fonctions une par une sans passe d'ensemble sur l'expérience. L'impression de
fouillis est fondée et a des causes précises (§ 1.3). Les bugs que j'ai pu reproduire sont peu nombreux et
surtout d'interface (§ 1.4) : ceux que le propriétaire rencontre viennent très probablement du toucher
réel, de Safari et du plateau HD-2D, que mes essais ne voient pas. Il faut donc **sa liste**, et un moyen
simple de la produire (lot 1).

Distance estimée jusqu'à une **bêta publique** : lots 1 à 6, soit **13 à 18 sessions** (estimation, à
≈ 25-30 $ la session). Aucune nouvelle fonction de jeu n'est nécessaire avant la sortie.

### 1.3 D'où vient le « fouillis »

- **F1. Deux interfaces dans le même jeu.** Les menus (titre, menu principal, campagnes, cartes
  communautaires, options, crédits) sont en style console pixel. Mais **la partie elle-même** (barre du
  haut, boutons « Menu » / « Fin de tour », menu d'actions, menu de partie, prévision de dégâts, fiche
  d'infos, fenêtre de dialogue, écran de victoire) et **tout l'éditeur** sont restés dans l'ancien style
  « appli web sombre » (police système, boutons arrondis). Les réglages ouverts en partie sont, eux, en
  style console par-dessus. On passe 95 % du temps dans la partie : c'est elle qui donne l'impression
  d'un prototype.
- **F2. Sur téléphone, le plateau est minuscule.** Une carte de 19×12 tenue droite s'affiche avec des
  cases de **16 px** (≈ 2,5 mm) et occupe **≈ 22 % de l'écran**, entre deux grandes zones vides. Cause :
  la caméra montre toujours la carte entière au départ (`Camera.fit`) et arrondit vers le bas à un
  multiple de 16 pixels physiques. Viser une unité au doigt est difficile.
- **F3. Barre du haut en partie, sur téléphone** : « Orange Star » coupé, « Fin de tour » sur deux
  lignes, bouton ▦ sans nom (vue de dessus), jauge de pouvoir détachée sous la barre, orbe de caméra en
  bas à droite. Cinq commandes de styles différents autour du plateau.
- **F4. Trop de choix montrés d'emblée.**
  - Préparer une mission de campagne : 7 lignes (Humain / Ordinateur, CO, partenaire de tag, difficulté,
    CO adverse, partenaire adverse) avant « Jouer », dont un partenaire de tag proposé pour AW1 et AW2,
    qui n'en ont pas. Boutons « Règles », « Classement », « Jouer » alignés en escalier.
  - Menu de partie : 9 entrées (Fin de tour, Annuler, Pouvoir, Règles, Réglages, Recommencer,
    Abandonner, Retour au menu, Annuler).
  - Options : 14 réglages, dont plusieurs techniques (inverser l'axe X / Y de la caméra, images par
    seconde, compteur d'images, « Musique de », « Graphismes de la carte », « Plateau »).
- **F5. Écrans qui débordent sur téléphone.** Onglets d'Options coupés (« Sauvegar… », l'onglet ROMs
  hors de l'écran sans indication), libellés tronqués (« Graphismes d… », « Animations de c… »), réglages
  en partie sur trois lignes par libellé avec le texte d'aide coupé en bas, menu de partie dont « Retour
  au menu » passe sous « Annuler ». Sur chaque page, la fenêtre du haut prend ≈ 40 % de l'écran pour
  deux lignes d'aide.
- **F6. Voix et textes inégaux.** Tutoiement en ligne (« Indique ton adresse e-mail », « Connecte-toi »),
  vouvoiement ailleurs (« vos ROMs », « Votre progression ») ; « 8 jour(s) » ; dialogues des missions en
  anglais dans une interface en français (texte des ROMs US).
- **F7. Éditeur.** Sur téléphone, le bouton ☰ ouvre une feuille qui mélange outils, liste des 19 terrains
  en mots, et panneaux (Fichier, Carte, Joueurs…) ; les palettes sont des mots et non des images de
  tuiles ; les panneaux sont de longs formulaires. Fonctionnel, mais d'un autre produit.
- **F8. Écran « Cartes communautaires »** : la fenêtre du haut affiche les filtres comme du texte (« Tri :
  Mieux notées »), la recherche apparaît deux fois, l'état vide n'explique pas quoi faire.

### 1.4 Bugs et risques trouvés

| # | Constat | Gravité |
| --- | --- | --- |
| B1 | **Bouton Retour du navigateur** : après un Retour depuis une page (« Cartes communautaires », Options…), le menu s'affiche mais son entrée d'historique porte le nom de la page quittée (`history.state` lu pendant l'essai ; cause probable dans `app/history.ts`, qui réécrit l'entrée avant que le menu soit ouvert). Après un passage par Campagnes, un Retour depuis une autre page a mené à l'écran titre au lieu du menu. Le Retour depuis la préparation d'une mission saute directement au menu, alors que le bouton ◀ à l'écran remonte d'un niveau. | gênant (Android, geste de Safari) |
| B2 | **Action refusée par le moteur : rien à l'écran.** `onError` n'écrit qu'un `console.warn`. Pour le joueur, son ordre disparaît sans explication ; pour l'ordinateur, la même action peut être reproposée sans fin. Vu sur la version du 28/10 : débarquement sur un ennemi caché par le brouillard (« drop tile occupied », 3 missions d'AW1), tour de l'ordinateur bloqué. Pas reproduit avec l'IA actuelle, mais le moteur refuse toujours ce débarquement et rien ne protège la boucle. | bloquant quand il arrive |
| B3 | L'écran de victoire s'affiche **en même temps** que le dialogue de fin de mission (vu sur la version du 28/10, à revérifier). | mineur |
| B4 | Débordements de F5 (menu de partie, onglets, libellés, aide coupée). | gênant sur téléphone |
| B5 | **Aucun essai automatique ne touche l'écran** : le scénario e2e joue au clavier et par `ctrl.tap()`. Le toucher, le plateau HD-2D et le téléphone ne sont couverts par rien, alors que c'est là que le propriétaire joue. | risque |
| B6 | **ROMs** : tout code de jeu `AWR*` / `AW2*` est accepté, mais seules les ROMs US sont testées, et plusieurs lecteurs utilisent des adresses US (`rom/sound.ts`, scènes sur l'état de la partie, données de l'IA GBA). Résultat inconnu avec une cartouche européenne ou japonaise. | risque de lancement |
| B7 | **Dépôt** : la branche par défaut de GitHub et `CLAUDE.md` désignaient `claude/great-cori-0k20w7`, en retard de 117 commits sur `production`. Cette session a démarré sur l'ancienne version. `CLAUDE.md` est corrigé ; la branche par défaut de GitHub reste à changer (réglage du dépôt). | risque de travail perdu |
| B8 | Restes de `docs/REVIEW.md` (« Reste à faire ») : validation complète de `objectives` / `structures.targets` dans `parseMapFile`, taille maximale d'une carte publiée, `confirm()` du navigateur encore utilisé à 3 endroits, limites de mise à jour d'une carte, comptes jetables et signalements. | à traiter avant ouverture |

### 1.5 Ce qui manque pour ouvrir au public (hors interface)

- **Première visite.** Sans ROM, le site ne montre que l'écran d'importation : un visiteur ne peut rien
  essayer et aucune page n'explique comment obtenir la copie de sa cartouche. Pas de tutoriel propre
  (l'entraînement d'AW1 en tient lieu, seulement avec cette ROM, en anglais).
- **Données personnelles (RGPD)** : des comptes par e-mail existent, mais ni page de confidentialité, ni
  suppression de compte, ni conditions pour les cartes publiées.
- **Modération** : 5 signalements cachent une carte, mais aucun outil pour le propriétaire (voir les
  signalements, rétablir, bannir).
- **Exploitation** : codes de connexion envoyés par un compte Gmail (quota quotidien) ; des limites de
  débit existent pour les parties classées et les sauvegardes, pas pour la publication de cartes ; aucune
  remontée des erreurs des joueurs ; une nouvelle version remplace l'ancienne sans prévenir (le service
  worker prend la main seul) ; version figée à 0.1.0.
- **Signalement de bug** : une partie est déjà « carte + graine + liste d'actions », mais rien ne permet
  au joueur d'envoyer ce fichier.

## 2. Plan

Principe : **gel des nouvelles fonctions** jusqu'à la bêta. Chaque lot fait une ou deux sessions, se
termine par les vérifications de `docs/ENGINEERING.md` § 4, des captures en 393×852, 852×393 et
1280×800, et une publication sur `production` seulement à la demande du propriétaire.

### Lot 1 — Stabiliser et rendre les bugs visibles (2 à 3 sessions)

1. **Liste des bugs du propriétaire** dans `docs/BUGS.md` (un par ligne : où, quoi, appareil, état).
2. **« Signaler un problème »** dans le menu de partie et Options : exporte un fichier (version, appareil,
   réglages, carte, graine, journal d'actions, dernière erreur) que le propriétaire m'envoie ; je rejoue
   la partie à l'identique. Aucune ROM dedans.
3. **Erreurs visibles** (B2) : une action refusée affiche un message ; une action refusée de l'ordinateur
   termine son tour au lieu de boucler ; erreurs inattendues gardées pour le rapport.
4. **Essais au toucher** (B5) : scénario e2e sur téléphone (toucher réel sur le plateau HD-2D et
   classique, menu d'actions, combat, fin de tour, Retour) ; l'essai des 655 missions ajouté aux étalons.
5. Corrections : B1 (historique), B3, B4, puis la liste du propriétaire, chacune avec son test.
6. Restes de la revue (B8) qui touchent la sécurité des cartes publiées.

*Fini quand* : la liste du propriétaire est vide ou triée, les essais au toucher passent sur les trois
formats.

### Lot 2 — Simplifier (2 sessions)

1. **Préparation d'une mission** : pour une mission de campagne, un écran « mission, rang obtenu,
   difficulté, Jouer » ; le reste (qui joue chaque armée, COs, partenaires) derrière « Options avancées »,
   et seulement ce que le jeu de la mission permet (pas de tag hors DS).
2. **Menu de partie** à 5 entrées : Fin de tour, Pouvoir, Annuler l'action, Options, Quitter ; « Quitter »
   ouvre Recommencer / Abandonner / Retour au menu ; « Règles de cette carte » rejoint la fiche d'infos.
3. **Options** : l'essentiel (musique, bruitages, langue, vitesse de l'ordinateur, animations, dialogues)
   et un onglet « Avancé » pour le reste ; **la même liste** en partie et dans le menu ; onglets qui
   tiennent sur un téléphone.
4. **Retour** : une seule règle partout (un niveau à la fois, à l'écran comme au navigateur).
5. **Textes** : une seule voix (à décider : tu ou vous), pluriels, lexique des termes de jeu, relecture
   des six langues sur les écrans changés.

*Fini quand* : un nouveau joueur lance sa première mission en 3 touchers depuis le menu, sans lire.

### Lot 3 — Une seule interface, pensée pour le téléphone (4 à 5 sessions)

Le plus gros lot, et celui qui change le plus l'impression. À faire avec la compétence `pixel-art-ui`.

1. **Plateau** (F2) : sur écran tactile, cases d'au moins ≈ 40 px au départ, carte qui défile et suit
   l'action, bouton « voir toute la carte » ; plus de bandes vides ; paysage et encoches vérifiés.
2. **Barre de partie en style console** (F1, F3) : armée, CO, jour, fonds, jauge de pouvoir dans une
   plaque du haut ; fiche case + unité en bas comme dans les jeux ; « Fin de tour » et « Menu » en plaques.
3. **Menus d'actions, d'achat et prévision de dégâts** en fenêtres console, avec le dessin de l'unité et
   son prix dans le menu d'achat.
4. **Fenêtre de dialogue, écran de victoire et rang, messages** en style console ; victoire après le
   dialogue de fin.
5. **Éditeur** (F7) : même style, palettes en images de tuiles et d'unités, barre d'outils courte, panneaux
   découpés en pages courtes. Peut passer après la bêta si le temps manque (l'éditeur sert à moins de
   joueurs que la partie).

*Fini quand* : plus aucun écran dans l'ancien style ; une partie entière se joue à une main sur un
téléphone tenu droit.

### Lot 4 — La première visite (2 à 3 sessions)

1. **Écran d'importation** : explication en trois phrases, lien vers une page « Comment copier ma
   cartouche », messages clairs par cas (mauvais fichier, version non prise en charge, ROM déjà là).
2. **Essayer sans ROM** (selon la décision D2) : quelques cartes d'essai avec nos propres dessins et nos
   sons, pour voir le jeu avant d'importer.
3. **Tutoriel propre** : 3 ou 4 petites cartes avec nos dialogues, dans la langue du joueur (déplacer,
   attaquer, capturer, construire), jouables avec ou sans ROM.
4. **Progression de campagne** : « Continuer la campagne » sur le menu, mission suivante proposée après
   une victoire, pourcentage et rangs par série.
5. **Compatibilité des ROMs** (B6) : essais avec les versions européennes et japonaises si le propriétaire
   les fournit ; sinon, message net « version non prise en charge » au lieu d'un jeu à moitié lu.

### Lot 5 — Prérequis d'ouverture (2 à 3 sessions)

1. **Légal** : page de confidentialité, suppression de compte (fonction edge + migration), règles pour les
   cartes publiées, mentions « jeu de fans, non affilié », adresse de contact. Le texte juridique est à
   valider par le propriétaire.
2. **Modération** : page réservée au propriétaire (signalements, cacher / rétablir, bloquer un compte),
   filtre des noms et descriptions.
3. **Serveur** : limite de débit sur la publication de cartes, envoi des e-mails par un service prévu pour
   (au lieu de Gmail), sauvegardes de la base, remontée anonyme des erreurs, tableau de bord minimal.
4. **Mises à jour** : numéro de version réel, journal des changements dans le jeu, annonce « nouvelle
   version, recharger », relecture automatique des ROMs déjà en place.
5. **Appareils** : iPhone Safari (installation, stockage, son), Android Chrome, ordinateur Chrome /
   Firefox / Safari ; repli automatique sur le plateau classique si le HD-2D rame.
6. **Dépôt** (B7) : une branche par défaut à jour, une seule branche de travail nommée dans `CLAUDE.md`.

### Lot 6 — Bêta fermée, puis publique (1 à 2 sessions, plus les retours)

1. Bêta fermée : 5 à 10 joueurs choisis par le propriétaire, deux semaines, retours par « Signaler un
   problème ».
2. Corrections, puis **feu vert** si : aucun bug bloquant ouvert ; première mission lancée sans aide par
   chaque testeur ; une partie complète sur iPhone et Android sans erreur ; lot 5 terminé.
3. Ouverture : annonce, surveillance des erreurs la première semaine.

### Après la sortie (volontairement repoussé)

Parties en ligne entre joueurs, IA amphibie sur les cartes d'îles, écran de combat propre à AW1 / AW2,
modes Survie et Combat de DS, cadres et police d'AW1 / AW2, restes d'animations (étape 6 du
chantier « Interface console »), profils publics et commentaires.

## 3. Décisions du propriétaire (03/12/2026, 16 h 20)

- **D1. Périmètre** : accepté tel que proposé (campagnes des ROMs, éditeur, cartes communautaires,
  classements, téléphone d'abord ; gel des nouvelles fonctions jusqu'à la bêta).
- **D2. Sans ROM : rien.** L'écran d'importation reste la seule entrée ; le tutoriel (lot 4) demande une
  ROM mais a nos propres textes, dans la langue du joueur.
- **D3. Toute l'interface passe en style console** (partie et éditeur).
- **D4. ROMs européennes et japonaises : plus tard.** Pour la sortie, message net « version non prise en
  charge » plutôt qu'un jeu à moitié lu.
- **D5. Voix des textes : « tu »** partout.
- **D6. Ordre** : libre ; le propriétaire demande de tout faire en autonomie avec des agents, jusqu'au
  04/12 à midi, et si possible une bêta prête à sortir.
- **D7. Pas de liste de bugs fournie** : à nous de les trouver (essais exploratoires, `docs/BUGS.md`).
- **Autorisations données pour ce chantier** : publier sur `production` à chaque lot vérifié ; appliquer
  de nouvelles migrations (ajouts seulement) et redéployer les fonctions edge sur le projet Supabase ;
  avancer la branche par défaut de GitHub jusqu'à `production` et la tenir à jour.
- **Suppression de compte (RGPD)** : exception décidée à la règle « jamais de suppression de données des
  joueurs » : à la demande du joueur lui-même, son compte, son e-mail, ses sauvegardes cloud, ses scores
  et ses notes sont effacés ; ses cartes publiées restent jouables sous le nom « joueur supprimé ».
- **Restent au propriétaire** : valider les textes juridiques, choisir un service d'envoi d'e-mails à la
  place de Gmail, inviter les testeurs de la bêta.

## 4. Avancement (travail autonome du 03/12 au 04/12/2026)

Travail fait par des agents en parallèle, chacun dans sa copie du dépôt, fusionnés et vérifiés un par un
(typecheck, tests, étalons, scénario de bout en bout, captures regardées sur téléphone).

### Fait et fusionné

| Lot | Constat | Ce qui a changé |
|---|---|---|
| 3.5 | F7 | **Éditeur en style console** : barre courte en haut, outils et palettes en images en bas, menu ☰ sans doublon, panneaux en fenêtres à pages, confirmations en deux temps à la place des trois `confirm()` (`ui/editor/`, `editor.css`, `render/palette-art.ts`). |
| 2 | F4, F5, F6, F8, B1 | **Menus simplifiés** : une mission de ROM ne montre que la difficulté et « Jouer » (armées et COs sous « Options avancées », partenaire de tag seulement sur DS) ; Campagnes s'ouvre sur la prochaine mission à gagner (première mission en 3 touchers) ; Options en Essentiel / Avancé, même liste pendant la partie ; **Retour = un niveau à la fois** par tous les moyens (B1 corrigé, tests) ; français au « tu », pluriels `{n:jour|jours}` dans `t()` ; filtres des cartes communautaires en lignes à valeur (`ui/menus.css`). |
| 3.2 à 3.4 | F1, F3, F4, B3, B4 | **Écran de partie en style console** (`ui/game/`, `game.css`) : plaque du haut, plaque de case et d'unité, fenêtres d'action, de construction (dessin de l'unité et prix), de prévision, dialogue, fiche d'infos, règles, résultat. **Menu de partie : Fin de tour, Pouvoir, Annuler, Options, Quitter** (→ Recommencer / Abandonner / Retour au menu) ; les règles de la carte se lisent depuis la fiche d'infos (toucher la plaque de case, puis « Règles »). B3 vérifié : le résultat vient après le dialogue de fin. |
| 3.1 | F2 | **Plateau à taille de doigt sur écran tactile** : cases de ≈ 43 px au lieu de 16 sur un téléphone (plus petite échelle entière ≥ 40 px), vue centrée sur l'armée du joueur, la caméra suit les coups de l'ordinateur visibles, bouton « Toute la carte / Vue rapprochée » au-dessus de l'orbe (touche M, bouton Back de la manette), pincement retenu. À la souris : inchangé. |
| 1 | (nouveau) | **Bug du toucher corrigé** : un toucher sur le plateau ouvrait le menu d'action, puis le clic du même toucher tombait sur le fond du menu et le refermait. Présent dans la version en ligne du 03/12 ; invisible pour le scénario automatique, qui ne touchait pas vraiment l'écran. Deux protections : le canvas annule le clic synthétisé, et l'interface de partie n'accepte qu'un clic dont l'appui a commencé sur elle. |
| 5 | RGPD, B8 | **Suppression de compte** (migration `20261203120000_account_deletion.sql`, fonction edge `delete-account`, onglet Compte : confirmation en écrivant son nom) : compte, e-mail, sauvegardes cloud, scores, notes et signalements effacés ; cartes publiées gardées sous « joueur supprimé ». **Page « Confidentialité et règles »** dans les six langues (Crédits, onglet Compte, fenêtre de connexion). **B8** : `parseMapFile` valide les objectifs et les cibles des volcans ; taille d'une carte publiée bornée (`PUBLISH_LIMITS`, raison `size`). |
| 4 | F9, F10, B7 | **Première visite** : écran d'importation qui dit quoi faire (une cartouche à soi, lue avec un lecteur de cartouches), **refus expliqué** des ROM non prises en charge (versions européennes et japonaises : « seule la version américaine est lue pour l'instant »), accueil au premier lancement, **« Mission suivante »** sur l'écran de résultat, **conseil d'installation** sur l'écran d'accueil (iPhone : Partager → Sur l'écran d'accueil ; se referme pour de bon), **numéro de version** (0.1.0 et jour de construction, dans Crédits et les rapports) et **avis de mise à jour** sur le menu principal (jamais pendant une partie). |
| 5 | (nouveau) | **Limite de publication** (5 cartes nouvelles par heure et 15 par jour, 10 versions par heure et 30 par jour, côté serveur), **modération** par le script `scripts/moderate.sh` (signalements, masquer, rétablir, retirer une carte, voir un joueur, lire les rapports de problème), **rapports de problème** reçus par le serveur (fonction `report-problem`, 256 Kio au plus, limites par personne et globales, effacés au bout de 90 jours ou avec le compte). |
| 1 | B2, B5, B6 | **Les erreurs ne sont plus muettes** : une action refusée dit pourquoi (« Cette unité a déjà agi », « Le transport est plein »…, six langues) ; **un tour d'ordinateur qui se bloque ne fige plus la partie** (son action refusée est notée, il passe son tour) ; journal des 50 dernières erreurs gardé pour les rapports. |
| 1 | (nouveau) | **« Signaler un problème »** : Options > Sauvegarde, et en bas des options pendant une partie. « Envoyer » dépose le rapport sur le serveur et affiche son numéro (à nous citer) ; « Enregistrer un fichier » ouvre la feuille de partage du téléphone ou télécharge le fichier. Le rapport décrit l'appareil, les réglages, les erreurs et la partie (préparation et coups, **jamais de données de ROM**) : `npm run replay:report -- <fichier>` rejoue la partie à l'identique. Rien ne part sans l'un de ces deux appuis. |
| 1 | (nouveau) | **Scénario tactile automatique** (`scripts/e2e/touch.cjs`) : de vrais touchers, sur les deux plateaux et dans les deux orientations (déplacer, attaquer, construire, finir le tour, tour de l'ordinateur). **Passage de toutes les missions** par l'ordinateur contre lui-même (`npm run golden:soak`) pour repérer une mission qui plante ou ne finit pas. |
| 1 | (nouveau) | **Mise à jour sans casse** : après une publication, une page restée ouverte avec l'ancienne version perdait ses fichiers chargés à la demande (plateau HD-2D, lecture des ROMs) parce que le nouveau cache hors ligne effaçait l'ancien. Le cache de la version d'avant est maintenant gardé jusqu'à la suivante. Trouvé en essayant l'envoi des rapports. |
| 3 | (nouveau) | **Écran de résultat en paysage** : les trois boutons tiennent sur une ligne sur un téléphone couché. |
| 1 | Q2, Q3, Q4 | **Plus de partie perdue sans prévenir** : l'essai d'une carte dans l'éditeur ne prend plus la place de la partie en cours ; « Jouer » sur une mission demande d'abord « Une partie est en cours : <carte>, jour N. La remplacer ? » ; les scènes de mission déjà vues ne reviennent plus après « Continuer » ; annuler / refaire de l'éditeur survit à un essai ; redimensionner ou tourner une carte déplace aussi les cases des événements et les cibles des volcans. |
| 1 | R3, R5 | Un record de mission n'est gardé que si la mission est jouée telle que son jeu la pose (plus de « victoire » en faisant abandonner l'ennemi joué à la main) ; les boutons de la fenêtre « Supprimer mon compte » ne sont plus coupés sur téléphone. |
| 1 | R1 | **Coin bas-droit du plateau** : en vue rapprochée, les cases sous l'orbe de caméra et le bouton « Toute la carte » ne pouvaient pas être touchées ; le plateau se tire maintenant assez loin pour les dégager (deux plateaux). |

### Serveur (base et fonctions de production)

- **Quatre migrations appliquées et inscrites**, chacune essayée d'abord par `npm run test:sql` : `20261203120000_account_deletion.sql` (auteur d'une carte facultatif, `delete_account` réservé au rôle de service), `20261203130000_publication_limit.sql` (limites de publication), `20261203140000_moderation.sql` (schéma `moderation`, `reports.handled_at`), `20261203150000_problem_reports.sql` (table `problem_reports`, limites, 90 jours). Rien n'a été supprimé.
- **Fonctions edge en service** : `submit-run` (15), `publish-map` (14), `submit-mission-run` (3), `delete-account` (2), `report-problem` (1). Vérifié sur la production : `delete-account` répond 401 sans connexion et 400 sans confirmation ; un rapport de problème envoyé depuis le client arrive et reçoit son numéro (les rapports d'essai ont été effacés).
- Étalon `golden:replay` identique à la référence après chaque fusion qui touchait `engine`, `ai` ou `online` ; `golden:extract` identique. Les règles du jeu et l'IA n'ont pas changé.
- `scripts/moderate.sh` (jeton `SUPABASE_ACCESS_TOKEN`) : `reports`, `show`, `hide`, `restore`, `remove`, `player`, `problems`, `problem`. Les commandes de lecture ont été essayées sur la production.

### Publié

- 03/12/2026 au soir : `production` = `42f8ecf` (éditeur, menus, écran de partie, plateau au doigt, suppression de compte).
- 04/12/2026 après-midi : tout le reste du tableau ci-dessus. La branche par défaut de GitHub est avancée à chaque publication.

### À essayer par le propriétaire sur un vrai iPhone (jamais fait : pas de Safari dans l'environnement de travail)

1. Toucher une unité : le menu d'action s'ouvre et reste ouvert ; donner un ordre complet (déplacer, attaquer, capturer).
2. Bouton « Toute la carte / Vue rapprochée », pincement, glisser jusqu'au coin bas-droit et toucher une case sous l'orbe.
3. Téléphone couché : rien sous l'encoche ni sous la barre d'accueil ; écran de résultat lisible.
4. Première visite dans Safari : écran d'importation, conseil d'installation, puis le jeu lancé depuis l'écran d'accueil.
5. Gagner une mission : « Mission suivante ». En lancer une autre pendant une partie : la question « La remplacer ? ».
6. Options > Sauvegarde > « Signaler un problème » : « Envoyer » affiche un numéro ; « Enregistrer un fichier » ouvre la feuille de partage.
7. Éditeur au pouce : peindre, palettes, « Essayer » puis retour (annuler fonctionne encore, « Continuer » ouvre toujours la partie d'avant).
8. Compte : créer, puis supprimer le compte (écrire son nom) : les cartes publiées restent sous « joueur supprimé ».
9. Après une nouvelle publication : l'avis de mise à jour sur le menu principal.

### Décisions du propriétaire (08/12/2026)

- **Partenaire de duo et classement** (Dual Strike) : **autorisé**. Une mission de Dual Strike reste classée quand le joueur ajoute un partenaire (`docs/BUGS.md`, test dans `packages/online/test/missions.test.ts`).
- **Page « Confidentialité et règles »** et adresse de contact `endlesswars.thegame@gmail.com` : validées.
- **E-mails** : le SMTP Gmail est gardé (jeu de niche, envois rares). À revoir seulement si les codes de connexion n'arrivent plus.
- **Pas de bêta fermée** : le projet est ouvert directement, en open source, et annoncé sur Reddit ; les contributions sont les bienvenues (§ 5).
- **Numéro de version** : 0.1.0 (`package.json`), inchangé.

### Reste (petit, sans urgence)

- La question « remplacer la partie en cours ? » n'est pas encore posée sur la page d'une carte communautaire (« Jouer librement », « Jouer en classé »).
- L'éditeur n'a pas de bouton « Toute la carte » (le pincement fonctionne).
- Vieux CSS d'avant le style console encore présent dans `style.css` (`.hud`, `.screen`, `.toast`…), sans effet.
- Le panneau Dialogues de l'éditeur n'est pas découpé en pages comme les autres.
- Bande vide en bas des menus sur écran tactile (la place des aides de touches).
- Le Retour du navigateur pendant une partie ramène au menu (la partie est gardée, « Continuer » la rouvre).
- Une ROM japonaise d'AW1 ou d'AW2 reçoit le message « pas l'un des trois jeux » au lieu de « version non prise en charge ».
- Les fonctions edge ne sont pas vérifiées par un compilateur (pas de Deno dans l'environnement) : elles sont essayées par leurs réponses.
- Deux bugs mineurs ouverts du second testeur (`docs/BUGS.md`, R2 et R4) : le Retour du navigateur sur la page d'aide de l'importation et sur la page Confidentialité ouverte depuis l'onglet Compte.

## 5. Ouverture en open source (décision du propriétaire, 08/12/2026)

### Choix

- **Licence GPL-3.0** (choix du propriétaire) : chacun peut utiliser, modifier et redistribuer le code, toute version redistribuée reste open source. Les extraits de décompilation de `docs/research/awds/` restent CC0 (projet sturmds).
- **Nouveau dépôt public `pelikast/endless-wars-game`** (choix du propriétaire) plutôt que de rendre public le dépôt d'origine : celui-ci porte la branche `rom-dumps` (les ROMs de travail). Même supprimée, GitHub garde son commit téléchargeable par son identifiant, et le journal public des pushes le révèle pendant 90 jours : une ROM téléchargeable depuis le dépôt exposerait tout le projet à un retrait. Le dépôt d'origine reste donc privé, comme archive et réserve de ROMs.
- **Branches du dépôt public** : `main` (par défaut, cible des pull requests) et `production` (construite par Netlify). On publie en avançant `production` sur `main` après vérification avec les ROMs.

### Vérification de l'historique (08/12/2026)

Tous les fichiers de tous les commits des branches autres que `rom-dumps` (330 commits) ont été passés en revue :

- **aucune ROM**, aucun fichier binaire autre que les deux polices sous licence OFL, l'icône et le logo du projet ;
- **aucun secret** : seule la clé `anon` de Supabase (publique par nature, protégée par les règles d'accès) ; pas de jeton, pas de clé `service_role`, pas de mot de passe ;
- **aucune adresse personnelle** : les commits sont signés « Claude » ; la seule adresse du projet est celle de contact ;
- données tirées des jeux : seulement les chiffres de règles (`packages/engine/data`, `packages/ai/data`), les empreintes des étalons et dix-huit noms de cartes dans `scripts/golden/reference/replay.txt`.

À savoir avant d'ouvrir : `CLAUDE.md`, `docs/PLAN.md` et l'historique montrent que le jeu a été écrit avec une IA, et contiennent des notes de budget des sessions. Le `README.md` le dit ouvertement ; rien n'y est sensible.

### Ajouté pour l'ouverture

- `LICENSE` (GPL-3.0), `README.md` (anglais : ce qu'est le jeu, ROM à apporter, état, structure, développement, crédits, mentions légales), `CONTRIBUTING.md` (règles du code en une page, vérifications avant une pull request, ce qui se décide avec le propriétaire), `SECURITY.md` (signalement privé des failles), modèles d'issue et de pull request, et une **vérification automatique** (`.github/workflows/ci.yml` : types, tests sans ROM, étalon des cartes de démonstration, construction du client) sur chaque pull request.
- Dans le jeu : ligne **« Code source »** dans les Crédits (six langues), qui ouvre le dépôt.

### Fait le 08/12/2026

- Le propriétaire a créé `pelikast/endless-wars-game`, **directement en public**. La session y a poussé `main` et `production` (commit `4aa8074`, 333 commits), après une dernière vérification de ce qui partait : le commit de `rom-dumps` hors de l'ascendance, aucun fichier de ROM, aucun secret, aucune adresse personnelle. GitHub y reconnaît la licence GPL-3.0.

### Ce qu'il reste au propriétaire

1. **Netlify** : relier le site au dépôt public (branche de production : `production`). D'ici là le site continue d'être construit depuis le dépôt privé, que les sessions gardent au même commit.
2. **Réglages du dépôt public** (la session n'y a pas accès) : description et adresse du site dans « About » ; protéger `main` et `production` (pull request obligatoire, pas de push direct par des tiers) ; activer « Private vulnerability reporting » ; vérifier que les Actions sont activées et demandent l'approbation pour les contributeurs extérieurs.
3. Publier le message sur Reddit.

Le dépôt d'origine `pelikast/endless-wars` ne doit jamais devenir public (branche `rom-dumps`).

### Risques connus de l'ouverture

- **Nintendo** : un jeu de fans qui n'embarque aucun contenu des jeux et exige les ROMs du joueur est la forme la plus prudente, mais le nom « Advance Wars » reste une marque et un retrait reste possible. Ne jamais accepter de ROM, de lien vers une ROM ni d'élément extrait dans les issues et les pull requests.
- **Classements** : le moteur et l'IA étant publics, quelqu'un peut écrire un programme qui joue à sa place ; le serveur garantit seulement qu'une partie classée a vraiment été jouée selon les règles.
- **Serveur** : les règles d'accès et les limites sont en place, mais le code qui les décrit devient lisible par tous ; `SECURITY.md` demande un signalement privé.
