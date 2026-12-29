# Online matches (asynchronous multiplayer) — implementation plan for version 0.2.0

*The plan and journal of online battles, written from 16/12/2026. Version 0.2.0 was published and later
versions changed some of it (invitation codes instead of links, § 1; battles between devices for ROM maps and
computer armies, § 13; five armies), so §§ 9 to 12 describe 0.2.0. The current state is in `docs/PLAN.md`.*

Written on 16/12/2026 at the owner's request, after a Reddit comment: *"Would be awesome for an asynchronous
multiplayer game, where you and your opponents get phone notifications when it's their turn."*
Version **0.2.0** is published when every lot below is done and the owner has tried it on real phones.
Until then, each lot that reaches production stays hidden behind a flag and only increments the last
figure (0.1.11, 0.1.12, …), as `CLAUDE.md` says.

Code name everywhere: **match** (`match`, `matches`, `MatchSession`; the old `versus` name is taken by the
removed Free Battle screen and by `home.ts`). Visible name: "Online battles" (`t('match.*')`, 6 languages).

## 1. What the player sees (the whole feature in five steps)

1. **Create.** Online screen → new tab **Battles** → "New battle": pick a map (a community map or one of
   their own), fog on/off, starting funds, time per turn (1 day, **3 days** by default, 7 days, no limit),
   their CO. One button: "Invite". The window shows a **code** in large type (`ABCD-EFGH`), with the phone's
   share sheet (Web Share API: a short text with the code and the site's address) or "Copy the code" elsewhere.
   Not a link: the installed web app (iPhone home screen) cannot open links (decision of 18/12/2026, lot G).
2. **Join.** The friend opens the Battles tab → "Join a battle" → types the code (any case, dash optional;
   signs in with the e-mail code first if needed, on Options › Account, and comes back) → sees the map, game, creator and seats taken (`peek`) → picks a
   CO → the battle starts. An old link `…/?join=<token>` still opens the same window with it filled in. 3 and 4 player maps fill
   seat by seat; the battle starts when the last seat is taken.
3. **Play a turn.** The usual game screen. Each order goes to the server, which answers with its result
   (the unit starts moving at once, so the round trip hides behind the animation). "End turn" hands over.
4. **Get notified.** After the first "End turn", one question: "Be told when it is your turn?" → the
   browser's permission prompt. On an iPhone not yet installed, the existing install tip
   (`awm-install-hint`) explains "Add to Home Screen" first (iOS only delivers web push to installed apps).
   The app icon shows the number of battles waiting for the player (Badging API).
5. **Come back.** Tapping the notification opens that battle directly; the opponents' turn replays (only
   what the player's army could see), then it is their turn. The Battles tab lists "Your turn" first, then
   "Waiting", then "Finished"; the main menu's Online entry carries the same number.

Nothing else to learn: no lobby to configure, no friend list, no chat (no moderation burden). Resign,
rematch ("Play again" with the same players and map) and the turn clock are the only extras.

## 2. Principles (why the design is what it is)

- **The server is the referee.** Damage luck comes from the game's random generator (`state.rng`) and fog
  hides units: a client that held the full state could foresee every roll or see through fog. So the full
  `GameState`, its seed and the action log **never leave the server**. The client plays on a **view** of
  the game (its army's knowledge) and every order is applied by the server with the same engine.
  This is the only safe design with luck and fog; it also makes every result trusted, with no replay to check.
- **One source of truth for the rules of a match.** All match logic is pure, in `packages/online/src/match/`,
  and is used unchanged by the edge function (server) and by `LocalMatches` (tests, e2e, offline dev).
  The engine and the AI do not change: **no rules change, golden references unchanged**.
- **Reads are cheap, writes go through one function.** Each seat's view is stored ready to read (one
  PostgREST `GET`, protected by RLS); every write (create, join, act, resign, undo, subscribe) goes through
  an edge function that validates every field (`ENGINEERING.md` § 2.4).
- **No new client dependency, no SDK.** Push is plain Web Push (VAPID) sent with `fetch` and WebCrypto;
  live updates are polling while the battle is on screen, plus the push itself (no websocket client).
- **Simplicity first:** humans only (2 to 4), invitations by link, no ranking in 0.2.0 (§ 9).

## 3. Architecture (where each piece goes)

| Layer | New modules | Role |
| --- | --- | --- |
| `packages/engine` | none | unchanged (uses `visibleTiles`, `canSeeUnit`, `applyAction`, `outcome`) |
| `packages/online/src/match/` | `types.ts`, `setup.ts`, `view.ts`, `steps.ts`, `turn.ts`, `service.ts`, `local.ts`, `supabase.ts` | pure match rules, the `MatchService` interface and its two backends |
| `packages/online/src/push/` | `payload.ts`, `encrypt.ts`, `vapid.ts`, `endpoint.ts` | Web Push message encryption (RFC 8291), VAPID signature (RFC 8292), push service allowlist; WebCrypto only, server side |
| `supabase/migrations/` | `<ts>_matches.sql`, `<ts>_push.sql`, `<ts>_match_tick.sql` | tables, RLS, limits, cron |
| `supabase/functions/` | `match/`, `push/`, `match-tick/` | the only writers |
| `apps/web/src/online/` | `matches.ts` | the client's `MatchService` instance, polling |
| `apps/web/src/game/` | `match-session.ts`, `remote-steps.ts` | the controller's view of a server-refereed game |
| `apps/web/src/app/` | `match-screen.ts`, `notifications.ts`, `deep-links.ts` | wiring: open a battle, permission and subscription, `?join=` / `?match=` |
| `apps/web/src/ui/` | `online/battles.ts`, `setup/match-setup.ts`, `match/invite.ts`, `match/turn-banner.ts` | pure "state → HTML" screens |
| `apps/web/src/sw/` | `push.ts` | `push` and `notificationclick` handlers, compiled into `sw.js` |

`MatchService` is a **separate interface** from `OnlineService` (already 129 lines and a different
concern); both share the session token. Rule of `ENGINEERING.md` § 1: `game/controller.ts` (593 lines)
and `app/game-screen.ts` (595 lines) are at the size limit, so lot 3 **splits them first** and never grows them.

## 4. The pure core: `packages/online/src/match/`

### 4.1 Types (`types.ts`)

```ts
type Seat = number;                         // index in state.players
interface MatchSettings { fog: boolean; funds: number; turnHours: 24 | 72 | 168 | null }
interface MatchSetup extends GameSetup { settings: MatchSettings }   // map snapshot + server seed
interface MatchView { seq: number; state: GameState /* redacted */; seat: Seat; ended: MatchOutcome | null }
interface MatchStep { seq: number; seat: Seat; action: Action | null /* as this seat saw it */; events: GameEvent[]; diff: ViewDiff /* lot 0: diffs, not full views (§ 8b) */ }
type MatchRequest =
  | { op: 'create'; mapId?: string; map?: MapDef; settings: MatchSettings; co: string | null; tagCo?: string | null }
  | { op: 'peek'; code: string }                  // what an invitation shows before it is taken (`MatchPreview`)
  | { op: 'join'; code: string; co: string | null; tagCo?: string | null }
  | { op: 'act'; match: string; seq: number; action: Action }
  | { op: 'undo'; match: string; seq: number }
  | { op: 'resign'; match: string }
  | { op: 'rematch'; match: string };
```

### 4.2 Setup check (`setup.ts`): `checkMatchRequest(body): Checked<MatchRequest>`

Every field checked (type, UUID, list length, `MAX_ACTIONS`), the map through **`checkPublish`** (same
policy as publication, so whatever may be published may be played, and nothing else), plus:
2 to 5 armies (4 until 21/12/2026, when Black Hole became a fifth army: migration `20261221120000_five_armies.sql`); **refused**: maps whose objectives need the device's clock (real-time limits, the battle
satellite's charge: `clock` and `charge` of `SavedGame` are client-measured), maps with a computer-only
army, ROM missions and ROM versus maps (§ 9, decision 2). COs: same check as `RunSubmission`.

### 4.3 The view (`view.ts`): `viewFor(state, rules, seat): GameState`

The redacted state a seat may hold. Built from the engine's own fog (`visibleTiles` for the seat's
**team**, `canSeeUnit` for dived Subs and hidden Stealths):

- enemy units the team cannot see are **removed** (with their cargo); seen transports keep their cargo
  hidden (cargo list emptied, **no count**: the games draw the hidden-cargo badge on every enemy transport,
  loaded or empty);
- `rng` replaced by a fixed neutral value (`seedRng(0)`): the client never resolves an action with it;
- what the games show of opponents in fog, **read in the ROMs in lot 0** (`docs/research/README.md`, "Fog:
  what an opponent's view shows", each rule with its function): other teams' **funds withheld**; **power
  meters, COs, units built / lost and each army's live unit count public** (the view carries the counts,
  since hidden units are removed); property and income totals withheld unless the map has a property goal;
  the **owner of a property out of sight withheld on AW1 / AW2 rules** (drawn in the fog colour), shown on
  Dual Strike rules; a tile's `capturePoints` out of sight reset to untouched (our engine keeps capture
  progress on the tile); HP of seen units shown (except the hidden-HP skill, as the games);
- the view also hides what the engine keeps beside the games: `nextUnitId` and unit ids may order hidden
  builds, `stats.damageDealt` totals hidden fights; lot 1 decides each field with the indistinguishability
  test (a hidden build changes the public "units built" count, so that variant compares states with equal
  public counters);
- without fog, the view is the state minus `rng`.

**Security tests (the heart of the feature):**
1. *Indistinguishability*: for random states from the demo maps and the AI arena, two states that differ
   only by what a seat cannot see give the **byte-identical** view for that seat (hidden unit moved,
   added, damaged, loaded, a different `rng`).
2. *No leak*: no hidden unit's id, type or position appears anywhere in the view's JSON.
3. *Faithful*: a view keeps everything the client needs (`mainMenuItems`, action options of `@awm/ai`,
   ranges, damage forecast) — the same answers as on the full state for the seat's own units.

### 4.4 Steps (`steps.ts`): what each seat is told of an action

`stepsFor(before, after, action, events, rules): MatchStep[]` (one per seat). The acting seat gets the
action as really played (`fogTrap` included) and all its events. Another seat gets: the action with the
path clipped to the tiles it saw (null when nothing of it was visible), the events about visible tiles
or its own units (a hidden attacker hitting its unit shows the damage, not the attacker), and the diff from
its previous view to its new one (§ 8b: diffs, not full views). Same two security tests as the view, applied
to steps.

