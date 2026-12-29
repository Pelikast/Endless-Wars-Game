# Rank bench: is the S rank attainable against Normal?

> A dated journal. File names below are those of the time: `apps/web/src/game/mission-score.ts` is now
> `packages/engine/src/score.ts`, and `apps/web/src/game/rank-adjust.ts` has been removed.

> **Owner's decision of 04/11/2026, which replaces the one of 29/10 below**: in Normal, each game plays its
> original AI, so **ranks keep exactly the conditions of the original game** (par, formulas), as in the game. No
> par is adapted: the "proposed pars" of this document are **abandoned** and `rank-adjust.ts` is removed. A robot
> that does not get the S shows the robot's limit, not the par's. The bench now only serves to check fidelity: an
> S **shown to be impossible** (not merely missed by the robot) would point to a fidelity gap to fix (rules, AI,
> score), never a par to change.

Owner's decision of 29/10 (workstream "faithful AI and ranks", points C1 and D1 of `docs/PLAN.md`): the S rank
must be **attainable on all missions in Normal mode**; the original conditions (target days D, formulas) are
only adapted where the bench shows the S out of reach. Each mission ends with one of these statuses:

- **S proven**: the robot gets it; the seed and the robot replay the game (deterministic);
- **S at proposed par N** (written "S proven (adapted par N)" before the orchestrator's decision of the night of
  29 to 30/10): the robot only gets it with the par relaxed to its best measured day; this par is a **proposal**
  in `apps/web/src/game/rank-adjust.ts` (`confirmed` absent), **not applied** until the owner has confirmed it
  (the sheet would then show "… in N day(s) or fewer (game: M)"); at the game's par, the mission stays **to be
  proven by hand**;
- **by hand**: the robot fails and no par would give the S (defeat, day limit, power or technique too low), but
  nothing in the Normal AI or in the engine prevents it: it takes a strategy the robot does not have (carrying
  the capturers, protecting a unit, taking the enemy bases); **robot** in the Hard Campaign: the same thing,
  the robot is the limit (it loses missions that a player wins, like Jake's Trial).

**AW1 exception** (step 4d): AW1 training never gives S (0x0803978C: A at best); its maps therefore end up as
"**A proven**", "A at proposed par N" or "by hand".

**Statuses in brief** (best game rank proven at the game's par / at the proposed par, not applied / by hand or robot; AW1 and
AW2 remeasured in session 57 against the GBA AI, Extreme robot then Impossible, DS unchanged): DS normal 19 / 0 / 9; DS hard
7 / 1 / 20; AW2 normal 17 / 3 / 14; AW2 hard 6 / 2 / 26; AW1 campaign 1 / 12 / 21; AW1 Advance Campaign 1 / 4 / 29; AW1
training (A) 9 / 3 / 2; DS War Room 2 / 2 / 33 (+ 7 not measured); AW2 War Room 4 / 4 / 22; AW1 War Room 1 / 3 / 16.

## Method

- **Tool**: `apps/web/scripts/ranks.test.ts` (outside `npm test`). Example: `RANKS=1 GAME=awds GROUP=campaign
  SEEDS=3 PLAYER=hard DAYS=3 OUT=table.md npx vitest run scripts/ranks.test.ts` (in `apps/web`). Variables:
  `GAME` (awds, aw2, aw1), `GROUP` (campaign, hard, training, warRoom), `MISSIONS` (list of ids instead of the
  group), `SEEDS`, `PLAYER` (the robot's level), `DAYS` (cap in multiples of the game's par), `ALLIES=1` (the
  robot also commands the allied armies whose CO the player chooses; no effect in DS since step 4b, where the
  player commands them all), `LOGS` (folder where each won game is kept: setup and actions, to replay it),
  `VERBOSE=1` (one line per day: units, properties, funds of each army, the computer's actions), `OUT` (the
  table, line by line).
- **Game**: as in the client (`draftFor` + `computerArmies`): the player has the mission's CO (or the default CO
  when they choose it, `coChoice`) and **all the armies the game gives them** (`RomMission.humans`: in the DS
  campaign, all but the last slot, `SetupMapRules`; in the AW2 campaign, all but Black Hole, `sub_080346FC`; in
  AW1, those that the setup script gives to controller 1: the allies of The Final Battle!, and Olaf's **enemy**
  army in Troop Orders, Terrain Intel and Base Capture); the enemy is the computer in **Normal**; the player's
  seats are played by the **robot** (an AI level), except an enemy army given to the player, whose turns the robot
  merely passed (step 4d; since version 0.1.1, 15/12/2026, the computer plays that army like any other enemy, and the
  three training rows measured before no longer describe the game). Cap: `DAYS` × par days and 20,000 actions.
- **Score**: `missionScore` of `apps/web/src/game/mission-score.ts`, exact rules of each game (DS: speed
  + power + technique, technique bonus 20 in the campaign, whole team counted, power of the player whose turn
  it is at the end, `Player_GetCurrentOrFirstInGame`; AW2: the same sum, but only the units of the rated army,
  the first one still in play, `sub_0807A908`; S ≥ 280; AW1: `5 × speed + 2 × power + 3 × technique`, S ≥ 950,
  **no S in training** (A at best, 0x0803978C), Advance Campaign: power and technique are 100), with the
  client's par (`rankRule`: the game's, a proposed par being applied only once confirmed).
- **Robot**: Hard over the whole campaign (2 seeds, cap 3 × par), then Impossible (2 or 3 seeds) on the
  missions without S. Since step 4b, the search of the Hard levels and above **aims at the mission
  objectives** (`packages/ai/src/evaluate.ts`, `objective-moves.ts`); Normal does not change.
- **Second fronts** (maps 252 to 256): no rank of their own since step 4b (DS rates a two-front battle once, on
  its main map); they remain playable, outside the bench. Likewise since step 4d for the five second fronts of
  the DS War Room (183 to 187, "… DS").

## Session 57: remeasurement against the GBA AI (AW1, AW2)

> **Not to be redone** as long as the AI does not change (`AI_REVISION = 1`, owner's request of 03/11/2026):
> raw tables in `docs/research/ranks-bench/2026-11-03-ai-revision-1/`; level arena at the same revision in
> `docs/research/gba-ai/design.md` § 12.

Sessions 54 to 57 replaced the computer's Normal AI on the AW1 and AW2 maps with a port of the original GBA AI (AI
revision 1). The AW1 and AW2 measurements of this document (sections further down) date from the Dual Strike AI and
are **outdated**: this section replaces them. **Dual Strike has not changed** (neither Normal nor the Hard robot):
its figures remain valid, without remeasurement.

**Conditions** (measured on 03/11/2026, session 57): **Extreme** robot (on AW1/AW2 the Hard level now plays the GBA
AI, which waits and does not guard its HQ; Extreme has the strength of the old robot), 2 seeds, cap 3 × par, 15
minutes per game (`SEEDS=2 DAYS=3 MINUTES=15 PLAYER=extreme`, Normal opponent by default). Then **Impossible, 3
seeds** (same cap and time limit) on all the missions without the best rank at the game's par, except in the War
Rooms (see below). A "proposed par N" is the robot's best winning day, when the victory gives the best rank with
that par (computed with `missionScore`, never laxer than the measurement); it is **proposed** in
`apps/web/src/game/rank-adjust.ts` (`confirmed` absent), not applied. No game ended with an engine error or an AI
exception (the "time" ones are the 15-minute limit). The cells " lost / cap / time Dn" are games without a victory
(defeat, day cap, time limit).

**Results** (best game rank proven at the game's par / at the proposed par / by hand or robot; in brackets the
figures of the DS AI, before):

| Group | At the game's par | At the proposed par | By hand / robot |
| --- | --- | --- | --- |
| AW2 normal campaign | 17 (8) | 3 (3) | 14 (23) |
| AW2 Hard Campaign | 6 (0) | 2 (1) | 26 (33) |
| AW2 War Room (30) | 4 (0) | 4 (1) | 22 (29) |
| AW1 campaign | 1 (1) | 12 (7) | 21 (26) |
| AW1 Advance Campaign | 1 (0) | 4 (1) | 29 (33) |
| AW1 training (A) | 9 (7) | 3 (2) | 2 (5) |
| AW1 War Room (20) | 1 (0) | 3 (0) | 16 (20) |

### AW2, normal campaign (34 missions)

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:138 | Cleanup | 8 | S 300 (D5, 100/100/100) ; S 300 (D5, 100/100/100) |  | **S proven** | Extreme seed 1: S 300 (D5, 100/100/100). |
| aw2:139 | Border Skirmish | 8 | A 263 (D17, 63/100/100) ; S 288 (D11, 88/100/100) |  | **S proven** | Extreme seed 2: S 288 (D11, 88/100/100). |
| aw2:140 | Orange Dawn | 6 | S 300 (D5, 100/100/100) ; S 300 (D5, 100/100/100) |  | **S proven** | Extreme seed 1: S 300 (D5, 100/100/100). |
| aw2:141 | Flak Attack | 8 | cap D25 ; A 275 (D4, 100/100/75) | cap D25 ; A 275 (D4, 100/100/75) ; S 284 (D6, 100/100/84) | **S proven** | Impossible seed 3: S 284 (D6, 100/100/84). |
| aw2:142 | Lash Out | 7 | lost D7 ; lost D7 | S 300 (D7, 100/100/100) ; lost D7 ; S 300 (D6, 100/100/100) | **S proven** | Impossible seed 3: S 300 (D6, 100/100/100). |
| aw2:143 | Andy's Time | 12 | S 300 (D10, 100/100/100) ; S 300 (D8, 100/100/100) |  | **S proven** | Extreme seed 2: S 300 (D8, 100/100/100). |
| aw2:144 | Test of Time | 7 | lost D7 ; lost D7 | lost D7 ; lost D7 ; lost D7 | by hand | Never won by the robot. |
| aw2:145 | Liberation | 17 | B 222 (D19, 97/62/63) ; A 274 (D14, 100/100/74) | A 274 (D15, 100/100/74) ; B 230 (D23, 89/88/53) ; S 289 (D19, 97/100/92) | **S proven** | Impossible seed 3: S 289 (D19, 97/100/92). |
| aw2:146 | Toy Box | 20 | S 294 (D19, 100/100/94) ; S 300 (D19, 100/100/100) |  | **S proven** | Extreme seed 1: S 294 (D19, 100/100/94). |
| aw2:147 | Tanks!!! | 8 | cap D25 ; cap D25 | cap D25 ; S 292 (D10, 92/100/100) ; cap D25 | **S proven** | Impossible seed 2: S 292 (D10, 92/100/100). |
| aw2:148 | Reclamation | 17 | S 300 (D17, 100/100/100) ; S 300 (D16, 100/100/100) |  | **S proven** | Extreme seed 2: S 300 (D16, 100/100/100). |
| aw2:149 | T Minus 15 | 15 | S 300 (D14, 100/100/100) ; lost D15 |  | **S proven** | Extreme seed 1: S 300 (D14, 100/100/100). |
| aw2:150 | Two-Week Test | 15 | B 230 (D15, 100/57/73) ; A 268 (D15, 100/100/68) | A 253 (D15, 100/81/72) ; A 251 (D15, 100/88/63) ; A 262 (D15, 100/100/62) | by hand | Best: A 268 (D15, 100/100/68) (technique or power too low even at the par day). |
| aw2:151 | Nature Walk | 15 | lost D16 ; lost D23 | lost D16 ; lost D25 ; lost D25 | by hand | Never won by the robot. |
| aw2:152 | Neotanks!? | 14 | lost D15 ; lost D15 | lost D15 ; lost D15 ; lost D15 | by hand | Never won by the robot. |
| aw2:153 | Factory Blues | 15 | A 265 (D21, 87/78/100) ; A 264 (D18, 94/88/82) | S 282 (D22, 85/100/97) ; A 274 (D18, 94/85/95) ; B 202 (D42, 40/96/66) | **S proven** | Impossible seed 1: S 282 (D22, 85/100/97). |
| aw2:154 | Silo Scramble | 19 | S 299 (D20, 99/100/100) ; S 295 (D22, 95/100/100) |  | **S proven** | Extreme seed 1: S 299 (D20, 99/100/100). |
| aw2:155 | Show Stopper | 23 | A 275 (D34, 85/100/90) ; A 252 (D38, 79/90/83) | A 276 (D30, 90/100/86) ; B 203 (D34, 85/58/60) ; B 241 (D38, 79/85/77) | **S at proposed par 30** | Impossible seed 1: A 276 (D30, 90/100/86); S 286 at par 30. |
| aw2:156 | Sensei's Return | 18 | S 286 (D26, 86/100/100) ; B 219 (D38, 63/75/81) |  | **S proven** | Extreme seed 1: S 286 (D26, 86/100/100). |
| aw2:157 | Duty & Honor | 14 | lost D10 ; lost D9 | lost D9 ; lost D9 ; lost D9 | by hand | Never won by the robot. |
| aw2:158 | A Mirror Darkly | 12 | lost D6 ; lost D5 | lost D5 ; lost D5 ; lost D5 | by hand | Never won by the robot. |
| aw2:159 | Foul Play | 12 | lost D10 ; B 235 (D23, 70/89/76) | lost D11 ; A 270 (D18, 84/100/86) ; lost D18 | **S at proposed par 18** | Impossible seed 2: A 270 (D18, 84/100/86); S 286 at par 18. |
| aw2:160 | Sea of Hope | 18 | lost D18 ; lost D18 | lost D18 ; lost D18 ; lost D18 | by hand | Never won by the robot. |
| aw2:161 | The Hunt's End | 21 | time D33 ; time D50 | time D30 ; time D34 ; time D37 | by hand | Never won by the robot. |
| aw2:162 | Sea Fortress | 8 | S 300 (D8, 100/100/100) ; cap D25 |  | **S proven** | Extreme seed 1: S 300 (D8, 100/100/100). |
| aw2:163 | Drake's Dilemma | 22 | time D25 ; time D28 | time D23 ; time D30 ; time D21 | by hand | Never won by the robot. |
| aw2:164 | Sinking Feeling | 15 | lost D17 ; lost D17 | lost D17 ; lost D17 ; lost D17 | by hand | Never won by the robot. |
| aw2:165 | To the Rescue | 11 | B 225 (D19, 76/66/83) ; A 259 (D18, 79/100/80) | A 266 (D15, 88/78/100) ; B 242 (D21, 70/89/83) ; A 253 (D24, 61/100/92) | **S at proposed par 18** | Extreme seed 2: A 259 (D18, 79/100/80); S 280 at par 18. |
| aw2:166 | Navy Vs. Air | 28 | cap D85 ; S 293 (D29, 99/94/100) |  | **S proven** | Extreme seed 2: S 293 (D29, 99/94/100). |
| aw2:167 | Rain of Fire | 22 | S 297 (D23, 99/100/98) ; S 300 (D20, 100/100/100) |  | **S proven** | Extreme seed 2: S 300 (D20, 100/100/100). |
| aw2:168 | Danger x 9 | 9 | lost D9 ; lost D9 | lost D9 ; lost D9 ; lost D9 | by hand | Never won by the robot. |
| aw2:169 | Great Sea Battle | 25 | time D23 ; time D25 | time D19 ; time D21 ; time D19 | by hand | Never won by the robot. |
| aw2:170 | Hot Pursuit | 21 | time D31 ; time D32 | time D27 ; time D23 ; time D20 | by hand | Never won by the robot. |
| aw2:171 | Final Front | 25 | time D14 ; time D15 | time D14 ; time D14 ; time D13 | by hand | Never won by the robot. |

**Summary**: S proven 17 at the game's par (Cleanup, Border Skirmish, Orange Dawn, Flak Attack, Lash Out, Andy's
Time, Liberation, Toy Box, Tanks!!!, Reclamation, T Minus 15, Factory Blues, Silo Scramble, Sensei's Return, Sea
Fortress, Navy Vs. Air, Rain of Fire); S at proposed par: Show Stopper 23 → 30, Foul Play 12 → 18, To the Rescue 11
→ 18; by hand: 14 (13 never won: Test of Time, Nature Walk, Neotanks!?, Duty & Honor, A Mirror Darkly, Sea of Hope,
The Hunt's End, Drake's Dilemma, Sinking Feeling, Danger x 9, Great Sea Battle, Hot Pursuit, Final Front; Two-Week
Test won without S, A 268, technique falls short).

