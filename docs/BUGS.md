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
| B2 | bloquant (risque) | Une action refusée par le moteur ne montre rien ; un coup refusé de l'ordinateur pourrait se répéter sans fin. | En cours (agent « safety »). |
| B3 | majeur | Écran de victoire affiché en même temps que le dialogue de fin. | Vérifié sur la version actuelle : ne se produit plus (le résultat attend la fin du dialogue). |
| B4 | mineur | Débordements sur téléphone (menu de partie, onglets d'Options, libellés coupés). | **Corrigé** par les nouveaux écrans (menu de partie à 5 entrées, onglets avec repère de défilement, libellés mesurés dans les 6 langues). |
| B5 | majeur | Aucun essai automatique ne touchait vraiment l'écran. | En cours (`scripts/e2e/touch.cjs`, agent « safety »). |
| B6 | mineur | Seules les ROM américaines sont essayées ; les autres étaient acceptées sans garantie. | En cours (agent « first » : message « version non prise en charge »). |
| B7 | mineur | La branche par défaut du dépôt avait 117 commits de retard sur `production`. | **Corrigé** : avancée à chaque publication. |
| B8 | majeur | `parseMapFile` ne validait pas les objectifs ni les cibles des volcans (une carte mal formée faisait planter `checkPublish`) ; taille d'une carte publiée non bornée ; trois `confirm()`. | **Corrigé** : `packages/engine/test/mapfile.test.ts`, `PUBLISH_LIMITS` ; confirmations en deux temps dans l'éditeur. Reste : limite du nombre de publications (agent « server-b »). |

## Trouvés par le premier testeur (03/12/2026, 2 h 30 de jeu au toucher)

| N° | Gravité | Bug | État |
|---|---|---|---|
| Q1 | **bloquant** (Android / Chromium tactile) | Un toucher sur une case ouvrait le menu d'action, puis le clic du même toucher tombait sur le fond du menu et le refermait : impossible de donner un ordre. Présent dans la version en ligne du 03/12. Probablement invisible sur iPhone (Safari choisit la cible du clic quand le doigt se pose) : non vérifié. | **Corrigé** deux fois : le canvas annule le clic synthétisé (`apps/web/test/input.test.ts`), et l'interface de partie n'accepte qu'un clic dont l'appui a commencé sur elle. |
| Q3 | majeur (données perdues) | Lancer une autre partie, ou « Essayer » dans l'éditeur, remplaçait sans prévenir la partie en cours derrière « Continuer ». | En cours (agent « fixes ») : l'essai de l'éditeur ne prend plus l'emplacement ; une question avant de remplacer une partie en cours. |
| Q2 | mineur | Les scènes de mission « une seule fois » (sélection, capture, construction, unité blessée, jauge pleine…) reviennent après un rechargement et « Continuer ». | En cours (agent « fixes »). |
| Q4 | mineur | L'historique annuler / refaire de l'éditeur est perdu après « Essayer ». | En cours (agent « fixes »). |
| — | mineur | Redimensionner ou tourner une carte ne déplace ni les cases « tenues » d'un événement ni les cibles d'un volcan (cartes copiées d'une mission de ROM). | En cours (agent « fixes »). |
| — | à décider | Un partenaire de tag ajouté à une mission de Dual Strike qui n'en avait pas : la partie est-elle encore classée ? Décision du 04/11 : les rangs gardent les conditions des jeux d'origine, donc non. | En cours (agent « fixes »). |

Vérifié sans bug par ce testeur : parties au toucher (déplacer, attaquer, capturer sur deux tours, ravitailler,
fusionner, charger et décharger, pouvoir, fin de tour), victoire avec rang et record gardé, défaite ;
rechargement pendant une animation de pouvoir, le tour de l'ordinateur, un combat, après une annulation ;
rotation du téléphone ; embuscade dans le brouillard ; échange de tag ; éditeur (peindre, transports, essai,
export puis import identique) ; en ligne avec le service local (connexion, publication, note, partie classée,
classement) ; export et import de la sauvegarde ; clavier et souris sur ordinateur.

Pas encore couvert : cartes navales, canons et tuyaux, silos, météo, pouvoir de tag ; missions d'AW2 et de DS
jouées plusieurs jours au toucher ; miroir, rotation et redimensionnement dans l'éditeur ; **un vrai iPhone**.
Un second testeur repasse sur la version refaite (rapport à suivre ci-dessous).
