# Diagnosis: AW1 "It's War!" plays careful and long, even on Easy

Owner, 02/11/2026: on AW1 campaign mission 1, even on Easy, the computer gathers its troops in
order, keeps them out of the player's reach, puts its indirect units right behind its tanks and
plays very defensively; hard and long to beat.

## 1. Measured (rank bench, `apps/web/scripts/ranks.test.ts`)

The bench gained an `OPPONENT` variable (the computer's level, Normal by default) in this session.
Robot = level Hard (the strong player of `docs/research/ranks.md`), 3 seeds, cap 3 × par:

```
RANKS=1 GAME=aw1 MISSIONS=aw1:129,aw1:130 SEEDS=3 PLAYER=hard OPPONENT=normal|easy DAYS=3 npx vitest run scripts/ranks.test.ts
```

| mission (par) | against Normal | against Easy |
| --- | --- | --- |
| aw1:129 It's War! (8) | lost J10 ; C 517 (J21) ; lost J10 | lost J24 ; lost J11 ; lost J7 |
| aw1:130 Gunfighter! (10) | B 769 (J19) ; B 754 (J19) ; B 798 (J18) | B 772 (J19) ; B 787 (J19) ; A 857 (J14) |

Easy is **not easier** than Normal: the robot wins none of three games of It's War! against Easy
(one against Normal), and Gunfighter! ends at the same days. With `VERBOSE=1` (seed 1) the
computer's day 2 is 14 waits and 2 attacks against Normal and against Easy alike: it repositions
rather than advances; both games stall into long exchanges (It's War! has no factory, so neither
side can rebuild).

## 2. Why: the code that makes it hold back

Normal is Dual Strike's "General" behaviour for all three games (`packages/ai/src/levels.ts`,
decision A1 of 29/10), Easy is Dual Strike's "Defense" plus three handicaps.

1. **Danger limits on every move** (`ds/threat.ts` `addEnemyThreat`/`buildThreat`,
   `underLimits`): each unit gets a map of the biggest direct hit and the sum of indirect fire on
   every tile, and `ds/tiles.ts` `isSafeStop` → `moveTowardTile` only accepts tiles under the
   profile's limits for its type and CO. Units therefore stop on the edge of the player's reach:
   the "line out of my range". `moveToSafestTile` and `waitInPlace` (the end of every routine,
   `ds/units.ts` `orderSteps`) pick the least threatened tile when nothing else applies.
2. **Easy makes it worse**: `ds/context.ts` `limitsRoll` returns 0 for `defense`, the lowest
   limits of the profile (the most careful army possible); `ds/score.ts` `rejected` refuses every
   `COST_VALUE` trade for a Defense army; `ds/foot.ts` `unlessDefense` removes the soldiers' first
   attacks; `ds/objects.ts` `tooRisky` too. Its handicaps (`noPowers`, `plainBuys`, `maxBuyCost`)
   only weaken purchases and powers, which It's War! (no factory) does not have: on this map Easy
   is simply the most cautious Dual Strike army. The session-44 arena already measured it:
   "Défense seule 7/18 (Facile plus fort que Normal !)".
3. **Indirect units right behind the tanks**: indirect units fire only from where they stand
   (`fireInPlace`, phase before moving) and move in their own later phase (`moveIndirect`) to the
   safe tile nearest their order's goal: the first safe tiles behind the front.
4. **Careful trades**: `ds/score.ts` (`AiAttack_Score`: price-weighted value, refusal flags
   `HEAVY_HIT`, `TANK_VALUE`, `COST_VALUE`, `NO_CHIP`, safe-tile bonus) and repairs from 90 HP
   (`ds/service.ts`, `retreatToRepair`) make it trade only when it wins and pull hurt units back.
5. **AW1 units given Dual Strike orders**: AW1 maps carry no AI byte, so every placed unit draws an
   order 0-6 like a bought unit (`ds/profile.ts` `unitOrder`): the whole army moves toward enemies,
   properties or its HQ, in formation, under the danger limits.

## 3. What the original does instead (see `move.md`, `attack.md`, `aw1.md`)

On It's War! (Olaf, profile record 20): **[corrected 19/12/2026, lot E1: this section read the
placed units' mode from byte 9; AW1 keeps it in byte 10 (`aw1.md` § 2): of Olaf's 17 units only
4 are mode 0, 7 are mode 4 (they march on the player) and 6 mode 3]** the mode 0 units do not move
at all until an enemy enters their move-and-fire reach; then they attack whatever scores best in HP% dealt,
accepting any trade short of suicide (`row[0] = 100`); it is **never careful** (`row[1] = 0`),
artillery included; units only seek repairs under 20 HP. Foot soldiers still go capture. The
player meets a static army that charges piecemeal into his fire: the classic, easily lured GBA AI.

So the complaint is not a tuning matter: Normal plays another game's AI (more careful by design),
and Easy is defined as Dual Strike's most careful style. Both must change (`design.md`).

## 4. Dual Strike missions (Normal)

Nothing new found for Dual Strike: Normal there is the decompiled DS AI with its map orders,
profile sets, controllers and seams read from the ROM (sessions 43-44), with the deviations
already listed in `docs/PLAN.md` (stateless replay of phases, recomputed claims and wishes, team
vision in fog). The careful play is DS's own. Only Easy needs redefining for DS (`design.md` § 5).
