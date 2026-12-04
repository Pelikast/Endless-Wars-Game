# Bugs connus et corrigés (chantier « Version publique »)

Liste tenue pendant le travail du 03/12 au 04/12/2026 (`docs/RELEASE.md`, lot 1). Le propriétaire ne fournit
pas de liste : les bugs sont cherchés par des testeurs automatiques (vrais touchers sur un écran de
téléphone, parties entières) et par les scénarios `scripts/e2e/`. Gravité : **bloquant** (la partie ne peut
pas continuer, ou des données sont perdues), **majeur** (résultat faux ou fonction inutilisable), **mineur**.

Un bug corrigé garde sa ligne, avec le test qui le reproduisait.

## Trouvés par le bilan (docs/RELEASE.md § 1.4)

| N° | Gravité | Bug | État |
|---|---|---|---|
| B1 | majeur | Le Retour du navigateur renvoyait à l'écran titre ou à la mauvaise page (l'entrée d'historique du menu prenait le nom de la page quittée). | **Corrigé** : un niveau à la fois par tous les moyens ; `apps/web/test/history.test.ts` (3 tests). |
| B2 | bloquant (risque) | Une action refusée par le moteur ne montre rien ; un coup refusé de l'ordinateur pourrait se répéter sans fin. | **Corrigé** : une action refusée dit pourquoi (`game/refusals.ts`, six langues) ; un coup refusé de l'ordinateur est noté et il passe son tour au lieu de recommencer ; `apps/web/test/refusals.test.ts`, `scripts/golden/soak.ts` (toutes les missions jouées par l'ordinateur). |
| B3 | majeur | Écran de victoire affiché en même temps que le dialogue de fin. | Vérifié sur la version actuelle : ne se produit plus (le résultat attend la fin du dialogue). |
| B4 | mineur | Débordements sur téléphone (menu de partie, onglets d'Options, libellés coupés). | **Corrigé** par les nouveaux écrans (menu de partie à 5 entrées, onglets avec repère de défilement, libellés mesurés dans les 6 langues). |
| B5 | majeur | Aucun essai automatique ne touchait vraiment l'écran. | **Corrigé** : `scripts/e2e/touch.cjs` (vrais touchers, deux plateaux, deux orientations : déplacer, attaquer, construire, finir le tour, tour de l'ordinateur), à lancer avant chaque publication. |
| B6 | mineur | Seules les ROM américaines sont essayées ; les autres étaient acceptées sans garantie. | **Corrigé** : une ROM européenne ou japonaise est refusée avec « Cette version du jeu n'est pas encore prise en charge : utilise la version nord-américaine » (`apps/web/test/roms.test.ts`, `packages/rom/test/rom.test.ts`). Lire ces versions : plus tard. |
| B7 | mineur | La branche par défaut du dépôt avait 117 commits de retard sur `production`. | **Corrigé** : avancée à chaque publication. |
| B8 | majeur | `parseMapFile` ne validait pas les objectifs ni les cibles des volcans (une carte mal formée faisait planter `checkPublish`) ; taille d'une carte publiée non bornée ; trois `confirm()`. | **Corrigé** : `packages/engine/test/mapfile.test.ts`, `PUBLISH_LIMITS` ; confirmations en deux temps dans l'éditeur. Limite du nombre de publications : faite (migration `20261203130000_publication_limit.sql`). |

## Trouvés par le premier testeur (03/12/2026, 2 h 30 de jeu au toucher)

| N° | Gravité | Bug | État |
|---|---|---|---|
| Q1 | **bloquant** (Android / Chromium tactile) | Un toucher sur une case ouvrait le menu d'action, puis le clic du même toucher tombait sur le fond du menu et le refermait : impossible de donner un ordre. Présent dans la version en ligne du 03/12. Probablement invisible sur iPhone (Safari choisit la cible du clic quand le doigt se pose) : non vérifié. | **Corrigé** deux fois : le canvas annule le clic synthétisé (`apps/web/test/input.test.ts`), et l'interface de partie n'accepte qu'un clic dont l'appui a commencé sur elle. |
| Q3 | majeur (données perdues) | Lancer une autre partie, ou « Essayer » dans l'éditeur, remplaçait sans prévenir la partie en cours derrière « Continuer ». | **Corrigé** : l'essai de l'éditeur ne prend plus l'emplacement de sauvegarde ni le cloud ; « Jouer » demande d'abord « Une partie est en cours : <carte>, jour N. La remplacer ? » (curseur sur Non, tentative classée signalée) ; `apps/web/test/setup.test.ts`, `scripts/e2e/run.cjs` (l'essai ne touche pas la sauvegarde). |
| Q2 | mineur | Les scènes de mission « une seule fois » (sélection, capture, construction, unité blessée, jauge pleine…) reviennent après un rechargement et « Continuer ». | **Corrigé** : les scènes déjà montrées sont gardées avec la partie (`SavedGame.scenes`, champ facultatif : les anciennes sauvegardes reprennent comme avant) ; `apps/web/test/dialogue.test.ts`, `saves.test.ts`. |
| Q4 | mineur | L'historique annuler / refaire de l'éditeur est perdu après « Essayer ». | **Corrigé** : quitter l'essai rouvre le même éditeur, annuler / refaire compris ; vérifié par `scripts/e2e/run.cjs`. |
| — | mineur | Redimensionner ou tourner une carte ne déplace ni les cases « tenues » d'un événement ni les cibles d'un volcan (cartes copiées d'une mission de ROM). | **Corrigé** : cases tenues et cibles déplacées comme le reste, celles qui sortent de la carte retirées (`editor/reshape.ts`, `apps/web/test/editor.test.ts`). |
| — | à décider | Un partenaire de tag ajouté à une mission de Dual Strike qui n'en avait pas : la partie est-elle encore classée ? Décision du 04/11 : les rangs gardent les conditions des jeux d'origine. | **À décider par le propriétaire** (rien de changé). Aujourd'hui une telle partie reste classée. Un correctif qui la déclasse est écrit (une ligne dans `checkMissionCos`, fonctions edge à redéployer) mais n'est pas fusionné : dans le jeu d'origine, la campagne de Dual Strike laisse choisir un second CO dans beaucoup de missions, et les données lues dans la ROM ne disent pas lesquelles. Tant que ce n'est pas vérifié dans la ROM, interdire serait aussi peu fidèle qu'autoriser. |

Vérifié sans bug par ce testeur : parties au toucher (déplacer, attaquer, capturer sur deux tours, ravitailler,
fusionner, charger et décharger, pouvoir, fin de tour), victoire avec rang et record gardé, défaite ;
rechargement pendant une animation de pouvoir, le tour de l'ordinateur, un combat, après une annulation ;
rotation du téléphone ; embuscade dans le brouillard ; échange de tag ; éditeur (peindre, transports, essai,
export puis import identique) ; en ligne avec le service local (connexion, publication, note, partie classée,
classement) ; export et import de la sauvegarde ; clavier et souris sur ordinateur.

Pas encore couvert : cartes navales, canons et tuyaux, silos, météo, pouvoir de tag ; missions d'AW2 et de DS
jouées plusieurs jours au toucher ; miroir, rotation et redimensionnement dans l'éditeur ; **un vrai iPhone**.
Un second testeur repasse sur la version refaite (rapport à suivre ci-dessous).

## Trouvés en branchant l'envoi des rapports (04/12/2026)

| N° | Gravité | Bug | État |
|---|---|---|---|
| U1 | majeur | Après une publication, une page restée ouverte (ou rouverte depuis le cache) avec l'ancienne version ne trouvait plus ses fichiers chargés à la demande (plateau HD-2D, lecture des ROMs) : le nouveau cache hors ligne effaçait l'ancien et le serveur ne les a plus. Le plateau retombait sur l'affichage classique, avec une erreur. | **Corrigé** (`apps/web/vite.config.ts`) : le cache de la version d'avant est gardé, et la version courante répond d'abord (un rechargement apporte bien la nouvelle). Vérifié dans un navigateur sur deux mises à jour de suite. Vaut à partir de la publication qui suit celle-ci. |

## Trouvés par le second testeur (03/12 et 04/12/2026, version refaite, vrais touchers)

Q1 confirmé corrigé : tous les touchers de ce passage ont ouvert le menu d'action sans contournement.

| N° | Gravité | Bug | État |
|---|---|---|---|
| R1 | majeur | En vue rapprochée sur un téléphone, les cases du coin bas-droit de la carte restaient sous l'orbe de caméra et le bouton « Toute la carte » : le plateau ne pouvait pas être tiré plus loin, une unité ou un bâtiment à cet endroit ne pouvait pas être choisi. | **Corrigé** : une carte plus large que l'écran peut être tirée de la largeur de ces boutons au-delà du bord droit, sur les deux plateaux (`Camera.cornerReach`, `render/diorama/rig.ts`) ; `apps/web/test/camera.test.ts`, `diorama.test.ts` ; rejoué avec le scénario du testeur (6 cases du coin sur 6 touchées, HD-2D et classique). |
| R3 | mineur | Une mission de campagne pouvait être « gagnée » en mettant l'ennemi sur « Humain » dans les options avancées puis en abandonnant à sa place : rang, « Nouveau record ! » et record gardé sur l'appareil (le classement en ligne, lui, refusait déjà). | **Corrigé** : un record n'est gardé que si la partie est la mission telle que son jeu la pose (`recordable`, la même vérification que pour le classement) ; sinon le score s'affiche sans être gardé ; `apps/web/test/score.test.ts`. |
| R5 | mineur | Fenêtre « Supprimer mon compte » sur un téléphone debout : les deux boutons du bas étaient coupés (« Supprimer pour tou », « Confidentialité et »). | **Corrigé** : les boutons d'une fenêtre prennent au moins la largeur de leur libellé et passent sur deux lignes (`ui/menus.css`) ; vérifié sur capture. Reste : changer d'onglet laisse cette fenêtre ouverte par-dessus. |
| R2 | mineur | Première visite : sur la page « Comment obtenir le fichier de mon jeu ? », le Retour du navigateur quitte le site (la page n'ajoute pas d'entrée d'historique). Le bouton Retour de la page et Échap fonctionnent. | Ouvert. |
| R4 | mineur | La page Confidentialité ouverte depuis Cartes communautaires › Compte n'ajoute pas d'entrée d'historique : le Retour du navigateur saute au menu principal, et ◀ ou Échap reviennent à l'onglet Cartes au lieu de Compte. Depuis Crédits, tout fonctionne. | Ouvert. |

Vérifié sans bug par ce testeur, au toucher et à la taille de doigt, debout et couché : plonger, faire surface, ravitailler,
charger, décharger sur une case choisie, attaquer, capturer, exploser, fusionner ; fin de tour et tour de l'ordinateur ;
défaite puis « Réessayer », victoire puis « Mission suivante » ; annuler, fiche d'infos, règles, options (changement de langue
en partie) ; quitter puis « Continuer » (partie identique) ; « Signaler un problème » (fichier complet) ; première visite
(mauvais fichier, `.gba` quelconque et AW2 européen refusés avec un message clair ; menu et campagne avec AW2 seul) ;
Retour un niveau à la fois dans Campagnes, Options et Crédits ; suppression de compte avec le service local.

Pas couvert : silo, réparation du Black Boat, pouvoirs de CO et de duo, dernier article d'un long menu de construction,
météo, missions à canons, lasers ou volcan, longue partie ordinateur contre ordinateur, ordres sur le plateau classique
autres que le coin, caméra tournée par l'orbe, éditeur au toucher, publication, ordinateur de bureau, allemand et portugais
sur tous les écrans, **un vrai iPhone**.