### AW2, Hard Campaign (34 missions)

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:146:hard | Toy Box | 27 | A 255 (D36, 89/84/82) ; S 282 (D29, 98/96/88) |  | **S proven** | Extreme seed 2: S 282 (D29, 98/96/88). |
| aw2:147:hard | Tanks!!! | 7 | A 278 (D10, 86/100/92) ; B 245 (D14, 67/100/78) | cap D22 ; B 219 (D21, 34/100/85) ; A 273 (D11, 81/100/92) | **S at proposed par 10** | Extreme seed 1: A 278 (D10, 86/100/92); S 292 at par 10. |
| aw2:148:hard | Reclamation | 20 | S 283 (D28, 87/100/96) ; A 269 (D30, 84/100/85) |  | **S proven** | Extreme seed 1: S 283 (D28, 87/100/96). |
| aw2:149:hard | T Minus 15 | 12 | lost D15 ; lost D15 | lost D15 ; lost D15 ; lost D15 | robot | Never won by the robot. |
| aw2:150:hard | Two-Week Test | 15 | C 193 (D15, 100/46/47) ; B 210 (D15, 100/71/39) | lost D13 ; lost D14 ; B 210 (D15, 100/76/34) | robot | Best: B 210 (D15, 100/71/39) (technique or power too low even at the par day). |
| aw2:151:hard | Nature Walk | 14 | lost D11 ; lost D14 | lost D12 ; lost D14 ; lost D15 | robot | Never won by the robot. |
| aw2:152:hard | Neotanks!? | 14 | lost D10 ; lost D15 | lost D15 ; lost D15 ; lost D15 | robot | Never won by the robot. |
| aw2:153:hard | Factory Blues | 21 | lost D23 ; lost D32 | lost D34 ; lost D32 ; lost D38 | robot | Never won by the robot. |
| aw2:154:hard | Silo Scramble | 18 | S 280 (D29, 80/100/100) ; S 291 (D23, 91/100/100) |  | **S proven** | Extreme seed 2: S 291 (D23, 91/100/100). |
| aw2:155:hard | Show Stopper | 38 | A 251 (D48, 92/92/67) ; A 260 (D50, 90/100/70) | A 256 (D34, 100/75/81) ; B 232 (D47, 93/61/78) ; A 253 (D45, 94/86/73) | robot | Best: A 260 (D50, 90/100/70) (technique or power too low even at the par day). |
| aw2:156:hard | Sensei's Return | 27 | C 100 (D73, 44/34/22) ; B 245 (D34, 92/100/53) | C 176 (D50, 72/63/41) ; B 232 (D34, 92/84/56) ; B 238 (D36, 89/98/51) | robot | Best: B 245 (D34, 92/100/53) (technique or power too low even at the par day). |
| aw2:157:hard | Duty & Honor | 17 | lost D12 ; lost D10 | lost D10 ; lost D10 ; lost D11 | robot | Never won by the robot. |
| aw2:158:hard | A Mirror Darkly | 9 | lost D3 ; lost D4 | lost D3 ; lost D5 ; lost D4 | robot | Never won by the robot. |
| aw2:159:hard | Foul Play | 13 | lost D6 ; lost D11 | lost D10 ; lost D8 ; lost D11 | robot | Never won by the robot. |
| aw2:160:hard | Sea of Hope | 18 | lost D18 ; lost D18 | lost D18 ; lost D18 ; lost D18 | robot | Never won by the robot. |
| aw2:161:hard | The Hunt's End | 25 | time D36 ; time D36 | time D27 ; time D23 ; time D29 | robot | Never won by the robot. |
| aw2:162:hard | Sea Fortress | 10 | cap D31 ; cap D31 | cap D31 ; cap D31 ; cap D31 | robot | Never won by the robot. |
| aw2:163:hard | Drake's Dilemma | 16 | time D22 ; time D22 | time D19 ; time D21 ; time D19 | robot | Never won by the robot. |
| aw2:164:hard | Sinking Feeling | 15 | lost D17 ; lost D17 | lost D17 ; lost D17 ; lost D17 | robot | Never won by the robot. |
| aw2:165:hard | To the Rescue | 11 | A 251 (D24, 61/100/90) ; time D32 | B 235 (D24, 61/100/74) ; time D20 ; time D29 | **S at proposed par 24** | Extreme seed 1: A 251 (D24, 61/100/90); S 290 at par 24. |
| aw2:166:hard | Navy Vs. Air | 28 | lost D78 ; lost D62 | cap D85 ; B 215 (D45, 80/52/83) ; lost D81 | robot | Best: B 215 (D45, 80/52/83) (technique or power too low even at the par day). |
| aw2:167:hard | Rain of Fire | 21 | B 218 (D35, 78/65/75) ; B 206 (D39, 72/58/76) | B 226 (D34, 80/67/79) ; C 197 (D49, 56/70/71) ; B 227 (D38, 74/70/83) | robot | Best: B 227 (D38, 74/70/83) (technique or power too low even at the par day). |
| aw2:168:hard | Danger x 9 | 9 | lost D9 ; lost D9 | lost D9 ; lost D9 ; lost D9 | robot | Never won by the robot. |
| aw2:169:hard | Great Sea Battle | 21 | time D17 ; time D17 | time D16 ; time D16 ; time D17 | robot | Never won by the robot. |
| aw2:170:hard | Hot Pursuit | 20 | time D30 ; time D24 | time D29 ; time D28 ; time D29 | robot | Never won by the robot. |
| aw2:171:hard | Final Front | 30 | time D11 ; time D11 | time D10 ; time D10 ; time D10 | robot | Never won by the robot. |
| aw2:172:hard | Border Skirmish | 9 | lost D10 ; lost D9 | lost D18 ; A 270 (D5, 100/100/70) ; lost D13 | robot | Best: A 270 (D5, 100/100/70) (technique or power too low even at the par day). |
| aw2:173:hard | Orange Dawn | 34 | C 173 (D89, 47/38/88) ; C 173 (D83, 52/42/79) | time D95 ; B 248 (D49, 86/62/100) ; time D92 | robot | Best: B 248 (D49, 86/62/100) (technique or power too low even at the par day). |
| aw2:174:hard | Andy's Time | 17 | S 286 (D20, 95/100/91) ; S 297 (D19, 97/100/100) |  | **S proven** | Extreme seed 2: S 297 (D19, 97/100/100). |
| aw2:175:hard | Mountain Ops | 23 | A 251 (D32, 87/66/98) ; S 296 (D26, 96/100/100) |  | **S proven** | Extreme seed 2: S 296 (D26, 96/100/100). |
| aw2:176:hard | Sea for All | 12 | S 280 (D7, 100/100/80) ; A 269 (D17, 87/100/82) |  | **S proven** | Extreme seed 1: S 280 (D7, 100/100/80). |
| aw2:177:hard | POW Rescue | 22 | cap D67 ; lost D31 | cap D67 ; lost D13 ; cap D67 | robot | Never won by the robot. |
| aw2:178:hard | Test of Time | 7 | lost D7 ; lost D7 | lost D7 ; lost D7 ; lost D7 | robot | Never won by the robot. |
| aw2:179:hard | Liberation | 15 | lost D16 ; lost D15 | lost D17 ; lost D23 ; B 226 (D16, 98/81/47) | robot | Best: B 226 (D16, 98/81/47) (technique or power too low even at the par day). |

**Summary**: S proven 6 at the game's par (Toy Box, Reclamation, Silo Scramble, Andy's Time, Mountain Ops, Sea for
All); S at proposed par: Tanks!!! 7 → 10, To the Rescue 11 → 24; robot: 26 (18 never won, 8 won without S).

### AW2, War Room (30 maps)

Impossible only ran (3 seeds) on the 16 maps that Extreme had won without S; the other 14 are never won by
Extreme (2 seeds) and did not get a second pass.

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:108 | Spann Island | 10 | A 276 (D15, 84/100/92) ; A 265 (D16, 80/100/85) | A 278 (D15, 84/100/94) ; A 264 (D16, 80/100/84) ; B 241 (D20, 67/100/74) | **S at proposed par 15** | Extreme seed 1: A 276 (D15, 84/100/92); S 292 at par 15. |
| aw2:109 | Moji Island | 14 | A 272 (D19, 89/100/83) ; A 268 (D19, 89/100/79) | A 259 (D21, 84/100/75) ; A 255 (D23, 79/100/76) ; A 274 (D22, 81/100/93) | **S at proposed par 19** | Extreme seed 1: A 272 (D19, 89/100/83); S 283 at par 19. |
| aw2:110 | Duo Falls | 16 | A 276 (D21, 90/100/86) ; A 262 (D25, 82/92/88) | A 271 (D22, 88/100/83) ; A 251 (D24, 84/81/86) ; A 276 (D21, 90/100/86) | **S at proposed par 21** | Extreme seed 1: A 276 (D21, 90/100/86); S 286 at par 21. |
| aw2:111 | Sole Harbor | 18 | B 216 (D37, 65/77/74) ; B 242 (D29, 80/83/79) | B 245 (D33, 73/100/72) ; B 216 (D37, 65/73/78) ; C 181 (D43, 54/60/67) | by hand | Best: B 245 (D33, 73/100/72) (technique or power too low even at the par day). |
| aw2:112 | Pivot Isle | 15 | A 272 (D20, 89/100/83) ; B 214 (D35, 56/75/83) | A 261 (D27, 74/100/87) ; cap D46 ; cap D46 | **S at proposed par 20** | Extreme seed 1: A 272 (D20, 89/100/83); S 283 at par 20. |
| aw2:113 | Land's End | 15 | B 224 (D30, 67/82/75) ; lost D25 | lost D18 ; B 244 (D29, 69/95/80) ; B 228 (D30, 67/82/79) | by hand | Best: B 244 (D29, 69/95/80) (technique or power too low even at the par day). |
| aw2:114 | Kita Straight | 25 | B 202 (D44, 75/58/69) ; B 218 (D41, 79/64/75) | B 239 (D36, 86/69/84) ; A 252 (D36, 86/83/83) ; time D43 | by hand | Best: A 252 (D36, 86/83/83) (technique or power too low even at the par day). |
| aw2:115 | Point Stormy | 15 | C 179 (D39, 47/60/72) ; B 242 (D32, 63/93/86) | B 210 (D34, 58/68/84) ; B 213 (D36, 54/80/79) ; B 215 (D34, 58/75/82) | by hand | Best: B 242 (D32, 63/93/86) (technique or power too low even at the par day). |
| aw2:116 | Ridge Island | 12 | B 217 (D26, 62/96/59) ; C 192 (D30, 50/93/49) | C 182 (D29, 53/80/49) ; B 225 (D26, 62/100/63) ; B 223 (D26, 62/100/61) | by hand | Best: B 225 (D26, 62/100/63) (technique or power too low even at the par day). |
| aw2:117 | Mial's Hope | 25 | time D22 ; time D22 |  | by hand | Never won by the robot. |
| aw2:118 | Bounty River | 27 | time D60 ; time D72 |  | by hand | Never won by the robot. |
| aw2:119 | Toil Ferry | 20 | cap D61 ; C 169 (D49, 52/54/63) | cap D61 ; C 149 (D52, 47/47/55) ; cap D61 | by hand | Best: C 169 (D49, 52/54/63) (technique or power too low even at the par day). |
| aw2:120 | Twin Isle | 20 | C 189 (D37, 72/70/47) ; lost D35 | B 200 (D35, 75/72/53) ; lost D28 ; lost D22 | by hand | Best: B 200 (D35, 75/72/53) (technique or power too low even at the par day). |
| aw2:121 | Dire Range | 32 | time D30 ; time D26 |  | by hand | Never won by the robot. |
| aw2:122 | Egg Islands | 40 | time D46 ; time D44 |  | by hand | Never won by the robot. |
| aw2:123 | Terra Maw | 32 | lost D24 ; lost D20 |  | by hand | Never won by the robot. |
| aw2:124 | Stamp Islands | 15 | C 163 (D42, 40/58/65) ; cap D46 | C 174 (D41, 43/61/70) ; time D42 ; cap D46 | by hand | Best: C 174 (D41, 43/61/70) (technique or power too low even at the par day). |
| aw2:125 | Rivers Four | 20 | lost D35 ; lost D33 |  | by hand | Never won by the robot. |
| aw2:126 | Ring Islands | 26 | time D33 ; time D30 |  | by hand | Never won by the robot. |
| aw2:127 | Last Mission | 30 | lost D32 ; lost D32 |  | by hand | Never won by the robot. |
| aw2:128 | Pay Dirt | 22 | B 226 (D41, 72/77/77) ; B 233 (D36, 79/79/75) | A 264 (D26, 94/90/80) ; S 280 (D21, 100/100/80) ; S 296 (D25, 96/100/100) | **S proven** | Impossible seed 2: S 280 (D21, 100/100/80). |
| aw2:129 | Long Road | 24 | A 277 (D32, 89/100/88) ; A 251 (D34, 87/93/71) | S 284 (D27, 96/100/88) ; B 243 (D20, 100/57/86) ; cap D73 | **S proven** | Impossible seed 1: S 284 (D27, 96/100/88). |
| aw2:130 | Nest Egg | 30 | S 280 (D27, 100/100/80) ; lost D47 |  | **S proven** | Extreme seed 1: S 280 (D27, 100/100/80). |
| aw2:131 | The Trident | 25 | cap D76 ; cap D76 |  | by hand | Never won by the robot. |
| aw2:132 | Banker Hills | 21 | S 292 (D19, 100/100/92) ; A 279 (D23, 97/100/82) |  | **S proven** | Extreme seed 1: S 292 (D19, 100/100/92). |
| aw2:133 | Missile Plains | 15 | C 192 (D35, 56/73/63) ; lost D18 | cap D46 ; lost D18 ; cap D46 | by hand | Best: C 192 (D35, 56/73/63) (technique or power too low even at the par day). |
| aw2:134 | Lost Basin | 40 | B 233 (D43, 98/69/66) ; time D62 | B 212 (D42, 99/47/66) ; C 188 (D53, 90/41/57) ; time D43 | by hand | Best: B 233 (D43, 98/69/66) (technique or power too low even at the par day). |
| aw2:135 | Risky Vale | 23 | lost D8 ; lost D16 |  | by hand | Never won by the robot. |
| aw2:136 | The Ring | 35 | time D46 ; time D41 |  | by hand | Never won by the robot. |
| aw2:137 | Strong Land | 30 | cap D91 ; cap D91 |  | by hand | Never won by the robot. |

**Summary**: S proven 4 at the game's par (Pay Dirt, Long Road, Nest Egg, Banker Hills); S at proposed par: Spann
Island 10 → 15, Moji Island 14 → 19, Duo Falls 16 → 21, Pivot Isle 15 → 20; by hand: 22.

