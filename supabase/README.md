# Serveur en ligne (Supabase)

Comptes, publication et recherche de cartes, notes, parties classées et classements.
Le client fonctionne sans serveur : tant qu'aucun projet n'est configuré, « En ligne »
garde tout sur l'appareil (`LocalService`, mêmes vérifications).

## Contenu

- `migrations/` : tables, règles d'accès (RLS), fonctions SQL (`start_run`, `leaderboard`, `search_maps`,
  `start_mission_run`, `mission_leaderboard`, `delete_account`, `publish_refusal`, `submit_problem_report`),
  et le schéma `moderation` (fonctions du propriétaire, appelées par `scripts/moderate.sh`, jamais par l'appli).
  Une migration s'applique **avant** de publier le client qui en dépend.
- `functions/publish-map`, `functions/submit-run` : fonctions edge (Deno). Elles exécutent les
  vérifications du moteur (`packages/online/src/validate.ts`) : `checkPublish` (lecture du fichier,
  règles personnalisées, problèmes bloquants) et `verifyRun` (la partie est rejouée, chaque coup de
  l'ordinateur doit être exactement celui que l'IA joue, la graine vient du serveur).
- `functions/submit-mission-run` : fin d'une partie classée sur une mission d'une ROM (campagne,
  entraînement, War Room). L'appareil envoie la mission (`checkMissionContent` : chaque champ vérifié, la
  carte relue par le moteur), la fonction rejoue la partie (`verifyMissionRun`) et calcule elle-même le
  score et le rang avec les formules des jeux (`packages/engine/src/score.ts`). La carte d'une mission est
  une donnée de la ROM : elle n'est **jamais gardée**, seulement son empreinte (sha-256 du JSON canonique)
  et la version du lecteur. Un long rejeu s'arrête sur un point de reprise rendu à l'appareil, qui le
  renvoie avec la mission ; le serveur n'en garde que l'empreinte et refuse tout autre point de reprise.
- `functions/delete-account` : suppression du compte, à la demande du joueur lui-même (décision du
  03/12/2026, `docs/RELEASE.md` § 3). La fonction vérifie le jeton, appelle `delete_account` (une
  transaction : profil, sauvegardes cloud, parties classées et de missions, notes, signalements, rapports de problème, journal des publications) puis
  supprime l'utilisateur par l'API d'administration de l'authentification. Les cartes publiées restent,
  sans auteur (`maps.owner` nul, « joueur supprimé » dans l'appli), avec leurs classements.
- `functions/report-problem` : un rapport de problème que le joueur a choisi d'envoyer (« Signaler un
  problème », puis « Envoyer » ; rien ne part tout seul). Connecté ou non. La fonction vérifie le texte
  (1000 caractères au plus) et le document (un objet JSON de 256 Kio au plus, `checkProblemReport`), puis
  `submit_problem_report` le range dans `problem_reports`, que personne ne lit sauf le propriétaire.
- `functions/_shared/awm.js` : moteur + vérifications en un fichier, **généré** par `npm run build:functions`
  (non commité).
- `tests/` : `npm run test:sql` charge les migrations dans un PostgreSQL local jetable et vérifie les
  règles d'accès (`tests.sql`), la suppression de compte (`account-deletion.sql`), la limite de publication
  et la modération (`moderation.sql`), les rapports de problème (`problem-reports.sql`), puis lance chaque
  commande de `scripts/moderate.sh` sur cette base (`moderate.sh`) ; il faut PostgreSQL 16 installé.

## Mise en route (propriétaire)

