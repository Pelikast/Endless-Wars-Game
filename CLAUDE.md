# Consignes pour Claude

- **Nom du projet : Endless Wars** (décidé par le propriétaire le 27/10/2026 ; « Advance Wars Maker » / AWM n'était qu'un nom provisoire). L'utiliser partout où le nom est visible (interface, page, manifeste, documents). Les identifiants internes (`@awm/*`, clés `awm-*` de stockage, nom du dépôt) restent tels quels pour ne pas perdre les données déjà gardées sur les appareils.
- **Toujours répondre en français** au propriétaire du projet (messages, résumés, questions). Le code, les identifiants et les messages de commit peuvent rester en anglais.
- Avant de commencer, lire `docs/PLAN.md` (feuille de route et décisions) et `docs/research/README.md` (règles extraites des ROMs, points à vérifier).
- Ne jamais commiter de ROM ni de données extraites des ROMs autres que les chiffres de règles (`packages/engine/data`).
- Le dépôt GitHub est **privé** (confirmé par le propriétaire). La branche `rom-dumps` contient les ROMs de travail : ne jamais la fusionner ni copier ses fichiers dans une autre branche.

## Mode autonome (demandé par le propriétaire le 27/10/2026)

- **Continuer sans attendre** : à la fin de chaque session, ne pas s'arrêter. Mettre à jour `docs/PLAN.md` (état, « Prochaine étape suggérée », journal des sessions), commiter, pousser, puis **lancer soi-même la session suivante** avec l'outil `create_session` (serveur `claude-code-remote`, à charger avec ToolSearch), sur ce dépôt et la même branche de travail, avec un message de départ autonome (ce qu'il faut faire, où en est le journal des sessions, rappel de ces consignes). Continuer ainsi jusqu'au bout de la feuille de route.
- **Questions** : en poser au propriétaire (AskUserQuestion) seulement quand c'est vraiment à lui de décider (choix de produit, comptes, identifiants, argent) ; sinon choisir l'option raisonnable, la noter dans `docs/PLAN.md` (« Décisions prises ») et avancer. Une question en attente ne bloque pas le reste : travailler sur autre chose en attendant.
- **Budget** : le 27/10/2026, il restait environ 177 $ d'utilisation sur 250 $ (forfait Max x5 : un léger dépassement est accepté, pas un gros). Viser 20 à 30 $ par session. Chaque session note son coût estimé dans le journal des sessions de `docs/PLAN.md`. **Mise à jour du 27/10 au soir (session 10)** : le propriétaire indique qu'il reste ≈ 95 $ sur le forfait cloud, et qu'au-delà l'usage passe sur son forfait Max x5 (≈ 30 % utilisés pour la semaine) : la limite de 190 $ est levée, continuer jusqu'au bout de la feuille de route sereinement, sans gaspiller (mêmes règles d'économie).
- **Économie** : pas de workflows ni de sous-agents en masse ; commandes ciblées ; ne pas lire de gros fichiers entiers ; suite de tests complète (≈ 6 min à cause de l'arène IA) en arrière-plan, une fois en fin de session.
- **Fin de chaque session** : `npm test` et `npm run typecheck` verts ; reconstruire `npm run build:single -w apps/web` et republier `apps/web/dist-single/awm-embed.html` sur l'artifact https://claude.ai/artifact/B2MTqfHurESx5Cu55bNAbA (action `read` puis `publish` avec `url`) quand le client a changé ; résumé clair en français.
- Pas de pull request sauf demande du propriétaire.