### AW1, campaign (34 missions)

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129 | It's War! | 8 | cap D25 ; B 661 (D19, 55/100/62) | B 725 (D17, 63/100/70) ; B 705 (D18, 59/100/70) ; lost D10 | by hand | Best: B 725 (D17, 63/100/70) (technique or power too low even at the par day). |
| aw1:130 | Gunfighter! | 10 | A 923 (D14, 87/100/96) ; B 805 (D19, 70/100/85) | A 923 (D14, 87/100/96) ; B 825 (D18, 74/100/85) ; B 840 (D17, 77/100/85) | **S at proposed par 14** | Extreme seed 1: A 923 (D14, 87/100/96); S 988 at par 14. |
| aw1:131 | Air Ace! | 6 | C 649 (D18, 34/100/93) ; cap D19 | cap D19 ; cap D19 ; cap D19 | **S at proposed par 18** | Extreme seed 1: C 649 (D18, 34/100/93); S 979 at par 18. |
| aw1:132 | Max Strikes! | 7 | B 712 (D19, 43/100/99) ; B 700 (D19, 43/100/95) | B 715 (D19, 43/100/100) ; cap D22 ; B 695 (D20, 39/100/100) | **S at proposed par 19** | Extreme seed 1: B 712 (D19, 43/100/99); S 997 at par 19. |
| aw1:133 | Max's Folly? | 6 | lost D4 ; cap D19 | cap D19 ; cap D19 ; lost D4 | by hand | Never won by the robot. |
| aw1:134 | Olaf's Navy | 7 | cap D22 ; cap D22 | lost D19 ; cap D22 ; lost D12 | by hand | Never won by the robot. |
| aw1:135 | Olaf's Sea Strike! | 9 | cap D28 ; cap D28 | cap D28 ; cap D28 ; cap D28 | by hand | Never won by the robot. |
| aw1:136 | Max Strikes! | 5 | A 935 (D7, 87/100/100) ; A 870 (D9, 74/100/100) | A 935 (D7, 87/100/100) ; A 870 (D9, 74/100/100) ; B 800 (D11, 60/100/100) | **S at proposed par 7** | Extreme seed 1: A 935 (D7, 87/100/100); S 999 at par 7. |
| aw1:137 | Sniper! | 7 | cap D22 ; cap D22 | cap D22 ; cap D22 ; cap D22 | by hand | Never won by the robot. |
| aw1:138 | Blizzard Battle! | 6 | lost D10 ; lost D12 | lost D8 ; lost D10 ; lost D13 | by hand | Never won by the robot. |
| aw1:139 | History Lesson! | 9 | cap D28 ; cap D28 | cap D28 ; cap D28 ; cap D28 | by hand | Never won by the robot. |
| aw1:140 | Sami's Debut! | 9 | A 915 (D13, 86/100/95) ; B 785 (D16, 75/100/70) | B 806 (D16, 75/100/77) ; cap D28 ; B 694 (D23, 49/100/83) | **S at proposed par 13** | Extreme seed 1: A 915 (D13, 86/100/95); S 985 at par 13. |
| aw1:141 | Kanbei Arrives! | 5 | C 556 (D15, 34/100/62) ; A 855 (D9, 74/100/95) | B 796 (D10, 67/100/87) ; C 645 (D13, 47/100/70) ; B 761 (D11, 60/100/87) | **S at proposed par 9** | Extreme seed 2: A 855 (D9, 74/100/95); S 985 at par 9. |
| aw1:142 | Mighty Kanbei! | 7 | B 711 (D17, 53/100/82) ; B 762 (D15, 62/100/84) | B 735 (D15, 62/100/75) ; B 750 (D15, 62/100/80) ; B 760 (D14, 67/100/75) | **S at proposed par 15** | Extreme seed 2: B 762 (D15, 62/100/84); S 952 at par 15. |
| aw1:143 | Kanbei's Error? | 10 | lost D7 ; lost D7 | lost D7 ; lost D7 ; lost D7 | by hand | Never won by the robot. |
| aw1:144 | Divide & Conquer! | 12 | A 850 (D22, 73/100/95) ; cap D37 | A 921 (D15, 92/100/87) ; cap D37 ; B 751 (D22, 73/100/62) | **S at proposed par 15** | Impossible seed 1: A 921 (D15, 92/100/87); S 961 at par 15. |
| aw1:145 | Sami Marches On! | 10 | B 744 (D17, 77/76/69) ; A 875 (D14, 87/76/96) | B 745 (D17, 77/69/74) ; A 875 (D14, 87/76/96) ; A 937 (D12, 94/88/97) | **S at proposed par 12** | Impossible seed 3: A 937 (D12, 94/88/97); S 967 at par 12. |
| aw1:146 | Sonja's Goal! | 14 | cap D43 ; cap D43 | cap D43 ; cap D43 ; cap D43 | by hand | Never won by the robot. |
| aw1:147 | Captain Drake! | 11 | B 798 (D18, 79/74/85) ; A 872 (D18, 79/96/95) | A 924 (D15, 88/95/98) ; A 862 (D19, 76/100/94) ; A 940 (D15, 88/100/100) | **S at proposed par 15** | Impossible seed 1: A 924 (D15, 88/95/98); S 984 at par 15. |
| aw1:148 | Captain Drake! | 7 | cap D22 ; cap D22 | cap D22 ; cap D22 ; cap D22 | by hand | Never won by the robot. |
| aw1:149 | Captain Drake! | 12 | A 877 (D15, 92/90/79) ; lost D15 | A 905 (D16, 89/95/90) ; C 452 (D33, 42/52/46) ; B 652 (D26, 62/51/80) | **S at proposed par 16** | Impossible seed 1: A 905 (D16, 89/95/90); S 960 at par 16. |
| aw1:150 | Naval Clash! | 10 | cap D31 ; cap D31 | cap D31 ; cap D31 ; cap D31 | by hand | Never won by the robot. |
| aw1:151 | Naval Clash! | 12 | cap D37 ; cap D37 | cap D37 ; lost D17 ; cap D37 | by hand | Never won by the robot. |
| aw1:152 | Naval Clash! | 10 | cap D31 ; cap D31 | cap D31 ; cap D31 ; cap D31 | by hand | Never won by the robot. |
| aw1:153 | Wings of Victory! | 7 | cap D22 ; C 614 (D18, 48/100/58) | cap D22 ; cap D22 ; C 562 (D21, 34/100/64) | by hand | Best: C 614 (D18, 48/100/58) (technique or power too low even at the par day). |
| aw1:154 | Wings of Victory! | 7 | S 999 (D7, 100/100/100) ; A 876 (D10, 86/100/82) |  | **S proven** | Extreme seed 1: S 999 (D7, 100/100/100). |
| aw1:155 | Wings of Victory! | 8 | cap D25 ; cap D25 | cap D25 ; cap D25 ; cap D25 | by hand | Never won by the robot. |
| aw1:156 | Battle Mystery! | 9 | cap D28 ; cap D28 | cap D28 ; cap D28 ; cap D28 | by hand | Never won by the robot. |
| aw1:157 | Battle Mystery! | 9 | cap D28 ; cap D28 | cap D28 ; cap D28 ; cap D28 | by hand | Never won by the robot. |
| aw1:158 | Battle Mystery! | 8 | cap D25 ; cap D25 | cap D25 ; cap D25 ; cap D25 | by hand | Never won by the robot. |
| aw1:159 | Andy Times Two! | 5 | cap D16 ; cap D16 | cap D16 ; C 531 (D15, 34/95/57) ; B 760 (D12, 54/95/100) | **S at proposed par 12** | Impossible seed 3: B 760 (D12, 54/95/100); S 990 at par 12. |
| aw1:160 | Enigma | 16 | C 632 (D37, 57/61/75) ; B 673 (D38, 55/64/90) | C 602 (D41, 48/58/82) ; C 618 (D40, 50/64/80) ; C 518 (D47, 36/64/70) | by hand | Best: B 673 (D38, 55/64/90) (technique or power too low even at the par day). |
| aw1:161 | The Final Battle! | 14 | time D42 ; C 515 (D34, 53/32/62) | time D17 ; time D28 ; time D20 | by hand | Best: C 515 (D34, 53/32/62) (technique or power too low even at the par day). |
| aw1:162 | Rivals! | 20 | lost D22 ; lost D32 | lost D33 ; lost D31 ; lost D43 | by hand | Never won by the robot. |

**Summary**: S proven 1 at the game's par (Wings of Victory! (2nd), S 999 on day 7); S at proposed par 12: Gunfighter! 10 →
14, Air Ace! 6 → 18, Max Strikes! (1st) 7 → 19, Max Strikes! (2nd) 5 → 7, Sami's Debut! 9 → 13, Kanbei Arrives! 5 → 9,
Mighty Kanbei! 7 → 15, Divide & Conquer! 12 → 15, Sami Marches On! 10 → 12, Captain Drake! (1st) 11 → 15, Captain Drake!
(3rd) 12 → 16, Andy Times Two! 5 → 12; by hand: 21 (17 never won, 4 won without S: It's War! B 725, Wings of Victory! (1st)
C 614, Enigma B 673, The Final Battle! C 515).

### AW1, Advance Campaign (34 missions)

Power and technique are 100 (0x08024944, 0x08024A1C): the S requires a victory on the par day, give or take one day.

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129:hard | It's War! | 5 | lost D13 ; lost D10 | lost D11 ; lost D10 ; lost D10 | robot | Never won by the robot. |
| aw1:130:hard | Gunfighter! | 10 | B 735 (D26, 47/100/100) ; B 670 (D30, 34/100/100) | A 850 (D19, 70/100/100) ; B 720 (D27, 44/100/100) ; B 785 (D23, 57/100/100) | **S at proposed par 19** | Impossible seed 1: A 850 (D19, 70/100/100); S 999 at par 19. |
| aw1:131:hard | Air Ace! | 5 | cap D16 ; cap D16 | cap D16 ; cap D16 ; cap D16 | robot | Never won by the robot. |
| aw1:132:hard | Max Strikes! | 5 | cap D16 ; cap D16 | cap D16 ; cap D16 ; cap D16 | robot | Never won by the robot. |
| aw1:133:hard | Max's Folly? | 6 | lost D4 ; lost D4 | lost D4 ; lost D4 ; lost D4 | robot | Never won by the robot. |
| aw1:134:hard | Olaf's Navy | 5 | cap D16 ; cap D16 | cap D16 ; cap D16 ; cap D16 | robot | Never won by the robot. |
| aw1:135:hard | Olaf's Sea Strike! | 9 | cap D28 ; cap D28 | cap D28 ; cap D28 ; cap D28 | robot | Never won by the robot. |
| aw1:136:hard | Max Strikes! | 4 | cap D13 ; cap D13 | cap D13 ; cap D13 ; cap D13 | robot | Never won by the robot. |
| aw1:137:hard | Sniper! | 4 | cap D13 ; cap D13 | cap D13 ; lost D8 ; cap D13 | robot | Never won by the robot. |
| aw1:138:hard | Blizzard Battle! | 8 | lost D17 ; B 795 (D18, 59/100/100) | B 835 (D16, 67/100/100) ; A 875 (D14, 75/100/100) ; A 855 (D15, 71/100/100) | **S at proposed par 14** | Impossible seed 2: A 875 (D14, 75/100/100); S 999 at par 14. |
| aw1:139:hard | History Lesson! | 4 | cap D13 ; cap D13 | cap D13 ; cap D13 ; cap D13 | robot | Never won by the robot. |
| aw1:140:hard | Sami's Debut! | 14 | lost D11 ; cap D43 | lost D11 ; cap D43 ; cap D43 | robot | Never won by the robot. |
| aw1:141:hard | Kanbei Arrives! | 4 | cap D13 ; cap D13 | cap D13 ; cap D13 ; cap D13 | robot | Never won by the robot. |
| aw1:142:hard | Mighty Kanbei! | 6 | B 670 (D18, 34/100/100) ; cap D19 | cap D19 ; cap D19 ; cap D19 | **S at proposed par 18** | Extreme seed 1: B 670 (D18, 34/100/100); S 999 at par 18. |
| aw1:143:hard | Kanbei's Error? | 9 | lost D6 ; lost D6 | lost D6 ; lost D6 ; lost D6 | robot | Never won by the robot. |
| aw1:144:hard | Divide & Conquer! | 7 | lost D12 ; cap D22 | cap D22 ; cap D22 ; cap D22 | robot | Never won by the robot. |
| aw1:145:hard | Sami Marches On! | 6 | lost D4 ; lost D4 | lost D4 ; lost D4 ; lost D4 | robot | Never won by the robot. |
| aw1:146:hard | Sonja's Goal! | 7 | cap D22 ; cap D22 | cap D22 ; cap D22 ; cap D22 | robot | Never won by the robot. |
| aw1:147:hard | Captain Drake! | 11 | A 880 (D19, 76/100/100) ; S 970 (D13, 94/100/100) |  | **S proven** | Extreme seed 2: S 970 (D13, 94/100/100). |
| aw1:148:hard | Captain Drake! | 4 | cap D13 ; cap D13 | cap D13 ; cap D13 ; cap D13 | robot | Never won by the robot. |
| aw1:149:hard | Captain Drake! | 9 | lost D7 ; lost D8 | lost D7 ; lost D8 ; lost D10 | robot | Never won by the robot. |
| aw1:150:hard | Naval Clash! | 10 | cap D31 ; cap D31 | cap D31 ; cap D31 ; cap D31 | robot | Never won by the robot. |
| aw1:151:hard | Naval Clash! | 6 | cap D19 ; cap D19 | cap D19 ; cap D19 ; cap D19 | robot | Never won by the robot. |
| aw1:152:hard | Naval Clash! | 10 | cap D31 ; cap D31 | cap D31 ; cap D31 ; cap D31 | robot | Never won by the robot. |
| aw1:153:hard | Wings of Victory! | 7 | cap D22 ; cap D22 | cap D22 ; cap D22 ; lost D10 | robot | Never won by the robot. |
| aw1:154:hard | Wings of Victory! | 6 | cap D19 ; cap D19 | cap D19 ; cap D19 ; cap D19 | robot | Never won by the robot. |
| aw1:155:hard | Wings of Victory! | 5 | lost D10 ; cap D16 | lost D10 ; cap D16 ; cap D16 | robot | Never won by the robot. |
| aw1:156:hard | Battle Mystery! | 4 | cap D13 ; cap D13 | cap D13 ; cap D13 ; cap D13 | robot | Never won by the robot. |
| aw1:157:hard | Battle Mystery! | 7 | cap D22 ; cap D22 | lost D21 ; cap D22 ; cap D22 | robot | Never won by the robot. |
| aw1:158:hard | Battle Mystery! | 8 | cap D25 ; cap D25 | cap D25 ; cap D25 ; cap D25 | robot | Never won by the robot. |
| aw1:159:hard | Andy Times Two! | 5 | cap D16 ; cap D16 | cap D16 ; cap D16 ; cap D16 | robot | Never won by the robot. |
| aw1:160:hard | Enigma | 21 | cap D64 ; cap D64 | lost D54 ; cap D64 ; B 685 (D61, 37/100/100) | **S at proposed par 61** | Impossible seed 3: B 685 (D61, 37/100/100); S 999 at par 61. |
| aw1:161:hard | The Final Battle! | 10 | cap D31 ; cap D31 | time D24 ; time D25 ; time D25 | robot | Never won by the robot. |
| aw1:162:hard | Rivals! | 25 | lost D16 ; lost D16 | lost D16 ; lost D16 ; lost D16 | robot | Never won by the robot. |

**Summary**: S proven 1 at the game's par (Captain Drake! (1st): S 970 on day 13, Extreme seed 2); S at proposed
par 4: Gunfighter! 10 → 19, Blizzard Battle! 8 → 14, Mighty Kanbei! 6 → 18, Enigma 21 → 61 (a par at 61 days no
longer makes sense: to be discarded); robot: 29 (no other victory).

### AW1, training (14 maps, A at best)

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:115 | Troop Orders | 3 | B 835 (D6, 67/100/100) ; B 835 (D6, 67/100/100) | B 835 (D6, 67/100/100) ; B 835 (D6, 67/100/100) ; B 835 (D6, 67/100/100) | by hand | Olaf's army belongs to the player: the robot passes its turns and wins on day 6 (B 835; A 999 at par 6, but that is not a par to propose). Moving the two infantry into contact gave A on day 3 against the DS AI; to be proven again against the GBA AI. |
| aw1:116 | Terrain Intel | 3 | A 945 (D4, 89/100/100) ; A 945 (D4, 89/100/100) |  | **A proven** | Extreme seed 1: A 945 (D4, 89/100/100). |
| aw1:117 | Base Capture | 9 | A 985 (D10, 97/100/100) ; A 967 (D10, 97/100/94) |  | **A proven** | Extreme seed 1: A 985 (D10, 97/100/100). |
| aw1:118 | Unit Repair | 5 | lost D8 ; lost D7 | lost D8 ; lost D7 ; lost D7 | by hand | Never won by the robot. |
| aw1:119 | APC ABCs | 6 | C 560 (D17, 39/100/55) ; A 876 (D8, 89/100/77) |  | **A proven** | Extreme seed 2: A 876 (D8, 89/100/77). |
| aw1:120 | Tank Ops | 7 | A 882 (D12, 77/100/99) ; A 882 (D12, 77/100/99) |  | **A proven** | Extreme seed 1: A 882 (D12, 77/100/99). |
| aw1:121 | Copter Tactics | 3 | A 999 (D3, 100/100/100) ; A 976 (D3, 100/100/92) |  | **A proven** | Extreme seed 1: A 999 (D3, 100/100/100). |
| aw1:122 | Air Assault | 7 | lost D13 ; B 722 (D13, 72/100/54) | cap D22 ; B 747 (D12, 77/100/54) ; C 595 (D16, 58/100/35) | **A at proposed par 12** | Impossible seed 2: B 747 (D12, 77/100/54); A 862 at par 12. |
| aw1:123 | Air Defense | 5 | C 645 (D13, 47/100/70) ; B 680 (D12, 54/100/70) | B 701 (D12, 54/100/77) ; B 845 (D7, 87/100/70) ; B 787 (D10, 67/100/84) | **A at proposed par 7** | Impossible seed 2: B 845 (D7, 87/100/70); A 910 at par 7. |
| aw1:124 | Dogfights | 3 | A 999 (D3, 100/100/100) ; A 999 (D3, 100/100/100) |  | **A proven** | Extreme seed 1: A 999 (D3, 100/100/100). |
| aw1:125 | Naval Forces | 7 | A 867 (D12, 77/100/94) ; B 776 (D13, 72/100/72) |  | **A proven** | Extreme seed 1: A 867 (D12, 77/100/94). |
| aw1:126 | Climate Status | 8 | cap D25 ; B 666 (D18, 59/100/57) | cap D25 ; C 562 (D21, 46/100/44) ; C 621 (D20, 50/100/57) | **A at proposed par 18** | Extreme seed 2: B 666 (D18, 59/100/57); A 871 at par 18. |
| aw1:127 | Fog of War | 6 | B 825 (D8, 89/100/60) ; A 851 (D9, 84/100/77) |  | **A proven** | Extreme seed 2: A 851 (D9, 84/100/77). |
| aw1:128 | Special Intel | 3 | A 890 (D5, 78/100/100) ; A 890 (D5, 78/100/100) |  | **A proven** | Extreme seed 1: A 890 (D5, 78/100/100). |

**Summary**: A proven 9 at the game's par (Terrain Intel, Base Capture, APC ABCs, Tank Ops, Copter Tactics,
Dogfights, Naval Forces, Fog of War, Special Intel); A at proposed par 3: Air Assault 7 → 12, Air Defense 5 → 7,
Climate Status 8 → 18; by hand: 2 (Unit Repair, never won; Troop Orders, see its row).