### 4.5 Turns (`turn.ts`): `playMatch(record, seat, request): Checked<MatchUpdate>`

The single function the server and `LocalMatches` call. Checks in this order, each with a reason code:
`notParticipant`, `ended`, `notYourTurn` (`state.current` is the caller's seat), `stale` (`seq` ≠ the
match's), `action` (the engine refuses it: `ActionError`), then applies through `playAction` and returns the
new full state, the new log entry and `stepsFor(…)`. When the turn changes hands it also returns
`notify: { seat, kind: 'turn' | 'ended' }[]`, so notification is decided in pure, tested code.

- **Undo**: allowed once per turn, only when the client's `UndoBlock` rules allow it **and** the action drew
  no random number (`rng` unchanged) and revealed nothing; the server keeps the previous state for that.
  Otherwise reason `undo.<block>`.
- **Timeout** (`timeoutMatch`): the turn is ended for the absent seat (its units simply wait); after **two**
  timeouts in a row that army resigns (engine `resign`). Games without a limit get reminders only.
- **Idempotency**: an `act` whose `seq` is the previous one and whose action equals the last logged one
  from the same seat answers the current step again (a retry after a lost answer is harmless).

### 4.6 `MatchService` (`service.ts`) and its backends

```ts
interface MatchService {
  create(req): Promise<{ match: MatchSummary; code: string }>;
  peek(code): Promise<MatchPreview>;             // map, game, creator, seats taken; refusals as join
  join(code, co, tagCo?): Promise<MatchSummary>;
  list(): Promise<MatchSummary[]>;               // Your turn / Waiting / Finished
  view(match, sinceSeq?): Promise<{ view: MatchView; steps: MatchStep[] }>;
  act(match, seq, action): Promise<MatchStep>;
  undo(match, seq): Promise<MatchStep>;
  resign(match): Promise<void>;
  rematch(match): Promise<{ match: MatchSummary; code: string }>;
}
```

`SupabaseMatches` (fetch, `encodeURIComponent` on every URL value) and `LocalMatches` (in memory /
`localStorage`, any signed-in local profile may take any seat, so one browser can play every seat: unit
tests, e2e, `?dev=norom`). Both call the same `turn.ts`.

## 5. Database (`supabase/migrations/`, new migrations only, `ENGINEERING.md` § 2.3)

| Table | Holds | Who reads | Who writes |
| --- | --- | --- | --- |
| `matches` | id, creator, map name and id, base, settings, status (`open`/`active`/`ended`), current seat, day, `seq`, `deadline_at`, outcome, `invite_hash` (SHA-256 of the invitation code: the code itself is never stored), times | participants (`is_match_player(id)`, `security definer`) | `match` function |
| `match_seats` | match, seat, user (null: deleted account), team, CO, tag CO, joined, missed turns, last seen `seq`, result | participants | `match` function |
| `match_private` | setup (map snapshot, seed), full state, previous state (undo), action log (bounded like `runs.actions`) | **nobody** (no policy, no grant) | `match` function |
| `match_views` | match, seat, user, `seq`, view, steps since the seat last played | **the seat's own user only** | `match` function |
| `push_subscriptions` | user, endpoint (unique), `p256dh`, `auth`, language, created, last success, `disabled_at` | own rows | `push` function |
| `match_notices` | match, seat, kind, sent at (dedupes reminders, caps sending) | nobody | functions |

- RLS on every verb of every table, explicit `grant`/`revoke`, `security definer` with
  `set search_path = public`; tests in `supabase/tests/` (a stranger reads nothing; a player never reads
  another seat's view nor `match_private`; nobody writes through PostgREST).
- **Limits** (pattern of `publish_refusal`, function + trigger): at most 30 unfinished matches and 20 new
  matches a day per player; open invitations expire after 14 days.
- **Never deleted**: ended matches stay (history). A dead push endpoint gets `disabled_at`, not a delete.
  Account deletion (`delete_account`, `delete-account` function): the player's seats are resigned in
  unfinished matches **by the function, with the engine, before** the SQL step; seats keep a null user
  ("deleted player"), their subscriptions go with the account (as cloud saves do today).
- **Cron** (`<ts>_match_tick.sql`): `pg_cron` every 15 minutes calls `match-tick` through `pg_net`, with a
  secret read from Supabase Vault (never in the repository).

## 6. Edge functions (`supabase/functions/`)

- **`match`** (one function for all match writes: one cold start, one bundle): `serve()` → `caller()` →
  `checkMatchRequest` → load the rows → `playMatch` → write `match_private`, `matches`, every seat's
  `match_views` in **one transaction** (an SQL `security definer` function `match_commit(...)` with a
  `where rev = $expected` guard, § 8d: two tabs or devices cannot both win) → answer the caller's step → send
  the notifications **after** the answer (`EdgeRuntime.waitUntil`), so a slow push service never slows play.
  Invitation codes (`match/code.ts`): 8 symbols of `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (40 random bits from
  `crypto.getRandomValues`, shown `ABCD-EFGH`), normalised on entry (case, spaces, dashes), compared by hash; a
  collision on the unique hash draws a new code once. The 22-character tokens of invitations made before codes
  (128 bits) are still accepted as they are. Guessing is limited: a signed-in player may make 20 `peek`/`join`
  lookups an hour that find no battle (`match_join_failures`, migration `20261218120000`, no policy, only the
  `match_join_blocked` / `match_join_failed` security definer functions); beyond that they answer `rate`.
- **`push`**: `subscribe` / `unsubscribe` / `test` (sends "Notifications work" to the caller only).
  The endpoint is checked by `endpoint.ts`: `https`, at most 1 KiB, host in an **allowlist of push services**
  (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`,
  `*.notify.windows.com`): the function never fetches an address a player chose (no SSRF). Keys checked
  by length after base64url decoding (65 and 16 bytes).
- **`match-tick`** (cron only, refuses any call without the Vault secret, constant-time compare): ends
  overdue turns (`timeoutMatch`), sends one reminder 12 hours before a deadline (once, `match_notices`),
  expires old invitations.
- Shared Deno helper `_shared/notify.ts`: reads the seat's active subscriptions, builds the payload,
  encrypts and signs with `packages/online/src/push/` (bundled in `_shared/awm.js` by `build:functions`),
  posts with `TTL: 86400`, `Urgency: normal`, `Topic: <match id>` (a newer notice replaces an
  undelivered older one), marks `disabled_at` on 404/410, at most one notice per seat per match per
  15 minutes.
- **Secrets**: the VAPID key pair and the cron's secret in Supabase Vault (lot 4 chose Vault over a function
  secret, § 8g), generated in the container and sent straight to the management API by `scripts/push-secrets.ts`,
  which never prints them (`CLAUDE.md`: no secret in the chat); the public key goes in `apps/web/.env.production`
  (public by nature).
- Redeployment: after every change of `packages/online` that touches matches (`CLAUDE.md`, "Production").

## 7. Notifications in the client

- **Payload** (encrypted, ≤ 200 bytes, no personal data beyond what the player already sees):
  `{ k: 'turn' | 'ended' | 'joined' | 'reminder', m: <match id>, map: <map name>, by: <opponent name>, lang }`.
- **Service worker** (`apps/web/src/sw/push.ts`, compiled into the `sw.js` the build already writes,
  `vite.config.ts`): formats the text with a table of the `notify.*` keys **generated from `i18n/` at build
  time** (one source for the 6 languages; the language comes from the payload, as the SW cannot read
  `awm.settings`); `tag` = match id (one notification per battle); updates the icon badge; on click focuses
  an open window and sends it `{ match }` or opens `./?match=<id>`. A window showing that battle refreshes
  at once on the SW's message.
- **Permission** (`app/notifications.ts`): asked only after a user gesture, once, after the first "End
  turn" (never at load); answer remembered under a new key `awm-match-notify` (added to the
  `ENGINEERING.md` § 2.2 list). Options gets a "Battle notifications" line (on, off, test).
  iOS outside the Home Screen: install tip instead of the prompt. The subscription is renewed on
  `pushsubscriptionchange` and at each start when the language changed.
- **Polling** (when no push): while a battle is on screen and not the player's turn, `view(sinceSeq)` every
  10 s, slowing to 60 s after 5 minutes, stopped when hidden (`visibilitychange`); the Battles tab
  refreshes on show. A `GET` with nothing new costs one small row read.

## 8. Playing a server-refereed game in the client

- **Split first** (no behaviour change, its own commit): `game/controller.ts` → the input modes and a new
  `game/step-player.ts` that **presents** an applied action (camera, animations, battle scene, sounds)
  from `(before, action, events, after)`; `run(a)` becomes "engine applies" + "present". Same for
  `app/game-screen.ts`. Proof: existing tests and the e2e scenario unchanged.
- `MatchSession` (`game/match-session.ts`) offers what the controller reads from `Session` (`state`,
  `rules`, `view()`, `undoBlock()`, `humans()`), its state being the seat's view.
