# Design proposal: Normal = each game's own AI; levels defined from it

Status: proposal of session 52 (research only). Nothing here is implemented. Decisions that are
the owner's are marked **(owner)**.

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
flag and radius are AI-specific: `flood.ts`), the team-vision filter (`fogSafe`, the original also
skips units the army cannot see, `turn.md` § 6), `search.ts`.

## 3. Data

- **Profiles**: `packages/ai/scripts/gba-profiles.ts` extracts from the ROMs the records (AW2 122,
  AW1 ≈ 182, only the bytes the AI reads: header and 25 rows of 12) and selector tables into
  `packages/ai/data/gba-profiles.json` (≈ 60 KB), like `ds-profiles.json`: AI rule numbers, needed
  without a ROM for versus and custom maps. **(owner)** CLAUDE.md names only `packages/engine/data`
  as committable rule numbers; `ds-profiles.json` already set the precedent (session 43, "à faire
  préciser au propriétaire").
- **Maps** (`packages/rom`, `ROM_READER_VERSION` 17 → 18, new extraction reference):
  - `MapUnitPlacement.aiMode` (0-7, byte 9 of GBA unit lines, raw), copied to `Unit.aiMode` by
    `spawnPlacement`. AW2 stops mapping modes 1/7 to `aiOrder` 2 (the field stays in the format,
    only DS maps fill it). AW1 lines give 0, which is meaningful (static unit): written explicitly
    for GBA maps so a missing field (custom map) means "roll like a bought unit".
  - `MapDef.aiProfileSet` keeps its name, read per game: DS set (`unk_41`), AW2 mission number
    (`+0x27`), AW1 selector row (`+0x23`); new `MapDef.aiProfileBase` (AW1 `+0x22` when not 0xFF).
    Copied into `GameState` as today. Both optional; `parseMapFile` bounds them per base game.
  - Editor: the "Ordre" menu shows GBA modes for GBA-based maps (labels in the 6 languages).

## 4. Determinism and memory

- Same generator as DS (`random.ts`), seeded by the game seed, day and player like `ds/random.ts`:
  turn stream (power chance), one stream per unit and phase (its `+0x0A` roll, drawn each time it is
  queued, then the AW2 `rand % 3` of each capture call, then the forecast luck of each scored
  candidate in scan order), purchase stream (Mech roll), life stream per unit id (mode of a bought
  or factory unit: `sub_08061178` on the unit's first appearance). Order and conditions of every
  draw: `random.md`.
- Eagle's Super (AW2) and Lightning Strike (AW1) restart the phases at 1 (`power.md`): the replay
  must treat the activation as a phase-counter reset.
- Stateless like `ds/turn.ts`: each call replays the turn's phases, skipping units that acted;
  within-turn counters (`gUnknown_03004730`, capture claims) are rebuilt by replaying the decisions
  of units that acted (the `reclaim` technique of `ds/`).
- **Deviations to accept (owner informed)**: the service states persist in the unit across turns
  (`service.md` § 1: repair entered under `row[3]`, left over 91 HP; supply entered under `row[2]` %
  fuel or without ammo, left over max fuel − 5): approximated as "repair while HP < `row[3]`, or
  while on an own repair property with HP ≤ 91" and "supply while the entry test holds, or while
  next to an own APC / on an own supply property with fuel ≤ max − 5". Fog: no deviation (the
  original also ignores enemies it cannot see; only the sector grid and the counter purchase read
  every enemy unit, and the port does the same).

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

- **Arena** (`scripts/arena.test.ts`, both sides, campaign maps of the game, 6 seeds): Normal beats
  Easy ≥ 80 %; Hard beats Normal ≥ 65 %; Extreme beats Hard ≥ 60 %; Impossible beats Extreme ≥ 55 %.
- **Rank bench** (`OPPONENT=easy|normal|hard`), two robots: "good player" (Hard) and "average
  player" (DS General without search, closer to a human than the search robot):
  - against Easy: the average robot wins ≥ 90 % of the missions it wins against Normal and at least
    half of the others; median victory day ≤ 0.8 × its day against Normal; units lost ≤ 0.8 ×;
  - against Hard: the good robot's median day ≥ 1.2 × its day against Normal, wins ≤ Normal's.
- **Time**: Normal ≤ 10 ms per action on average on campaign maps (the GBA AI is simpler than DS);
  searching levels under 2 s per action as today (`scripts/speed.test.ts`).

S-rank pars: decision C1 applies the original conditions in Normal and Easy. The pars proposed for
AW1 and AW2 in `apps/web/src/game/rank-adjust.ts` were measured against the **Dual Strike** AI:
they become obsolete and must be measured again once Normal is the GBA AI; the original pars were
tuned against the GBA AI, so far more AW1/AW2 S ranks should be provable.

## 6. Effects outside `packages/ai`

- **Golden replay**: every AW1/AW2 game of `scripts/golden/reference/replay.txt` changes (aw1:0,
  7, 20, 60, 100, 150; aw2:2, 9, 22, 45, 120, 180), at every level; DS lines change only for Easy
  (and the searching levels if their rollouts use Easy/Normal) → new reference, noted in PLAN.
- **Extraction reference**: AW1 and AW2 missions change at reader version 18.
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
| 2 | data: `gba-profiles.ts` + JSON, reader fields (`aiMode`, `aiProfileSet` per game, `aiProfileBase`), engine copies, editor menu; ROM tests; extraction reference | 1 session |
| 3 | core GBA AI (context, profile, phases, turn, power, threat, attack, move, modes, goals, service) and `levels.ts` dispatch for Normal; unit tests per routine on small maps; determinism test; golden replay reference | 2 sessions |
| 4 | foot, transports, purchases, factory modes; arena sanity on AW1/AW2 maps | 1 session |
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
  `80, 236`, so one bought Md Tank in five takes mode 6. The stage 2 reader keeps 5 AW1 modes
  (`rows.*.modes`, "AW2 7, AW1 5"): the port needs all 7 bytes for AW1 too (reader change at the
  port's version bump).
- **Powers** (`power.md`): most COs use powers only at the first check of the turn; AW1 has no
  chance roll and no Super.
- **Purchases** (`build.md`): the transport sub-steps overwrite each other (Lander > APC >
  T-Copter); the counter purchase triggers only when the AI has almost nothing that hurts an enemy
  type, and keeps a money reserve (`+0x23`).
- **Facility mix**: bit 0 = airport, bit 1 = port (bases do not count), as stage 2 already uses.
- **Search radius**: always 120 in AW2 (`+0x0E` path is dead code).