### AW1, War Room (20 maps)

Impossible only ran (3 seeds) on the 10 maps that Extreme had won; the other 10 did not get a second pass (never
won in 2 seeds, 3 × par, 15 minutes).

| Mission | Name | Par (game) | Extreme robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:95 | Spann Island | 10 | B 849 (D16, 80/100/83) ; B 834 (D16, 80/100/78) | A 869 (D15, 84/100/83) ; A 888 (D16, 80/100/96) ; A 920 (D15, 84/100/100) | **S at proposed par 15** | Impossible seed 3: A 920 (D15, 84/100/100); S 999 at par 15. |
| aw1:96 | Moji Island | 14 | A 913 (D18, 91/100/86) ; A 861 (D20, 86/100/77) | S 977 (D16, 96/100/99) ; A 918 (D19, 89/100/91) ; B 705 (D30, 62/100/65) | **S proven** | Impossible seed 1: S 977 (D16, 96/100/99). |
| aw1:97 | Duo Falls | 13 | C 499 (D39, 34/61/69) ; B 740 (D27, 65/89/79) | B 714 (D28, 62/85/78) ; B 757 (D26, 67/100/74) ; B 696 (D27, 65/76/73) | by hand | Best: B 757 (D26, 67/100/74) (technique or power too low even at the par day). |
| aw1:98 | Sole Harbor | 18 | B 826 (D29, 80/96/78) ; A 905 (D24, 89/95/90) | B 705 (D36, 67/74/74) ; B 790 (D30, 78/71/86) ; A 912 (D24, 89/100/89) | **S at proposed par 24** | Extreme seed 2: A 905 (D24, 89/95/90); S 960 at par 24. |
| aw1:99 | Pivot Isle | 15 | cap D46 ; C 612 (D37, 52/71/70) | cap D46 ; cap D46 ; A 885 (D23, 83/100/90) | **S at proposed par 23** | Impossible seed 3: A 885 (D23, 83/100/90); S 970 at par 23. |
| aw1:100 | Land's End | 12 | cap D37 ; cap D37 |  | by hand | Never won by the robot. |
| aw1:101 | Kita Straight | 25 | C 615 (D54, 62/58/63) ; time D70 | time D45 ; time D45 ; time D43 | by hand | Best: C 615 (D54, 62/58/63) (technique or power too low even at the par day). |
| aw1:102 | Point Stormy | 15 | C 493 (D45, 34/61/67) ; B 776 (D29, 69/76/93) | C 641 (D35, 56/80/67) ; cap D46 ; C 522 (D43, 38/61/70) | by hand | Best: B 776 (D29, 69/76/93) (technique or power too low even at the par day). |
| aw1:103 | Ridge Island | 9 | cap D28 ; cap D28 |  | by hand | Never won by the robot. |
| aw1:104 | Mial's Hope | 14 | cap D43 ; B 677 (D32, 58/75/79) | lost D38 ; B 688 (D30, 62/81/72) ; cap D43 | by hand | Best: B 688 (D30, 62/81/72) (technique or power too low even at the par day). |
| aw1:105 | Bounty River | 22 | cap D67 ; cap D67 |  | by hand | Never won by the robot. |
| aw1:106 | Toil Ferry | 17 | cap D52 ; B 661 (D39, 57/83/70) | C 636 (D42, 51/84/71) ; C 626 (D39, 57/67/69) ; B 739 (D32, 71/72/80) | by hand | Best: B 739 (D32, 71/72/80) (technique or power too low even at the par day). |
| aw1:107 | Twin Isle | 20 | lost D18 ; lost D26 |  | by hand | Never won by the robot. |
| aw1:108 | Dire Range | 13 | lost D34 ; lost D21 |  | by hand | Never won by the robot. |
| aw1:109 | Egg Islands | 22 | time D59 ; time D41 |  | by hand | Never won by the robot. |
| aw1:110 | Terra Maw | 19 | lost D6 ; lost D6 |  | by hand | Never won by the robot. |
| aw1:111 | Stamp Islands | 13 | cap D40 ; C 500 (D38, 36/55/70) | cap D40 ; cap D40 ; C 519 (D39, 34/56/79) | by hand | Best: C 519 (D39, 34/56/79) (technique or power too low even at the par day). |
| aw1:112 | Rivers Four | 20 | lost D19 ; lost D18 |  | by hand | Never won by the robot. |
| aw1:113 | Ring Islands | 26 | lost D32 ; time D32 |  | by hand | Never won by the robot. |
| aw1:114 | Last Mission | 30 | lost D34 ; lost D28 |  | by hand | Never won by the robot. |

**Summary**: S proven 1 at the game's par (Moji Island, Impossible seed 1: S 977 on day 16); S at proposed par 3:
Spann Island 10 → 15, Sole Harbor 18 → 24, Pivot Isle 15 → 23; by hand: 16.

### Commands to reproduce

`cd apps/web && RANKS=1 GAME=aw1 GROUP=campaign SEEDS=2 DAYS=3 MINUTES=15 PLAYER=extreme npx vitest run scripts/ranks.test.ts`
(GROUP: campaign, hard, training, warRoom; GAME: aw1, aw2), then `PLAYER=impossible SEEDS=3 MISSIONS=aw1:130,…` for the second
pass (Hard Campaign ids with the suffix `:hard`).

## Dual Strike, normal campaign (28 ranked missions)

> **Proposed pars, not applied** (decision of the orchestrator, night of 29 to 30/10, to be confirmed by the owner):
> the "adapted pars" in this table are **proposals** from `apps/web/src/game/rank-adjust.ts` (`confirmed` absent):
> the game still scores with the original par. At the game's par, the "S at proposed par" missions are therefore
> missions **to be proven by hand**; the owner ticks `confirmed: true` on the ones he keeps.

Measured on 30/10/2026 (step 4b) with the engine and AI of step 4b ("held tiles" events, allies given to the
player, robot that aims at the objectives). Cells: rank, total (day, speed/power/technique), at the game's
par; "lost" = defeat, "cap" = no winner at the cap. Replaces the table of step 4a (allies given to the
computer, robot without objectives, second fronts ranked).

**Summary** (revised at step 4c): **S proven: 19** (at the game's par, of which only 3 by the Impossible robot:
Neverending War, Lash's Test, Spiral Garden); **by hand: 9** (Into the Woods, Snow Hunters, Muck Amok!, Crystal
Calamity, Dark Ambition, Pincer Strike, Ring of Fire, For the Future!, Means to an End). Snow Hunters loses its
proof at step 4c: its S 295 (adapted par 20) came from Black Hole breaking its own pipe seams (infidelity fixed,
see "Step 4c"); the robot now only gets B 236 (D20) there. Its proposed par (20) remains an unapplied proposal. 4
missions are never won by the robot (Muck Amok!, Dark Ambition, Ring of Fire, Means to an End); the other 5 are
won, but power or technique prevents 280 even at the par of their best day.

| Mission | Name | Par (game) | Best result (robot, seed) | Hard robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224 | Jake's Trial | 7 | S 300 (D3, 100/100/100), Hard seed 1 | S 300 (D3, 100/100/100) ; S 300 (D3, 100/100/100) |  | **S proven** |  |
| awds:225 | The New Black | 8 | S 300 (D4, 100/100/100), Hard seed 1 | S 300 (D4, 100/100/100) ; S 300 (D4, 100/100/100) |  | **S proven** |  |
| awds:226 | Max Attacks | 7 | S 280 (D7, 100/100/80), Hard seed 2 | A 266 (D8, 96/100/70) ; S 280 (D7, 100/100/80) |  | **S proven** | S by a narrow margin (4 losses). |
| awds:227 | Reclaim the Skies | 8 | S 300 (D3, 100/100/100), Hard seed 1 | S 300 (D3, 100/100/100) ; S 300 (D3, 100/100/100) |  | **S proven** |  |
| awds:228 | Neverending War | 9 | S 281 (D13, 86/100/95), Impossible seed 1 | A 262 (D13, 86/100/76) ; A 270 (D11, 93/100/77) | S 281 (D13, 86/100/95) ; A 279 (D14, 82/100/97) ; A 272 (D13, 86/100/86) | **S proven** | Hard: A (technique 76-77); Impossible: S. |
| awds:229 | The Ocean Blue | 8 | S 300 (D8, 100/100/100), Hard seed 1 | S 300 (D8, 100/100/100) ; S 284 (D12, 84/100/100) |  | **S proven** |  |
| awds:230 | Fog Rolls In | 7 | S 291 (D9, 91/100/100), Hard seed 2 | A 262 (D15, 62/100/100) ; S 291 (D9, 91/100/100) |  | **S proven** |  |
| awds:231 | Tag Battle | 16 | S 291 (D17, 98/100/93), Hard seed 1 | S 291 (D17, 98/100/93) ; S 288 (D17, 98/100/90) |  | **S proven** |  |
| awds:232 | Victory or Death! | 18 | S 286 (D13, 100/100/86), Hard seed 2 | S 286 (D15, 100/100/86) ; S 286 (D13, 100/100/86) |  | **S proven** |  |
| awds:233 | Black Boats Ahoy! | 9 | S 286 (D13, 86/100/100), Hard seed 1 | S 286 (D13, 86/100/100) ; A 270 (D16, 75/100/95) |  | **S proven** |  |
| awds:234 | Lightning Strikes | 16 | S 285 (D16, 100/100/85), Hard seed 2 | A 259 (D27, 78/97/84) ; S 285 (D16, 100/100/85) |  | **S proven** |  |
| awds:235 | Frozen Fortress | 18 | S 300 (D12, 100/100/100), Hard seed 1 | S 300 (D12, 100/100/100) ; S 300 (D12, 100/100/100) |  | **S proven** | Ally given to the robot since 4b. |
| awds:236 | Verdant Hills | 14 | S 300 (D11, 100/100/100), Hard seed 1 | S 300 (D11, 100/100/100) ; S 299 (D11, 100/100/99) |  | **S proven** | Ally given to the robot since 4b. |
| awds:237 | Snow Hunters | 12 | A 273 (D20, 78/100/95), Impossible seed 2 | lost D9 ; lost D12 | B 242 (D26, 62/100/80) ; A 273 (D20, 78/100/95) ; B 212 (D28, 56/100/56) | **by hand** (adapted par 20 kept) | No factory; 23 units guard the 3 Minicannons to be destroyed; the robot aims at them (step 4b) but must first wear down the army: best win on day 20 (A 273 at par 12); **adapted par 20** → S 295 (Impossible, seed 2) at step 4b. **Step 4c**: that S came from the 8 shots Black Hole fired at its pipe seams (Normal hit the campaign's pipe seams, which DS does not do); once fixed, Impossible (seeds 1, 2): B 236 (D20, 100/71/65), B 223 (D18, 100/78/45) at the adapted par. |
| awds:238 | Omens and Signs | 15 | S 296 (D17, 96/100/100), Hard seed 1 | S 296 (D17, 96/100/100) ; S 295 (D15, 100/100/95) |  | **S proven** |  |
| awds:239 | Into the Woods | 15 | A 251 (D20, 89/100/62), Impossible seed 1 | lost D17 ; lost D22 | A 251 (D20, 89/100/62) ; B 239 (D18, 94/80/65) ; B 241 (D14, 100/80/61) | **by hand** | Blue Moon ally commanded by the player (DS), hence by the robot: A/B wins, **technique** (61-65: losses of the whole team) blocks, not speed; an adapted par cannot help. |
| awds:240 | Muck Amok! | 12 | — | cap D37 ; cap D37 | cap D37 ; cap D37 ; cap D37 | **by hand** | Take Koal's HQ (14,1), occupied by Missiles, behind pipes and 17 Oozium; only 2 Mechs capture, no factory. The robot (even with the moves towards the objective) loses its Mechs or never brings them: they would have to be transported (T-Copter) and a seam broken. No win. |
| awds:241 | Healing Touch | 12 | S 288 (D6, 100/88/100), Hard seed 1 | S 288 (D6, 100/88/100) ; S 284 (D10, 100/100/84) |  | **S proven** | Ally given to the robot since 4b. |
| awds:242 | Crystal Calamity | 16 | B 233 (D24, 84/63/86), Impossible seed 3 | C 130 (D45, 40/25/65) ; C 133 (D39, 53/19/61) | B 209 (D27, 78/57/74) ; C 194 (D24, 84/42/68) ; B 233 (D24, 84/63/86) | **by hand** | Destroy the Black Obelisk; two allied armies given to the robot; wins D24-D45 but **power** 19-63 and technique 61-86: never 280, even at the par of the best day (D24 → 249). |
| awds:243 | Dark Ambition | 13 | — | lost D13 ; cap D40 | cap D40 ; lost D30 ; cap D40 | **by hand** | The player (4 units) and its two allies (given to the robot) against Black Hole (Kindle, 261,000 G with no factory): the allies collapse around days 7-10; defeat or game with no winner. The snow now stops as in DS ((8,2) and (8,15) held), without changing the result. |
| awds:244 | Pincer Strike | 16 | B 220 (D26, 80/68/72), Impossible seed 2 | lost D24 ; C 180 (D30, 71/43/66) | cap D49 ; B 220 (D26, 80/68/72) ; C 167 (D37, 57/45/65) | **by hand** | Wins D26-D37, power 43-68, technique 65-72: B at best, even at the par of the best day (D26 → 240). |
| awds:245 | Ring of Fire | 20 | — | lost D18 ; lost D18 | lost D18 ; lost D18 ; lost D18 | **by hand** | Defeat on day 18 (header limit) in every game, even with the volcano silenced (4 cities held, step 4b): 2-3 Black Hole units remain, and it still buys one a day on its bases; its bases would have to be taken. The par (20) is not the cause. |
| awds:246 | Surrounded! | 15 | S 294 (D7, 100/100/94), Hard seed 1 | S 294 (D7, 100/100/94) ; A 262 (D14, 100/62/100) |  | **S proven** | Ally given to the robot since 4b. |
| awds:247 | For the Future! | 15 | C 149 (D41, 43/37/69), Hard seed 2 | C 136 (D44, 36/33/67) ; C 149 (D41, 43/37/69) |  | **by hand** | Destroy the structures; two allied armies; wins D41-D44 with 125 losses (C). Impossible not rerun (1.3 s per move; step 4a: C 197 at best). |
| awds:248 | Means to an End | 22 | — | lost D24 ; lost D24 | lost D24 ; lost D24 | **by hand** | The player starts with no unit; destroy the 3 weak points of the Grand Bolt before day 24: defeat on day 24 in every game, Hard as well as Impossible (the weak points are targeted, too late). |
| awds:249 | The Long March | 12 | S 298 (D13, 98/100/100), Hard seed 1 | S 298 (D13, 98/100/100) ; S 286 (D16, 89/100/97) |  | **S proven** | Ally given to the robot since 4b. |
| awds:250 | Lash's Test | 10 | S 300 (D8, 100/100/100), Impossible seed 2 | A 272 (D11, 97/100/75) ; A 259 (D14, 87/100/72) | A 274 (D12, 94/100/80) ; S 300 (D8, 100/100/100) ; A 275 (D13, 90/100/85) | **S proven** | Impossible: S 300 on day 8. |
| awds:251 | Spiral Garden | 19 | S 288 (D23, 93/100/95), Impossible seed 1 | cap D58 ; C 176 (D43, 58/64/54) | S 288 (D23, 93/100/95) ; A 254 (D29, 83/100/71) ; B 217 (D36, 71/73/73) | **S proven** | Hard: C; Impossible: S. |

## Dual Strike, Hard Campaign (28 ranked missions)

> **Proposed pars, not applied** (decision of the orchestrator, night of 29 to 30/10, to be confirmed by the owner):
> the "adapted pars" in this table are **proposals** from `apps/web/src/game/rank-adjust.ts` (`confirmed` absent):
> the game still scores with the original par. At the game's par, the "S at proposed par" missions are therefore
> missions **to be proven by hand**; the owner ticks `confirmed: true` on the ones he keeps.

Measured on 30/10/2026 (step 4b), same conditions; Hard robot (2 seeds) then Impossible (2 seeds) on the failures,
except the three slowest maps (Crystal Calamity, Pincer Strike, For the Future!: 0.3 to 1 s per move on Hard).

**Summary** (revised at step 4c; proposed pars not applied since step 4d): **S proven: 7** at the game's par (Max Attacks, Reclaim the Skies, Victory or Death!,
Black Boats Ahoy!, Frozen Fortress, Verdant Hills, Healing Touch) and **1 at proposed par** (not applied, so by hand at the game's par: Fog Rolls In, par 29
instead of 10); **robot: 20** (A: Tag Battle, Lightning Strikes, Into the Woods; B: Lash's Test; C: For the Future!, Means to an End, Spiral Garden; no win: 13,
including Omens and Signs since step 4c: its S came from Black Hole breaking its pipe seams). The Hard Campaign clearly exceeds the robot (it loses Jake's Trial,
the first mission): these 19 missions do not show an impossible S, only the robot's limit; none has an adapted par (it would not give the S there: defeats, or
power and technique too low).