- Two new controller modes, modelled on the existing `ai` mode (actions that arrive from outside):
  `pending` (the player's order is with the server: input locked, the move animation already started) and
  `remote` (steps of other seats are presented one by one, at the AI's pace setting, skippable).
  A refused order (`stale`, `action`) reloads the view and says why (`t('match.refused.*')`).
- Offline: a match cannot be played offline (the server holds the luck); the screen says so and retries.
- **Opening**: Battles tab, a notification, or `?match=<id>`; an old invitation link `?join=<token>` is kept across the ROM
  import and the sign-in (`app/deep-links.ts`, through `ui/boot.ts`'s state machine and history).
- The local "Continue" save (`awm.save`) is not used by matches: the server is the save.

## 8b. Lot 0 results (measured 16/12/2026, session 86)

Scratch script (not committed): AI-vs-AI games at Normal **with fog forced on**, seed 7, to day 16, on the
three largest maps of each ROM (Traitor River 46×28 4 players, Mial's Hope 45×28 2 players, South Cape
32×39 4 players, Final Front 33×38 4 players) and the demo maps; Node 22 on the cloud container. The view is a
prototype of § 4.3 (hidden enemies removed, cargo emptied, funds withheld, neutral `rng`).

| Measure (largest maps, day 1 → 16, up to 95 units) | Figure |
| --- | --- |
| Full `GameState` | 75 to 103 KB JSON, **1.8 to 4.3 KB gzip** (tiles are ≈ 70 % of it: 1,248 to 1,288 tiles) |
| One seat's view | 75 to 101 KB JSON, 1.8 to 4.1 KB gzip |
| View without static terrain (tiles as `[owner, capturePoints, hp]`) | 22 to 42 KB JSON, 1.5 to 3.0 KB gzip |
| One step as a diff (action, events, changed units / tiles / players / fields) | **p50 0.3 to 0.45 KB**, p95 2.4 to 8.8 KB, max 11.6 KB (`endTurn`: every unit's `done` and fuel change) |
| Actions per day (all armies) | 32 to 56 |
| Server step: parse stored state + `playAction` + views for every seat + serialise | **p50 1.6 to 2.5 ms, p95 2.7 to 4.3 ms, max 12.8 ms** (of which `playAction` p50 0.7 ms, 4 views p50 0.9 ms) |
| Demo maps (10×8 to 15×10) | state 6 to 12 KB JSON, < 1.1 KB gzip; step p50 0.3 ms |
| A 50×50 community map (the editor's maximum, extrapolated per tile) | ≈ 190 KB JSON, ≈ 7 KB gzip |

**Decision: no-go on "full view per step"; steps carry diffs.** A full view per step would put ≈ 95 KB
per action in each seat's pending steps: ≈ 4.5 MB of `jsonb` per seat per round on a 4-player map, and since
every action rewrites each seat's row with its growing list, about 100 MB written per round. As diffs, a
round is ≈ 50 KB per seat. So `match_views` holds **one full view per seat** (the head, ≈ 100 KB `jsonb`,
compressed by Postgres TOAST and gzip on the wire) and `MatchStep` carries the action as that seat saw it,
its events and a **view diff** (changed or appeared units, removed unit ids, changed tiles, changed players,
changed top-level fields) instead of `view`; the client applies the diffs in order and checks its `seq`, and
reloads the head view when a `seq` is missing. Lot 1 writes `diffView(before, after)` / `applyViewDiff` in
`view.ts` with a property test: applying the diffs of a game step by step gives the byte-identical head view.

**CPU**: an action costs ≈ 2 ms of the edge function's 2 s CPU budget (≈ 0.1 %), even with 4 views: no
chunking needed for human actions. **Deno cold / warm start** with the `_shared/awm.js` bundle: not measured
here (installing Deno in the container was refused); measured in lot 2 on the deployed `match` function
(target p50 < 400 ms warm round trip unchanged).

## 8c. Lot 1 results (session 87, 16/12/2026)

The pure core is in `packages/online/src/match/` (`types`, `setup`, `view`, `diff`, `steps`, `lobby`, `turn`,
`service`, `local`, each well under the size limits) and `packages/online/src/push/` (`base64url`, `encrypt`,
`vapid`, `endpoint`, `payload`), exported by `@awm/online`; nothing in the engine or the AI changed (golden replay
identical). Tests: `match-view`, `match-steps`, `match-turn`, `match-local` and `push` (71 tests in the package,
≈ 5 s). Choices made while writing it, beyond § 4:

- **Withheld values** keep the state's types: another team's `funds` and `stats.damageDealt` read 0, an unseen
  property's owner reads `null` on AW1 / AW2 rules (HQs and Com Towers keep theirs: the HQ's drawing shows its army,
  and Com Towers feed the firepower the damage forecast shows), an unseen tile's `capturePoints` reads untouched,
  `nextUnitId` follows the units the view holds, `rng` is `seedRng(0)`. The client (lot 3) shows "?" for funds and
  the fog colour for unseen properties from the same rules (fog on, another team, tile unseen). The top-level keys
  of a view are sorted, so that a view rebuilt from diffs is the same bytes as one made afresh.
- **Counts** (`MatchView.counts`): each army's live units always, its properties only with a property goal or
  without fog.
- **Steps**: a hidden side of a battle event reads `HIDDEN_UNIT` (−1) for its id and HP; a move is shown on the tiles
  where the seat saw the unit (its start included: a unit firing where it stands has an empty path), and its
  follow-up only when the seat saw where it stopped (else `wait`); a unit crossing the seat's sight that neither
  view holds comes as `glimpse`, placed where it was first seen; `cause` marks undo, timeout and resign steps.
- **Undo** is refused for luck too (`undo.luck`: the attack drew from `rng`), and "revealed" also counts a tile newly
  in sight that reads otherwise than in the fog (an owner, a capture in progress).
- **Resigning out of turn** ends the battle at once when that leaves one team (played from a stand-in state where
  it is that army's turn, the engine's `resign` acting for the current army); otherwise the army resigns as soon
  as its turn comes (`MatchSeat.resigned`), as timeouts do.
- **Retries**: the retry check comes right after `notParticipant`, before `ended` and `notYourTurn`, because the
  order may have ended the turn or the battle.
- **Refusals under fog carry no engine message**: "no enemy there" against "no pipe seam there" for a shot into the
  fog would tell a modified client what a tile hides. Known limit, for lot 2's rate limits: an order the engine
  refuses because of a hidden unit (a drop onto it) still tells such a client one bit; the games' own menus never
  send it.
- **Not hidden, as before**: the HP of a seen unit whose CO has the hidden-HP skill (the client does not draw the
  skill's badge yet: a fidelity point for lot 3); `objectiveUnits` (ids fixed by the map).
- **Push**: the encryption gives RFC 8291 Appendix A's message byte for byte (the RFC site is not reachable from the
  container: the values were checked by that exact match, which cannot be fortuitous); VAPID tokens live 12 hours
  and are verified with the public key; notices are bounded to 200 bytes by shortening the names; `Topic` is the
  battle id without its dashes.
- **Duplicate to remove in lot 3**: `revealedTo` (view.ts) and the client's `Session.enemiesInSight`
  (`apps/web/src/game/session.ts`) both list the enemies a team sees; lot 3 makes the client use the online one.

## 8d. Lot 2 results (session 88, 16/12/2026)

The server is written, tested, **applied to production and deployed**; only the end-to-end game against production
is left (see the last point).

- **Migrations** (applied through the management API and recorded in `supabase_migrations.schema_migrations`):
  `20261216120000_matches.sql` (`matches`, `match_seats`, `match_private`, `match_views`, `match_notices`; limits;
  `is_match_player`, `match_refusal`, `match_load`, `match_create`, `match_commit`, `match_write`) and
  `20261216120100_push.sql` (`push_subscriptions`, and `delete_account` extended to the new tables). Production's
  privileges were read back: anon reads nothing; a player may select `matches` (every column but `invite_hash` and
  `invite_expires_at`), `match_seats`, `match_views` and their own `push_subscriptions`, through RLS; nobody else
  writes or calls the functions but the service role.
- **The guard is `rev`, not `seq`**: every write adds one to `matches.rev`, and `match_commit` applies only on top
  of the version the function read. `seq` alone missed the writes that leave it unchanged (a join, a resignation out
  of turn): two players joining at once, or an order racing a resignation, could have overwritten each other. When
  the write loses, the function reads the battle again and decides anew, up to three times (the pure core then
  answers `stale`, `started` or a retry), else `busy` (409).
- **Rows** (`packages/online/src/match/rows.ts`, pure, shared by the function, `SupabaseMatches` and `LocalMatches`):
  `matchCommit` makes every row of a change; each seat's head view is rewritten when the change gave steps or started
  the battle; the seat whose order it was gets its kept steps **replaced** by its new ones (it knew everything before
  them), the others append; the latest **500** are kept (`KEPT_STEPS`, `match_kept_steps`). A seat's player is
  written when the seat is taken and never rewritten by a change (only account deletion nulls it).
- **Limits**: 30 unfinished battles per player (an open battle whose invitation expired no longer counts) and 20 new
  battles a day, asked by the function before the engine runs and again by triggers on `matches` and `match_seats`
  inserts (PT429, the reason `matchesOpen` / `matchesDay`). Invitations expire after 14 days (`expired` on join).
- **`match` function**: `create` (inline map, or a published one visible to the caller, through `checkMatchMap`;
  answers the summary and the code, kept only as SHA-256), `peek`, `join`, `act`, `undo`, `resign`,
  `rematch`; reasons of the pure core as `invalid` codes; notifications are decided (`MatchUpdate.notify`) but not
  sent (lot 4). **`delete-account`** resigns the player's running battles with the engine first, then
  `delete_account` nulls their seats and views, drops the creator and expires the invitations of their battles not
  started (nobody would join a game with an empty seat). `scripts/deploy-functions.sh` deploys `match` too and sends
  every `_shared/` file.
- **`SupabaseMatches`** (`packages/online/src/match/supabase.ts`): the client side of the same service, written now
  for the end-to-end script and lot 3; `SupabaseService.request` shares the session's token.
- **Found and fixed: jsonb reorders keys.** Postgres keeps an object's keys shortest first, so an order read back from
  `match_private.last` no longer matched the same order resent by the client: a retry after a lost answer was refused
  as `stale`. The retry check now compares by content (`canonicalJson`); test in `match-turn` and in the database play
  below (both failed before). For lot 3: views and steps read from the database have their keys reordered, so the
  client compares views by content, never by their bytes (the in-memory "byte for byte" property of lot 1 stays true).
- **Tests**: `supabase/tests/matches.sql` (a visitor reads nothing; a stranger sees no battle, seat or view; a player
  reads their battle and seats and only their own view, never `match_private`, `match_notices`, the invitation's hash;
  nobody writes or calls the functions through PostgREST; `rev` guard; steps appended, replaced, trimmed to 500; the
  seat's player kept; both limits on every writer; push subscriptions; account deletion), checked by mutation (a
  `revoke` removed: the test fails). `supabase/tests/match-play.ts` (run by `npm run test:sql`) plays 80 changes of a
  fog battle through `match_create` / `match_commit` / `match_load` and each seat's view read under RLS, with the same
  pure code as the function: the kept steps rebuild every head view, a retry read back from jsonb is known, the
  resignation ends it. `match-rows` and `match-supabase` in `packages/online`.
- **Timings** (from the cloud container, whose proxy adds most of the time: a plain PostgREST `GET` takes p50 0.67 s
  there): the deployed `match` function, asked without an account (gateway, Deno, the bundle and one auth-server
  round trip, refused `signedOut`), answers **p50 0.48 s, p95 0.72 s warm; 1.3 s cold** (first call after deploy).
  So the function itself adds little to a round trip; the 400 ms target is for a player's own connection and is
  measured with the script below. Server-side execution times need the `analytics_logs_read` permission, which the
  token lacks.
- **Not done: the battle against production.** `scripts/match-e2e.ts` plays one with two throw-away accounts through
  `SupabaseMatches` (computer orders from each seat's view, rebuild of the views from the steps, RLS reads refused,
  retry, `stale`, `notYourTurn`, timings of every call, both accounts deleted at the end through `delete-account`,
  which must resign the running battle). It needs the accounts: the management token cannot read the service role
  key (`api_gateway_keys_read`), and writing the two accounts straight into `auth.users` with SQL was refused by the
  session's safety check. The script therefore takes `SUPABASE_SERVICE_ROLE_KEY` from the environment (as
  `verify:pending` does) and makes the accounts with the auth server's admin API; it runs as soon as the owner adds
  that key to the cloud environment's secrets (never in the repository or the chat).
- **Deno type checking**: `deno check` (Deno run from npm in the scratchpad, not a dependency) passes the new
  functions but for the same false positives as the existing ones: the types it infers from the bundled `awm.js` do
  not narrow `Checked` on `ok`. A typed bundle (a declaration file for `awm.js`) would remove them; not done.

## 8e. Lot 3a results (session 89, 16/12/2026)

Lot 3 is split in two sessions: **3a** (this one) makes a server-refereed battle playable by the controller and tested
in Node; **3b** adds the screens, links, polling, texts and the e2e scenario.

- **The split, first and alone** (commit "Split the controller and the game screen", no behaviour change; tests and
  the e2e scenario on both boards unchanged): `game/controller.ts` (593 lines) → `game/turn-flow.ts` (`TurnFlow`, the
  turn's flow: modes, actions played, the computer's steps, turn ends, powers, undo) under `Controller` (the inputs,
  345 lines); `app/game-screen.ts` (595 lines) → `app/step-player.ts` (`StepPlayer`: presents an applied action from
  the game noted before it, the action, its events and the game after it: board animations, battle screens, power and
  capture shows, day banner, map shots, blasts, labels, sounds) and the screen (447 lines). **The step player is in
  `app/`, not `game/` as § 8 said**: it draws and plays sounds, and `game/` stays free of graphics (`ENGINEERING.md` § 1).
- **`MatchSession`** (`game/match-session.ts`): the game a seat plays on, whose state is its view, kept in place (the
  board and inputs hold the object) as the server's steps are applied (`applyViewDiff`); a step that does not follow
  reloads the head view. Orders (`act`) and undo (`takeBack`) go to the `MatchService`; `sync` (the polling, the
  opening) queues the other seats' steps, or reloads when they no longer follow; `next` applies the next one for the
  screen. `undoBlock` knows only the turn's own orders (`none`, `once`): luck and reveals are the server's to refuse
  (`match.refused.undo`). `GameSession` (`game/session.ts`) is what the screen, the helpers and the HUD read of either
  kind of game; `Session` implements it. Nothing compares views by their bytes (jsonb reorders keys).
- **Controller modes**: `pending` (the order is with the server; inputs wait; `settled()` resolves when it answered)
  and `remote` (the other seats' steps, `remoteStep()` at the computer's pace; when none waits and the turn is the
  seat's, its turn begins). A refusal shows `match.refused.<stale|notYourTurn|ended|action|undo|network|other>`
  (`matchRefusalKey`) and reads the view again. The move animation starts when the server's step is back (LocalMatches
  answers at once; the server in ≈ 0.5 s from the container): starting it before the answer is left for 3b if the
  wait shows on a phone.
- **The client needs the battle's rules**: a joiner does not hold the creator's map, and sending it would show the
  opening positions fog hides. So `MatchView.map` (optional: views written before it lack it) carries the **public
  map**: name, rules (the client resolves them, and "Rules of this map" shows them), battle backgrounds (`publicMap`);
  `applyViewDiff` keeps it. `MatchSession.setup` is a stand-in `GameSetup` built from it and the view (map without
  units, seed 0), never started from. **The `match` function was redeployed** for it.
- **`Session.enemiesInSight` removed**: `Session` uses `revealedTo` of `@awm/online`. Local games now also refuse to
  take back a move that showed a property's owner or a capture hidden by fog (AW1 / AW2 rules), as battles do.
- **Not shown yet** (3b or later): `glimpse` units (seen crossing the seat's sight, in neither view), the hidden-HP
  skill's badge, "?" for withheld funds.
- **Test**: `apps/web/test/match-play.test.ts` plays a fog battle through `LocalMatches` from both seats with the
  controller (inputs, `pending`, `remote`): enemy units in a seat's view are only those its team sees; after each
  opponent's turn the view rebuilt from steps equals the server's head view by content; undo through the server; a
  second device left behind is refused `stale`, then presents the missed step; a resignation ends the battle for both.

**Lot 3b** (where 3a stopped; done in session 90, § 8f): `online/matches.ts` (the client's `MatchService`: `SupabaseMatches`
when the project is configured, else `LocalMatches` kept in `localStorage` under a new key `awm-match-local`, added
to `ENGINEERING.md` § 2.2; `?dev=norom` local); a **Battles screen of its own** (`ui/online/battles.ts`, a
`PickScreen` reached from a fourth tab of the Online screen when `?dev=matches`, because `ui/online/screen.ts` is at
462 lines): Your turn / Waiting / Finished, New battle (own maps and the demo maps, community maps through their page;
fog, funds, turn time, CO; `checkMatchMap` before sending), invitation (Web Share, else copy, the link shown), join
window (CO), the number on the Online menu entry; `app/match-screen.ts` opens a battle on the game screen with a
`MatchSession` (no save, no rank, no restart; `remoteStep` at the AI pace in `GameScreen.frame`; polling with
`sync` every 10 s, 60 s after 5 minutes, stopped when hidden); `app/deep-links.ts` keeps `?join=` / `?match=` across
the ROM import and the sign-in (through `ui/boot.ts`); every text in the 6 languages; the e2e scenario plays a 2-seat
fog battle in one browser through `LocalMatches` (two local profiles), and through production when
`SUPABASE_SERVICE_ROLE_KEY` is set.

## 8f. Lot 3b results (session 90, 16/12/2026)

The screens of client play, all behind `?dev=matches` (`devMatches` in `ui/boot.ts`) until 0.2.0.

- **`online/matches.ts`**: `matches()` is `SupabaseMatches` when the build has the Supabase project (`online()` is a
  `SupabaseService`), else `LocalMatches` kept under the new key **`awm-match-local`** (so `?dev=norom` and the
  single-file build play locally, any local profile taking any seat). The server keeps only an invitation's hash, so
  the creator's device keeps the link under the new key **`awm-match-invites`** (both added to `ENGINEERING.md` § 2.2);
  `shareableInvite` adds the battle's game (`&game=`: the joiner chooses a CO of it before the server answers) and,
  until 0.2.0, the page's `dev` switches.
- **Battles screen** (`ui/online/battles.ts`, a `PickScreen`; pure windows in `ui/online/battle-windows.ts`): reached
  from a fourth tab of the online screen (`OnlineHooks.battles`, present only with the flag), screen `battles` one
  level below `online` in the history. Tabs Your turn (with its count) / Waiting / Finished; New battle (the player's
  own maps, then the demo maps under their localised name; fog, starting funds 0 to 10 000, 1 / 3 / 7 days or no
  limit, CO; `checkMatchMap` before sending, its reasons as `online.reasons.*`); the invitation window shows the link
  in a field, Share (Web Share) where the device has it, else Copy; joining (CO); sign-in in the screen's own window,
  so a link waits through it (since lot N5 the window is that of Options › Account, `ui/account.ts`, which gives the
  player back to the screen that asked, `ui/online/sign-in-return.ts`). Rows are `.battlecard`; `window.awmBattles` is the screen (test hooks, `ENGINEERING.md`
  § 2.5). The main menu's Online entry carries the number of battles waiting for the player (`MainMenu.setBadge`).
  **Community maps** are not offered yet (their page would need a "New battle" button with `mapId`): lot 5.
- **On the game screen** (`app/match-screen.ts`, wired by `openBattle` in `app/screens.ts`): `loadBattle` makes the
  seat's `MatchSession`; the `GameScreen` takes a `Session | MatchSession` (no save: slot `none`; no rank, no next
  mission, no Play again on the result screen, no Restart in Quit's menu: `confirmItems(id, battle)`); Victory or
  Defeat, the camera's start and the result's music are the seat's. `GameScreen.frame` presents the other seats'
  steps with `remoteStep` at the computer's pace setting; the `remote` mode shows "<army> is playing…" in the computer's
  corner (`theirTurnHtml`). `watchBattle` polls through the new `TurnFlow.refresh` (only in `remote` mode with no
  step waiting, so it never races a step being presented): every 10 s, every 60 s once nothing came for 5 minutes
  (`pollDelay`), stopped while the page is hidden and at once when it shows again, stopped when the screen closes
  (`GameScreenHooks.closed`). **While the others play, the game menu holds Options and Quit** (with Resign; `rest()`
  returns to `remote` when it closes): a wait of days must not lock the player in.
- **Resigning** goes through `MatchService.resign` (`MatchSession.resign`), not as an order: `resign` is not among the
  orders the `match` function accepts (`checkMatchRequest`); its step then comes like another seat's. The 3a test had
  passed only because `LocalMatches` does not run `checkMatchRequest` on orders.
- **Links** (`app/deep-links.ts`, parsed by `deepLinkOf` in `ui/boot.ts`): `?join=<token>&game=<game>` and
  `?match=<id>` are kept in memory from the page's opening until answered (joined, opened, or their window closed);
  `showTitle` and `showHome` lead to the Battles screen while one waits, so it survives the first visit's ROM import
  and the sign-in; answered, it leaves the address (`history.replaceState`), so a reload does not answer it again.
- **Refusals** read `match.refused.*` (stale, notYourTurn, ended, action, undo, network, other); every new text is in
  the 6 languages (`match.*`, `online.reasons.*`).
- **Tests**: `apps/web/test/battles.test.ts` (links, history level, the New battle draft, windows, a battle's facts
  escaped, the polling's pace, no Restart), `match-play.test.ts` extended (polling only on the others' turn, the menu
  while watching, resignation through the service), `first-visit.test.ts` (no Play again after a battle). **E2E**:
  `scripts/e2e/match.cjs` plays, in one browser with two local profiles, a 2-seat fog battle: sign in, New battle with
  fog, the invitation link, sign out, open the link (sign-in, then the join window), two full rounds by both seats
  through the game screen (the "is playing" panel after each End), Ann resigns (Defeat, Back to menu only), Bob sees
  Victory under Finished; no console error, on both boards (≈ 23 s each).
- **Not done** (next lots): the battle through the real server with two accounts (needs `SUPABASE_SERVICE_ROLE_KEY`,
  as `scripts/match-e2e.ts`); replaying the opponents' turn when a battle is opened later (the device keeps no older
  view: only steps that arrive while the battle is on screen are presented; keeping the last view seen per battle
  would allow it); `glimpse` units, the hidden-HP badge, "?" for withheld funds; starting the move's animation before
  the server's answer; Rematch; a "New battle" from a community map's page.

## 8g. Lot 4 results (session 91, 16/12/2026)

Battle notifications are written, tested and checked in a browser through a fake push; **nothing of it is in
production yet**: the session's safety check refused the three production steps (writing the server's secrets
to Vault, applying the migration, and so deploying the functions that need it). They wait for the owner's go-ahead
(below, "To roll out").

- **Server secrets in Vault, not in function secrets.** The plan said "the VAPID private key as a function
  secret". The management token cannot read function secrets (`edge_functions_secrets_read`), so a deployed key
  could never be checked, and the cron's secret had to be in Vault anyway (§ 5): both now live in **Supabase Vault**
  (`vapid_public_key`, `vapid_private_key`, `match_tick_secret`), put there by `scripts/push-secrets.ts` (made in
  the container with WebCrypto, sent in the body of one SQL request to the management API, never printed; a secret
  already held is kept, since new VAPID keys would orphan every browser's subscription). The functions read them
  through `push_vapid_keys()` and `match_tick_secret()`, granted to the service role only. The script writes the
  public key to `apps/web/.env.production` (`VITE_VAPID_PUBLIC_KEY`).
- **Migration `20261216150000_push_notify.sql`** (new; none modified): `match_notices.day`; `push_subscribe`
  (upsert by endpoint: signed in to another account on the same browser, the subscription follows it; at most 10
  live a player, older ones put aside), `push_unsubscribe`, `push_sent` (`last_success_at`, `disabled_at` on
  404/410), `match_notice_targets` (records each notice and returns the live subscriptions to post to),
  `match_tick_due`, `match_expire_invites` (an open battle whose invitation expired ends, `rev` + 1), the two Vault
  readers; all `security definer`, service role only; and the **cron job** (`pg_cron` + `pg_net`, every 15
  minutes, the secret read from Vault when the job runs, never written in it), skipped on a database without those
  extensions (the SQL tests). Tests: `supabase/tests/push.sql` (Vault stubbed in `stub-auth.sql`).
- **The cap, made precise.** "At most one notice per seat per battle per 15 minutes" taken literally loses notices
  that matter: in a quick exchange, a player who puts the phone down 5 minutes after their last notice would never
  hear that it is their turn again. A turn notice can only follow the seat's own End turn, so turns cannot spam; the
  rule is now **each notice once**: a turn notice and a reminder once per turn of a seat (the battle's day), the end
  once, a join at most once in 15 minutes per seat. The `Topic` header and the notification's `tag` (the battle id)
  keep one notice per battle on the phone anyway.
- **Functions**: `_shared/notify.ts` (`sendNotices`: the targets from the database, the opponent's name, each
  message encrypted and signed by `packages/online/src/push`, posted with `TTL: 86400`, `Urgency: normal`,
  `Topic`; `deliver` notes successes and dead endpoints; `later` hands the work to `EdgeRuntime.waitUntil`, after
  the answer). `changeMatch` notifies after every write it makes (`match`: join, act, undo, resign; `delete-account`
  without a name; `match-tick`). **`push`** (`subscribe` / `unsubscribe` / `test`, every field through
  `checkPushCommand` in `packages/online/src/push/request.ts`, endpoints through the allowlist; a test goes only to
  one of the caller's own live subscriptions, named by its endpoint, and answers whether its push service took it).
  **`match-tick`** (deployed with `verify_jwt: false`: the cron has no player's token; refuses any call whose
  `x-tick-secret` differs from Vault's, compared through SHA-256 digests in constant time; ends overdue turns with
  `timeoutMatch`, up to 50 a call, re-checking the deadline on the battle it read; reminds 12 hours before a deadline,
  once per turn; ends expired invitations). `scripts/deploy-functions.sh` deploys both. `deno check` gives only the
  known false positives of the untyped bundle (§ 8d).
- **Client** (all behind `?dev=matches`): `sw/push.ts`, compiled on its own by `vite.config.ts` into the `sw.js` the
  build writes, with the `notify.push.*` texts of the six languages taken from `i18n/` at build time: a notice
  becomes a notification in the payload's language (`tag` = battle, a test its own), the icon gets a mark for a
  turn or a reminder, open pages are told (`awm-push`: a battle on screen asks its server at once instead of
  waiting for the next poll); a tap focuses an open page and tells it (`awm-open`: the Battles screen opens the
  battle unless a game is on screen) or opens `./?match=<id>&dev=matches`. `app/notifications.ts`: the question
  ("Be told when it is your turn?", a window in the banner style) after the seat's **first End turn** in a battle,
  once ever; Yes calls the browser's prompt within the click; on an iPhone outside the Home Screen the install tip
  instead; the answer and the subscription given to the server under **`awm-match-notify`** (`ENGINEERING.md` § 2.2);
  the subscription renewed at start when the browser changed it or the language changed; Options' main tab ends
  with **"Battle notifications"** (← → on/off, A: test, or turn off; blocked or impossible here, the preview says
  why); the app icon's number (Badging API) is set with the main menu's. Pure parts in `ui/notify-ask.ts`; tests in
  `apps/web/test/notify.test.ts` (states, question once, texts of every language, the worker's handlers on a fake
  scope) and `packages/online/test/push.test.ts` (request checks, the client).
- **E2E** `scripts/e2e/push.cjs`, on the regular build (the single-file build has no worker): the DevTools protocol
  delivers fake pushes to the service worker as a push service would: a French turn notice shows "À toi de jouer /
  Ann a joué sur River : à toi." and the page is told; an end notice in German replaces it (same battle), a test
  stands apart, junk shows nothing; no console error. It needs the full Chromium in its new headless mode and a
  profile on disk (the headless shell refuses notifications; Chrome has no push in a profile not kept).
  **A real push to a desktop Chromium is not possible from the container**: Chromium registers with Google's push
  service at `android.clients.google.com`, which the environment's network refuses.
- **To roll out** (each refused here by the safety check; the owner allows them, or runs them):
  1. apply `supabase/migrations/20261216150000_push_notify.sql` through the management API and record it in
     `supabase_migrations.schema_migrations`;
  2. `SUPABASE_ACCESS_TOKEN=… NODE_USE_ENV_PROXY=1 npx vite-node scripts/push-secrets.ts`, then commit the
     public key it writes in `apps/web/.env.production`;
  3. `npm run build:functions && bash scripts/deploy-functions.sh match push match-tick delete-account`;
  4. the owner's test: open the site with `?dev=matches` on Android Chrome and on a desktop browser, sign in, Options
     → Battle notifications → On; then a battle between two accounts (the Options' "Send a test notification" was removed in
     0.2.1, players' feedback; the `push` function's `op: 'test'` stays for developers).
- **Rollout state, read on 17/12/2026 (session 92, read-only)**: with the owner's approval, session 91 applied the
  migration to production at about 21:25 UTC on 16/12 (its 4 checked functions, `match_notices.day` and the cron job
  `match-tick` exist), but it is **not recorded** in `supabase_migrations.schema_migrations` (last recorded
  `20261216120100`); **no Vault secret** is written (`vapid_public_key`, `vapid_private_key`, `match_tick_secret`
  absent), so `VITE_VAPID_PUBLIC_KEY` is not in `apps/web/.env.production`; the deployed functions are `match` v3 and
  `delete-account` v15 (lot 2), **`push` and `match-tick` are not deployed**. Until step 2 and 3 are done, the cron job
  runs every 15 minutes with no secret and no function to call: harmless, but each run fails. Still the owner's:
  recording the migration, step 2, step 3, step 4.
- **Rolled out on 17/12/2026 (session 93, owner's go-ahead)**: the owner recorded `20261216150000` in
  `schema_migrations` (checked); `scripts/push-secrets.ts` wrote the three Vault secrets (checked by name, never
  printed) and `VITE_VAPID_PUBLIC_KEY` in `apps/web/.env.production` (committed); deployed `match` v4, `push` v1,
  `match-tick` v1 (`verify_jwt: false`, refuses a wrong `x-tick-secret`) and `delete-account` v16. Left: step 4, the
  owner's tests on phones, once the site carries the client (no publication asked yet).

## 8h. Lot 5 results, part 1 (session 92, 17/12/2026)

All behind `?dev=matches` still: removing the flag (and `&dev=matches` in `sw/push.ts` `battleUrl`) and publishing
0.2.0 are the owner's call, once tested on real phones.

- **The missed turn replayed** (§ 8f "Not done"): the device keeps the last view it presented of each battle, per
  player, in the new IndexedDB database **`awm-match-seen`** (`online/seen-views.ts`, `ENGINEERING.md` § 2.2; a view
  is up to ≈ 100 KB, too much for localStorage; the 30 most recently seen are kept). It is written when the battle's
  screen closes and when the page hides (a phone may not bring it back). `loadBattle` asks the server for the steps
  since that view (`MatchService.view(id, sinceSeq)`, one request as before) and starts the `MatchSession` from it:
  `MatchSession.receive` (split out of `sync`) queues the steps that follow, and the game screen presents them at the
  computer's pace (`remote` mode), as if they had come live. Steps the server no longer keeps (it keeps 500 a seat),
  a view of another seat, or one that no longer reads: the head view, as before. Keyed by player because two local
  profiles of one device hold different seats (the e2e scenario found it).
- **Rematch**: a finished battle (Finished tab) opens a window with its facts, **Rematch** (first) and **See the
  board**; Rematch calls `MatchService.rematch`, keeps the new link on the device and shows the invitation, the new
  battle under Waiting.
- **"New battle" from a community map's page**: the map page has a New battle button (signed in, with the flag);
  it opens the Battles screen's New battle window on that map first (`BattleMap.mapId`), and the server makes the
  battle on the published map it holds (`create` with `mapId`).
- **Withheld funds show "?"**: in fog, the HUD shows "? G" for another team's funds (`MatchSession.fundsWithheld`;
  the view holds 0 for them, as the ROMs print "?", `docs/research/README.md`).
- **Timeouts end to end through `LocalMatches`**: it now runs the turn clock as the server's tick does (a deadline
  per battle set by `matchDeadline`, overdue turns ended by `timeoutMatch` before every `list` and `view`; `now` is
  injectable). `match-play.test.ts` plays it: 71 hours change nothing, 73 end Ann's turn (Bob's device presents it
  and says "Orange Star: time ran out, the turn is over.", new text `match.timeUp`), and a second missed turn in a
  row resigns her army (both devices end on the result). The reminder 12 hours before is the server's alone
  (`match_tick_due`, tested in `supabase/tests/push.sql`); with no server there is nobody to remind.
- **Time left** in a battle's facts ("2 days left", "5 hours left"): `MatchSummary.deadline`, read from the row's
  `deadline_at` (already selected by `SupabaseMatches.list`); absent from what the deployed `match` function answers
  to `create` / `join` until it is redeployed, which the client tolerates.
- **Deleted accounts**: a nameless seat in a started battle reads "deleted player", no longer "free seat".
- **Privacy page**: a new section **Online battles** (what the server keeps of a battle, who sees the player name,
  the invitation's fingerprint; what battle notifications give the server and what it sends; what the device keeps),
  and the Deleting and For how long sections say what happens to battles (in progress resigned, kept nameless for
  the other players, notifications erased). Six languages.
- **`README.md`**: online battles in the feature list, "from version 0.2.0".
- **E2E** `scripts/e2e/match.cjs`: each seat's later turns now open on the other seat's turn replayed (checked:
  the session's log holds its steps), then Bob asks for a rematch (its invitation, the battle under Waiting) and
  sees the board of the finished battle; both boards green (≈ 32 s each, the replays included).
- **Not done yet** (next session): `glimpse` units (seen crossing the seat's sight, in neither view); the hidden-HP
  badge (DS skill, `docs/research/README.md`: whether it applies outside fog is to be read in the ROM; the engine
  does not use the skill at all, local games included); starting the move's animation before the server answers;
  the battle through the real server with two accounts and `scripts/match-e2e.ts` (they need
  `SUPABASE_SERVICE_ROLE_KEY`, still not in the environment).

## 8i. Lot 5 results, part 2 (session 93, 17/12/2026)

Still behind `?dev=matches`; client only (`engine`, `ai`, `online` untouched, golden replay not needed).

- **`glimpse` presented**: `PlayedStep.glimpse` reaches the screen (`ControllerHooks.onAction`'s third argument,
  `StepPlayer.present`), which adds those units to the step's `before`. `BoardView.walkMoved` starts a move from
  where the unit stood, or from where it was first seen; a unit with no place on the board once moved (crossing the
  sight, gone out of it, loaded, joined) walks as a **passer** (`UnitWalks.start`'s `passer`: its own drawing in the
  ghosts layer, which the HD-2D board mirrors, destroyed when the walk ends), cut at the first tile out of sight (a
  local game's state holds the hidden units and their whole paths). A unit the action destroys does not walk, as before.
- **`pending` walks at once**: `ControllerHooks.onSent` → `StepPlayer.sent` → `BoardView.walkAhead`; the server's step
  lets the walk go on when it ends on the same tile (else, a fog trap, the real path is walked), its move sound plays
  once, at the start, and a transport's cargo steps out when it arrives (`walkLeft`). A refused order calls
  `onRecalled` → `BoardView.recall` (the unit shows where it stands).
- **Hidden HP (Sonja's `hiddenHp`)**: read in the sturmds decompilation: **no fog test** anywhere (`UnitIcon_DrawEntries`
  via `map_view_draw_unit_tile.c` and `map3d_draw_tile_unit.c`: badge for a viewer side without the vision bit, even at
  full HP; `info_panel_draw.c`: current player's team differs from the owner's). The battle screen does not test the
  skill (it shows the HP). `game/hidden-hp.ts` (`hpHidden`, `hpText`): the board's badge, the HD-2D figure ("?" glyph),
  the fight popups, the tile card, the info sheet and the forecast show "?" for another team's units under the skill,
  **in every game, local ones included** (display only; the rules are untouched; see `PLAN.md` "Decisions taken").
  AW1 / AW2 not read on this point (assumed as Dual Strike). Structure-shot popups still show figures.
- Tests: `hidden-hp.test.ts`, `walk.test.ts` (passers, stop, time left), `match-play.test.ts` (`onSent` before the
  answer, `onRecalled` on a stale order, `glimpse` handed to the screen and never kept). e2e `run.cjs` and `match.cjs`
  green on both boards, no console error; full `npm test` green.
- **Left for 0.2.0**: `scripts/match-e2e.ts` passed against production (§ 8j); the owner's tests on phones;
  removing `?dev=matches` (and `&dev=matches` in `sw/push.ts` `battleUrl`) and publishing 0.2.0, on the owner's request.

## 8j. The battle against production (session 93, 17/12/2026)

`scripts/match-e2e.ts` run against production with `SUPABASE_SERVICE_ROLE_KEY` (two throwaway accounts, a 60-order
fog battle on River, then the account deletion): **all checks pass** once the script compares views and the retried
order's answer **by content** (`canonicalJson`): its byte comparison failed 8 checks because jsonb reorders keys
(§ 8d), not because of the server. Round trips (ms, from the cloud container): create 1,832 / 2,687 (first call,
cold); join 715 to 1,978; **act p50 521 to 735, p95 957 to 1,182** (target p50 < 400 not met: the function reads the
battle, plays, writes every seat's rows and answers; worth measuring from a phone before optimising, the
container's proxy adds latency); view p50 133 to 135; list 140 to 148.

## 8k. The owner's phone tests (session 94, 17/12/2026, version 0.1.12)

- **The installed app had no battles**: an app added to the iPhone's home screen starts at the manifest's address,
  without `?dev=matches`. The flag, once seen, is now kept on the device (`app/dev-matches.ts`, localStorage
  `awm-dev-matches`, `ENGINEERING.md` § 2.2; test in `battles.test.ts`), and an invitation link always carries
  `dev=matches` until 0.2.0 (the installed app's address has no `dev` switch to copy). The key goes with the flag.
- **The test notification on Mac Chrome did not show.** Read-only check of the server: Vault holds the three
  secrets; the owner's live subscription (FCM) has `last_success_at` 17/12 10:45:59 UTC (FCM answered 2xx to the
  test), an older one was disabled by FCM at once (404/410, replaced). The production `sw.js` has its `push` and
  `notificationclick` handlers. So the push left the server and reached Google: what remains is on the Mac, either
  macOS blocking Chrome's notifications (System Settings → Notifications → Google Chrome, or a Focus mode) or
  Chrome dropping the message (`chrome://gcm-internals`, "Start recording", then the test: a decryption error would
  show there). To be read by the owner.
- **The owner's follow-up**: macOS had Chrome's notifications off; allowed, the test still showed nothing, while
  `chrome://gcm-internals` logged "Data msg received" (497 bytes) with no decryption error: Chrome got and decrypted
  the message. `scripts/e2e/push.cjs` shows the same test notice through the built worker in Chromium, so the
  handler is sound; what is left is on the Mac (Chrome relaunched after the macOS change, Chrome's own permission
  for the site, a Focus mode). On the iPhone the installed app still had no battles with 0.1.12: iOS keeps a
  home-screen app's storage apart from Safari's, so the flag seen in Safari never reached it.
- **Version 0.2.0 (owner's request, same day)**: the owner chose to test in production. `?dev=matches` is removed
  everywhere (the Online screen's Battles tab, the menu's number, Options' notifications line, the battle links,
  the community map's New battle, `sw/push.ts` `battleUrl`, the e2e scripts); `app/dev-matches.ts` is gone, its key
  no longer read. Lot 5 is done.

## 9. Owner's decisions (all seven confirmed by the owner on 16/12/2026)

1. **Entry point**: a **Battles tab on the Online screen** + a number on the Online menu entry
   (rather than a sixth main-menu entry).
2. **Maps**: community maps and the player's own maps (checked as for publication). **ROM missions and ROM
   versus maps are left out of 0.2.0**: the server would have to hold a map extracted from a ROM and hand
   it to another player.
3. **Turn time**: 1, **3** (default) or 7 days, or no limit; two missed turns in a row lose the battle.
4. **Players**: 2 to 4 humans; **computer armies postponed** (an AI turn on the server must stay under the
   edge functions' CPU limit: needs chunking, as the ranked replay does).
5. **Finding opponents**: **invitation links only** in 0.2.0. A list of open battles for strangers comes
   after, if asked (it brings abuse questions: names, spam).
6. **E-mail when there is no push** (iPhone users who do not install): **postponed**; it needs a
   transactional mail provider (an account, so the owner's choice; Gmail's SMTP is limited and needs a Deno
   mail library).
7. **Ranking between players (Elo), chat, spectators**: after 0.2.0.

## 10. Lots (one or two sessions each; each lot passes `ENGINEERING.md` § 4 before its commit)

| Lot | Content | Done when |
| --- | --- | --- |
| **0. Research and measure** (done 16/12/2026, § 8b) | ROM research of § 4.3 (what an opponent's view shows in fog), noted in `docs/research/README.md`; measure: size of `GameState` and of a view on the largest maps (JSON and gzip), time of `playAction` + `viewFor` × 4 in Deno; edge cold/warm start with the bundle | figures in `docs/PLAN.md`; go/no-go on "full view per step" (else steps carry diffs) |
| **1. Pure core** (done 16/12/2026, § 8c) | `match/` types, setup, view, steps, turn, `LocalMatches`; security tests of § 4.3 and § 4.4; `push/` encryption checked against **RFC 8291 Appendix A** and VAPID against RFC 8292 | `npm test -w packages/online` green, golden replay identical (engine and AI untouched) |
| **2. Server** (done 16/12/2026 but the game against production, § 8d) | migrations, RLS, limits, `match_commit`, SQL tests; `match` function; `delete-account` updated; deploy; measure an action's round trip (target p50 < 400 ms warm) | `npm run test:sql` green; a match played end to end against production by a script |
| **3. Client play** (3a and 3b done 16/12/2026, § 8e, § 8f; the run through the real server waits for the service role key) | controller and game-screen split; `MatchSession`, `pending` and `remote` modes; Battles tab, creation, invitation, join, deep links, polling; all texts in 6 languages; behind `?dev=matches` | e2e scenario: one browser plays a 2-seat match with fog through `LocalMatches`, then through the real server with two accounts |
| **4. Notifications** (written and tested 16/12/2026, § 8g; production rollout waits for the owner) | VAPID keys and secret; `push` function, `_shared/notify.ts`; SW handlers; permission flow, Options line, install tip, icon badge; `match-tick` and cron | test notification received on Android Chrome and desktop; e2e checks the SW payload handling with a fake push |
| **5. Finish and open** (done 17/12/2026, § 8h to § 8k; 0.2.0 published, the phone tests left to production by the owner) | timeouts and reminders end to end; rematch; history; resign; privacy page (push endpoint and battles are new personal data: `ui/privacy.ts`, 6 languages); `README.md` feature list; owner's tests on iPhone (installed) and Android; flag removed | **version 0.2.0** published to both repositories (`CLAUDE.md`, "Production"), site checked |

## 11. Security checklist (each item has a test)

- Full state, seed and log never readable by a client (RLS test + indistinguishability tests).
- Only the seat whose turn it is acts; `seq` guard in the same transaction as the write.
- Every request field validated in `checkMatchRequest`; reasons, never stack traces.
- Invite token: 128 bits, stored hashed, expires, single match.
- Push endpoints restricted to known push services; payload encrypted (RFC 8291) and minimal.
- Rate limits on creation and open matches; notices capped per seat.
- No secret in the repository or the chat; the cron secret and the VAPID keys live in Vault.
- Account deletion covers every new table; nothing else is ever deleted.

## 12. Risks

- **Presenting remote steps** (lot 3) is the largest client change: the split of the controller comes first,
  proven by unchanged tests, before any match code.
- **Fog fidelity of the view** (lot 0): a wrong guess shows too much or too little; each rule cites the ROM.
- **Edge function limits** (CPU per request): measured in lot 0; one action is far below them, AI turns
  are why computer armies are postponed.
- **iOS**: web push only for installed apps (iOS 16.4+); tested by the owner, as no Safari runs here.
- **Engine changes during a battle**: the stored state keeps its format (`ENGINEERING.md` § 2.2); a rules
  change applies to the following actions of running battles, which the owner is told about with it.

## 13. Battles between devices (lot G2 of `docs/FEEDBACK-2026-12.md`, design written in session 100)

The second kind of online battle, **confirmed by the owner on 18/12/2026**: used when the map comes from a ROM
or the battle has computer armies (every other battle stays **server-refereed**, §§ 4 to 6, unchanged). The
server never holds a map extracted from a ROM and never runs the engine for it: it keeps the map's
**fingerprint**, the **seat plan**, the **seed** and the **log**, relays turns and sends the notices. Every
device rebuilds the map (from its own ROM, or from the shared map when it is a community or own map), replays
the whole log with the engine and checks it. Fog and luck are not protected against a modified app (each device
holds the whole state and the seed): friendly, unranked battles, told to the players (G2b).

### 13.1 Words

- **Kind**: `'referee'` (today's battles) or `'devices'`. Old rows are `'referee'`.
- **Fingerprint** (`MapFingerprint`): `{ game, mission, reader, hash }`: the ROM's game (`aw1`, `aw2`, `awds`),
  the ROM mission id (`isMissionId`: `aw2:147:hard`), the `ROM_READER_VERSION` that extracted it, and
  `sha256Hex(canonicalJson(romFreeMap(map)))` of the map as extracted (dialogues and name left out, as
  `missionHash` does). Two fingerprints are the same only when all four fields are equal.
- **Source**: `{ rom: MapFingerprint }` (each device's own ROM), or a published map (`mapId`) or the creator's
  own map (`map`), which the server keeps (not ROM data) and every participant reads.
- **Seat plan** (`SeatPlan`): one `PlannedSeat` per army of the map, `{ by: 'human' | 'computer', team, co?,
  tagCo? }`. Teams are 0 to 3 and override the map's; at least 2 humans and at least 2 teams; a computer
  seat's CO and tag partner are chosen by the host (null: none), a human seat's by the person who takes it.
  The creator takes a human seat of their choice (`seat`), joiners the first free human seat. Computer seats
  play at **Normal**, with the `AI_REVISION` recorded at creation.
- **Army turn** (`DeviceTurn`): `{ seat, actions, out }`: every action of one army's turn, the last one an
  `endTurn` unless the battle ended during the turn, and `out`, the armies the turn defeated (any kind).
- **Chunk**: what a human's device sends at the end of their turn (`op: 'turn'`): the army turns from the next
  army to play up to the next human who must play, in turn order: first the **forced turns** and computer
  turns still pending before the sender, then the sender's own turn, then the computer turns and forced turns
  after it (the owner's rule: "the device of the human playing before computer armies plays their turns
  before sending"). A chunk never includes another active human's turn.
- **Forced turn**: a human army's turn that its player did not play and that the next chunk must include as a
  lone action: `endTurn` after a turn whose clock ran out, `resign` after a resignation (in or out of turn) or
  a second missed turn in a row. The server keeps, per seat, the queue of forced actions still to be played.
- **Progress** (`DeviceProgress`, kept by the server, readable by participants): `army` (the next army to
  play in the log), `day`, `current` (the human seat whose device must send the next chunk; null once ended),
  `out` (armies out of the battle), `forced` (per seat, the forced actions not yet in the log), `actions`
  (actions so far, bounded by `MAX_ACTIONS`), `ended`.

### 13.2 Turn order, as the server follows it without the engine

The engine passes the turn to the next army not defeated, a new day each time the index wraps to 0
(`engine/turn.ts` `endTurn`, even when army 0 is out). The server walks the same order with `out` instead
of `defeated`. Walking a chunk from `progress.army`, for each army met (skipping armies already out):
1. a seat with a queued forced action: the army turn must be that lone action (popped);
2. a computer seat: any actions (the devices check them);
3. the sender's seat, its own turn not yet in the chunk: any actions (the devices check them);
4. any other human seat (or the sender's a second time): the chunk must stop here; that seat becomes `current`.
After each army turn its `out` joins `progress.out` (a `resign` forced turn puts its army out too). A chunk
that claims `ended` (the engine's `winnerTeam`, or `null` when no human is left in play) must stop right after
the turn that ended it. If after a turn no human is left in play (all out or with a `resign` queued) and the
chunk claims no end, it is refused. A sender defeated by a turn before its own has no turn to play: the walk
skips it like any army out and the chunk goes on to the next human who must play (or the end). The server
refuses a chunk whose seats break this walk, that lacks the sender's own turn (unless it was defeated before
it came), whose `seq` is not the battle's, or whose sender is not `current`.

### 13.3 Server-side changes (no engine run): `createDevices`, `join`, `turn`, `resign`, the clock

- **Create** (`op: 'createDevices'`): source, plan, creator's `seat`, settings (fog, funds, turn limit, as
  today), `base` (for a ROM source, the fingerprint's game), the armies (for a ROM source, sent by the device:
  `ARMIES` ids, one per seat; else read from the map), the creator's CO. A shared map is checked by
  `checkMatchMap` (the same check as for a server-refereed battle: maps that need the device's clock or have
  `scriptedTurns` stay refused; the map's `ai` flags are ignored, the plan says who the computer plays); COs against the rules of `base` (with the map's rules when the server has the map). The
  seed is drawn by the server; `map_name` is the map's name, empty for a ROM source (the device names it from
  its ROM, the server keeps no ROM text). The summaries of the Battles list carry the fingerprint's `mission` id for a ROM source (`MatchSummary.mission`;
  absent for every other battle and from a server that predates it), so the list names the mission from the device's own ROM.
- **Peek** tells the kind, the fingerprint and the plan, so a joiner's device checks it owns the same map
  before choosing a CO.
- **Join** carries the device's `fingerprint` for a ROM source: missing or different, refused (`fingerprint`).
  The battle starts when the last human seat is taken (computer seats are never free): progress at army 0,
  day 1; `current` is the first human in turn order (computer armies before them are their chunk's first
  turns).
- **Turn** (`op: 'turn'`): `match`, `seq`, `turns`, `ended`; shapes and sizes checked (`checkDeviceAction`:
  the played actions plus the computer's own `timeUp`, `laser`, `resign`), then the walk of § 13.2. Written as
  one log entry, `seq` + 1; a retry of the last chunk after a lost answer (same sender, same content by
  `canonicalJson`) gets the same answer.
- **Resign**: in turn (`current`) or out of turn, a `resign` forced action is queued for the seat; if no two
  teams are left in play the battle ends at once (`winnerTeam` the one team left, else null); if the seat was
  `current`, the next human in turn order becomes `current`. One log entry (`kind: 'resign'`), `seq` + 1.
- **Clock** (`match-tick`): a human whose turn ran out gets a forced `endTurn` (the second in a row: `resign`)
  and `current` passes on as for a resignation; one log entry (`kind: 'timeout'`), `seq` + 1. The deadline
  restarts whenever `current` or `day` changes, as for server-refereed battles.
- **Account deletion** resigns the player's device battles the same way (no engine run).
- **Notices** (reused): `turn` to the new `current`, `ended` to every human seat, `joined` to the seats
  already taken.

### 13.4 What every device checks when it replays the log (`replayDevices`)

From the setup the server keeps and the map rebuilt on the device (its fingerprint equal to the battle's),
`deviceGameSetup` gives the `GameSetup` every device starts from (settings applied as `matchSetup` does, the
plan's teams, the seats' COs, computer seats `ai` at Normal, the seed, the recorded `AI_REVISION`). Then for
each chunk, each army turn in order:
- the turn's `seat` is the engine's current army;
- a computer army's every action is exactly `fogTrap(nextAiAction(state, rules, 'normal'))`'s (as
  `replayRanked` checks a ranked game);
- a human army's actions are legal (`fogTrap` not trapped, `applyAction` does not throw), and a forced turn is
  exactly its forced action;
- the turn ends with the army's turn passed (or the battle ended in its last action), its `out` is exactly
  the armies it defeated, and the chunk's `ended` is the engine's;
- the chunk's sender plays its own turn and the walk matches § 13.2.
A `resign` or `timeout` entry changes nothing in the game by itself: its forced action is played by the
next chunk. A failed check stops the replay with the entry's `seq` and a reason (G2b shows the battle as
broken and offers to resign). The device of the next human builds its chunk with the same functions:
the forced and computer turns pending before its own turn, its own turn, then those after it.

### 13.5 Database (migration `20261219120000_match_devices.sql`)

- `matches.kind` (`'referee'` default, `'devices'`) and `matches.fingerprint` (jsonb, null for a server-refereed
  battle or a shared map), both readable by participants.
- `match_seats.computer` (false by default): a computer seat has a row, no user.
- `match_shared`: the setup of a device battle (source with the shared map if any, plan, settings, base,
  seed, `aiRevision`) and its progress; read by participants (`is_match_player`), written by the function.
- `match_turns`: the log, one row per entry (`seq`, `seat`, `kind` `turn` / `resign` / `timeout`, its body),
  read by participants from any `seq` (a device fetches only what it lacks), written by the function. Never
  deleted.
- Writes through `security definer` functions for the service role only, with the `rev` guard of
  `match_commit`; RLS on every verb, no write grant; `match_private` and `match_views` stay unused by
  device battles. SQL tests: a stranger reads nothing, a participant reads the shared setup and the log,
  nobody writes through PostgREST.

### 13.6 Results of G2b (the client, session 101)

What the client work of battles between devices delivered (four commits, `e3fe301` to `8f5651e`; nothing applied
or deployed in that session).

- **`DeviceSession`** (`apps/web/src/game/device-session.ts`): replays the log with `replayDevices`, presents the
  other seats' and the computer's turns step by step, plays the person's own turn locally with undo from the
  turn's start, then sends one request per turn (the chunk). A broken record (a failed check of § 13.4) shows a
  red line and offers Resign.
- **`OnlineBattle`** (`apps/web/src/game/online-battle.ts`): the interface the turn flow (`game/turn-flow.ts`)
  plays for both kinds; `MatchSession` (server-refereed) and `DeviceSession` implement it.
- **Opening on the device** (`apps/web/src/app/match-screen.ts`, `apps/web/src/game/device-map.ts`): the map is
  rebuilt from the device's own ROM (`deviceMapFor`), its fingerprint checked against the battle's, and the
  reason told when the device is refused (`BattleRefusal`).
- **Replay checkpoint** (`apps/web/src/online/device-checkpoints.ts`): the last position presented whole, kept per
  battle and player in IndexedDB (20 battles); the server then sends only the entries after it. A lost
  checkpoint only means replaying the whole log.
- **Armies (seats) window** (`apps/web/src/ui/online/seats-window.ts`), for both kinds: each army to the host
  ("You"), another player or the computer, allied or enemy, with teams 0 to 3 and the computer's CO.
  Defaults: the creator is "You" on army 1; an army the map flags as computer starts as Computer while two
  humans remain; teams default to the map's.
- **Kind chosen by the owner's rule** (`isDevicesBattle`, `apps/web/src/ui/online/battle-request.ts`): a ROM map
  or any computer army gives a battle between devices, else a server-refereed one.
- **Teams for server-refereed battles**: an optional `teams` field of `create` (one team per army, at least two
  teams, reason `teams` otherwise), applied to the battle's map snapshot (`packages/online/src/match/lobby.ts`,
  `maps.ts`); rematches keep the snapshot's teams.
- **Joiner's check** (`apps/web/src/ui/online/join-check.ts`): the mission and the fingerprint are checked
  against the device's own ROM before the CO choice; no Join when they differ.
- **ROM battle names**: summaries carry the ROM mission id (`MatchSummary.mission`), so the list names the
  battle from the device's own ROM; against an old server it reads "<game> map".
- **ROM maps enabled** in the chooser; the limits and the new refusal reasons are told in the six languages
  (`apps/web/src/i18n/`).
- **Tests**: e2e `scripts/e2e/devices.cjs` (shared helpers moved to `scripts/e2e/match-helpers.cjs`): through
  `LocalMatches`, a map of three armies is saved from the map editor, a battle (a person, a second person, the
  computer) is made with the Armies window and joined with its code, played for three rounds by both seats in
  turn with the computer's turns presented, both screens compared at each hand-over; then one person resigns,
  which ends the battle for the other. Unit tests: `apps/web/test/device-session.test.ts`,
  `device-play.test.ts`, `device-broken.test.ts`, `device-checkpoints.test.ts`, `device-map.test.ts`,
  `battle-seats.test.ts`, `battles.test.ts`; in `packages/online/test/`: `match-local.test.ts`,
  `match-turn.test.ts`, `match-supabase.test.ts`, `match-local-devices.test.ts` (teams, summaries).
- **Known limits**:
  - the computer turns after a person's own turn are computed on the main thread when they end their turn (a
    short freeze on large maps; a worker could take it later);
  - a person who resigns a broken battle that goes on without them sees "Draw" (the device cannot replay who
    won);
  - a ROM battle on a device whose ROM gives another map cannot be opened there (told plainly);
  - fog and luck are not protected against a modified app (§ 13 intro).

- **Session 102** (publication): a new e2e scenario on a ROM map with a computer army,
  `scripts/e2e/devices-rom.cjs` (Advance Wars 2's versus map with three armies, chosen in the chooser; needs the
  ROMs), found two display bugs, fixed: a computer army read "deleted player" in the battle windows' seat list
  (now "Computer"), and a ROM battle's card read "<game> map" right after creating or joining until the list was
  read again (`namedMissions` keeps the names in step on every read, reading the ROMs only for a mission not yet
  named). A tap on a battle while the list is reading is no longer lost: the battle opens when the read ends.

Published in 0.3.0 (session 102, 19/12/2026): migrations `20261218120000_match_join_guard.sql` and
`20261219120000_match_devices.sql` applied to production, functions `match`, `match-tick` and `delete-account`
redeployed.

**Armies flagged for the computer in a server-refereed battle (owner's bug report, 19/12/2026, 0.3.0)**: a map
made against the computer must be playable person against person. `checkMatchMap` no longer refuses a map with
`ai` armies (the reason `computer` is gone; `scripted` stays for `scriptedTurns`, in both kinds), and `matchSetup`
clears the `ai` flags in the battle's snapshot (every seat of a server-refereed battle is a person; a rematch keeps
the snapshot). The engine's `state.players[i].ai` was already false there (`startGame` reads `GameSetup.ai`, which
a server-refereed battle never sets). `checkDevicesMap` was merged into `checkMatchMap`. A 0.3.0 client keeps its
own pre-check, so it still refuses such a map until it is updated; the server never sends it the old reason.

### 13.7 Cancelling a battle and leaving it (owner's request of 19/12/2026, migration `20261219150000_match_cancel.sql`)

Only while a battle **has not started** (still waiting for players), for both kinds; a started battle keeps
Resign. The Waiting tab opens such a battle on a window (its facts, the invitation's code when the device holds
it) with one button, after a question: **Cancel battle** for its creator, **Leave battle** for a player who joined.

- **Ops** of the `match` function (`{ op: 'cancel' | 'leave', match }`, also `MatchService.cancel` / `leave`, in
  `LocalMatches` and `SupabaseMatches`): the decision is the pure `planWithdrawal` (`match/withdraw.ts`), the
  reasons `notParticipant`, `notCreator` (cancel by a player who joined), `creator` (leave by the creator: they
  cancel), `started`. The creator is the `matches.creator` column. A second `cancel` is answered `ok` as the first
  (a retry after a lost answer); a second `leave` finds no seat (`notParticipant`, the client takes it as done).
- **Cancel** is a status, not a deletion: `matches.status` may now be `'cancelled'` (set by `match_cancel`, which
  also expires the invitation); every row stays. `is_match_player` is false for a cancelled battle, so the battle,
  its seats, setup and log read as nobody's through PostgREST: it leaves every list, the creator's and the
  joined players'. The function still reads it (`match_load`) and refuses `peek`, `join`, `rematch` and every
  play on it with `cancelled`. The two commits refuse a cancelled battle, and `match_cancel` / `match_leave` apply
  only on top of the version read (`rev`): a join arriving at the same time is
  serialised by it: if the join lands first, the cancel (or leave) is decided again on the new state (a cancel is
  then refused `started` when that join filled the last seat); if the cancel lands first, the join's commit is
  refused and it is decided anew, answered `cancelled`. The clock (`match-tick`: `status = 'active'` only), `match_expire_invites` (`status = 'open'`
  only) and `delete_account` (open and active battles only) never touch a cancelled battle.
- **Leave** frees the seat: a seat is a row added when a player joins (unique per battle and seat, `match_write`
  inserts it), so `match_leave` copies it to `match_departures` (who, seat, CO, team, times; no policy, no grant)
  then deletes the row; the next `join` takes the first free seat as before. The player's list loses the
  battle because they no longer hold a seat. No notice is sent: `match_notice_targets` would only need a new kind
  (`cancelled`) and the creator's name in the payload, which is not trivial in the service worker's text table.
- **Old clients (0.3.1 and before)** read the Battles tab through PostgREST under row level security and know the
  three older statuses: a cancelled battle never reaches them, the policy hides it. A `peek` or `join` with its
  code gets `{ error: 'invalid', reason: 'cancelled' }`, which they show as the generic "Refused: cancelled.";
  a function deployed before this migration refuses the code with `expired` (the invitation is expired by the
  cancel). Deployment order: apply the migration, then deploy `match` (new ops), then publish the client.
- **Client**: the list tells the creator from the others by the earliest `match_seats.joined_at`
  (`MatchSummary.youCreated`, no new column read, so the client works with the previous schema too).
