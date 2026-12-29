# Design proposal: Normal = each game's own AI; levels defined from it

Status: proposal of session 52; stage 2 (data in the maps, § 3) done in session 53; stage 3 (the core of the port,
`packages/ai/src/gba/`, § 9) done in session 54: Normal plays it on AW1 and AW2 rules from AI revision 1; stage 4
(purchases, APCs and T-Copters, rides, silos, § 10) mostly done in session 55 and finished in session 56 (Landers,
the wait for a Lander, the T-Copter search, ships' escorts, the Sub's dive, § 11): AW1 and AW2 Normal play only GBA
code; stage 5 (the levels of the three games, § 12) done in session 57, still AI revision 1; the ranks were then measured
again against the new levels (`docs/research/ranks.md`, "Session 57"). § 13 (29/12/2026) adds the AW1 computer's
memory. Decisions that are the owner's are marked **(owner)**.

## 1. Goal

- **Normal** plays the original AI of the game the map comes from: AW1 missions → AW1's AI, AW2 →
  AW2's AI, Dual Strike → Dual Strike's AI (as today). Versus, War Room and custom maps use the AI
  of their base game (`MapDef.rules.base`), with that game's versus profile selection (CO and
  facility mix).
- The other levels are defined **relative to Normal of the same game**, and measured.

The GBA AI is one engine with per-game tables (`aw1.md`): one port serves both games.

## 2. Package layout (`packages/ai/src`)

```
ai.ts            nextAiAction: picks the engine by base game and level (levels.ts)
levels.ts        per game: engine (gba | ds), behaviour, options, search
random.ts        the shared generator (Rng_Next = sub_080129E0) and stream helpers, moved out of ds/random.ts
search.ts, evaluate.ts, objective-moves.ts   unchanged look-ahead (works on any engine's moves)
ds/              unchanged (Dual Strike)
gba/
  context.ts     Turn (state, rules, game, profile, facility mix, claims) and Actor (unit, row, roll)
  profile.ts     records and selection: AW2 by mission number, AW1 by selector row + CO (+ base record), versus by facility mix
  phases.ts      phase tables of AW1 (19 / 25) and AW2 (20 / 26), queue filters and sort (most movement first)
  turn.ts        state machine replay (stateless, like ds/turn.ts), per-unit roll, "first action wins", purchases at the end
  power.ts       sub_0805DB70 / AW1 0x080648BC and the per-CO hooks, per game (power.md)
  flood.ts       the GBA flood sub_0801F4B4 (CO / weather costs, enemy-blocking flag) and rings sub_0801FD9C
  threat.ts      presence bitmap (sub_08062474 / sub_08062560)
  attack.ts      reach, candidate scan, forecast with luck, score sub_08058A2C, attack tile sub_08058CE8
  move.ts        sub_080591E4, sub_08059464, stop filter sub_08059674, end step sub_0805F7B8, escape sub_0805F914
  modes.ts       mode routines 0-7 (both games) and the fallback sub_0805F4F8
  goals.ts       goal lists: enemy HQ, own soldiers, properties and claims, enemy units, frontier, own HQ
  sectors.ts     the 4 x 4 sector grid of turn start (sub_08062C7C), for mode 6
  service.ts     service states, pre-step (join when weak, repair, supply), guard, foot joins, APC resupply
  foot.ts        captures, AW2 silo pickers, second foot phase, ride requests
  transport.ts   APC / T-Copter / Lander routines (and the cargo tables sub_0805B3F4)
  build.ts       purchase steps 1, 2, 4, 5, 6 and the factory choice; build-counter.ts for sub_08060AB0
```

One responsibility per file, each well under 600 lines (the whole GBA AI is about 36 KB of Thumb
code, a third of Dual Strike's). Comments name the AW2 function and the AW1 address. Reused as is:
the engine's damage formula (the forecast adds the AI's own luck draws, `random.md`), the
engine's movement costs (the GBA flood keeps the lowest cost like a Dijkstra; its enemy-blocking
flag and radius are AI-specific: `flood.ts`), the vision filter (`canSeeUnit`: the original also
skips units the army cannot see; what a computer army sees in fog is `actingVision`, `turn.md` § 6),
`fogSafe` for a move that meets a hidden unit, `search.ts`.