| Mission | Name | Par (game) | Best result (robot, seed) | Hard robot (seeds 1, 2) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:224:hard | Jake's Trial | 15 | — | lost D18 ; lost D20 | lost D19 ; lost D20 | robot | First mission, no objective: the robot loses (D18-D20), Hard as well as Impossible. A player wins this map: it is the robot's limit. |
| awds:225:hard | The New Black | 11 | — | lost D2 ; lost D2 | lost D2 ; lost D2 | robot | Defeat condition: losing one's only infantry (5,1), within range of Mechs, Md Tanks and Neotanks from day 1; the robot does not shelter it (defeat on day 2). |
| awds:226:hard | Max Attacks | 10 | S 284 (D13, 90/100/94), Hard seed 2 | cap D31 ; S 284 (D13, 90/100/94) |  | **S proven** |  |
| awds:227:hard | Reclaim the Skies | 11 | S 300 (D2, 100/100/100), Hard seed 1 | S 300 (D2, 100/100/100) ; S 297 (D3, 100/100/97) |  | **S proven** |  |
| awds:228:hard | Neverending War | 16 | — | lost D17 ; lost D19 | lost D19 ; lost D24 | robot | Defeats D17-D24. |
| awds:229:hard | The Ocean Blue | 11 | — | cap D34 ; cap D34 | cap D34 ; cap D34 | robot | The robot loses its Lander, then keeps 150,000 G with no factory and no way to reach the enemy island (Cruisers, Neotank): game with no winner. |
| awds:230:hard | Fog Rolls In | 10 | B 219 (D29, 37/95/87), Hard seed 1 | B 219 (D29, 37/95/87) ; C 192 (D30, 34/86/72) | B 219 (D29, 37/100/82) ; B 206 (D29, 37/86/83) | **S at proposed par (29)** | War of attrition in the fog: wins only on days 29-30 (speed 34-37 at par 10), power 86-100, technique 72-87. **Adapted par 29** → S 282 (Hard seed 1, rechecked; Impossible seed 1 too). |
| awds:231:hard | Tag Battle | 19 | A 261 (D25, 90/100/71), Hard seed 2 | B 236 (D27, 86/86/64) ; A 261 (D25, 90/100/71) | B 231 (D29, 83/84/64) ; A 255 (D25, 90/100/65) | robot | A at best (technique 64-71); even at the par of the best day (D25): 271. |
| awds:232:hard | Victory or Death! | 21 | S 286 (D11, 100/100/86), Impossible seed 1 | A 279 (D8, 100/100/79) ; A 263 (D21, 100/100/63) | S 286 (D11, 100/100/86) ; S 280 (D16, 100/100/80) | **S proven** | Hard: A; Impossible: S. |
| awds:233:hard | Black Boats Ahoy! | 12 | S 300 (D11, 100/100/100), Impossible seed 2 | cap D37 ; cap D37 | S 289 (D16, 89/100/100) ; S 300 (D11, 100/100/100) | **S proven** | Hard: immobile Lander (two Battleships guard the strait); Impossible: S 300. |
| awds:234:hard | Lightning Strikes | 19 | A 267 (D23, 93/100/74), Impossible seed 2 | B 243 (D25, 90/93/60) ; lost D26 | lost D21 ; A 267 (D23, 93/100/74) | robot | A at best (D23, technique 74); at the par of the best day: 274. |
| awds:235:hard | Frozen Fortress | 21 | S 297 (D14, 100/100/97), Impossible seed 2 | B 230 (D21, 100/61/69) ; cap D64 | S 291 (D15, 100/100/91) ; S 297 (D14, 100/100/97) | **S proven** | Ally given to the robot: Hard B; Impossible S. |
| awds:236:hard | Verdant Hills | 16 | S 289 (D13, 100/100/89), Impossible seed 2 | B 246 (D13, 100/85/61) ; B 237 (D14, 100/66/71) | A 264 (D14, 100/100/64) ; S 289 (D13, 100/100/89) | **S proven** | Ally given to the robot: Hard B; Impossible S. |
| awds:237:hard | Snow Hunters | 15 | — | lost D8 ; lost D7 | lost D9 ; lost D6 | robot | Defeats D6-D9: the army (Piperunners, Bomber) crushes the robot before it reaches the Minicannons. |
| awds:238:hard | Omens and Signs | 18 | S 289 (D17, 100/100/89), Impossible seed 2 | cap D55 ; cap D55 | cap D55 ; S 289 (D17, 100/100/89) | robot | Step 4b: S with Impossible seed 2, but Black Hole hit its pipe seams 13 times there; fixed (step 4c), Impossible seeds 1 and 2: cap D55. |
| awds:239:hard | Into the Woods | 18 | A 251 (D15, 100/96/55), Impossible seed 2 | lost D9 ; lost D6 | lost D10 ; A 251 (D15, 100/96/55) | robot | A 251 at best (technique 55). |
| awds:240:hard | Muck Amok! | 15 | — | cap D46 ; cap D46 | cap D46 ; cap D46 | robot | As in normal: no win. |
| awds:241:hard | Healing Touch | 15 | S 295 (D7, 100/100/95), Hard seed 2 | S 291 (D7, 100/100/91) ; S 295 (D7, 100/100/95) |  | **S proven** |  |
| awds:242:hard | Crystal Calamity | 19 | — | lost D18 ; lost D25 |  | robot | Defeats D18-D25 (Hard; Impossible not rerun: 0.5 s per move on Hard). |
| awds:243:hard | Dark Ambition | 16 | — | lost D8 ; lost D10 | lost D8 ; lost D9 | robot | Defeats D8-D10. |
| awds:244:hard | Pincer Strike | 19 | — | lost D23 ; lost D28 |  | robot | Defeats D23-D28 (Hard; Impossible not rerun). |
| awds:245:hard | Ring of Fire | 23 | — | lost D18 ; lost D18 | lost D18 ; lost D18 | robot | Defeat on day 18 (limit). |
| awds:246:hard | Surrounded! | 18 | — | lost D10 ; lost D10 | lost D12 ; lost D13 | robot | Defeats D10-D13. |
| awds:247:hard | For the Future! | 18 | C 189 (D29, 80/28/81), Hard seed 2 | C 169 (D39, 62/31/76) ; C 189 (D29, 80/28/81) |  | robot | C at best, 75 losses (Hard; Impossible not rerun: 1 s per move). |
| awds:248:hard | Means to an End | 24 | C 197 (D18, 100/62/35), Impossible seed 2 | lost D24 ; lost D18 | lost D24 ; C 197 (D18, 100/62/35) | robot | C 197 at best (technique 35). |
| awds:249:hard | The Long March | 15 | — | cap D46 ; cap D46 | cap D46 ; cap D46 | robot | Game with no winner at the cap (D46). |
| awds:250:hard | Lash's Test | 13 | B 247 (D22, 77/100/70), Impossible seed 2 | lost D20 ; lost D9 | lost D11 ; B 247 (D22, 77/100/70) | robot | B 247 at best (D22); at the par of the best day: 270. |
| awds:251:hard | Spiral Garden | 22 | C 142 (D52, 55/40/47), Impossible seed 1 | lost D48 ; lost D20 | C 142 (D52, 55/40/47) ; lost D18 | robot | C at best. |

## Step 4b: decisions and fixes

- **DS campaign allies** (sturmds `SetupMapRules`, `Players_ApplyBattleSetup`, `Map_InitBattle`): in the campaign, the computer
  plays only **the last slot** of the map ("AI for the slot that equals the map's player count, else human") and no campaign
  script changes a controller (command 31, `EventCmd_SetPlayerController`, absent from the 33 maps). The player therefore
  commands **all the allied armies** (Into the Woods, Crystal Calamity, Dark Ambition, Pincer Strike, For the Future!, but also
  Frozen Fortress, Verdant Hills, Muck Amok! (Hawke), Healing Touch, Surrounded!, The Long March): the ROM reader puts them in
  `RomMission.humans`, the client gives them to the player (who can hand them back to the computer in the preparation window).
  The rank counts the losses of the **whole team** (technique, already done) and the power of the player whose turn it is at the
  end (`Player_GetCurrentOrFirstInGame`: `scoringPlayer`). Effect on the bench: Hard Frozen Fortress and Verdant Hills played
  less well by Hard (B, against S and A at step 4a), S recovered by Impossible.
- **Second fronts** (252 to 256): no rank of their own (`withRank` skipped on category 1 maps): the
  campaign has an entry only for the main map (0xE0 + n), `BattleScore_Compute` scores the battle once.
  **To be confirmed by the owner.**
- **Ring of Fire and Dark Ambition** ("held tiles" scripts, `docs/research/README.md`): Dark Ambition, the snow
  stops when Orange Star holds (8,2) and (8,15); Ring of Fire, the 4 cities around the volcano silence it (in DS
  they silence the one on **the other** front: a shortcut for a front played alone, **to be confirmed by the
  owner**). Ring of Fire is still lost on day 18.
- **Robot**: the search scores the objectives (structures, tiles to take, tile to reach, unit to protect, unit
  type to eliminate) and adds for each the move that brings it closest; visible gains: Snow Hunters (A instead of
  defeats, S at the adapted par), Victory or Death! and Black Boats Ahoy! on Hard (S with Impossible), Means to
  an End on Hard (one win).
- **Adapted pars** (`rank-adjust.ts`, **to be confirmed by the owner**): `awds:237` Snow Hunters 12 → 20;
  `awds:230:hard` Fog Rolls In (hard) 10 → 29. Each = the robot's best winning day, rechecked with the table
  in place (S 295 and S 282).
- **Arena**: on the demo maps (no objective) the levels do not change (`npm test`: Normal–Easy 11/12, Hard–Normal
  7/12, Extreme–Hard 6/12, Impossible–Extreme 7/12); on three campaign maps with objectives (`awds:232`,
  `awds:237`, `awds:225`, 2 seeds, both sides, 20 days): Normal–Easy 8/12, Hard–Normal 6/12, Extreme–Hard 6/12,
  Impossible–Extreme 7/12: the order holds (at least half at each step).

### AI fixes found by the bench (step 4a)

1. **Oozium threat** (`Ai_AddOoziumThreat`, `ai_threat.c`): not ported; units walked next to Oozium and were
   swallowed one by one (Muck Amok!: the player and the Normal ally wiped out on day 7 on every seed). Ported
   in `packages/ai/src/ds/threat.ts` (squares adjacent to a visible enemy Oozium where an Oozium can enter:
   `threatSum` 255, for all threat maps, Assault included), test `test/ds/threat.test.ts`.
2. **Loaded Landers** (`AiSeaTransport_ScoreUnloadTiles`, `ai_unload.c`): when the first group of shores
   failed the cargo test, our port struck out **all** the shores the Lander reaches instead of those of that
   group: a Lander whose starting coast was unsuitable never left (Black Boats Ahoy!: the Lander stayed
   loaded for twenty days, the mission could not be won). Fixed in `packages/ai/src/ds/sea-unload.ts`, test
   `test/ds/sea.test.ts`; the mission goes to S.

Both change Normal (and the other levels, which play the same AI): replay golden reference regenerated (21
games change, all on maps with Landers and islands: AW1 Deer Harbor, Star Islands, Channel City, History
Lesson!; DS Ruby Keys, Rapid Ferry, Patriot Cove); fingerprints of `test/ai.test.ts` unchanged; **edge
functions to be redeployed**.


## Step 4c: fixes and rechecks

Three defects found by the AW2 bench, each with its test; the last two also affect Dual Strike.

1. **AW2 allies given to the player** (`sub_080346FC`): in the campaign, every army that is not Black Hole belongs
   to the player (controller 1), allies included; the reader puts them in `RomMission.humans` (version 14). The AW2
   score is that of the first army still in play (`sub_0807A908`, `scoringPlayer`). The bench has the allies played
   by the robot (T Minus 15, Factory Blues, Sea of Hope, The Hunt's End, Drake's Dilemma, To the Rescue, Great Sea
   Battle, Hot Pursuit, Final Front).
2. **Rout** (DS `Player_HasUnitsLeft`, AW2 `sub_080271CC`): an army that has had a unit and has none left is
   routed, **even if it still has structures**; the engine kept it in play as long as an attackable structure held
   (an army with no HQ or lab). Effect: Andy's Time and Nature Walk ("or defeat all enemy units") can be won by
   destroying the army; golden reference unchanged.
3. **Pipe seams** (`func_0209dec0` → `AI_TARGET_FLAGS->attackTiles`): the DS AI never hits a pipe seam on a map
   whose header has bit 0 of `unk_42` (all campaign maps except Dark Ambition, and Watery Downs); our port hit
   them everywhere. Read into `MapDef.aiSparesSeams` (version 15); set on the whole AW2 campaign (its seams are
   the player's objective; Black Hole broke its own on day 2 of Hard The Hunt's End, on day 3 of Hard Factory
   Blues, on day 5 of Great Sea Battle: wins without a fight). The levels that search now aim at the "break the
   seams" objective (`evaluate.ts`, `objective-moves.ts`), like the other objectives. Golden reference: same
   moves, only the state fingerprints of Drake's Dilemma change (the new field); new reference.

**Rechecked on Dual Strike** (campaign maps with seams, with fix 3): Omens and Signs (S 300 D12 ×2), Healing Touch
(S 281, S 300), Hard Healing Touch (S 295, S 291), Surrounded! (S 293, S 300) keep their S (Hard, 2 seeds); **Snow
Hunters** (Impossible: B 236, B 223) and **Hard Omens and Signs** (Impossible: cap D55 ×2) lose it: their S at step
4b came from Black Hole hitting its seams (8 and 13 shots, verified by replaying the seed with the old behaviour: S
295 and S 289). Muck Amok! and Crystal Calamity (already "by hand") are not remeasured.

## AW2, normal campaign (34 missions)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

> **Proposed pars, not applied** (decision of the orchestrator, night of 29 to 30/10, to be confirmed by the owner):
> the "adapted pars" in this table are **proposals** from `apps/web/src/game/rank-adjust.ts` (`confirmed` absent):
> the game still scores with the original par. At the game's par, the "S at proposed par" missions are therefore
> missions **to be proven by hand**; the owner ticks `confirmed: true` on the ones he keeps.

Measured on 30/10/2026 (step 4c) with the fixes of step 4c (allies given to the player, faithful rout, pipe seams
spared by the computer on campaign maps). Hard robot (3 seeds, cap 3 × par), then Impossible (3 seeds; 2 on
Liberation and Factory Blues, 1 on Final Front) on the failures, except the slowest maps (Silo Scramble, Foul
Play, Drake's Dilemma, To the Rescue, Hot Pursuit, Final Front: 0.3 to 1.2 s per move on Hard). The AW2 score is
that of the **first army still in play** (`sub_0807A908`): power and technique count only its units, not those of
the allies.

**Summary** (proposed pars not applied since step 4d): **S proven: 8** at the game's par (Cleanup, Orange Dawn, Flak Attack (Impossible), Andy's Time, Test of
Time, Toy Box, Reclamation, Danger x 9) and **3 at proposed par** (not applied, so by hand at the game's par: Tanks!!! 8 → 10, Factory Blues 15 → 24, To the
Rescue 11 → 21); **by hand: 23** (26 at the game's par, with the 3 at proposed par), of which 4 won without S (Liberation A 278, Sensei's Return A 259, Two-Week
Test B 249, Foul Play C 170: technique or power) and 19 never won by the robot (timed missions: Lash Out, T Minus 15, Neotanks!?, Sea of Hope, Sinking Feeling;
defence: A Mirror Darkly, Duty & Honor, Show Stopper; Great Sea Battle, The Hunt's End, Final Front…). The logs examined (`VERBOSE`, move-by-move traces) no
longer show any defect in Normal after the three fixes; the failures are the robot's: it does not rush to an HQ or lab to be captured within N days (Lash Out,
Neotanks!?), does not hold a tile (A Mirror Darkly: parking a unit on its HQ would suffice), does not sink trapped Battleships (Sinking Feeling: a neutral base
or airport must be taken first), hoards its funds (Hard Reclamation).

