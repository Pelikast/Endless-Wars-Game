# Contributing to Endless Wars

Thank you for wanting to help. Bug reports, ideas, translation fixes, code and reviews are all welcome.

Two things first:

- **No ROMs and nothing taken from them.** Never attach, commit or link to a ROM, and never commit
  graphics, music, text or maps of the original games (not in code, tests, issues or screenshots of
  extracted files). The only game data in the repository is rule numbers (`packages/engine/data`,
  `packages/ai/data`). A pull request that breaks this rule is closed.
- **Be kind.** Disagree about the code, not about the person.

## Reporting a bug

The fastest way to a fix is a report we can replay:

1. In the game: **Options > Save > Report a problem**, then **Save a file** (or **Send**, and quote the
   number it gives you). The report holds your device, your settings, the latest errors and the game in
   progress with its moves. It never holds ROM data.
2. Open an issue with the file (or the number), what you did, what you expected and what happened.
   A screenshot helps for interface bugs. Say which device and browser.

For a security problem, see [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

## Proposing a change

For anything larger than a fix, open an issue first and describe what you want to do: it avoids work
that cannot be merged. Two kinds of change are decided by the project's owner and need that discussion:

- **Rules and AI.** The goal is fidelity to the original games. A change to how the engine or the AI
  plays must cite its source (a decompiled function, a ROM address, a reproducible test on the real
  game), not a balance opinion. It also invalidates the ranked leaderboards (see “Determinism” below).
- **Data formats and the database** (saved games, map files, ROM kits, SQL schema): fields are added,
  never removed; the database only changes through a new migration.

Good first contributions: open bug reports in the issues, reading Japanese ROMs,
testing on real phones (iPhone and Safari especially), translation fixes, accessibility.

## Setting up

Node.js 22.12 or later (the 22 line); the test tooling (vitest 5, vite 7) does not run on older 22 releases.

```sh
npm install
npm run dev
```

Tests that need the ROMs skip themselves without them. If you own the games, put your dumps in `roms/`
(ignored by git) as `AdvanceWars1.gba`, `AdvanceWars2.gba` and `AdvanceWars3.nds` to run everything.

`npm run dev` needs no server: the online screens then work on the device only. To try your own
server, create your own Supabase project, apply `supabase/migrations` in order, build and deploy the
functions of `supabase/functions` (`npm run build:functions`, then the Supabase CLI) and set
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `apps/web/.env.local`. Please do not run
experiments against the production project.

## The code base in one page

The full rules are in [`docs/ENGINEERING.md`](docs/ENGINEERING.md). The essentials:

**Architecture.** `engine` ← `ai` ← `online` ← `apps/web`, and `rom` ← `apps/web`. Dependencies only go
that way.

- `packages/engine`: the rules. Pure and deterministic: no DOM, no network, no clock, no `Math.random`.
- `packages/ai`: same state, same action, at every level.
- `packages/rom`: pure functions of a `Uint8Array`; tables are found by their contents, not by fixed
  addresses only, so modified ROMs keep loading.
- `packages/online`: everything the server accepts goes through its checks; the client runs the same
  checks before sending.
- `packages/mapgen`: the maps of the daily challenge, generated from a seed. Pure and deterministic.
- `apps/web/src`: `render/theme.ts` and `render/rom-theme.ts` are the only places that draw tiles and
  units; `game/` and `editor/` are logic with no DOM, tested in Node; `ui/` builds HTML with pure
  functions, one screen per module; `main.ts` only wires things together.

**Style.**

- Strict TypeScript. No `any`, no `@ts-ignore`, no `as unknown as`; `!` only right under its guard.
- Precise English names. Comments in English that say **why** (the ROM rule, the decompiled function),
  never what the line already says.
- No duplication: look for an existing helper first (`grep -rn`). No dead code, no unused `export`.
- A file over about 600 lines or a function over about 80 lines gets split.
- Every visible text goes through `t()` and exists in the six languages (`apps/web/src/i18n`);
  HTML is escaped with `esc()`; events use `data-cmd`.
- No new dependency without a written reason.
- No `accept` attribute on file inputs (it breaks ROM import on iOS).

**Determinism.** Ranked games are replayed on the server with the same engine and AI. Any change to
what the engine or the AI does with a given state breaks every stored replay, so it needs the owner's
decision, a new golden reference and a redeployment of the server functions. Refactors must leave the
golden replay identical.

## Before you open a pull request

```sh
npm run typecheck
npm run check:code                                  # file and function sizes, type escapes, unused exports
npm test -w packages/<the package you touched>     # and -w apps/web if the client changed
```

And, depending on what you touched:

| Touched | Also run |
| --- | --- |
| `packages/engine`, `packages/ai`, `packages/online` | `npm run -s golden:replay > /tmp/replay.txt` and compare with `scripts/golden/reference/replay.txt`. With the three ROMs the files must be identical (about 15 minutes). Without them, the `demo:` lines must be identical (a few seconds); say in the pull request that the ROM part was not run. |
| `packages/rom` | The tests with the ROMs, and `npm run -s golden:extract` identical to `scripts/golden/reference/extract.txt`. |
| `supabase/` | `npm run test:sql` (needs PostgreSQL 16 or later on your machine) and `npm run build:functions`. |
| `apps/web` | `npm run build -w apps/web`, and try your change in a browser at phone size with touch. The browser scenarios are in `scripts/e2e/` ([`docs/ENGINEERING.md`](docs/ENGINEERING.md) § 4). |

A fixed bug comes with a test that failed before the fix. An optimisation comes with a measurement
before and after.

Pull requests target the `main` branch. Keep them focused (one subject), with a clear English commit
message that says what changed and why. The continuous integration runs the type check, the code
rules, the tests without ROMs and the `demo:` golden lines; the maintainer runs the ROM-dependent
checks before merging.

AI-assisted contributions are fine (most of this project was written that way) as long as you have
read, understood and tested what you submit, and it follows the rules above.

## Licence of contributions

Endless Wars is under the [GNU General Public License v3.0](LICENSE). By submitting a contribution you
agree to license it under the same terms, and you confirm that you wrote it or have the right to
submit it, and that it contains nothing copied from the original games.

## How changes reach the game

The site is built from the `production` branch, which the maintainer updates from `main` after
checking a change with the ROMs. Server functions and database migrations are deployed by the
maintainer only.