1. Créer un projet sur https://supabase.com (offre gratuite).
2. **Envoi des e-mails (SMTP)** : sans SMTP à soi, Supabase n'envoie les e-mails de connexion qu'aux
   membres de l'équipe du projet et ne laisse pas modifier les modèles. Le plus simple et gratuit : une
   adresse Gmail dédiée au jeu (500 e-mails par jour) :
   - Gmail : activer la validation en deux étapes (https://myaccount.google.com/security), puis créer un
     « mot de passe d'application » (https://myaccount.google.com/apppasswords, nom « Supabase ») :
     16 lettres à copier.
   - Supabase → Authentication → Emails → SMTP Settings → activer « Custom SMTP » : expéditeur = l'adresse
     Gmail, nom = Endless Wars, hôte `smtp.gmail.com`, port `465`, identifiant = l'adresse Gmail complète,
     mot de passe = les 16 lettres (sans espaces). Enregistrer.
   - Authentication → Emails → Templates : dans « Magic Link » **et** « Confirm signup », mettre le code
     `{{ .Token }}` dans le message (l'appli demande ce code à 6 chiffres, plus pratique qu'un lien pour une
     PWA). Authentication → Sign In / Providers → Email : laisser la longueur du code (Email OTP Length) à 6.
   - Authentication → URL Configuration : mettre l'adresse où l'appli est servie (utile seulement quand elle
     sera hébergée ; la connexion par code n'en dépend pas).
3. Installer la CLI (`npm i -g supabase`), puis à la racine du dépôt :
   ```sh
   supabase login
   supabase link --project-ref <ref-du-projet>
   supabase db push                 # crée les tables
   npm run build:functions          # génère functions/_shared/awm.js
   supabase functions deploy publish-map
   supabase functions deploy submit-run
   supabase functions deploy submit-mission-run
   supabase functions deploy delete-account
   supabase functions deploy report-problem
   ```
   Plus simple pour le propriétaire : autoriser l'environnement cloud de Claude à joindre `api.supabase.com`
   et `zzaqfkwehwphuzzwtbhy.supabase.co`, puis donner un jeton d'accès personnel temporaire
   (https://supabase.com/dashboard/account/tokens) : Claude crée les tables et déploie les fonctions par
   l'API de gestion, et le jeton est révoqué ensuite.
4. Donner à l'appli l'URL du projet et la clé **anon** (Project Settings → API), au moment du build
   (fait : `apps/web/.env.production`, utilisé par `npm run build`) :
   `VITE_SUPABASE_URL=https://<ref>.supabase.co VITE_SUPABASE_ANON_KEY=<clé anon> npm run build`.
   La clé anon est publique par nature (les règles RLS protègent les données). La clé
   **service_role** ne va jamais dans le dépôt ni dans l'appli : les fonctions edge la reçoivent
   automatiquement de Supabase.
5. Parties longues : une fonction edge a environ 2 s de CPU. Une partie trop longue à rejouer reste
   « en attente » ; `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run verify:pending` les termine
   (à lancer à la main ou sur une tâche planifiée, sur une machine de confiance).

## Règles du classement

- Une partie classée = carte publiée (version courante) + niveau de l'ordinateur ; le joueur 1 est la
  personne, les autres armées sont l'ordinateur avec le CO de la carte ; le jeu de base est celui de la carte.
- Ordre : moins de jours, puis moins d'unités perdues, puis le temps mesuré sur l'appareil.
  Meilleure partie de chaque joueur seulement. Publier une nouvelle version repart d'un classement vide.
- Missions des ROMs (`mission_runs`) : un classement par mission (`aw2:147:hard`), par niveau de
  l'ordinateur et par révision de l'IA (`AI_REVISION`, seule l'actuelle est montrée). La partie doit avoir
  la préparation de la mission (armées, COs et partenaires de la mission ; le joueur ne choisit son CO
  que là où le jeu le laisse choisir, parmi ceux de ce jeu ; tous les ordinateurs au même niveau) et la
  graine donnée par `start_mission_run` (60 par heure et par joueur). Ordre : score du jeu, puis moins de
  jours, d'unités perdues, puis le temps ; meilleure victoire de chaque joueur. Seules comptent les parties
  jouées sur la mission telle que la plupart des joueurs l'ont (empreinte majoritaire, comptée en joueurs) :
  une autre version de la ROM ou une ROM modifiée est gardée mais pas montrée.
- « Mieux notées » : moyenne de Plaisir, Équilibre et Apparence, ramenée vers 3 tant qu'il y a peu de
  notes (moyenne bayésienne, 5 notes fictives à 3). La difficulté est affichée, pas classée.
- 5 signalements « ouverts » cachent une carte (son créateur la voit encore) jusqu'à décision du
  propriétaire (voir « Modération »). Un signalement jugé (carte cachée ou rétablie) ne compte plus.
- Publication : 5 nouvelles cartes par heure et 15 par jour ; 10 nouvelles versions par heure et 30 par
  jour (heure et jour glissants, par joueur ; une carte retirée compte quand même). Les chiffres sont dans
  la fonction SQL `publish_refusal` (seul endroit) ; au-delà, l'appli dit d'attendre.

## Modération (propriétaire)

`scripts/moderate.sh` regarde et range l'espace partagé, depuis un terminal, avec le même jeton que le
déploiement des fonctions (`SUPABASE_ACCESS_TOKEN`, jeton d'accès personnel Supabase ; jamais dans le
dépôt). Il passe par l'API de gestion de Supabase, comme l'éditeur SQL du tableau de bord : il voit tout,
même les cartes sans auteur. Chaque valeur tapée est vérifiée (identifiant de carte) ou envoyée en
hexadécimal (noms) : un nom de carte ne peut pas devenir une commande SQL.

```sh
bash scripts/moderate.sh reports            # cartes signalées (les plus signalées d'abord), puis les cachées
bash scripts/moderate.sh show <id>          # une carte : auteur, version, description, chaque signalement
bash scripts/moderate.sh hide <id>          # la cacher (son auteur la voit encore)
bash scripts/moderate.sh restore <id>       # la remontrer ; ses signalements sont « jugés »
bash scripts/moderate.sh remove <id>        # la retirer pour de bon (il faut retaper son nom exact)
bash scripts/moderate.sh player <nom ou id> # les cartes d'un joueur et ses signalements
bash scripts/moderate.sh problems [nombre]  # les derniers rapports de problème (30 par défaut)
bash scripts/moderate.sh problem <id>       # un rapport : son document va dans problem-<id>.json
```

- Un signalement est « ouvert » tant que le propriétaire n'a pas décidé pour sa carte. `hide` et
  `restore` le marquent jugé (`reports.handled_at`) : une carte rétablie n'est pas recachée par les
  mêmes signalements, seulement par 5 nouveaux. Chaque joueur ne signale une carte qu'une fois.
- `remove` efface la carte avec ses notes, signalements et classements : c'est pour une carte qui
  enfreint les règles (page Confidentialité et règles). Rien d'autre n'est effacé.
- `problem <id>` écrit le document du joueur dans un fichier ; `npm run -s replay:report -- problem-<id>.json`
  rejoue sa partie (avec les ROMs de `roms/` pour une mission).
- Essais : `npm run test:sql` lance chaque commande avec `--local` sur la base de test
  (`MODERATE_PSQL` = la ligne `psql` à utiliser). Ne jamais essayer une commande sur le vrai projet
  « pour voir » : `hide`, `restore` et `remove` changent ce que les joueurs voient.

## Rapports de problème

- Rien n'est envoyé sans que le joueur appuie sur « Envoyer » (pas de mesure d'audience, pas de traceur).
- Un joueur connecté envoie 5 rapports par heure et 20 par jour ; les joueurs sans compte (rien pour les
  compter un par un) en partagent 20 par heure et 100 par jour ; la table refuse tout au-delà de 100 Mio.
  Chiffres dans `submit_problem_report`.
- Un rapport est effacé 90 jours après son envoi (les plus vieux partent à l'arrivée d'un nouveau), et
  avec le compte de son auteur s'il était connecté (`delete_account`). L'adresse IP n'est pas gardée.