| Mission | Name | Par (game) | Best result (robot, seed) | Hard robot (seeds 1, 2, 3) | Impossible robot | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw2:138 | Cleanup | 8 | S 300 (D4, 100/100/100), Hard seed 1 | S 300 (D4) ×3 |  | **S proven** |  |
| aw2:139 | Border Skirmish | 8 | — | cap D25 ×3 | cap D25 ; cap D25 ; lost D14 | **by hand** | No base: after the exchange, the robot does not pursue Black Hole's last APC (its units draw a defensive order) and lacks infantry for the HQ. |
| aw2:140 | Orange Dawn | 6 | S 300 (D5), Hard seed 3 | A 256 (D11) ; S 300 (D6) ; S 300 (D5) |  | **S proven** |  |
| aw2:141 | Flak Attack | 8 | S 284 (D8, 100/100/84), Impossible seed 2 | A 257 (D7, 100/100/57) ; A 257 (D7) ; B 216 (D20) | A 275 (D8) ; S 284 (D8) ; B 238 (D17) | **S proven** | Hard: A (technique 57); Impossible: S. |
| aw2:142 | Lash Out | 7 | — | lost D7 ×3 | lost D7 ×3 | **by hand** | "Capture Lash's HQ within 7 days": the robot does not bring infantry to the HQ (8,1) in time (T-Copter, APC). |
| aw2:143 | Andy's Time | 12 | S 300 (D11), Hard seed 1 | S 300 (D11) ; S 298 (D13) ; S 300 (D11) |  | **S proven** | Faithful rout: destroying all the units built by Black Hole also suffices. |
| aw2:144 | Test of Time | 7 | S 298 (D6, 100/100/98), Hard seed 2 | lost D7 ; S 298 (D6) ; lost D7 |  | **S proven** |  |
| aw2:145 | Liberation | 17 | A 278 (D14, 100/100/78), Impossible seed 1 | lost D25-27 ×3 | A 278 (D14) ; lost D33 | **by hand** | Break the seam (12,1) while the factory produces; **technique** (78) is lacking, not speed. Before step 4c, Black Hole broke its own seam (A 275). |
| aw2:146 | Toy Box | 20 | S 290 (D21, 99/100/91), Hard seed 3 | S 286 (D20) ; S 281 (D25) ; S 290 (D21) |  | **S proven** |  |
| aw2:147 | Tanks!!! | 8 | S 287 (D10, 100/100/87) at adapted par, Hard seed 3 | lost D20 ; A 254 (D12) ; A 279 (D10, 92/100/87) | C 196 ; A 254 ; A 271 (D10) | **S at proposed par (10)** | Fog, 10 Md Tanks; best win on day 10 (A 279 at par 8, 1 point from S); **adapted par 10** → S 287 (rechecked). |
| aw2:148 | Reclamation | 17 | S 293 (D17), Hard seed 3 | A 277 (D25) ; S 290 (D20) ; S 293 (D17) |  | **S proven** |  |
| aw2:149 | T Minus 15 | 15 | — | lost D15 ×3 | lost D15 ×3 | **by hand** | Take 8 cities around the giant silo in 15 days; the robot does not manage it (Andy, ally given to the player, has no infantry). |
| aw2:150 | Two-Week Test | 15 | B 249 (D15, 100/100/49), Impossible seed 2 | B 210 ; B 225 ; B 231 (D15, 100/51/80) | B 242 ; B 249 ; B 209 | **by hand** | Hold out 15 days (win on day 15): speed 100, power or technique lacking. |
| aw2:151 | Nature Walk | 15 | — | lost D22-27 | lost D20-23 | **by hand** | Bring a unit to its HQ at the other end of the map (fog, 3 Black Cannons) or destroy the army (the rout now counts, structures or not). |
| aw2:152 | Neotanks!? | 14 | — | lost D15 ×3 | lost D15 ×3 | **by hand** | "Capture the enemy lab or defeat all the enemy forces within 15 days": the lab (14,1) is 18 rows from the bases; the robot does not aim at it. |
| aw2:153 | Factory Blues | 15 | S 286 (D24, 100/100/86) at adapted par, Impossible seed 1 | lost D26-27 ×3 | A 266 (D24, 80/100/86) ; lost D23 | **S at proposed par (24)** | Before step 4c, Black Hole broke its own seam on day 10 ("free" S); now the only win is on day 24; **adapted par 24** → S 286 (rechecked). |
| aw2:154 | Silo Scramble | 19 | — | cap D58 ; lost D53 ; cap D58 |  | **by hand** | Endless war of attrition (0.3 s per move; Impossible not run). |
| aw2:155 | Show Stopper | 23 | — | lost D8 ; lost D5 ; lost D6 | lost D6-7 | **by hand** | The player starts with no unit; 26 Black Hole units (13 in AW2 modes 3 and 5: towards enemy properties) take its base: rout on day 5-8. The robot scatters its purchases. |
| aw2:156 | Sensei's Return | 18 | A 259 (D29, 80/100/79), Hard seed 2 | B 229 (D36) ; A 259 (D29) ; cap D55 | C 185 ; B 216 ; A 250 (D31) | **by hand** | At the par of the best day: 279 (technique 79). |
| aw2:157 | Duty & Honor | 14 | — | lost D9-10 | lost D9-11 | **by hand** | Protect 10 cities: Black Hole takes them all (condition read from the ROM: all 10). |
| aw2:158 | A Mirror Darkly | 12 | — | lost D5 ×3 | lost D4-5 | **by hand** | 31 units (AW2 mode 1 = order 2, march on the HQ) reach the HQ (12,1) on day 4-5; the robot does not block the roads. |
| aw2:159 | Foul Play | 12 | C 170 (D32, 45/61/64), Hard seed 1 | C 170 (D32) ; lost D16 ; lost D14 |  | **by hand** | Before step 4c: B 227 (D22). Slow (0.4 s per move). |
| aw2:160 | Sea of Hope | 18 | — | lost D18 ×3 | lost D18 ×3 | **by hand** | Take Black Hole's lab or beat it in 18 days. |
| aw2:161 | The Hunt's End | 21 | — | lost D46-55 |  | **by hand** | Before step 4c, Black Hole broke its seam (B 200 on day 8). 0.6 s per move: Impossible not run. |
| aw2:162 | Sea Fortress | 8 | — | lost D9-10 | lost D11 ; cap D25 ; lost D12 | **by hand** | Air force alone against Anti-Air and Missiles, with no property: rout. |
| aw2:163 | Drake's Dilemma | 22 | — | cap D67 ; lost D52 ; lost D39 |  | **by hand** | 0.5 s per move. |
| aw2:164 | Sinking Feeling | 15 | — | lost D17 ×3 | lost D17 ×3 | **by hand** | Sink 9 Battleships surrounded by bridges in 17 days: none is hit (a neutral base or the neutral airport must be taken). |
| aw2:165 | To the Rescue | 11 | S 287 (D21, 100/96/91) at adapted par, Hard seed 1 | A 257 (D21, 70/96/91) ; C 186 ; A 257 (D21) |  | **S at proposed par (21)** | 4 lasers on 28 × 28; best win on day 21; **adapted par 21** → S 287 (rechecked). |
| aw2:166 | Navy Vs. Air | 28 | — | lost D42-58 |  | **by hand** |  |
| aw2:167 | Rain of Fire | 22 | — | lost D34-52 |  | **by hand** |  |
| aw2:168 | Danger x 9 | 9 | S 300 (D9), Hard seed 2 | lost D9 ; S 300 (D9) ; lost D9 |  | **S proven** |  |
| aw2:169 | Great Sea Battle | 25 | — | cap D76 ×3 |  | **by hand** | Break the seams under the fire of 13 cannons and the factory; 0.8 s per move (1 h for 3 games). Before step 4c, Black Hole broke its seam (B 200 on day 5). |
| aw2:170 | Hot Pursuit | 21 | — | cap D64 ×3 |  | **by hand** | 1.1 s per move (83 min for 3 games); measured before the seam fix. |
| aw2:171 | Final Front | 25 | — | lost D30 (1 seed) |  | **by hand** | Destroy the Deathray in 30 days; 0.6 s per move, a single seed. |

## AW2, Hard Campaign (34 missions)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

> **Proposed pars, not applied** (decision of the orchestrator, night of 29 to 30/10, to be confirmed by the owner):
> the "adapted pars" in this table are **proposals** from `apps/web/src/game/rank-adjust.ts` (`confirmed` absent):
> the game still scores with the original par. At the game's par, the "S at proposed par" missions are therefore
> missions **to be proven by hand**; the owner ticks `confirmed: true` on the ones he keeps.

Measured on 30/10/2026 (step 4c), same conditions; Hard robot (3 seeds), then Impossible **a single seed**
on the failures (reduced to fit the computing time), except the slow maps and the 8 replacement missions
(172-179, Hard only). The AW2 Advance Campaign clearly exceeds the robot: it loses 31 missions out of 34,
Impossible included.

**Summary** (proposed pars not applied since step 4d): **S proven: 0** at the game's par, **1 at proposed par** (Tanks!!!, 7 → 10, not applied); **robot: 33** (wins without S:
Reclamation B 206, Orange Dawn C 166; no win: 31). No further adapted par: everywhere else the robot loses or power and technique are lacking.

| Mission | Name | Par (game) | Hard robot (seeds 1, 2, 3) | Impossible robot (seed 1) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw2:146:hard | Toy Box | 27 | lost D18 ; lost D38 ; lost D20 | lost D28 | robot | The robot keeps 5,000 to 11,000 G without buying. |
| aw2:147:hard | Tanks!!! | 7 | S 285 (D10, 100/100/85) ; lost D17 ; S 292 (D10, 100/100/92) at adapted par |  | **S at proposed par (10)** | At the game's par: A 271 and A 278 (D10). |
| aw2:148:hard | Reclamation | 20 | B 206 (D39, 69/61/76) ; cap D61 ; cap D61 |  | robot | War of attrition; both sides keep 8,000 to 13,000 G. |
| aw2:149:hard | T Minus 15 | 12 | lost D15 ×3 | lost D15 | robot |  |
| aw2:150:hard | Two-Week Test | 15 | lost D11-14 | lost D14 | robot |  |
| aw2:151:hard | Nature Walk | 14 | lost D11-23 | lost D13 | robot |  |
| aw2:152:hard | Neotanks!? | 14 | lost D15 ×3 | lost D15 | robot |  |
| aw2:153:hard | Factory Blues | 21 | lost D7-12 | lost D8 | robot | Before step 4c: B 200 on day 3 (Black Hole broke its seam). |
| aw2:154:hard | Silo Scramble | 18 | lost D43 ; cap D55 ; lost D53 |  | robot | Lent (0,3 s par coup). |
| aw2:155:hard | Show Stopper | 38 | lost D5-6 | lost D6 | robot |  |
| aw2:156:hard | Sensei's Return | 27 | lost D25-50 | lost D28 | robot |  |
| aw2:157:hard | Duty & Honor | 17 | lost D11 ×3 | lost D10 | robot |  |
| aw2:158:hard | A Mirror Darkly | 9 | lost D4-5 | lost D5 | robot |  |
| aw2:159:hard | Foul Play | 13 | lost D9-13 |  | robot |  |
| aw2:160:hard | Sea of Hope | 18 | lost D18 ×3 | lost D18 | robot |  |
| aw2:161:hard | The Hunt's End | 25 | lost D24-29 | lost D23 | robot | Before step 4c: B 200 on day 2 (Black Hole broke its seam). |
| aw2:162:hard | Sea Fortress | 10 | lost D6-7 | lost D9 | robot |  |
| aw2:163:hard | Drake's Dilemma | 16 | lost D30 ; cap D49 ; cap D49 |  | robot |  |
| aw2:164:hard | Sinking Feeling | 15 | lost D17 ×3 | lost D17 | robot |  |
| aw2:165:hard | To the Rescue | 11 | cap D34 ×3 |  | robot | 0,7 s par coup. |
| aw2:166:hard | Navy Vs. Air | 28 | lost D36-55 | lost D48 | robot |  |
| aw2:167:hard | Rain of Fire | 21 | lost D20-23 | lost D19 | robot |  |
| aw2:168:hard | Danger x 9 | 9 | lost D9 ×3 | lost D9 | robot |  |
| aw2:169:hard | Great Sea Battle | 21 | not remeasured |  | robot | Stopped (≈ 1 h more of computing); before step 4c: B 200-230 on day 5, Black Hole broke its seam. |
| aw2:170:hard | Hot Pursuit | 20 | cap D61 ; lost D29 ; lost D36 |  | robot | 0.8 s per move; measured before the seam fix. |
| aw2:171:hard | Final Front | 30 | lost D30 ×3 |  | robot | Measured before the seam fix. |
| aw2:172:hard | Border Skirmish | 9 | lost D6-9 | lost D6 | robot |  |
| aw2:173:hard | Orange Dawn | 34 | cap D103 ; C 166 (D97, 39/36/91) ; cap D103 |  | robot | Laser in the centre; 0.4 s per move. |
| aw2:174:hard | Andy's Time | 17 | lost D47 ; cap D52 ; cap D52 |  | robot |  |
| aw2:175:hard | Mountain Ops | 23 | lost D36-54 |  | robot |  |
| aw2:176:hard | Sea for All | 12 | lost D11-14 |  | robot | Airports and ports only; both sides buy only one unit per day (DS purchase steps). |
| aw2:177:hard | POW Rescue | 22 | lost D15-17 |  | robot |  |
| aw2:178:hard | Test of Time | 7 | lost D5-7 |  | robot |  |
| aw2:179:hard | Liberation | 15 | lost D13-15 |  | robot |  |


## Step 4d: fixes (AW1, DS War Room)

Fidelity defects found by examining the lost or absurd AW1 games (`VERBOSE`, move-by-move probe) and the AW1
disassembly (address details in `docs/research/README.md`), each with its test:

1. **No S in AW1 training**: the rank (0x0803978C) gives 5 (S) only outside game mode 0, which the "Field
   Training" entry of the menu sets (0x08038900); training therefore caps at **A** (the training gold medal
   requires A on the 14 maps, the War Room one S on the 20). `rankOf` reproduces it
   (`apps/web/test/score.test.ts`). The "S 999" of Troop Orders at step 4a is an A.
2. **CO Powers cut off in training**: `settings+7` opens the CO Power meter and menu; game setup turns it on
   only in War Room and versus; the campaign scripts turn it on, the training ones never do. The 14 training
   maps are played without CO Powers (`powerLocked` of each army, reader v17).
3. **Enigma: Sturm's CO Power blocked**: its script sets Sturm's meter to −1 (0x0803804C), which the game never
   fills again (normal and Advance Campaign): `MapDef.players[].powerLocked`, the engine never charges a
   negative meter (`packages/engine/test/meter.test.ts`). Effect on the bench: none (Enigma stays lost).
4. **Advance Campaign fog**: the Advance Campaign branch of six scripts turns the fog on (Kanbei's Error?,
   Wings of Victory! ×2, Battle Mystery! (2nd), Enigma, Rivals!); these hard missions were played without
   fog.
