# Endless Wars

A free, open-source fan game that brings **Advance Wars**, **Advance Wars 2: Black Hole Rising** and
**Advance Wars: Dual Strike** together in one browser game, with a map editor, community maps and
leaderboards.

**Play it: https://endless-wars.netlify.app** (phone, tablet or computer; installs as an app).

> Endless Wars is unofficial and is not affiliated with Nintendo or Intelligent Systems. It contains
> **no graphics, music, text or maps of the original games**. You need your own copies: the game reads
> them on your device and never uploads them. See [Legal](#legal).

## What it is

- **The rules of the three games, reimplemented** from the cartridges: integer-exact damage formula,
  luck, movement, fog, weather, CO powers, tag battles, each game with its own numbers. Rules can be
  mixed and customised map by map.
- **The original computer opponent**, rewritten from the decompiled AI of the GBA and DS games, with five
  levels (the harder ones add a search on top). The original computers' bugs are kept by default; on
  Advance Wars 1 and 2 rules they can be fixed, group by group, and those games have their own leaderboards.
- **Every mission of the three games** (campaigns, War Room, versus and design maps: 655 in total), read
  in the browser from your ROMs with their dialogues, objectives and ranks (S/A/B/C scored with the
  games' own formulas).
- **Graphics and music from your ROMs**: tiles, units, CO portraits, battle and power animations, and the
  soundtrack rendered by reimplementations of the GBA (MusicPlayer2000) and DS (SSEQ) sound drivers.
- **Two boards**: a classic 2D board, and an “HD-2D” diorama that stands the same pixel art up in 3D.
- **A map editor** (terrain, units, rules, objectives, dialogues) and **community maps**: publish, search,
  rate, and compete on per-map leaderboards.
- **A daily challenge**: every day a new generated map against the computer, with one leaderboard per
  difficulty level; earlier challenges stay playable.
- **Online battles with friends**: 2 to 5 armies on a community map, your own or one from your ROMs, one
  turn each whenever you like, invited with a code. A phone notification says when it is your turn, and the
  opponents' turn is replayed when you open the battle. Turns can have a time limit of 1, 3 or 7 days. On
  community and own maps without computer armies, the server referees every order, so fog hides what it
  should and luck cannot be rerolled; battles on ROM maps or with computer armies are friendly ones, played
  and checked on the players' devices.
- **Leaderboards the server verifies**: a ranked game is replayed move by move on the server with the
  same engine and AI, so a score cannot be made up.
- Touch, mouse, keyboard and gamepad. Works offline once loaded. English, French, German, Spanish,
  Italian and Portuguese.

## Difficulty levels

The computer can be played at five levels. No level gets extra funds or sees more through fog than another: they differ in how they play.

| Level | What it does |
| --- | --- |
| Easy | The Medium computer, handicapped: it uses no CO powers, buys only cheap units (Infantry, Mech, Recon) and attacks carelessly. |
| Medium | The original game's own computer: the Advance Wars or Advance Wars 2 one on their maps, Dual Strike's on its maps. The original ranks are meant for this level. |
| Hard | Looks ahead before choosing its moves. With Advance Wars 1 and 2 rules it also loses some of the original computer's weaknesses. |
| Extreme | Dual Strike's aggressive computer on every map, with a wider look-ahead. |
| Impossible | The same, with the widest look-ahead. |

Versus maps have leaderboards at Easy and Medium only; the other ranked missions have them at all five levels.

## Bring your own ROM

Endless Wars will not start a game without at least one of these files, dumped from a cartridge you own:

| Game | File | Supported version |
| --- | --- | --- |
| Advance Wars | `.gba` | USA, Europe |
| Advance Wars 2: Black Hole Rising | `.gba` | USA, Europe |
| Advance Wars: Dual Strike | `.nds` | USA, Europe |

The file is read inside your browser and kept on your device. Nothing from it is sent anywhere. The
reader finds its tables by their contents and follows pointers, so ROM hacks that move data usually
load too. European versions are read too (Advance Wars: English, French, German and Spanish; Advance Wars 2 and Dual Strike: those four plus Italian). Japanese versions are not read yet (a good first contribution).

**This repository does not contain ROMs and never will. Do not ask for them or link to them in issues.**

## Status

Public beta; the current version and the changes of each one are in the game's Credits. The rules, the AI, the missions and the online service are complete and
covered by tests; the interface was recently redone for phones and still has rough edges. It has been
tested on Chromium with touch emulation, and little on real iPhones. Bug reports are very welcome: in
the game, **Options > Save > Report a problem** builds a report (device, settings, the game being
played and its moves) that you can send or attach to an issue.

Current state and plans: [`docs/PLAN.md`](docs/PLAN.md). Bugs found before the public release:
[`docs/BUGS.md`](docs/BUGS.md).

## Repository layout

| Path | What it holds |
| --- | --- |
| `packages/engine` | The rules: pure, deterministic TypeScript with no DOM, clock or `Math.random`. |
| `packages/ai` | The computer opponent (`gba/` and `ds/` follow the original games' AI). Deterministic. |
| `packages/rom` | Readers for the GBA and DS ROMs: maps, scripts, art, sound, save files. |
| `packages/online` | The online service interface and the checks the client and the server share (replays). |
| `packages/mapgen` | The daily challenge: maps generated from a seed, checked, then tried by the computer. |
| `supabase/` | Database schema, row-level security, and the edge functions that verify ranked games. |
| `apps/web` | The game client (PWA): rendering (PixiJS, three.js), audio, editor, interface, six languages. |
| `tools/extract` | Python scripts that extracted the rule numbers in `packages/engine/data` from the ROMs. |
| `docs/research` | Notes on the original games: formulas, data structures, the AI, function by function. |
| `scripts/` | Golden determinism checks, end-to-end browser scenarios, deployment helpers. |

The design documents (`docs/PLAN.md`, `docs/ENGINEERING.md`, `docs/research/`) were written in French,
the language of the project's owner, and translated to English on 13/12/2026 (dates in them are
day/month/year). [`CONTRIBUTING.md`](CONTRIBUTING.md) summarises what a contributor needs.

## Development

Requires Node.js 22.12 or later (the 22 line).

```sh
npm install
npm run dev          # the client on http://localhost:5173
npm run typecheck    # the whole monorepo
npm test             # all packages
```

The client runs without a server: with no Supabase project configured, the online screens keep
everything on the device with the same checks. Tests that need the ROMs look for
`roms/AdvanceWars1.gba`, `roms/AdvanceWars2.gba` and `roms/AdvanceWars3.nds` (a folder ignored by git)
and skip themselves when the files are not there.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the rules of the code base and the checks to run before a
pull request.

## How it was made

Endless Wars was designed and directed by its owner and written almost entirely with an AI coding
assistant (Claude Code), session after session, under written engineering rules, tests and golden
checks ([`docs/ENGINEERING.md`](docs/ENGINEERING.md), [`docs/PLAN.md`](docs/PLAN.md) keeps the full
journal). Human contributions and reviews are welcome and wanted.

## Credits

- The decompilation projects that made faithful rules and AI possible:
  [sturmds/advance-wars-dual-strike-decomp](https://github.com/sturmds/advance-wars-dual-strike-decomp)
  (CC0; the excerpts in `docs/research/awds/` come from it) and
  [npiriou/aw2bhr](https://github.com/npiriou/aw2bhr) (Advance Wars 2).
- Fonts: Chakra Petch and Tiny5 (SIL Open Font License 1.1, texts in `apps/web/src/fonts/`).
- Libraries: PixiJS and three.js (MIT).
- The original games: Intelligent Systems and Nintendo.

## Legal

Endless Wars is a non-commercial fan project. Advance Wars is a trademark of Nintendo. The original
games were made by Intelligent Systems and published by Nintendo; their graphics, music, text and maps
belong to them and are **not** in this repository. The only data taken from the games is the numbers
of their rules (damage charts, unit statistics, AI parameters) in `packages/engine/data` and
`packages/ai/data`, which the server needs to verify ranked games.

The code of Endless Wars is free software under the [GNU General Public License v3.0](LICENSE).
The decompilation excerpts in `docs/research/awds/` are CC0, from the project named above.
