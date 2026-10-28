# Serveur en ligne (Supabase)

Comptes, publication et recherche de cartes, notes, parties classées et classements.
Le client fonctionne sans serveur : tant qu'aucun projet n'est configuré, « En ligne »
garde tout sur l'appareil (`LocalService`, mêmes vérifications).

## Contenu

- `migrations/` : tables, règles d'accès (RLS), fonctions SQL (`start_run`, `leaderboard`, `search_maps`).
  Une migration s'applique **avant** de publier le client qui en dépend (par exemple
  `20261028200000_review_fixes.sql` : sans elle, le client qui ignore les signalements en double est refusé).
- `functions/publish-map`, `functions/submit-run` : fonctions edge (Deno). Elles exécutent les
  vérifications du moteur (`packages/online/src/validate.ts`) : `checkPublish` (lecture du fichier,
  règles personnalisées, problèmes bloquants) et `verifyRun` (la partie est rejouée, chaque coup de
  l'ordinateur doit être exactement celui que l'IA joue, la graine vient du serveur).
- `functions/_shared/awm.js` : moteur + vérifications en un fichier, **généré** par `npm run build:functions`
  (non commité).
- `tests/` : `npm run test:sql` charge les migrations dans un PostgreSQL local jetable et vérifie les
  règles d'accès (il faut PostgreSQL 16 installé).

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
- « Mieux notées » : moyenne de Plaisir, Équilibre et Apparence, ramenée vers 3 tant qu'il y a peu de
  notes (moyenne bayésienne, 5 notes fictives à 3). La difficulté est affichée, pas classée.
- 5 signalements cachent une carte (son créateur la voit encore) jusqu'à décision d'un modérateur
  (Table Editor : `maps.hidden`).