## 3. Data (stage 2, done in session 53)

**Decision (session 53, overrides the first proposal)**: no `gba-profiles.json` is committed
(CLAUDE.md allows only rule numbers in `packages/engine/data`, and ranked games are replayed by a
server that has no ROM). The AI data a map needs **travels in the `MapDef`**, read by
`packages/rom` at import (`ROM_READER_VERSION` 18, `rom/gbaai.ts`), checked by `parseMapFile`
(editor, `online` `checkPublish`, edge functions through the bundle). Types and checks:
`packages/engine/src/gbaai.ts`. Every field is optional and no rule or AI reads it yet.

- `MapUnitPlacement.aiMode` / `MapCargo.aiMode` (`GbaUnitAi`, 0-9): AW2 byte 9 of the unit line
  (raw); AW1 byte 10 (`0x08018958`, `aw1.md` § 2; read as 0 until 19/12/2026, which kept whole
  armies still), so a missing field means "roll it like a bought unit" (custom maps). A malformed mode refuses the map (`units`).
  AW2 lines still map modes 1 and 7 to `aiOrder` 2 for today's Dual Strike AI: the port must read
  `aiMode`, not `aiOrder`, on GBA maps (dropping that mapping changes the extraction: next reader
  version, with the port).
- `players[i].gbaAiProfile` (`GbaAiProfile`): the 0x130-byte record the original loads for that
  army's CO **on that map**, decoded field by field as in `profile.md`: the 19 army-wide fields by
  name with their offsets (`GBA_AI_ARMY_FIELDS`: header `+0x00..+0x03`, the row of type 0
  `+0x04..+0x0F` with `unknown0D` kept raw, and the three Mech-row bytes `+0x21..+0x23`
  `indirectShareMax`, `landerMinLandUnits`, `counterMoneyMax`, which are also
  `rows.mech.modes[1..3]`), then `rows` keyed by unit type (types 1-24: `risk`, `careful`, `fuel`,
  `repairHp`, `modes` (7 in both games: AW1's Md Tank rows end in 80, 236, so mode 6 exists),
  `buyWeight`); `record` (index in the game's table), `baseRecord` (AW1 base, already merged),
  `co`. A malformed profile is left out (the army keeps the rest).
- Selection, done at import (so the port never needs the tables): AW2 `row = entry +0x27`
  (mission number) or, when 0, `[2, 3, 4, 1][facility mix]`; AW1 maps up to the code's last mission
  map (`cmp #0xA3`) take `row = +0x23` and, when `+0x22 ≠ 0xFF`, the base record (the 17 first
  versus maps: army bytes from the base, rows added byte by byte), later maps `0x083B7CF4[mix]`
  (rows 32-35). Record = `selector[row][CO]` (AW2 19 COs per row, AW1 12). Facility mix: bit 0
  airport, bit 1 port, any owner. The tables are found through the profile load's code (signature,
  then its literal loads), so a romhack that moves them still reads; without them, no profile.
- Measured: every AW1 / AW2 army of every mission gets a profile (AW1 475, AW2 531); "It's War!"
  Olaf record 20, Andy Times Two! Eagle 31 and Andy 7, AW2 Show Stopper 25 (`rom/test/gbaai.test.ts`).
  Size: about 2.7 KB of JSON per army (AW1 missions 1.9 → 3.1 MB in IndexedDB).
- **Not copied into `GameState` yet** (the golden replay hashes the state, which had to stay
  identical): the port copies `aiMode` into `Unit` in `spawnPlacement` (`applyPlacement`) and the
  profiles into the state (for example `Player.gbaAiProfile`), with its new replay reference.
- Editor: keeps a unit's `aiMode` when it is placed again (`editor/unit-ai.ts` `aiOf`); the "Ordre"
  menu for GBA modes is left for the port step.

### Versus, War Room and custom maps

- **ROM maps of every group** (versus and War Room included) carry their profiles, selected for the
  map's CO of each army (the default CO of the reader when the player picks one). If a game is
  played with another CO, the port uses the stored profile anyway: the versus records of one row
  differ only a little between COs (AW2 rows 1-4: four variants per CO; AW1 rows 32-35), and one
  record per CO would cost 12-19 × 2.7 KB per army. Proposed deviation **(owner)**.
- **Custom maps** (editor, no profile): the port uses a **default profile per base game**, a small
  hand-written table in `packages/ai/src/gba/defaults.ts` of our own round numbers (close to the
  typical values § 2 of `build.md` describes, but no record copied byte for byte) **(owner)**: one
  record for every CO; header soldier quota 5 / 20 % / 20 %, Mech +5 % a day,
  transport quotas 0-5 %, `compositionMax` 100, radius factors 100 / 127; rows: risk 90 everywhere,
  careful 10 for direct units and soldiers, 100 for indirect units, 50 for transports; supply under
  20 % fuel, repair under 20 HP; modes 1-5 at 20 % each for direct and indirect units, none (255)
  for soldiers and transports; purchase weights by role (tanks and artillery high, air and naval
  low). Units without `aiMode` roll it like bought units. A ROM map edited in the editor keeps its
  profiles and modes. If the owner prefers, custom maps can instead keep the Dual Strike AI (one
  line in `levels.ts`).

## 4. Determinism and memory

- Same generator as DS (`random.ts`), seeded by the game seed, day and player like `ds/random.ts`:
  turn stream (power chance), one stream per unit and phase (its `+0x0A` roll, drawn each time it is
  queued, then the AW2 `rand % 3` of each capture call, then the forecast luck of each scored
  candidate in scan order), purchase stream (Mech roll), life stream per unit id (mode of a bought
  or factory unit: `sub_08061178` on the unit's first appearance). Order and conditions of every
  draw: `random.md`.
- Eagle's Super (AW2) and Lightning Strike (AW1) restart the phases at 1 (`power.md`): the replay
  must treat the activation as a phase-counter reset.
- AW2 (and AW1 until 29/12/2026, when it got a memory, § 13): stateless like `ds/turn.ts`: each call replays the turn's phases, skipping units that acted;
  within-turn counters (`gUnknown_03004730`, capture claims) are rebuilt by replaying the decisions
  of units that acted (the `reclaim` technique of `ds/`).
- **Service states**: they persist in the unit across turns (`service.md` § 1). Until 16/12/2026
  the port approximated them ("repair while HP < `row[3]`, or while on an own repair property with
  HP ≤ 91", which kept hurt units on their cities from attacking); since then the engine keeps
  them in `Unit.aiService`, stepped at each computer turn start as the original does. Fog: in the original the
  computer sees every tile but woods and reefs (`turn.md` § 6, in the port since 23/12/2026) and ignores what
  stays hidden; the sector grid, the counter purchase and the city guard read every enemy unit, as the port does.

## 5. Difficulty levels (relative to Normal of the same game)

Principle: Easy makes **mistakes that end the game sooner** (bad trades, units walking into fire,
no CO powers), never more caution. Hard and up remove the original's weaknesses, then look ahead.

| level | AW1 / AW2 (GBA AI) | Dual Strike |
| --- | --- | --- |
| Easy | Normal with: careful chance 0 for every type (indirects walk into range), risk cut-off off (any trade, even suicidal), target = a seeded draw among the scoring targets instead of the best, no CO powers, purchases by the composition quota only, nothing above 9000 | General (not Defense) with: no danger limits for direct units (Strike's threat-map rule), no `COST_VALUE`/`TANK_VALUE` refusals, a seeded draw among acceptable targets, no powers, plain buys ≤ 9000 |
| Normal | the original (profiles, modes, rolls) | General, as today |
| Hard | Normal with careful chance ≥ 50, risk cut-off 70, repairs at 50 HP, placed mode-0 units wake when an enemy is within two turns (no luring), unit value in the score (price-weighted like DS); plus a small search (`others: 1`) | Assault + search, as today's Hard |
| Extreme | Dual Strike's General AI on the GBA map + search (`others: 2`) | today's Extreme |
| Impossible | Dual Strike + search (`others: 4`, all behaviours) **(owner)**: optional funds bonus (B2) if the top must be harder | today's Impossible (+ optional B2) |

Numeric targets (each checked before the level is accepted):

- **Arena** (`packages/ai/scripts/arena.test.ts`, both sides, campaign maps of the game, 6 seeds): Normal beats
  Easy ≥ 80 %; Hard beats Normal ≥ 65 %; Extreme beats Hard ≥ 60 %; Impossible beats Extreme ≥ 55 %.
- **Rank bench** (`OPPONENT=easy|normal|hard`), two robots: "good player" (Hard) and "average
  player" (DS General without search, closer to a human than the search robot):
  - against Easy: the average robot wins ≥ 90 % of the missions it wins against Normal and at least
    half of the others; median victory day ≤ 0.8 × its day against Normal; units lost ≤ 0.8 ×;
  - against Hard: the good robot's median day ≥ 1.2 × its day against Normal, wins ≤ Normal's.
- **Time**: Normal ≤ 10 ms per action on average on campaign maps (the GBA AI is simpler than DS);
  searching levels under 2 s per action as today (`packages/ai/scripts/speed.test.ts`).

S-rank pars: Normal keeps each game's original conditions, with no relaxed par (owner, 04/11/2026:
the original AI makes the original pars right by construction; `rank-adjust.ts` was removed).

## 6. Effects outside `packages/ai`

- **Golden replay**: every AW1/AW2 game of `scripts/golden/reference/replay.txt` changes (aw1:0,
  7, 20, 60, 100, 150; aw2:2, 9, 22, 45, 120, 180), at every level; DS lines change only for Easy
  (and the searching levels if their rollouts use Easy/Normal) → new reference, noted in PLAN.
- **Extraction reference**: AW1 and AW2 missions changed at reader version 18 (stage 2); dropping AW2's
  `aiOrder` mapping in the port is version 19.
- **Ranked games**: the server replays with the bundled AI (`npm run build:functions`, then deploy
  `submit-run` and the other functions as in CLAUDE.md). Runs started before the deployment on AW1 /
  AW2 maps (all levels) and DS maps on Easy will fail verification. Deploy together with the client
  publication. Suggested (technical, small): record an `aiRevision` at `start_run` so the server
  can say "played with an older AI" instead of "invalid".
- **Arena tests** (`npm test`) on AW1/AW2 ROM maps change their expected orders: re-measured.

## 7. Staged plan and effort

| stage | content | effort |
| --- | --- | --- |
| 0 | this research; bench `OPPONENT` option | done (session 52) |
| 1 | finish the reading (scan, forecast luck, modes 2-7, fallback, end step, escape, service, foot, counter purchase, CO hooks, RNG order, profile fields, AW1 address table): `modes.md`, `service.md`, `foot.md`, `transport.md`, `profile.md`, `power.md`, `random.md` | done (session 53); left for stage 4: inner scoring of the transport routines (`sub_0805A9AC`, `sub_0805DCD4`, landers), factory priorities `sub_08061308`, AW1 counter purchase compared instruction by instruction |
| 2 | data in the maps (§ 3): `aiMode`, `players[].gbaAiProfile`, checks, ROM tests, extraction reference (engine copies and editor menu moved to stage 3) | done (session 53) |
| 3 | core GBA AI (context, profile, phases, turn, power, threat, attack, move, modes, goals, service) and `levels.ts` dispatch for Normal; unit tests per routine on small maps; determinism test; golden replay reference | done (session 54, § 9) |
| 4 | foot, transports, purchases, factory modes; arena sanity on AW1/AW2 maps | done (sessions 55 and 56, §§ 10-11) |
| 5 | levels of all three games per § 5; arena and bench (AW1 campaign and trainings, AW2 normal and hard, DS Easy check) ≈ 6-8 h of computing; `ranks.md` and par proposals redone; edge functions bundle and deployment at publication | 1-2 sessions |

Total ≈ 6-7 sessions. **Interim option (owner)**: before stage 5, Easy could already drop Dual
Strike's Defense for General without danger limits and without powers (one line in `levels.ts`
plus measurements), to answer the complaint within a session; it changes ranked verification of
Easy games (edge functions).

## 8. What the stage 1 reading changed (session 53)

- **Attack** (`attack.md` § 3): the multiplier is 100 against a **direct** target and 150 against
  an indirect or unarmed one (session 52 had them swapped): against direct units the original
  attacks only when it deals at least the HP% it loses. Easy's "risk cut-off off" must also drop
  this test to allow bad trades. The forecast draws luck: the port needs a forecast that takes the
  AI's own luck draws (attacker good / bad, defender good / bad), not the expected damage.
- **First action wins** and **waiting in place is no action** (`modes.md` § 0): guards and units
  with nothing to do stay available to later phases; the port's turn replay must model it.
- **Modes** (`modes.md` § 5): 2 escorts own soldiers, 5 holds frontier properties, 6 goes to the
  enemy mass (needs `sectors.ts`), 7 defends the **own** HQ. With no goal, a unit on a map without
  a port does nothing.
- **AW1 profiles use 7 mode thresholds** like AW2 (the roll loops `i = 0..6`): AW1 Md Tank rows end
  `80, 236`, so one bought Md Tank in five takes mode 6. The stage 2 reader keeps the 7 bytes in
  both games (`rows.*.modes`, § 3).
- **Powers** (`power.md`): most COs use powers only at the first check of the turn; AW1 has no
  chance roll and no Super.
- **Purchases** (`build.md`): the transport sub-steps overwrite each other (Lander > APC >
  T-Copter); the counter purchase triggers only when the AI has almost nothing that hurts an enemy
  type, and keeps a money reserve (`+0x23`).
- **Facility mix**: bit 0 = airport, bit 1 = port (bases do not count), as stage 2 already uses.
- **Search radius**: always 120 in AW2 (`+0x0E` path is dead code).

## 9. Stage 3 as built (session 54)

`packages/ai/src/gba/`, one responsibility per file: `context.ts` (Turn, Actor, AI class, search class, service
state), `defaults.ts` (the default profile, one table for both games: the approved numbers are the same),
`profile.ts` (mode of a unit: the map's, else rolled once for its life from the game's seed), `phases.ts` (the four
tables), `turn.ts` (stateless replay, `reclaim` of the claims of units that acted, the stage 4 stand-ins),
`attack.ts`, `threat.ts`, `move.ts` (stop filter, move toward a goal and by plain distance, end step, escape),
`modes.ts` (modes 1-7, search flood with rings, goal lists, fallback), `sectors.ts`, `service.ts` (pre-step,
guard, joins), `foot.ts` (capture routine, soldiers' phase 9), `power.ts`. The floods reuse `ds/range.ts`
(`fillMoves`, now typed on a `FloodTurn`), the generator and streams `ds/random.ts`, the battle formula the engine's
`resolveBattleWith` with the AI's luck draws (`rand % range` from the unit's stream).

- **Dispatch** (`levels.ts`, `ai.ts`): `AI_REVISION = 1`; Normal (`gba: true`) plays `gbaNextAction` when the rules'
  base game is AW1 or AW2 and the state's `aiRevision` (absent: the latest) is at least 1; revision 0 is Dual Strike's
  General, kept reachable without duplicated code. Easy, Hard and up are unchanged (stage 5); the searching levels
  still play Dual Strike in their playouts.
- **State**: `Unit.aiMode` (copied by `applyPlacement`), `Player.gbaAiProfile` (copied by `createGame`),
  `GameState.aiRevision` (set by `startGame` from `GameSetup.aiRevision`, written for ranked games only).
- **Ranked games**: `runs.ai_revision` (migration `20261103000000_run_ai_revision.sql`, existing runs 0), sent by the
  client to `start_run` (`p_ai_revision`, default 0 for older clients) and returned in the ticket (`RunTicket.aiRevision`);
  `rankedSetup` and `verifyRun` take it, `submit-run` and `verify-pending` read it; a saved ranked game from before
  (no revision in its setup) resumes at its ticket's revision, 0 when absent (`settings.ts` `loadGame`).
- **Stage 4 stand-ins** (clearly marked in `turn.ts`): transports and landers move by Dual Strike's routines on a
  copy of the state where only they can act (`dsUnitAction`), purchases are Dual Strike's (`dsPurchase`; bought units
  then roll their GBA mode); AW2 silo pickers (their `rand % 3` is drawn), ride requests, the T-Copter search, the
  lander pick-up fallback (end step instead), mode 2 for ships, the sub's dive, the copters' boarding of Cruisers.
- **Deviations** (besides design § 4): power checks other than the first are evaluated whenever the replay reaches
  them (only Drake's, Hawke's and Olaf's hooks accept them, and AW2 Eagle's Super at the last check); E of mode 3 counts
  cities, bases, airports and ports per enemy army [inferred: which four kinds `+0x0C..+0x0F` count]; the ship goal of
  mode 1 takes the enemy HQ nearest by plain distance; terrain targets draw no luck (the engine's terrain hits have
  none); the mission-flag branch of the end step is left out; slot order is the state's unit order.
- **Measured**: 136 games (every sixth playable AW1 / AW2 map, 2 seeds, Normal against Normal, 10 days): no engine
  refusal, 7.7 ms per action on average (stage 4 stand-ins included).

## 10. Stage 4 as built (session 55)

Still AI revision 1 (nothing was in production): revision 0 replays Dual Strike's General unchanged, revision 1 now
plays the pieces below. New modules: `build.ts` (purchase attempts and the steps soldier, transports, Sub,
composition, build), `build-counter.ts` (counter purchase and threat, AW1 and AW2 variants), `factory.ts` (factory
list and choice), `ride.ts` (requests and boarding), `transport.ts` (APC / T-Copter phases 10-12), `silo.ts` (AW2
pickers); `service.ts` gained the APC's supply run (phase 16) and the copters' boarding of Cruisers; `foot.ts` the
silo fire, the silo goals and the ride request; `profile.ts` the per-game mode-0 types (AW2 includes the Md Tank).
What was read for it is in `build.md` § 2.1, § 4, `transport.md` § 1.1, § 2, `foot.md` § 2, § 6, `power.md`.

- **Purchases**: one attempt per free factory on the current state per call; the bought unit's mode is its life-stream
  roll (the same it keeps); the purchase stream is keyed by `stats.unitsBuilt`. Types the rules lack or ban are
  struck out (the records may weigh them). Firepower of the counter purchase: the engine's for a unit of the type on
  the map's first tile (AW1's two CO bytes as one factor) [approximation].