5. **Olaf's army given to the player** in Troop Orders, Terrain Intel and Base Capture (controller 1, "player"
   state at the start of the turn, 0x08035034): this was already the case in the client (`RomMission.humans`),
   but the bench had it played by the robot **in order to win** against the player (Base Capture "lost", Troop
   Orders won on day 3 because Olaf's infantry, played by the robot, came into contact). The bench now only
   passes the turns of an enemy army given to the player.
6. **DS War Room second fronts**: "Jelly Island DS", "Whiplash DS", "Silo Nation DS", "Risky Duo DS" and "Helix
   DS" (category 8, par 1) are the second maps of the five two-front battles of the War Room (178-182): no rank of
   their own, like the campaign's second fronts.

Reader: `ROM_READER_VERSION` 15 → 17 (extraction golden reference: only the AW1 and DS missions change at equal
version); engine: `powerLocked` (optional field), replay golden reference identical; AI unchanged. Verified with no
discrepancy: the AW1 formula (`5 × speed + 2 × power + 3 × technique`, cap 999, 0x08024880), speed (0x080248BC,
Advance Campaign par taken from its table), power (0x08024944: units had by the enemy teams, turn record × 1000,
Special Intel and Advance Campaign at 100), technique (0x08024A1C: bonus 20 in campaign mode, 10 elsewhere, 100 in
Advance Campaign), only the losses and units of the scored player; AW1 allies: only The Final Battle! gives its
allies to the player (Andy Times Two! puts Eagle on the computer, controller 2), as the reader reads it.

**Why so many failures**: the AW1 missions were tuned against the AW1 AI, much more passive; Endless Wars plays
the DS AI in Normal (decision A1). The logs examined show no other defect: the robot lets its HQ be taken (Max's
Folly?: an infantry takes it on day 4 under the nose of three Tanks), loses the race for the 12 properties of
Blizzard Battle! (Olaf has them on day 6), hoards its funds (Enigma: 20,000 to 29,000 G unspent), scatters its
purchases (Rivals!), does not finish off a weakened army (Air Ace!, Battle Mystery!: games with no winner at the
cap). Not verified: the rounding of AW1 repairs (the engine repairs like DS, at displayed HP + 2); the rain that
ends the Climate Status demonstration (probably on the first day) is not reproduced.

## AW1, campaign (34 missions)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

Measured on 30/10/2026 (step 4d), engine and reader of step 4d (Enigma: Sturm's CO Power blocked; Hard rerun). Hard
robot (3 seeds, cap 3 × par), then Impossible (3 seeds) on all the missions without S. AW1 rank: S ≥ 950 with `5 ×
speed + 2 × power + 3 × technique`; speed weighs 5: at the game's par, technique ≥ 84 is still needed (speed and
power at 100), and one day late on a par of 7 already costs 25 points.

**Summary**: **S proven: 1** (Captain Drake! (2nd), S 980 on day 8); **S at proposed par: 7** (proposals not
applied, so by hand at the game's par: Gunfighter! 10 → 14, Olaf's Navy 7 → 9, Max Strikes! (2nd) 5 → 7, History
Lesson! 9 → 12, Naval Clash! (3rd) 10 → 20, Battle Mystery! (1st) 9 → 25, Andy Times Two! 5 → 7; each time the best
day of a win whose S is missed only on speed, computed with `missionScore`); **by hand: 26**, of which 8 won
without S, technique being short (It's War! C 517, Olaf's Sea Strike! B 707, Sniper! B 807, Sami's Debut! A 949 — 1
point short, Kanbei Arrives! C 607, Divide & Conquer! A 912, Naval Clash! (2nd) B 776, Wings of Victory! (2nd) B
712) and 18 never won by the robot.

| Mission | Name | Par (game) | Hard robot (seeds 1, 2, 3) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:129 | It's War! | 8 | lost D10 ; C 517 (D21, 46/100/29) ; lost D10 | cap D25 ; lost D14 ; lost D22 | by hand | First mission; 15 units on each side, no base: the robot loses its armoured units one by one. |
| aw1:130 | Gunfighter! | 10 | B 769 (D19) ; B 754 (D19) ; B 798 (D18) | A 935 (D14, 87/100/100) ; A 863 (D14) ; A 896 (D14) | **S at proposed par 14** | No losses on day 14: S 999 at par 14. |
| aw1:131 | Air Ace! | 6 | cap D19 ×3 | cap D19 ×3 | by hand | The robot gains the upper hand (16 properties against 5) but does not finish Eagle before the cap. |
| aw1:132 | Max Strikes! | 7 | cap D22 ×3 | cap D22 ×3 | by hand | Games with no winner. |
| aw1:133 | Max's Folly? | 6 | lost D11 ; lost D4 ; lost D4 | lost D7 ; lost D4 ; lost D4 | by hand | The player's HQ (8,6) is in the middle of the enemy cities: an infantry takes it on day 4; the robot does not prevent it. |
| aw1:134 | Olaf's Navy | 7 | B 839 (D10) ; B 791 (D13) ; B 814 (D8, 96/71/64) | A 922 (D9, 91/100/89) ; A 890 (D11) ; B 687 (D14) | **S at proposed par 9** | Fog; S 967 at par 9. |
| aw1:135 | Olaf's Sea Strike! | 9 | cap D28 ×3 | cap ; cap ; B 707 (D19, 63/100/64) | by hand | Technique 64: 892 at the par of day 19. |
| aw1:136 | Max Strikes! | 5 | C 580 (D14) ; C 610 (D15) ; cap D16 | B 817 (D10) ; B 800 (D11) ; A 935 (D7, 87/100/100) | **S at proposed par 7** | No losses on day 7: S 999 at par 7. |
| aw1:137 | Sniper! | 7 | cap ; C 536 (D20) ; B 736 (D14) | B 652 (D16) ; lost D15 ; B 807 (D12, 77/100/74) | by hand | Technique 74: 922 at the par of day 12. |
| aw1:138 | Blizzard Battle! | 6 | lost D6 ×3 | lost D6 ×3 | by hand | Objective of 12 properties (read from the ROM, for both sides: 0x08028A14): Olaf has them on day 6 (APC, purchases); his cities would have to be retaken or blocked. |
| aw1:139 | History Lesson! | 9 | B 742 (D22) ; A 855 (D17) ; cap D28 | A 910 (D14) ; A 945 (D12, 89/100/100) ; cap D28 | **S at proposed par 12** | No losses on day 12: S 999 at par 12. |
| aw1:140 | Sami's Debut! | 9 | B 824 (D16) ; lost D7 ; lost D9 | A 857 (D15) ; lost D17 ; A 949 (D7, 100/100/83) | by hand | **1 point short of S** on day 7 (technique 83): the par has nothing to do with it. |
| aw1:141 | Kanbei Arrives! | 5 | C 597 (D13) ; cap ; cap | C 607 (D15, 34/100/79) ; cap ; cap | by hand | Technique 54-79. |
| aw1:142 | Mighty Kanbei! | 7 | lost D8 ; lost D5 ; lost D8 | lost D15 ; lost D8 ; lost D9 | by hand |  |
| aw1:143 | Kanbei's Error? | 10 | lost D7 ; lost D10 ; lost D10 | lost D9 ; lost D15 ; lost D10 | by hand | Objective of 15 properties: Kanbei gets there first. |
| aw1:144 | Divide & Conquer! | 12 | A 897 (D15) ; A 912 (D14, 95/100/79) ; cap D37 | B 830 (D18) ; B 722 (D17) ; cap D37 | by hand | Technique 79: 937 at the par of day 14. |
| aw1:145 | Sami Marches On! | 10 | lost D9 ; lost D10 ; lost D11 | lost D8 ; lost D9 ; lost D11 | by hand | Objective of 16 properties, fog. |
| aw1:146 | Sonja's Goal! | 14 | lost D16 ; lost D27 ; lost D30 | lost D41 ; lost D28 ; cap D43 | by hand |  |
| aw1:147 | Captain Drake! | 11 | lost D12 ; lost D22 ; lost D8 | lost D10 ; cap D34 ; lost D8 | by hand | Objective of 12 properties. |
| aw1:148 | Captain Drake! | 7 | S 980 (D8, 96/100/100) ; B 770 (D13) ; B 746 (D13) |  | **S proven** |  |
| aw1:149 | Captain Drake! | 12 | lost D13 ; lost D7 ; lost D12 | lost D14 ; lost D7 ; lost D11 | by hand | Objective of 15 properties, fog. |
| aw1:150 | Naval Clash! | 10 | lost D9 ; lost D8 ; lost D6 | lost D9 ; lost D8 ; cap D31 | by hand |  |
| aw1:151 | Naval Clash! | 12 | B 776 (D21, 75/100/67) ; lost D27 ; cap D37 | B 700 (D25) ; lost D17 ; B 711 (D26) | by hand | Technique 60-67. |
| aw1:152 | Naval Clash! | 10 | B 796 (D20, 67/100/87) ; cap D31 ; C 479 (D26) | cap D31 ; B 822 (D16, 80/100/74) ; cap D31 | **S at proposed par 20** | S 961 at par 20 (the win on day 16 lacks technique). |
| aw1:153 | Wings of Victory! | 7 | lost D12 ; lost D7 ; lost D10 | lost D11 ; lost D8 ; lost D12 | by hand |  |
| aw1:154 | Wings of Victory! | 7 | lost D6 ; lost D9 ; lost D12 | lost D18 ; B 712 (D14, 67/100/59) ; lost D16 | by hand | Technique 59. |
| aw1:155 | Wings of Victory! | 8 | lost D11 ; lost D9 ; lost D6 | lost D8 ; lost D8 ; lost D9 | by hand |  |
| aw1:156 | Battle Mystery! | 9 | B 685 (D25, 41/90/100) ; cap D28 ; cap D28 | cap D28 ×3 | **S at proposed par 25** | Only win on day 25 (S 980 at par 25): weak proposal (close to 3 × par). |
| aw1:157 | Battle Mystery! | 9 | lost D16 ; lost D22 ; cap D28 | cap D28 ×3 | by hand |  |
| aw1:158 | Battle Mystery! | 8 | cap D25 ×3 | cap D25 ×3 | by hand |  |
| aw1:159 | Andy Times Two! | 5 | cap D16 ; A 904 (D7, 87/95/93) ; cap D16 | cap D16 ; A 904 (D7) ; cap D16 | **S at proposed par 7** | Eagle allied, on the computer (script: controller 2); S 969 at par 7. |
| aw1:160 | Enigma | 16 | lost D10 ; lost D14 ; lost D12 | lost D10 ; lost D18 ; lost D21 | by hand | Sturm's CO Power blocked (step 4d); the robot keeps 20,000 to 29,000 G without buying and collapses. |
| aw1:161 | The Final Battle! | 14 | lost D14 ; lost D14 ; lost D20 | lost D24 ; lost D19 ; lost D26 | by hand | Three armies on the robot (allies given to the player, units according to the CO) against Sturm and his meteor; 0.3 s per move on Hard, 0.9 s on Impossible. |
| aw1:162 | Rivals! | 20 | lost D15 ; lost D14 ; lost D22 | lost D19 ; lost D15 ; lost D18 | by hand | Game with bases: Eagle doubles his properties (32 against 9); the robot scatters its purchases. |

## AW1, Advance Campaign (34 missions)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

Measured on 30/10/2026 (step 4d), same conditions (Advance Campaign branch fog read); Hard robot (3 seeds), then
Impossible (**a single seed**, except The Final Battle!, too slow). In Advance Campaign, power and technique are
worth 100 (0x08024944, 0x08024A1C): total = 500 + 5 × speed, so S requires a win at par, give or take a day.

**Summary**: **S proven: 0**; **S at proposed par: 1** (Max Strikes! (2nd) 4 → 10, not applied); **robot: 33** (no
win). The Advance Campaign crushes the robot (defeats from days 4 to 6: five of Eagle's Bombers in Sami's Debut!,
HQ taken in Max's Folly?), Impossible included: this is its limit, not an impossible S.

| Mission | Name | Par (game) | Hard robot (seeds 1, 2, 3) | Impossible robot (seed 1) | Status |
| --- | --- | --- | --- | --- | --- |
| aw1:129:hard | It's War! | 5 | lost D5 ; lost D6 ; lost D5 | lost D6 | robot |
| aw1:130:hard | Gunfighter! | 10 | lost D6 ×3 | lost D12 | robot |
| aw1:131:hard | Air Ace! | 5 | cap D16 ; cap D16 ; lost D10 | cap D16 | robot |
| aw1:132:hard | Max Strikes! | 5 | lost D13 ; cap D16 ; lost D14 | cap D16 | robot |
| aw1:133:hard | Max's Folly? | 6 | lost D4 ×3 | lost D4 | robot |
| aw1:134:hard | Olaf's Navy | 5 | lost D10 ; lost D6 ; lost D7 | lost D10 | robot |
| aw1:135:hard | Olaf's Sea Strike! | 9 | cap D28 ×3 | cap D28 | robot |
| aw1:136:hard | Max Strikes! | 4 | B 750 (D10, 50/100/100) ; cap D13 ; B 750 (D10, 50/100/100) | cap D13 | **S at proposed par 10** |
| aw1:137:hard | Sniper! | 4 | lost D10 ; lost D7 ; lost D9 | lost D7 | robot |
| aw1:138:hard | Blizzard Battle! | 8 | lost D4 ; lost D3 ; lost D5 | lost D4 | robot |
| aw1:139:hard | History Lesson! | 4 | lost D9 ; lost D9 ; lost D8 | lost D10 | robot |
| aw1:140:hard | Sami's Debut! | 14 | lost D4 ; lost D5 ; lost D5 | lost D5 | robot |
| aw1:141:hard | Kanbei Arrives! | 4 | lost D5 ; lost D5 ; lost D7 | lost D6 | robot |
| aw1:142:hard | Mighty Kanbei! | 6 | lost D6 ; lost D7 ; lost D6 | lost D8 | robot |
| aw1:143:hard | Kanbei's Error? | 9 | lost D6 ; lost D6 ; lost D7 | lost D6 | robot |
| aw1:144:hard | Divide & Conquer! | 7 | lost D6 ; lost D8 ; lost D13 | lost D6 | robot |
| aw1:145:hard | Sami Marches On! | 6 | lost D4 ×3 | lost D4 | robot |
| aw1:146:hard | Sonja's Goal! | 7 | lost D6 ; lost D7 ; lost D8 | lost D13 | robot |
| aw1:147:hard | Captain Drake! | 11 | lost D11 ; lost D15 ; lost D12 | lost D16 | robot |
| aw1:148:hard | Captain Drake! | 4 | cap D13 ×3 | cap D13 | robot |
| aw1:149:hard | Captain Drake! | 9 | lost D8 ; lost D9 ; lost D6 | lost D8 | robot |
| aw1:150:hard | Naval Clash! | 10 | lost D6 ; lost D6 ; lost D8 | lost D6 | robot |
| aw1:151:hard | Naval Clash! | 6 | cap D19 ; cap D19 ; lost D18 | cap D19 | robot |
| aw1:152:hard | Naval Clash! | 10 | lost D20 ; cap D31 ; cap D31 | lost D12 | robot |
| aw1:153:hard | Wings of Victory! | 7 | lost D7 ; lost D7 ; lost D9 | lost D7 | robot |
| aw1:154:hard | Wings of Victory! | 6 | lost D12 ; lost D9 ; lost D8 | lost D7 | robot |
| aw1:155:hard | Wings of Victory! | 5 | lost D8 ; lost D5 ; lost D5 | lost D5 | robot |
| aw1:156:hard | Battle Mystery! | 4 | cap D13 ×3 | cap D13 | robot |
| aw1:157:hard | Battle Mystery! | 7 | lost D17 ; lost D21 ; cap D22 | lost D19 | robot |
| aw1:158:hard | Battle Mystery! | 8 | cap D25 ; lost D12 ; cap D25 | lost D10 | robot |
| aw1:159:hard | Andy Times Two! | 5 | lost D8 ; lost D6 ; cap D16 | lost D9 | robot |
| aw1:160:hard | Enigma | 21 | lost D12 ; lost D13 ; lost D12 | lost D11 | robot |
| aw1:161:hard | The Final Battle! | 10 | lost D13 ; lost D12 ; lost D10 | not measured (slow) | robot |
| aw1:162:hard | Rivals! | 25 | lost D9 ; lost D5 ; lost D5 | lost D6 | robot |

## AW1, training (14 maps)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

Measured on 30/10/2026 (step 4d) with fixes 1, 2 and 5 (no S, no CO Powers, Olaf's army given to the player in the
first three maps); Hard then Impossible robot, 3 seeds each, cap 3 × par. **The game's best rank is A** (≥ 850):
that is what is sought here; technique takes the bonus 10 there.

**Summary**: **A proven: 7** (Troop Orders, Terrain Intel, Base Capture, Copter Tactics, Dogfights, Naval Forces, Fog
of War); **A at proposed par: 2** (not applied: APC ABCs 6 → 10, Special Intel 3 → 7); **by hand: 5**, never won by
the robot (Unit Repair, Tank Ops, Air Assault, Air Defense, Climate Status: equal armies, tuned for the AW1 AI,
against the DS AI).

| Mission | Name | Par (game) | Hard robot (seeds 1, 2, 3) | Impossible robot (seeds 1, 2, 3) | Status | Analysis |
| --- | --- | --- | --- | --- | --- | --- |
| aw1:115 | Troop Orders | 3 | B 835 (D6, 67/100/100) ×3 | B 835 (D6) ×3 | **A proven** | Olaf's army belongs to the player (controller 1): passing its turns, win on day 6 (B); by moving its two infantry into contact (what the robot playing it did at step 4a), win with no losses on day 3: 999, **A** (S does not exist in training). The line of `packages/ai/test/ds/troop-orders.test.ts` (Olaf on the AI) wins on day 5: A. |
| aw1:116 | Terrain Intel | 3 | A 945 (D4, 89/100/100) ×3 | A 945 (D4) ×3 | **A proven** | Olaf's army given to the player, turns passed. |
| aw1:117 | Base Capture | 9 | A 985 (D10) ; A 947 (D11) ; A 999 (D9) | A 985 (D10) ; A 999 (D9) ; B 800 (D8, 100/0/100) | **A proven** | Olaf's army given to the player (at step 4a, the robot played it to win: "defeats"). |
| aw1:118 | Unit Repair | 5 | lost D6 ; lost D5 ; lost D7 | lost D8 ; lost D6 ; lost D6 | by hand | Two wounded Tanks to repair on the cities; the computer's full-HP Tanks finish them off. |
| aw1:119 | APC ABCs | 6 | B 763 (D11) ; lost D14 ; lost D12 | B 821 (D10, 78/100/77) ; lost D11 ; C 469 (D18) | **A at proposed par 10** | A 931 at par 10. |
| aw1:120 | Tank Ops | 7 | lost D8 ; lost D9 ; lost D9 | lost D11 ×3 | by hand |  |
| aw1:121 | Copter Tactics | 3 | A 999 (D3) ; A 861 (D3) ; A 999 (D3) | A 999 (D3) ; A 915 (D3) ; A 999 (D3) | **A proven** |  |
| aw1:122 | Air Assault | 7 | lost D12 ; lost D6 ; lost D7 | lost D7 ; lost D6 ; lost D6 | by hand |  |
| aw1:123 | Air Defense | 5 | lost D7 ; lost D9 ; lost D10 | lost D10 ; cap D16 ; cap D16 | by hand |  |
| aw1:124 | Dogfights | 3 | A 999 (D3) ; A 890 (D5) ; A 945 (D4) | A 945 (D4) ; A 930 (D4) ; A 945 (D4) | **A proven** |  |
| aw1:125 | Naval Forces | 7 | A 886 (D9) ; cap D22 ; B 754 (D16) | cap D22 ; B 832 (D14) ; A 912 (D10) | **A proven** |  |
| aw1:126 | Climate Status | 8 | lost D6 ; lost D7 ; lost D7 | lost D9 ; cap D25 ; lost D8 | by hand | The script's demonstration (Olaf's CO Power, fair weather, rain) is not replayed; CO Powers cut off afterwards, as in the game. |
| aw1:127 | Fog of War | 6 | A 852 (D8) ; A 930 (D7) ; A 957 (D7) | B 825 (D8) ; A 930 (D7) ; A 876 (D8) | **A proven** |  |
| aw1:128 | Special Intel | 3 | B 695 (D8) ; B 716 (D8) ; B 765 (D7, 56/100/95) | B 695 ; B 716 ; B 725 (D8) | **A at proposed par 7** | One unit on each side in the fog, power counted as 100 (0x08024944): finding it takes the robot 7 days; A 985 at par 7. |


## War Rooms (DS, AW2, AW1)

Measured on 30/10/2026 (step 4d). Large maps with no starting units (except Missile Plains and Long Road): a Hard
robot costs 5 to 30 min per game there (up to 1.6 s per move on Mial's Hope, 45 × 28). **Reduction** (budget ≈ 3
h for AW1 and the War Rooms): **a single seed** (two on the first maps measured) and **cap 2 × par** instead of 3
× par; a cap of 2 × par hides no S (it requires a win before 1.6 × par in DS and AW2, speed ≥ 80, and before 1.3
× par in AW1), only late A to C wins. Then Impossible (a single seed) on a few small lost maps. The War Room has
no campaign technique bonus (10). Columns: players, game par; "cap" = no winner at the cap.

**Why the robot loses there**: the logs examined (AW1 and AW2 Land's End lost on day 8, Max's Folly?) show the
same hole: an enemy infantry, often dropped by a T-Copter, takes the robot's HQ, which it does not guard;
elsewhere, wars of attrition where the computer (the map's CO, DS AI) captures faster. No defect found in Normal
or the engine. In the original games, the AW1 War Room medal requires S on the 20 maps: S is attainable there
against the AW1 AI.


### DS War Room (44 ranked maps)

**Summary**: **S proven: 2** (Spann Island, Duo Falls); **S at proposed par: 2** (not applied: Sole Harbor 18 → 28, Pivot Isle 15 → 22); **by hand: 33** (5 won without S: Moji Island A, Kita Straight A, Rivers Four A, Nest Egg A, Fortress Isle B; 28 never won); **not measured: 7** (Bounty River to Lost Basin, 149-155: the slowest, Bounty River, exceeded 30 min for one game). The five second fronts (183-187) no longer have a rank.

| Mission | Name | Size | Players | Par (game) | Hard robot | Impossible robot (1 seed, 2 × par) | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| awds:139 | Spann Island | 16x12 | 2 | 12 | S 295 (D13, 98/100/97) ; A 263 (D18, 84/100/79) (2 seeds, 3 × par) |  | **S proven** |
| awds:140 | Moji Island | 26x22 | 2 | 16 | A 254 (D26, 80/100/74) ; A 260 (D24, 84/100/76) (2 seeds, 3 × par) |  | by hand |
| awds:141 | Duo Falls | 33x13 | 2 | 16 | S 293 (D16, 100/100/93) ; A 275 (D18, 96/100/79) (2 seeds, 3 × par) |  | **S proven** |
| awds:142 | Sole Harbor | 22x15 | 2 | 18 | A 264 (D28, 82/100/82) ; C 190 (D35, 69/54/67) (2 seeds, 2 × par) |  | **S at proposed par 28** |
| awds:143 | Pivot Isle | 21x14 | 2 | 15 | A 270 (D22, 85/100/85) (1 seed, 2 × par) |  | **S at proposed par 22** |
| awds:144 | Land's End | 32x27 | 2 | 15 | cap D31 (1 seed, 2 × par) |  | by hand (never won) |
| awds:145 | Kita Straight | 27x35 | 2 | 25 | A 259 (D33, 90/91/78) (1 seed, 2 × par) |  | by hand |
| awds:146 | Point Stormy | 25x22 | 2 | 20 | lost D40 (1 seed, 2 × par) |  | by hand (never won) |
| awds:147 | Ridge Island | 19x16 | 2 | 12 | cap D25 (1 seed, 2 × par) | cap D25 | by hand (never won) |
| awds:148 | Mial's Hope | 45x28 | 2 | 25 | cap D51 (1 seed, 2 × par) |  | by hand (never won) |
| awds:149 | Bounty River | 28x22 | 2 | 33 | not measured |  | not measured |
| awds:150 | Toil Ferry | 26x16 | 2 | 24 | not measured |  | not measured |
| awds:151 | Twin Isle | 22x16 | 2 | 27 | not measured |  | not measured |
| awds:152 | Dire Range | 37x25 | 2 | 32 | not measured |  | not measured |
| awds:153 | Egg Islands | 42x28 | 2 | 23 | not measured |  | not measured |
| awds:154 | Terra Maw | 32x28 | 2 | 32 | not measured |  | not measured |
| awds:155 | Lost Basin | 22x15 | 3 | 40 | not measured |  | not measured |
| awds:156 | Rivers Four | 25x16 | 3 | 28 | A 272 (D24, 100/98/74) (1 seed, 2 × par) |  | by hand |
| awds:157 | Ring Islands | 33x35 | 3 | 29 | lost D31 (1 seed, 2 × par) |  | by hand (never won) |
| awds:158 | Last Mission | 26x20 | 3 | 30 | lost D24 (1 seed, 2 × par) |  | by hand (never won) |
| awds:159 | Pay Dirt | 16x12 | 2 | 26 | lost D23 (1 seed, 2 × par) |  | by hand (never won) |
| awds:160 | Long Road | 15x20 | 2 | 24 | lost D44 (1 seed, 2 × par) |  | by hand (never won) |
| awds:161 | Nest Egg | 18x12 | 2 | 30 | A 267 (D29, 100/100/67) (1 seed, 2 × par) |  | by hand |
| awds:162 | The Trident | 19x19 | 2 | 22 | cap D45 (1 seed, 2 × par) |  | by hand (never won) |
| awds:163 | Banker Hills | 18x13 | 2 | 21 | lost D32 (1 seed, 2 × par) |  | by hand (never won) |
| awds:164 | Missile Plains | 20x20 | 2 | 15 | lost D7 ; lost D6 (2 seeds, 3 × par) |  | by hand (never won) |
| awds:165 | Stamp Islands | 27x22 | 3 | 22 | cap D45 (1 seed, 2 × par) |  | by hand (never won) |
| awds:166 | Risky Vale | 18x12 | 3 | 23 | lost D15 (1 seed, 2 × par) | lost D17 | by hand (never won) |
| awds:167 | The Ring | 19x18 | 4 | 35 | lost D34 (1 seed, 2 × par) |  | by hand (never won) |
| awds:168 | Strong Land | 18x12 | 4 | 30 | lost D22 (1 seed, 2 × par) |  | by hand (never won) |
| awds:169 | Little Lion | 18x18 | 2 | 28 | lost D26 (1 seed, 2 × par) |  | by hand (never won) |
| awds:170 | Megalopolis | 26x12 | 2 | 25 | lost D15 (1 seed, 2 × par) |  | by hand (never won) |
| awds:171 | Pipeline | 27x22 | 2 | 25 | lost D32 (1 seed, 2 × par) |  | by hand (never won) |
| awds:172 | Rabbit Island | 15x28 | 3 | 22 | cap D45 (1 seed, 2 × par) |  | by hand (never won) |
| awds:173 | Watery Downs | 24x12 | 3 | 34 | lost D37 (1 seed, 2 × par) |  | by hand (never won) |
| awds:174 | Fortress Isle | 27x17 | 3 | 20 | B 246 (D26, 90/79/77) (1 seed, 2 × par) |  | by hand |
| awds:175 | Treble Ridge | 16x12 | 4 | 20 | lost D29 (1 seed, 2 × par) |  | by hand (never won) |
| awds:176 | Four Acres | 26x26 | 4 | 26 | lost D40 (1 seed, 2 × par) |  | by hand (never won) |
| awds:177 | Final Battle | 16x12 | 4 | 13 | lost D9 (1 seed, 2 × par) |  | by hand (never won) |
| awds:178 | Jelly Island | 16x12 | 2 | 18 | cap D37 (1 seed, 2 × par) |  | by hand (never won) |
| awds:179 | Whiplash | 16x16 | 2 | 23 | lost D22 (1 seed, 2 × par) |  | by hand (never won) |
| awds:180 | Silo Nation | 20x12 | 2 | 18 | lost D29 (1 seed, 2 × par) |  | by hand (never won) |
| awds:181 | Risky Duo | 17x17 | 2 | 16 | lost D13 (1 seed, 2 × par) |  | by hand (never won) |
| awds:182 | Helix Peninsula | 20x20 | 2 | 22 | lost D22 (1 seed, 2 × par) |  | by hand (never won) |


### AW2 War Room (30 maps)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

**Summary**: **S proven: 0**; **S at proposed par: 1** (not applied: Moji Island 14 → 21); **by hand: 29** (2 won without S: Spann Island C, Duo Falls C; 27 never won).

| Mission | Name | Size | Players | Par (game) | Hard robot | Impossible robot (1 seed, 2 × par) | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw2:108 | Spann Island | 15x10 | 2 | 10 | C 198 (D26, 47/86/65) ; cap D31 (2 seeds, 3 × par) | cap D21 | by hand |
| aw2:109 | Moji Island | 26x22 | 2 | 14 | C 163 (D33, 55/48/60) ; A 272 (D21, 84/100/88) (2 seeds, 3 × par) |  | **S at proposed par 21** |
| aw2:110 | Duo Falls | 33x13 | 2 | 16 | lost D24 ; C 186 (D33, 65/64/57) (2 seeds, 3 × par) |  | by hand |
| aw2:111 | Sole Harbor | 22x15 | 2 | 18 | cap D37 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:112 | Pivot Isle | 21x14 | 2 | 15 | lost D23 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:113 | Land's End | 32x27 | 2 | 15 | lost D8 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:114 | Kita Straight | 27x35 | 2 | 25 | cap D51 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:115 | Point Stormy | 25x22 | 2 | 15 | lost D30 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:116 | Ridge Island | 19x16 | 2 | 12 | cap D25 (1 seed, 2 × par) | cap D25 | by hand (never won) |
| aw2:117 | Mial's Hope | 45x28 | 2 | 25 | cap D51 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:118 | Bounty River | 28x22 | 2 | 27 | cap D55 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:119 | Toil Ferry | 26x16 | 2 | 20 | lost D37 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:120 | Twin Isle | 22x16 | 2 | 20 | lost D19 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:121 | Dire Range | 37x25 | 2 | 32 | lost D50 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:122 | Egg Islands | 42x28 | 2 | 40 | lost D27 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:123 | Terra Maw | 32x28 | 2 | 32 | lost D12 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:124 | Stamp Islands | 27x22 | 3 | 15 | lost D27 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:125 | Rivers Four | 25x16 | 3 | 20 | lost D25 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:126 | Ring Islands | 33x35 | 3 | 26 | lost D26 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:127 | Last Mission | 26x20 | 3 | 30 | lost D15 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:128 | Pay Dirt | 16x12 | 2 | 22 | lost D16 (1 seed, 2 × par) | lost D15 | by hand (never won) |
| aw2:129 | Long Road | 15x20 | 2 | 24 | cap D49 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:130 | Nest Egg | 18x11 | 2 | 30 | lost D23 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:131 | The Trident | 19x19 | 2 | 25 | cap D51 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:132 | Banker Hills | 18x13 | 2 | 21 | lost D15 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:133 | Missile Plains | 20x20 | 2 | 15 | lost D5 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:134 | Lost Basin | 22x15 | 3 | 40 | lost D49 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:135 | Risky Vale | 18x12 | 3 | 23 | lost D7 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:136 | The Ring | 19x18 | 4 | 35 | cap D71 (1 seed, 2 × par) |  | by hand (never won) |
| aw2:137 | Strong Land | 18x12 | 4 | 30 | lost D27 (1 seed, 2 × par) |  | by hand (never won) |


### AW1 War Room (20 maps)

> **Measured against the Dual Strike AI** (before session 57): outdated for AW1 and AW2, replaced by the section "Session 57: remeasurement against the GBA AI". Kept for history.

**Summary**: **S proven: 0**; **by hand: 20** (one win: Spann Island, B 796 on day 19 by Impossible, technique 82: 946 at the par of day 19, 4 points short of S; 19 never won). The AW1 War Room medal requires S on the 20 maps: attainable against the AW1 AI, not shown by the robot against the DS one.

| Mission | Name | Size | Players | Par (game) | Hard robot | Impossible robot (1 seed, 2 × par) | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| aw1:95 | Spann Island | 15x10 | 2 | 10 | cap D31 ; cap D31 (2 seeds, 3 × par) | B 796 (D19, 70/100/82) | by hand |
| aw1:96 | Moji Island | 26x22 | 2 | 14 | cap D29 ; cap D29 (2 seeds, 2 × par) |  | by hand (never won) |
| aw1:97 | Duo Falls | 33x13 | 2 | 13 | cap D27 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:98 | Sole Harbor | 22x15 | 2 | 18 | lost D34 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:99 | Pivot Isle | 21x14 | 2 | 15 | lost D23 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:100 | Land's End | 32x27 | 2 | 12 | lost D8 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:101 | Kita Straight | 27x35 | 2 | 25 | cap D51 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:102 | Point Stormy | 25x22 | 2 | 15 | cap D31 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:103 | Ridge Island | 19x16 | 2 | 9 | cap D19 (1 seed, 2 × par) | cap D19 | by hand (never won) |
| aw1:104 | Mial's Hope | 45x28 | 2 | 14 | lost D25 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:105 | Bounty River | 28x22 | 2 | 22 | cap D45 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:106 | Toil Ferry | 26x16 | 2 | 17 | cap D35 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:107 | Twin Isle | 22x16 | 2 | 20 | lost D21 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:108 | Dire Range | 37x25 | 2 | 13 | lost D22 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:109 | Egg Islands | 42x28 | 2 | 22 | lost D24 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:110 | Terra Maw | 32x28 | 2 | 19 | lost D17 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:111 | Stamp Islands | 27x22 | 3 | 13 | cap D27 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:112 | Rivers Four | 25x16 | 3 | 20 | lost D21 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:113 | Ring Islands | 33x35 | 3 | 26 | lost D25 (1 seed, 2 × par) |  | by hand (never won) |
| aw1:114 | Last Mission | 26x20 | 3 | 30 | lost D14 (1 seed, 2 × par) |  | by hand (never won) |


## Still to measure (next agents)

> Session 57: the AW1 and AW2 lists below (games by hand, proposed pars) are those of the DS AI; the up-to-date figures are in the section "Session 57: remeasurement against the GBA AI".

- **DS War Room**: Bounty River, Toil Ferry, Twin Isle, Dire Range, Egg Islands, Terra Maw, Lost Basin (149-155), not
  measured (≥ 30 min per game); the War Rooms have only one seed (two on the first maps) and a cap of 2 × par;
  Impossible ran there only on 7 small maps;
- **robot**: it lets its HQ be taken (AW1, War Rooms); a "defend the HQ" move among the search candidates
  (`packages/ai/src/objective-moves.ts`, Hard level and above, golden reference and arena to be redone) would
  make the bench fairer before remeasuring AW1 and the War Rooms;
- **games by hand**: DS 9, AW2 26 (at the game's par), AW1 campaign 33, Advance Campaign 34, AW1 training 7 (5
  never won + 2 at proposed par), War Rooms 85;
- DS: Impossible on Hard Crystal Calamity, Pincer Strike and For the Future! (slow); AW2: Impossible on the slow
  maps (Silo Scramble, Foul Play, The Hunt's End, Drake's Dilemma, Hot Pursuit, Final Front) and on the Hard
  Campaign (only one seed done); Hard Great Sea Battle, Hot Pursuit and Hard Final Front after the seam fix;
- **owner's decisions**: proposed pars (`rank-adjust.ts`: DS Snow Hunters 20 (no proof), Hard Fog Rolls In 29, War
  Room Sole Harbor 28, Pivot Isle 22; AW2 Tanks!!! 10 and hard 10, Factory Blues 24, To the Rescue 21, War Room
  Moji Island 21; AW1 Gunfighter! 14, Olaf's Navy 9, Max Strikes! (2nd) 7 and Advance 10, History Lesson! 12, Naval
  Clash! (3rd) 20, Battle Mystery! (1st) 25, Andy Times Two! 7, training APC ABCs 10 and Special Intel 7); second
  fronts with no rank (DS campaign and War Room); Ring of Fire volcano; no S in AW1 training (game rule, contrary
  to "S everywhere"); Olaf's army given to the player in the first three AW1 training maps (game rule, already in
  the client).
