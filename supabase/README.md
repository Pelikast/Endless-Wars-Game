# Serveur en ligne (Supabase)

Comptes, publication et recherche de cartes, notes, parties classées et classements.
Le client fonctionne sans serveur : tant qu'aucun projet n'est configuré, « En ligne »
garde tout sur l'appareil (`LocalService`, mêmes vérifications).

## Contenu

- `migrations/` : tables, règles d'accès (RLS), fonctions SQL (`start_run`, `leaderboard`, `search_maps`).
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
2. Authentication → Providers → Email : activé. Dans Email Templates → « Magic Link », ajouter le code
   `{{ .Token }}` au message (l'appli demande le code à 6 chiffres, plus pratique pour une PWA).
   Authentication → URL Configuration : mettre l'adresse où l'appli est servie.
3. Installer la CLI (`npm i -g supabase`), puis à la racine du dépôt :
   ```sh
   supabase login
   supabase link --project-ref <ref-du-projet>
   supabase db push                 # crée les tables
   npm run build:functions          # génère functions/_shared/awm.js
   supabase functions deploy publish-map
   supabase functions deploy submit-run
   ```
4. Donner à l'appli l'URL du projet et la clé **anon** (Project Settings → API), au moment du build :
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