- **Rides**: a request lives for the turn it is made (the original keeps it in the unit across turns); the replay finds
  it again for the soldiers that already acted, from where they stand. The empty transport's counter quirk (it marks
  the army's first slot) is kept for the transports evaluated in the current call only.
- **Drops**: the engine refuses a drop where the cargo could not stand, also on the transport's tile: such sides are
  skipped (the original only asks the transport's costs).
- **Powers**: checked CO by CO against `power.md`; Eagle's restart needs nothing more (tests).
- **Not ported in session 55** (done in session 56, § 11): the landers (`sub_0805E160` with `sub_0805E2AC` and the cargo zone routines
  of `sub_0805B3F4`; the Dual Strike routines still move them, on a copy where only they act), the fallback's lander
  wait (`sub_0805F4F8`, `sub_0805A6DC`, `sub_0805A744`, `sub_0805A854`; the end step stands in), a soldier with no
  goal looking for a T-Copter (`foot.md` § 3 step 6), mode 2 for ships (`sub_0805A008`), the Sub's dive
  (`sub_0805D648`: a wait becomes a dive with an enemy within 9 tiles). Black Hole factory units already roll their
  mode (life stream) and the engine spawns them; the Black Cannons fire by the engine's rules.
- **Measured** (Normal against Normal, every sixth playable AW1 / AW2 map, 2 seeds, 15 days, 136 games, revision 1
  before / after this session): engine refusals 0 / 0; boardings 0 / 978, drops 0 / 841; transports built 324 / 743;
  units built 8142 / 6793 (the money reserve and the composition cap of the original); captures 4275 / 4507;
  attacks 8131 / 7263; silo shots 0 / 61; supplies 329 / 519; armies that never act 10 / 10 of 334; games won
  within 15 days 17 / 18; 2.36 / 1.86 ms per action.

## 11. Stage 4 finished (session 56)

Still AI revision 1. The last Dual Strike stand-in (`dsUnitAction`, the Landers moved by Dual Strike's routines on a
copy of the state) is gone from `gba/turn.ts` and from `ds/turn.ts`: revision 1 AW1 / AW2 Normal runs GBA code only;
revision 0 (Dual Strike's General) is untouched. Read for it (C and assembly, AW1 matched by call sequence):
`transport.md` § 2-3, `modes.md` §§ 5-6, `foot.md` § 3, `turn.md` § 3 (the Sub), `aw1.md`.

- **Landers** (`gba/lander.ts`, phases 14 and 15, AW1 13 and 14): an empty one meets the units waiting for one
  (request 3) at the shore, else heads for the army's nearest free port; a loaded one lands its cargo where the
  cargo's mode routine puts the zone (`gba/zones.ts`: property groups per movement class built from the army's HQ,
  five routines with their unit and property counters, the second cargo's own test).
- **The fallback** (`gba/fallback.ts`): on a map with a port, a unit a Lander carries asks for one, boards one at
  hand, else walks to the shore a Lander with a free slot reaches soonest and waits beside it; the stranded APC of
  phase 12 does the same.
- **Soldiers with no goal** (`gba/foot.ts`): on a map with an airport, a T-Copter ride (request 2), boarding one at
  hand or walking to the last empty one; then the fallback.
- **Ships in mode 2** escort the army's Landers (`sub_0805A008`). **The Sub**: a wait becomes a dive with a unit of
  another team within 9 tiles (AW2, some types ignored outside fog; AW1 6, every unit), and a dived Sub's wait a
  surface (the original's Subs come up whenever they only wait).
- **Deviations**: the Lander request lives for the turn like the other requests; the replay rebuilds it for the
  units that already acted with no goal (soldiers from step 6, other ferried units from their mode's goal on maps with
  a port) but not the met-counters of Landers that already acted; the groups are ordered from the army's HQ (the
  original: the map's cursor start); the list end the original misreads (0xFF) ends the lists; modes 2 and 9 with no
  suitable group take the end step where the original loops; an empty Lander waits beside a unit only when the
  engine's reach holds the tile. Fixed on the way: the replay of a ship in mode 2 claimed a soldier (now a Lander).
- **Measured** (Normal against Normal, every sixth playable AW1 / AW2 map, 2 seeds, 15 days, 136 games, same machine,
  before / after): engine refusals 0 / 0; Lander boardings 7 / 591, Lander drops 7 / 313; all boardings 978 / 1717,
  drops 841 / 1250; Sub dives 0 / 55, surfaces 0 / 34; captures 4507 / 4908; attacks 7263 / 8140; games won within
  15 days 18 / 19; armies that never act 10 / 10 of 334; 2.85 / 2.82 ms per action. Island and naval maps alone (13
  maps, 2 seeds): Lander boardings 0 / 71, drops 0 / 44. Rank bench (Hard robot against Normal, 3 seeds, session 55 /
  now): Max Strikes! B J17 / B J20 (3 wins both), Captain Drake! (aw1:149) A J17 / A J18 (1 win, 2 losses both), Sea
  of Hope lost on day 18 three times both (the mission's time limit). Golden replay: only six Normal lines on AW1 /
  AW2 rules change, two runs identical.

## 12. Stage 5 as built (session 57): the levels

Still AI revision 1 (nothing was in production): revision 0 keeps its table (`levels.ts` `REVISION_0`) and replays
exactly (the golden replay run at revision 0 is identical before and after, and `test/ai.test.ts` hashes both
revisions). One mechanism for both engines: a level is Dual Strike's behaviour, a set of options
(`level-options.ts` `LevelOptions`, read by `ds/` and `gba/` alike, each field noting the engine step it changes) and
a search; `ai.ts` turns a level into a player (`gba/` on AW1 / AW2 rules when the level says so, `ds/` otherwise) and
hands the search its own player and the revision's Normal as the opponents of its playouts (`search.ts` `Policy`).

| level | AW1 / AW2 | Dual Strike |
| --- | --- | --- |
| Easy | GBA AI with Easy's options | General with Easy's options |
| Normal | GBA AI | General |
| Hard | GBA AI with Hard's options + search (Dual Strike's Assault move as a candidate, `others: 1`) | Assault + search (unchanged) |
| Extreme | Dual Strike's Assault + search (`defense`, `others: 2`), the GBA Normal as opponent model | unchanged |
| Impossible | Dual Strike's Assault + search (all behaviours, `others: 4`), same model | unchanged |

- **Easy** (`EASY`): no power checks; plain purchases (GBA: soldier and composition steps only; DS: steps 6 and 9)
  capped at 4000 (Infantry, Mech, Recon); fearless (no danger maps: DS as a Strike army, GBA an empty threat
  bitmap, so no careful scan, escape or safe stand tile); any trade (DS: refusal flags, SAFE and the loss test off;
  GBA: no risk cut-off, only the HP dealt count); a stray target 30 % of the time (`strayPick`, drawn from the
  unit's stream after the scores); idle units come at the player: GBA mode 0 within 2 turns (`wake`), soldiers with
  nothing to capture from anywhere (`soldierWake`). Not Defense any more.
- **Hard** (`HARD`): GBA careful roll at least 50 % (`careful`), indirect units and soldiers always fire
  (`steadyFire`), mode 0 units and goal-less soldiers wake within 2 turns; the search adds Dual Strike's Assault
  move to the candidates. Measured and dropped: trades valued in funds (price × HP), repairs at 50 HP (no gain).
- **Extreme / Impossible**: revision 0's entries (Dual Strike's player and its search on every map); only their
  playouts' opponents become the map's Normal. On Dual Strike maps the upper three levels are identical to
  revision 0 (the `assault` alternative of Hard is the level's own move and is deduplicated).
- **Measured** (arena, Andy for both, both sides; GBA set = AW1 and AW2 versus maps 18, 21-23, 25-26, 37-38 /
  19, 22-24, 26-27, 39-40, DS set = awds 19, 22-24, 26-27, 39-40; 30 days, then decided on worth):
  Normal–Easy GBA 57/64 (89 %), DS 31/32 (97 %); Hard–Normal GBA 53/64 (83 %, 2 seeds; the GBA options alone
  without search 36/64, the search without Dual Strike's move 39/64); Extreme–Hard GBA 22/32 (69 %, 8 maps,
  2 seeds, 20 days); Impossible–Extreme GBA 20/32 (62 %); Dual Strike's upper levels are those of session 44
  (Hard–Normal ROM 8/12, Extreme–Hard 4/6, Impossible–Extreme 3/6). The arena's ablations of Easy: each
  handicap alone moves the result by 2-5 games of 64; only the purchase cap made Normal win clearly (9000:
  42/64, 6000: 45, 5000: 51, 4000: 57). Time per action: Easy 0.5 ms, Normal 1 ms, Hard ≈ 55 ms (GBA maps).
- **Rank bench** (3 seeds, cap 3 × par, 15 min per game; robot = Hard as asked, and Extreme, Dual Strike's
  searching player, the strength of the earlier robot): see `docs/PLAN.md`, session 57. On AW1 / AW2 maps the Hard
  robot plays the GBA AI and is a poor stand-in for a player (it waits for the enemy and does not guard its HQ):
  against Normal it never breaks Olaf's line in It's War! (3 caps).
- **Golden replay**: the 21 Easy lines change, and Hard / Extreme / Impossible on AW1 / AW2 rules (missions and
  `demo:river`); Normal and the upper levels on Dual Strike rules are identical; two runs identical, new reference.
- **Troop Orders** (`test/ds/troop-orders.test.ts`): the session 44 line still wins by day 5 without a loss against
  revision 0's Normal; against revision 1's Easy the enemy soldiers come at the player, and the Hard level playing
  the player's army wins by day 5 without a loss for the 10 seeds; against revision 1's Normal (soldiers waiting)
  neither does (expected).

## 13. The AW1 computer's memory (29/12/2026)

The cartridge's computer is a state machine: each phase queues its units once, counters last the turn,
requests stay in the units. The AW1 port is no longer stateless. Each decision's `Action.memo`
(`GbaAiMemo`, engine `gbaai.ts`) carries what it added (position in the phases, queue left, claims, escort
counts, transport requests, reserved places, purchases left, what the turn's start worked out); the engine
sums it in `Player.gbaAiMemory` and writes requests (`Unit.aiRide`), places and service states on the
units (`ai/src/gba/memo.ts`). A turn saved without it is replayed from the table's start. AW1 units take the
first free unit slot (`Unit.slot`, engine `slots.ts`, `FindFreeUnitSlot` `0x080240C0`), and a dead unit's
pending request stays in `Player.gbaDeadRides`. AW2 and Dual Strike are unchanged. The gaps this closed are
listed in `aw1.md` § 4.
