# Online server (Supabase)

Accounts, map publication and search, ratings, ranked games and leaderboards. The
client works without a server: as long as no project is configured, "Online" keeps
everything on the device (`LocalService`, same checks).

## Contents

- `migrations/`: tables, access rules (RLS) and SQL functions, listed below, plus the `moderation` schema (owner's
  functions, called by `scripts/moderate.sh`, never by the app). A migration is applied **before** publishing the
  client that depends on it.

| Migration (`<date>…_name.sql`) | What it brings |
|---|---|
| `20261028000000_init` | `profiles`, `maps`, `ratings`, `runs`, `reports`; `start_run`, `leaderboard`, `search_maps` |
| `20261028120000_run_checkpoint` | resume point of a long ranked replay |
| `20261028200000_review_fixes` | fixes from the code review (marks on one's own map, search) |
| `20261103000000_run_ai_revision` | each run keeps the AI revision it is played against |
| `20261104120000_saves` | cloud saves (`saves`) |
| `20261104180000_mission_runs` | ROM mission leaderboards (`mission_runs`, `start_mission_run`, `mission_leaderboard`) |
| `20261203120000_account_deletion` | `delete_account` |
| `20261203130000_publication_limit` | publication log and limit (`map_publications`, `publish_refusal`) |
| `20261203140000_moderation` | the `moderation` schema |
| `20261203150000_problem_reports` | `problem_reports`, `submit_problem_report` |
| `20261209120000_mission_leaderboard_by_content` | a mission's leaderboard for one version of its map |
| `20261209180000_profile_reads` | profiles are no longer listed whole to anyone |
| `20261210090000_default_player_name` | a new account is not named after its e-mail address |
| `20261216120000_matches` | online battles (`matches`, `match_seats`, `match_private`, `match_views`, `match_notices`; `match_load`, `match_create`, `match_commit`, `match_refusal`) |
| `20261216120100_push` | `push_subscriptions`; account deletion covers battles |
| `20261216150000_push_notify` | notification functions, Vault secrets, the 15-minute cron calling `match-tick` |
| `20261218120000_match_join_guard` | limit on guessing invitation codes (`match_join_failures`) |
| `20261219120000_match_devices` | battles between devices (`match_shared`, `match_turns`) |
| `20261219150000_match_cancel` | cancel or leave a battle before it starts (`match_departures`, `match_cancel`, `match_leave`) |
| `20261219180000_fixed_bugs_variant` | leaderboards of their own for games with the original bugs fixed |
| `20261221120000_five_armies` | five armies on a map and in a battle |
| `20261224120000_kept_scores` | games played without the server and old records (`start_device_run`, `start_device_mission_run`, `submit_old_records`) |
| `20261227120000_daily_challenges` | the daily challenge (`maps.daily_on`, `daily_challenges`) |
| `20261228120000_bug_fixes` | the original bugs fixed one by one (`bug_fixes`, `known_bug_fixes`) |
| `20261229120000_more_bug_fixes` | twelve more fix ids in `known_bug_fixes` |
| `20261229130000_client_table_grants` | the public key keeps only the table rights the screens use |

- `functions/publish-map`, `functions/submit-run`: edge functions (Deno). They run the engine's
  checks (`packages/online/src/validate.ts`): `checkPublish` (file reading, custom rules, blocking
  problems) and `verifyRun` (the game is replayed, every computer move must be exactly the one the
  AI plays, the seed comes from the server, or from the device for a game registered as played on it).
- `functions/_shared/runs.ts`: what `submit-run` and `submit-mission-run` share (the fields kept from the first call,
  the conditional writes, what a refused replay leaves, the replay's time budget).
- `functions/submit-mission-run`: end of a ranked game on a ROM mission (campaign, training, War Room).
  The device sends the mission (`checkMissionContent`: every field checked, the map re-read by the
  engine), the function replays the game (`verifyMissionRun`) and computes the score and rank itself with
  the games' formulas (`packages/engine/src/score.ts`; a versus map has neither). A mission's map is ROM data: it is **never kept**,
  only its fingerprint (sha-256 of the canonical JSON) and the reader version. A long replay stops at a
  resume point handed back to the device, which sends it back with the mission; the server keeps only its
  fingerprint and refuses any other resume point.
- `functions/delete-account`: deletion of the account, at the player's own request (decision of 03/12/2026, `docs/RELEASE.md` § 3). The function
  checks the token, calls `delete_account` (one transaction: profile, cloud saves, ranked and mission games, ratings, reports, problem reports,
  publication log) then deletes the user through the authentication admin API. Published maps remain, without an author (`maps.owner` null, "deleted
  player" in the app), with their leaderboards.
- `functions/report-problem`: a problem report that the player chose to send ("Report a problem", then
  "Send"; nothing leaves by itself). Logged in or not. The function checks the text (1000 characters at
  most) and the document (a JSON object of 256 KiB at most, `checkProblemReport`), then
  `submit_problem_report` stores it in `problem_reports`, which nobody reads except the owner.
- `functions/match`: the writer of online battles for the players (`match-tick` and `delete-account` write them too; `docs/MATCHES.md` § 6, § 8d and § 13): create, join, act, undo,
  resign, cancel, leave, rematch. Every field through `checkMatchRequest`, every order played by the engine (`playMatch`); the
  full game, its seed and its log stay in `match_private`, which no client reads; each seat reads only its own view
  (`match_views`). Writes go through `match_create` / `match_commit` (one transaction, applied only on top of the
  version read: `matches.rev`); the limits (30 unfinished battles, 20 new a day) are asked first and again by
  triggers. Invitation tokens: 128 random bits, kept as SHA-256. `functions/_shared/matches.ts` reads and writes a
  battle for `match` and `delete-account` (which resigns the player's running battles first).
- `functions/push`: keeps or drops the player's push subscription and sends a test notice (`checkPushCommand`: only
  endpoints of known push services). `functions/_shared/notify.ts` sends the notices of `match`, `match-tick` and `push`.
- `functions/match-tick`: the turn clock of online battles, called every 15 minutes by the database's cron with a
  secret kept in Vault (no player's token): ends a turn whose time ran out, sends reminders, expires unanswered
  invitations.
- `functions/_shared/awm.js`: engine + checks in one file, **generated** by `npm run build:functions` (not
  committed).
- `tests/`: `npm run test:sql` loads the migrations into a disposable local PostgreSQL and checks the
  access rules (`tests.sql`), games registered by the device, unverified games, old records and their boards
  (`kept-scores.sql`), account deletion (`account-deletion.sql`), the publication limit and
  moderation (`moderation.sql`), problem reports (`problem-reports.sql`), online battles and push subscriptions
  (`matches.sql`, `devices.sql`, `push.sql`), the challenges of the day (`daily.sql`), the fixes of the original's bugs (`bug-fixes.sql`), then runs each command of `scripts/moderate.sh` on that database (`moderate.sh`) and plays a
  battle through the database's functions with the edge function's own code (`match-play.ts`) and resumes a ranked
  replay from the actions and checkpoint the database holds (`runs-play.ts`); PostgreSQL 16 must be
  installed. `scripts/match-e2e.ts` plays one against the project itself, and `scripts/runs-e2e.ts` sends ranked games to it,
  defeats and refused ones only (both need `SUPABASE_SERVICE_ROLE_KEY`, and delete their throw-away accounts).

## Setup (owner)

1. Create a project on https://supabase.com (free tier).
2. **Sending emails (SMTP)**: without an SMTP of one's own, Supabase sends login emails only to members
   of the project team and does not allow editing the templates. The simplest and free: a Gmail address
   dedicated to the game (500 emails per day):
   - Gmail: enable two-step verification (https://myaccount.google.com/security), then create an "app
     password" (https://myaccount.google.com/apppasswords, name "Supabase"): 16 letters to copy.
   - Supabase → Authentication → Emails → SMTP Settings → enable "Custom SMTP": sender = the Gmail
     address, name = Endless Wars, host `smtp.gmail.com`, port `465`, username = the full Gmail address,
     password = the 16 letters (without spaces). Save.
   - Authentication → Emails → Templates: in "Magic Link" **and** "Confirm signup", put the code `{{ .Token
     }}` in the message (the app asks for this code, more practical than a link for a PWA).
     Authentication → Sign In / Providers → Email: the code length (Email OTP Length) is 8 on the project in service.
   - Authentication → URL Configuration: put the address where the app is served (useful only once it is
     hosted; code login does not depend on it).
3. Install the CLI (`npm i -g supabase`), then at the root of the repository:
   ```sh
   supabase login
   supabase link --project-ref <project-ref>
   supabase db push                 # creates the tables
   npm run build:functions          # generates functions/_shared/awm.js
   supabase functions deploy publish-map
   supabase functions deploy submit-run
   supabase functions deploy submit-mission-run
   supabase functions deploy delete-account
   supabase functions deploy report-problem
   supabase functions deploy match
   supabase functions deploy push
   supabase functions deploy match-tick --no-verify-jwt   # called by the cron, checks its own secret
   ```
   Battle notifications also need the VAPID keys and the cron's secret in Vault: `scripts/push-secrets.ts`
   (usage in its header; the project reference in it, as in `scripts/deploy-functions.sh`, is the one in service).
   Simpler for the owner: allow Claude's cloud environment to reach `api.supabase.com` and
   `zzaqfkwehwphuzzwtbhy.supabase.co`, then give a temporary personal access token
   (https://supabase.com/dashboard/account/tokens): Claude creates the tables and deploys the functions
   through the management API, and the token is revoked afterwards.
4. Give the app the project URL and the **anon** key (Project Settings → API), at build time (done:
   `apps/web/.env.production`, used by `npm run build`):
   `VITE_SUPABASE_URL=https://<ref>.supabase.co VITE_SUPABASE_ANON_KEY=<anon key> npm run build`.
   The anon key is public by nature (the RLS rules protect the data). The **service_role** key
   never goes in the repository or in the app: the edge functions receive it automatically from
   Supabase.
5. Long games: an edge function has about 2 s of CPU (a replay stops after 1.2 s, counted from its start, and the
   device calls again). A game too long to replay stays "pending";
   `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run verify:pending` finishes them (to be run by
   hand or on a scheduled task, on a trusted machine).

## Updating a project in service

In this order, so that nothing in use breaks: **1. the migration** (installed clients and edge functions keep
working with it: new parameters have defaults and new columns are optional), **2. the edge functions**
(`npm run build:functions`, then `bash scripts/deploy-functions.sh`), **3. the client**. A client newer than the
server is answered `serverOlder`: its run is left untouched and it sends it again later.

## Ranked games: statuses, device games, old records

Tables `runs` (community maps) and `mission_runs` (ROM missions). `status`:

| status | meaning |
|---|---|
| `started` | registered, seed known, no game yet |
| `pending` | game attached, replay under way |
| `verified` | replayed by the server |
| `rejected` | refused by the replay (`reason`) |
| `unverified` | a claimed win the server cannot check |

`origin`: `server` (seed drawn by `start_run` / `start_mission_run`), `device`, or `record` (missions only).

- **Unverified after a change of rules.** The device sends `rules` (the `RULES_REVISION` the game was started with;
  none: 0) and `claim` (days, units lost, score and rank). When a game started under older rules is refused for a
  reason such a change explains (`refusal` in `packages/online`), it is kept as `unverified` with the claim's figures
  and the answer is `unverified`. A community map changed since the game started stays `rejected` (`version`).
- **Device games** (signed out or offline): the device draws the seed and a UUID key, then registers the game with
  `start_device_run` / `start_device_mission_run` and sends it as usual. The same key by the same player returns the
  same run, so retries are safe. Signed-in players only, 100 a day per player in each table, apart from the 60 an hour
  of server games. A hidden or changed map is refused (`notFound`, `version`); `played_at` is never in the future.
- **Old records** (best results kept on a device from before 0.4.0, with no game): `submit_old_records` takes up to
  1000, keeps one `unverified` line per player and mission, without a level, replaced only by a better one; an invalid
  entry is skipped, not the whole call.

## The original games' bugs fixed one by one

A run keeps the fixes it was started with in `bug_fixes` (ids of `BugFixId`, `packages/engine/src/bug-fixes.ts`, in that
table's order; the SQL function `known_bug_fixes` holds the same list, so a new fix needs a new migration before the
functions that know it). The leaderboards stay the two of `fixed_bugs`: no fix, or one or more.

- The start functions take an optional `p_bug_fixes` beside `p_fixed_bugs`, which must agree with it (`bugFixes`), and
  refuse an unknown id. The edge functions replay the run with the list of its row, never the request's, and refuse a
  fix that the map's rules do not have (`bugFixes`).
- A run without a list (before the migration, or a client that sends none) with `fixed_bugs` has the five fixes of the
  versions before 0.4.2, never the sixth (`rowBugFixes`).

## Challenge of the day

A challenge is a row of `maps` with a day (`daily_on`, one per day; migration `20261227120000`), so its marks,
ranked games, leaderboards (one per level) and replay are those of a shared map.

- It opens at **4:00 in Paris** (`daily_opening`; summer time included), the same instant for everyone, and the older
  ones stay playable. Before that, nobody but the service role sees it: row level security, `start_run`,
  `start_device_run`, `leaderboard`, marks, reports and the `match` function all refuse it.
- It has no author, is never returned by `search_maps` (the list is `daily_challenges`, newest first, with the levels
  the caller has won), and reports never hide it (they are recorded; `moderate.sh hide` still works).
- One person against one computer. `submit-run` accepts only the map's own CO and tag partner (`challengeCo`), in the
  original variant, with no fix (`challengeVariant`).
- **Making the maps** (`packages/mapgen`): seeds drawn at random, each map tried by the computer (about two minutes a map
  kept; several processes may add to one file), then put in an order where the days differ.
  ```sh
  npm run -s daily:gather -- seeds.jsonl --minutes 60           # outside the repository
  npm run -s daily:gather -- seeds.jsonl --retry good.jsonl     # after the computer player changed: those that still pass
  npm run -s daily:gather -- seeds.jsonl --order challenges.json
  ```
- **Stocking it** (service role, ahead of time): a JSON array of maps in play order (army 1 a person, army 2
  `"ai": true`, both with a `co`) and the first day.
  ```sh
  npm run -s daily:stock -- challenges.json 2027-01-01          # dry run: checks the maps, sends nothing
  SUPABASE_SERVICE_ROLE_KEY=… npm run -s daily:stock -- challenges.json 2027-01-01 --send
  SUPABASE_SERVICE_ROLE_KEY=… npm run -s daily:stock -- --status   # how many days are left
  ```
  Map `i` of the file is the challenge of the first day + `i`; a day already stocked is never replaced, so the same
  file can be sent again after a failure. The file and the stock are secrets until their days open: never commit them.
  A map sent can only be changed by hand (there is no command to replace a day).

## Leaderboard rules

- A ranked game = published map (current version) + computer level; player 1 is the person, the other armies
  are the computer with the map's CO; the base game is the map's.
- Order: fewer days, then fewer units lost, then the time measured on the device. Best game of each
  player only. Publishing a new version starts again from an empty leaderboard.
- Unverified lines are returned only when asked for (`p_unverified`, so that older clients never show one without
  saying so), after every verified one (column `verified`), and only for a player with no verified line on that board.
  On a mission they show whatever their content and AI revision; a record shows at Normal, original variant. They do
  not count as plays and do not choose the majority content.
- ROM missions (`mission_runs`): one leaderboard per mission (`aw2:147:hard`), per computer level and per AI
  revision (`AI_REVISION`, only the current one is shown). The game must have the mission's setup (the
  mission's armies, COs and partners; the player chooses their CO only where the game lets them choose,
  among those of that game; all computers at the same level) and the seed of the run: given by
  `start_mission_run` (60 per hour and per player) or registered by the device (see above). Order: the game's
  score, then fewer days, units lost, then time; best victory of each player. Versus maps have no score: days,
  then units lost, then time. Only games played on the mission as most players have it count (majority
  fingerprint, counted in players): another version of the ROM or a modified ROM is kept but not shown.
- "Best rated": average of Fun, Balance and Appearance, pulled towards 3 while there are few ratings
  (Bayesian average, 5 fictitious ratings at 3). Difficulty is displayed, not ranked.
- 5 "open" reports hide a map (its creator still sees it) until the owner decides (see
  "Moderation"). A judged report (map hidden or restored) no longer counts.
- Publication: 5 new maps per hour and 15 per day; 10 new versions per hour and 30 per day (sliding hour
  and day, per player; a removed map still counts). The figures are in the SQL function `publish_refusal`
  (only place); beyond them, the app says to wait.

## Moderation (owner)

`scripts/moderate.sh` looks at and tidies the shared space, from a terminal, with the same token as the
functions deployment (`SUPABASE_ACCESS_TOKEN`, Supabase personal access token; never in the repository).
It goes through Supabase's management API, like the dashboard's SQL editor: it sees everything, even maps
without an author. Every value typed is checked (map identifier) or sent in hexadecimal (names): a map
name cannot become an SQL command.

```sh
bash scripts/moderate.sh reports            # reported maps (most reported first), then the hidden ones
bash scripts/moderate.sh show <id>          # one map: author, version, description, every report
bash scripts/moderate.sh hide <id>          # hide it (its author still sees it)
bash scripts/moderate.sh restore <id>       # show it again; its reports are "handled"
bash scripts/moderate.sh remove <id>        # remove it for good (its exact name must be typed again)
bash scripts/moderate.sh player <name or id> # a player's maps and reports
bash scripts/moderate.sh problems [count]   # the latest problem reports (30 by default)
bash scripts/moderate.sh problem <id>       # one report: its document goes to problem-<id>.json
```

- A report is "open" as long as the owner has not decided for its map. `hide` and `restore` mark it
  judged (`reports.handled_at`): a restored map is not hidden again by the same reports, only by 5
  new ones. Each player reports a map only once.
- `remove` erases the map with its ratings, reports and leaderboards: it is for a map that breaks
  the rules (Privacy and rules page). Nothing else is erased.
- `problem <id>` writes the player's document to a file; `npm run -s replay:report -- problem-<id>.json`
  replays their game (with the ROMs in `roms/` for a mission).
- Tests: `npm run test:sql` runs each command with `--local` on the test database (`MODERATE_PSQL`
  = the `psql` line to use). Never try a command on the real project "just to see": `hide`,
  `restore` and `remove` change what players see.

## Problem reports

- Nothing is sent unless the player presses "Send" (no audience measurement, no tracker).
- A logged-in player sends 5 reports per hour and 20 per day; players without an account (nothing to
  count them one by one) share 20 per hour and 100 per day; the table refuses anything beyond 100 MiB.
  Figures in `submit_problem_report`.
- A report is erased 90 days after it is sent (the oldest go when a new one arrives), and with its
  author's account if they were logged in (`delete_account`). The IP address is not kept.
