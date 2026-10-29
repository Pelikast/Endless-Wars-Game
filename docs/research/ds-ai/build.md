# AW Dual Strike AI: deployments (factory builds) and transports

Source: sturmds decompilation (CC0), `src/game/main/ai/*.c`. Data values below were read from the
AWRE ROM (`roms/AdvanceWars3.nds`, SHA-1 5a8d22d4..., identical to `config/AWRE/rom.sha1`) with a
throwaway script (the tables the AI needs are extracted by `packages/ai/scripts/ds-profiles.ts`).
"UNCLEAR" marks guesses. Unit type ids (enum UnitType): 0 none, 1 Inf, 2 Mech, 3 MdTank, 4 Megatank,
5 Tank, 6 Recon, 7 APC, 8 Neotank, 9 Piperunner, 10 Artillery, 11 Rockets, 12 Stealth, 13 Black Bomb,
14 AA, 15 Missiles, 16 Fighter, 17 Bomber, 18 Black Boat, 19 B-Copter, 20 T-Copter, 21 Battleship,
22 Cruiser, 23 Lander, 24 Sub, 25 Carrier, 26 Oozium (27 types).

Notation: `valuePerHp(t) = Unit_GetValuePerHp(player, t)` = cost/10 with CO cost modifier, so the
build cost tested everywhere is `cost(t) = valuePerHp(t) * 10` (funds). "own" = current player
(unit slots first+1 .. first+50); "team" = all players on the current player's team.

---------------------------------------------------------------------------------------------------
## 0. When builds happen

Builds happen **after all unit actions**, in AI state `AI_STATE_END_ACTIONS` (4), function
`AiTurn_RunEndActions` (ai_end_actions.c). The AI profile is rebuilt at the start of every AI turn
(`AiProfile_BuildForPlayer`, called from ai_turn_run.c), see section 2.

### 0.1 Frame loop and how many units per turn
`AiTurn_RunEndActions` each frame:
1. `AiBuild_BuyAtSite()` (ai_build_buy.c): if a build is queued (buildStep 1: scroll to site; 2:
   wait for scroll then buy) it advances it and returns. The unit is created here, so every later
   count (units of type, foot count, unk_07) already includes the units bought earlier this turn.
2. Otherwise loops over `AiBuildState.step` (0..9). **A step function that returns 1 has queued one
   build: the frame ends but `step` is NOT advanced**, so the same step runs again next frame and
   can build again. A step advances only when its function returns 0. So each step builds
   "as many as it can", one per frame.
3. Stop condition, checked before every step except step 0: `step != 0 && unk_07 >= 50` -> phase
   ends (state 5). `unk_07` = own unit count (set in step 0) + 1 per queued build
   (`AiTurn_QueueBuildAtSite`). This is the 50-unit cap.
4. After step 9 -> state 5 (end).

Between steps (after a step returns 0) `func_02093720` runs: `func_020937dc` (clears
`AiSiteGroup.unk_01` "used-up" marks) + `AiSites_ClearAllMarks` (site kind 0xfe/0xff -> 127). Sites
used for a build keep kind `SITE_KIND_SKIPPED` (0xfd) for the rest of the turn, so **one build per
factory per turn**; the number of builds is limited only by free factories, funds, the 50 cap and
each step's own rules.

### 0.2 The ten steps (order matters: earlier steps spend the money first)
| step | function | condition to run | builds |
|---|---|---|---|
| 0 | `AiEndActions_Start` + `AiEndActions_BuildThreatMaps` | always | nothing (setup) |
| 1 | `func_02091eb0` | always | Anti-Air for groups that need AA |
| 2 | `AiTurn_TrySiteAction` | skipped if `day == 1 && unk_07 == 0` | local counter-unit at threatened factories |
| 3 | `AiTurn_TryBuildFighter` | skipped if `day == 1 \|\| unk_07 == 0` | Fighter |
| 4 | `func_02091c54` | same as 3 | Cruiser at a port reached by enemy Subs |
| 5 | `AiTurn_TryBuildCruiser` | same as 3 | Cruiser |
| 6 | `AiTurn_TryBuildFootUnit` | always | Infantry / Mech |
| 7 | `func_02092134` | always, runs once | nothing: per site, distance to nearest own foot unit |
| 8 | `func_02090154` | always | T-Copter, Lander, Black Boat (x2 rules), APC |
| 9 | `func_02091904` | always | general build (`AiTurn_PickUnitToBuild`) |

(unk_07 == 0 at step 2/3 means "player has no unit at all and has built nothing yet".)
After step 8 finishes: `if (Ai_WantsBlackBomb(0)) func_0209b2b0(1)` (threat map for Black Bombs)
and `AiSite_ScorePiperunnerNeed()`.

### 0.3 Step 0: `AiEndActions_Start` (ai_build_buy.c)
- `recordCount = AiSites_Collect()` (ai_sites.c): one `AiSite` (12 bytes) per entry of the
  property list (`MAP_STATE->unk_6088`, map order) for which `Map_IsFreeDeployCity(x,y)`: no unit on
  the tile and `DeployCity(tile)` (UNCLEAR: presumably "a factory the current player owns"). Fields:
  `type = gTerrainFactoryKind[terrain]` (1 base, 2 airport, 3 port); terrain CITY counts as base
  (UNCLEAR: deployable city, e.g. special maps); kind=127, group=-1, unitBalance=0, enemyCount=0,
  enemyDistance=0xff, propertyMoves=0xff, unk_09=0xff, unk_0a=0xff, score=0.
- `slotCount = AiSites_BuildGroups()` (section 0.4).
- `unk_07 = own unit count`; `unk_0c` (repair reserve) = sum over own units that
  `Unit_CanRepairAt(unit,x,y)` (standing on a repair tile) of `AiUnit_GetRepairValue`:
  0 if hp >= 91, else `min(repairHp(player), 10 - shownHp) * valuePerHpNoPower(type)`; then
  `unk_0c = unk_0c * 3 >> 1`, minimum 1000. (`flag` = `AiPlayer_FrontCoNearerToSuper()==1` picks
  the CO slot for repair amount/cost.) This is a funds reserve for next turn's repairs.
- `savingTarget = 0`, `savingSkips = 2`.

### 0.4 Site groups: `AiSites_BuildGroups` and `AiSiteGroup_RateSurroundings` (ai_sites.c)
For each site (list order) without a group: Infantry flood fill with move 110 (=whole landmass).
Every site reached joins group `count`. Over the reached tiles:
- own-team unit: `threat -= 1` if armed (`GetUnitMaxRange != 0`); foot unit with hp >= 61 ->
  `skipFoot = 1`; AA or Fighter with hp >= 61 -> airCover.
- enemy unit not `Unit_IsHarmless` (unarmed with no cargo): `threat += 2`; ground non-foot ->
  enemyVehicle flag; air unit other than T-Copter -> enemyAir flag.
- property not owned by the team: `site.propertyMoves = min(rangeMap)` (Infantry move cost),
  `propertyCount++`.
- `skipFoot = 1` also if enemyVehicle or no unowned property reachable.
- `needAntiAir = enemyAir && !airCover`.
- `unk_03_2 = (AiSite_RateLandmass(firstSite) & 0x100) == 0 && (… & 0xff) != 0` (safe landmass without
  sea transport option).
Then `AiSiteGroup_RateSurroundings(group)`: for every site of the group:
- `enemyDistance` = min Manhattan distance (`Map_GetDistance`) to any enemy unit that
  `AiSite_UnitCanReach` accepts (base: ground units only if on the Infantry fill of the last fill,
  ships only if carrying cargo; port: ground units never; air always).
- within `R = profile.unk_08[8]` (7 in the normal mods) Manhattan, ground units only if a Tank fill
  of R move points from the site reaches them, skip harmless units: own-team unit
  `unitBalance -= 1`; enemy `unitBalance += 1` (port or foot unit) or `+= 2` (other), `enemyCount++`.
- `propertyMoves` filled again by an Infantry fill if still 0xff.

### 0.5 Site pickers (ai_site_pick.c). All skip `kind >= 0xfd` and `AiSite_NearUnguardedOozium`.
- `AiSite_PickFirst(type)`: first in list order.
- `AiSite_PickForBuild(type)`: if slotCount >= 2 `AiSite_PickInMostThreatenedGroup` (group with
  highest threat (> 0, strict, first wins), then `PickMostEnemies` in it; quirky retry, see source),
  else/then `PickMostEnemiesAnyGroup` (max enemyCount > 0, strict, first wins), then
  `PickNearestEnemyPenalized` (min enemyDistance, +255 for a base whose group has unk_03_2;
  strict, first wins), then `PickFirst`.
- `AiSite_PickForFootUnit()`: first group (list order) with `skipFoot == 0` and not used up ->
  base in that group with min `propertyMoves` (strict, first wins).
- `AiSite_PickNearestFoot(type)`: min `unk_09` (Infantry move cost from the site to the nearest own
  Inf/Mech, step 7). `PickNearestFootWithProperty`: same, only groups with propertyCount > 0.
- `AiSite_PickBestBalance()`: max `unitBalance` (> 0 required), any type.
- `AiSite_PickAirport()`: airport with threatMax < 40 and threatSum < 40 on its tile; max
  enemyCount, tie -> smaller enemyDistance, later site wins full ties (`>=`).
- `AiSite_PickPortForCruiser()` / `AiSite_PickPortAgainstSubs()`: see step 4/5.

---------------------------------------------------------------------------------------------------
## 1. Build decision

### 1.1 Step 1, Anti-Air: `func_02091eb0` (ai_sites.c)
Needs `gAiTurnState->domainsOwn & AI_DOMAIN_SEA` (4: owns a port or a ship. QUIRK: odd gate for AA,
but it is what the code does; `AiBuild_PickAntiAir` has the same gate), profile `units[AA].unk_00 != 0`,
funds >= cost(AA). Site: `AiBuildSlot_PickSafeSite()`: first group with `needAntiAir`, site =
`PickMostEnemies(BASE, g)` then (if found) `PickNearestEnemy(BASE, g)`; accepted when the site tile
has `threatMax < 50 && threatSum < 50`, else group used up and retry. On success clears the group's
`needAntiAir` (so at most one AA per group per turn) and builds AA.

### 1.2 Step 2, local response: `AiTurn_TrySiteAction` (ai_sites.c)
`site = AiSite_PickBestBalance()` (enemy pressure > own units near the factory). Then
`AiSite_SumNearbyUnitHp(site)` (ai_build_pick.c): hp per unit type of own team / enemies within
`R = unk_08[8]` Manhattan (ground units only if a Tank fill of R move points reaches them), then
`AiBuild_WeighUnitTypes()` (1.6). Then `AiSite_ChooseUnitToBuild(site)`:
- port and `domainsAny & AIR` (anyone has an airport or aircraft) -> nothing.
- loop: best = max `gAiBuildScores[t]` over t=1..26 (strict `>`, so lowest id wins ties),
  **excluding ground indirect units** (attack kind indirect and foot/tires/tread). None -> -1.
  - `gUnitSupplyKind[best] != site.type` -> reject (score[best]=0, loop).
  - cost > funds -> reject.
  - if `!retried || best is air`: `AiBuild_RateSiteDanger(x,y,best) < 90` -> build it. Else if air
    -> reject; else `retried = 1` and loop again (same type comes back).
  - when retried (and not air): accept if `cost <= income/2 || cost <= funds/2`
    (`player.unk_08` is income), else reject. QUIRK: `retried` is never reset, so after the first
    dangerous ground/sea type every later candidate skips the danger test.
- No type -> site kind = 0xfe (the step returns 1 anyway, i.e. tries the next best-balance site
  next frame; it stops when no site has balance > 0).

### 1.3 Step 3, Fighter: `AiTurn_TryBuildFighter` (ai_build_units.c)
Needs `factoryDomainsOwn & AIR` (owns an airport), `units[Fighter].unk_00 != 0`, funds >=
cost(Fighter), `!Ai_HasHealthyFighter()` (no own Fighter with hp >= 50), `Ai_EnemyHasAirUnit()`
(any enemy air unit). Then `Ai_BuildFighterThreatMaps()`, site = `AiSite_PickAirport()`.
=> at most one Fighter per turn effectively (after building one, a healthy Fighter exists).

### 1.4 Steps 4/5, Cruisers (ai_build_units.c)
Both need `factoryDomainsOwn & SEA`, `units[Cruiser].unk_00`, funds.
- step 4 `func_02091c54`: `AiSite_PickPortAgainstSubs`: `Ai_CountEnemySubReach` puts in
  rangeScratch the number of enemy Subs (not guarded by a team Cruiser inside their reach) whose
  move+adjacent reach covers the tile; pick the port with the highest count (> 0, strict, first
  wins) whose danger for a Cruiser `< 60`.
- step 5 `AiTurn_TryBuildCruiser`: `AiSite_PickPortForCruiser`: `Ai_BuildEnemySubReachMap`
  (rangeScratch = min move cost of enemy Subs with hp > 20 not guarded by an own Cruiser with
  hp >= 40, 127 elsewhere); port with the lowest value <= 126 (so some Sub must reach it), danger
  `< 40`; later port wins ties.

### 1.5 Step 6, foot units (early-game infantry rule): `AiTurn_TryBuildFootUnit`
- funds >= cost(Infantry), else stop.
- site = `AiSite_PickForFootUnit()`, else `AiSite_PickNearestToPropertyAnyGroup(BASE)`, else
  `AiSite_PickFirst(BASE)`.
- group = group of that site. If `group.skipFoot == 0`: set it and build (no cap). Else:
  `unk_08 = Ai_CountUnitsOfAiClass(1)` (own Inf+Mech) and stop if
  `unk_08 >= profile.unk_08[0] + profile.unk_08[1]` (= 2+2 = 4 in the normal mods).
  => each turn: one free foot unit per landmass group that has unowned properties, no own healthy
  (> 60 hp) foot unit and no enemy vehicle; beyond that, foot units only while the player owns
  fewer than 4 of them. Combined with "one build per factory", on day 1 the AI fills its bases with
  Infantry up to that limit before anything else (steps 2-5 are skipped on day 1).
- Mech or Infantry: `roll = HwMod32(Rng_Next(), 100)` (one RNG draw per foot build, always drawn);
  Mech if `roll < AiTurn_GetMechBuildPercent()` AND `funds >= valuePerHp(Mech) * 20` (two Mechs'
  worth), else Infantry. `AiTurn_GetMechBuildPercent() = day > 3 ? min(80, unk_08[2] * day) : 0`
  (normal: 5 %/day, day 4 = 20 %, capped 80 % from day 16).
- then `func_020b81bc` (empty) and `AiTurn_QueueBuildAtSite`.

### 1.6 Build scores: `AiBuild_WeighUnitTypes` (ai_build_pick.c)
Input: `gAiOwnHpByType[t]` (team hp per type), `gAiEnemyHpByType[t]` (enemy hp per type, all enemy
players, ignoring fog). Step 9 fills them from the whole map with `AiBuild_SumUnitHp`; step 2 from
the area around one site.
1. `unk_06 = AiBuild_PickAntiAir()`: 0 if not `domainsOwn & SEA`; else counts per team AA (-1 to aa)
   and Cruisers (-1 to cruiser), enemy aircraft not on an airport they own: on a tile a Cruiser could
   enter -> cruiser++, else aa++; airHp = enemy plane/copter hp (not T-Copter) minus team hp of units
   that can target planes. Result: none if both < 0; aa > cruiser -> 1 (3 if airHp > 0); aa <
   cruiser -> 2 (4 if airHp > 0); equal -> 0.
2. `groupHp[g] = sum of gAiEnemyHpByType[t]` for `g = AiBuild_GetTargetGroup(t)`:
   FOOT {Inf, Mech}; LIGHT {Recon, APC, Piperunner, Artillery, Rockets, Missiles}; TANK {MdTank,
   Tank, Neotank, AA}; PLANE {Stealth, Black Bomb, Fighter, Bomber}; COPTER {B-Copter, T-Copter};
   BATTLESHIP; CRUISER; TRANSPORT {Black Boat, Lander, Carrier}; SUB. Megatank and Oozium: none.
   If `domainsAny & SEA` and not `domainsAny & AIR`: `groupHp[TRANSPORT] *= 2`.
3. Coverage: for every attacker type t allowed by `AiProfile_AllowsBuild(t)` (has an info panel
   entry, not Piperunner, not Oozium, `profile.units[t].unk_00 != 0`), for every group with hp != 0,
   with `rep = gAiTargetGroupType[g]` (representative type, table below):
   `d = (rep == Sub ? Ai_BestDamageVsDived(t, rep, 0) : Ai_BestDamage(t, rep, 0)) * gAiOwnHpByType[t]`,
   `d = AiBuild_ScaleByReach(d, t, 0)`; if rep is an air unit: AA halved when unk_06 is 2/4, Cruiser
   halved when unk_06 is 1/3; `groupHp[g] -= d / 100`. (Third argument 0/2 of the damage functions:
   UNCLEAR, probably CO power state.)
4. If any `groupHp > 0` ("someLeft"): for each allowed candidate c (AA skipped unless
   `domainsAny & AIR`): `score[c] = sum over groups with groupHp > 0 of
   AiBuild_RateAttackerVsTarget(c, rep) * groupHp[g]`; then, `Ai_CountUnitsOfType(c)` times,
   `score -= score >> 3` (x7/8 per own unit of that type).
5. Else, `least = min(groupHp)` (<= 0). If least != 0 (everything overkilled): score[c] = sum over
   groups with groupHp != 0 of `Rate(c, rep) * (groupHp[g] - (least - 1))`; decay x3/4 per own unit.
6. Else (no enemy hp at all, e.g. enemy has no units): every allowed type (AA needs air domain) that
   `Ai_BestDamage(c, Inf, 0) != 0` gets `score = valuePerHp(c)` (i.e. its price), decay x3/4 per
   own unit. => with nothing to counter the AI prefers the most expensive affordable unit.

`gAiTargetGroupType` (12 bytes, 9 used): FOOT->1 Inf, LIGHT->10 Artillery, TANK->3 MdTank,
PLANE->17 Bomber, COPTER->19 B-Copter, BATTLESHIP->21, CRUISER->22, TRANSPORT->23 Lander, SUB->24.

`AiBuild_RateAttackerVsTarget(a, target)`:
- a = AA and target <= Mech (or 0): rate as a Tank.
- base: target Inf: `Ai_CoPairBestDamage(a,t,2) >> 1`; target Sub: `Ai_CoPairBestDamage(a,t,2)>>1 +
  Ai_CoPairBestDamageVsDived(a,t,2)`; else `Ai_BestDamage(a,t,2)`.
- ground attacker vs sea target: >>1. sea vs sea: <<1. Sub vs Battleship: <<1. any vs air target:
  <<1, Fighter vs air: another <<1.
- AA vs air: if unk_06 in {2,4} and the player owns an AA: >>1; unk_06 == 3: <<1.
  Cruiser vs air: if unk_06 in {1,3} and owns a Cruiser: >>1; unk_06 == 4: <<1.
- `AiBuild_ScaleByReach(score, a, 2)`: indirect: `score * (maxRange + 4 - minRange) >> 3` (CO range
  bonus included); else `score * moveRange >> 3`; Recon additionally >>1.
- `* profile.units[a].unk_00 / 100` (HwDiv32).

### 1.7 Step 9, general build: `func_02091904` -> `AiBuild_SumUnitHp()` (whole map) then
`AiTurn_PickUnitToBuild(1)` (ai_build_pick.c). Returns -1 or the site index with
`gUnitAction.target` set; the step repeats while it builds (scores are recomputed every time).
1. `AiSite_PickFirst(ANY) == -1` -> -1 (no free factory).
2. `info = AiSite_RateBaseLandmass()` = `AiSite_RateLandmass` of the base `AiSite_PickForBuild(BASE)`
   (0 if none). `AiSite_RateLandmass(x,y)` (ai_build_checks.c): Tank fill 110 + adjacent ring:
   returns 0 if the landmass has a pipe seam, an enemy base (`Unit_IsEnemyTile`), an enemy
   non-foot ground unit, or an enemy Piperunner next to it; else 1 if some unit stands on a tile
   capturable by the acting unit (UNCLEAR who the "acting unit" is here), else own foot units + 1.
   Bit 0x100 is set when the landmass touches a port (and the player has a Lander or the profile
   wants sea transport) or a shoal (has a Lander, or owns a port factory and wants sea transport).
   `infoFlag = info & 0x100`, `infoCount = info & 0xff`, `n = infoCount - 1`.
3. Candidate loop over t = 1..26, keeping the strictly best score (first id wins ties), skipping
   `score[t] <= bestScore`:
   - if infoFlag: skip foot units when `n >= 5`; then normal checks below.
   - else if infoCount != 0 (safe landmass, no sea route) and t is a ground type: only non-direct
     types, Inf, Mech and AA are considered (Artillery never; foot skipped when n >= 5), **at half
     score**, with `>=` (later id wins ties); direct ground vehicles are skipped. Non-ground types go
     on to the normal checks with full score.
   - normal checks: Artillery skipped if `AiBuild_HasEnoughIndirectsForArtillery(info)`; other
     ground indirects (Rockets, Missiles, ...) skipped if `AiBuild_HasEnoughGroundIndirects(info)`.
     (ai_build_checks.c, own tires/tread units only:)
     - ForArtillery: `direct <= indirect * 3` (with flags==0 i.e. info==0 and a CO that gives
       Artillery extra range: direct + 1).
     - GroundIndirects: info==0 and Artillery range bonus: enough if `indirect != 0 && direct <=
       indirect`; otherwise enough if `direct <= indirect * 2`.
   - no candidate -> return -1.
4. Factory: `AiSite_PickForBuild(gUnitSupplyKind[best])`; -1 -> reject type. For airport/port
   kinds the site must have `AiBuild_RateSiteDanger(x,y,best) < 90`, else mark it 0xff and pick
   again (bases are not danger-checked). `gUnitSupplyKind` (28 bytes, by type): 1 for types 1-11,
   14, 15; 2 for 12, 13, 16-20; 3 for 21-25; 0 for 0, 26. (QUIRK: Black Boat = 2 "airport" in the
   table, harmless because the profile never allows Black Boat here.)
5. `cost = (u16)(valuePerHp(best) * 10)`. If `cost > funds`: if `allowSaving == 1 &&
   AiBuild_ShouldSaveFunds(cost)`: `savingTarget = cost - (income - unk_0c)`. Reject type.
6. `Ai_WantsBlackBomb(best)` (funds for a Black Bomb, profile flag bit 2 (`unk_08[9] & 2`),
   `AiSite_PickBlackBombAirport() != -1`, no own Black Bomb, player already owns a `best`):
   build a **Black Bomb** at `AiSite_PickBlackBombAirport()` instead.
7. Piperunner substitution: if savingTarget != 0: `AiBuild_CanAffordPiperunnerInstead(best)` ->
   Piperunner at `AiSite_PickPiperunnerSite()`. Else if `AiBuild_WantsPiperunnerInstead(best)`
   (flag bit 1, a base next to a pipe with score > 0, own count(best) > own Piperunners): if
   affordable build it, else possibly set savingTarget for it (and loop without rejecting).
   Piperunner site score (`AiSite_ScorePiperunnerNeed`): `((armed enemies in pipe reach, 4 per
   enemy Piperunner) + 4) >> 3 - own Piperunners in reach`.
8. Saving rule: if savingTarget != 0 and savingSkips != 0: `savingSkips--`; reject only if the
   player already owns a `best` and `cost > funds - savingTarget`. Otherwise reject if
   `cost > funds - savingTarget`. => the first 2 checks per turn let a type the player has none of
   ignore the reserve.
9. Accept: `gUnitAction.target = best`, return site.
Reject = `score[best] = 0`, `AiSites_ClearRejectedMarks()`, loop.

`AiBuild_ShouldSaveFunds(cost)` (ai_build_should_save_funds.c), with `income = player.unk_08`,
reserve `r = unk_0c` (unsigned arithmetic!):
- savingTarget already set -> FALSE;
- `cost <= income - r` -> FALSE (affordable next turn anyway);
- `cost > 2*income - r` -> FALSE (too far away);
- TRUE iff `cost + valuePerHp(Inf)*20 < funds + income - r` (after saving, two Infantry would still
  be affordable next turn).

### 1.8 Danger rating `AiBuild_RateSiteDanger(x, y, t)` (ai_build_checks.c), threshold 90
For air t: cover = hp sum of team Fighters a Fighter fill from the site reaches (+adjacent).
Each enemy within Manhattan 1..9 of the site:
- enemy Fighter/Stealth vs air t while cover < 100, if its move fill + adjacent reaches the site:
  `BestBaseDamage(e,t) * hp / 100`; summed for non-Fighter/Stealth t, else only the max counts.
- Cruiser vs air or Black Boat, AA vs air (halved vs Bomber/Stealth), Sub vs Battleship/Carrier,
  if it can move next to the site: same formula, summed.
- any unit with CO max range > 1 and `minRange <= dist <= range`: summed.
Result = sum + airMax.

### 1.9 The order roll and the per-unit flag (ai_build_buy.c)
`AiTurn_QueueBuildAtSite(index)`: `gUnitAction.unk_07 = AiBuild_RollOrder(target, 0)`, site kind
= 0xfd, `unk_07++`, buildSite = index, buildStep = 1.

`AiBuild_RollOrder(t, excluded)` picks `MapUnit.aiOrder` (0-6):
- returns 0 **without drawing RNG** if `orderWeights[0] < 0` (Inf, Mech, APC, Black Bomb, Black Boat,
  T-Copter, Lander, Oozium in every template) or t is a sea unit.
- if `Ai_HasOwnBaseNearHq()` (own base within Manhattan 4 of own HQ) and no enemy within 6 of the HQ
  (`Ai_HasEnemyWithin`): order 6 excluded.
- `w[i] = excluded ? 0 : orderWeights[i]`, `total = sum`, `roll = (u32)Rng_Next() % total` (stored in
  a u8), first i with `w[i] > roll` (subtracting as it goes). total == 0 would divide by zero (does not
  happen with ROM data).
- Order meanings (from `AiUnit_ActByOrder`/`AiUnit_PickOrderSite`, partly UNCLEAR): 0 and 1 attack a
  reachable enemy (`AiUnit_FindEnemyTarget`; 1 differs in fog/indirect routines); 2 special
  (`func_0209dd7c` true -> `func_020aac60`, else as 0; sea-transport tests look at the enemy HQ:
  likely "march on enemy HQ"); 3 go to capture sites (`Ai_FindCaptureSiteTile`, i.e. escort/hold
  capture targets); 4 go to an own foot unit (`AiTransport_PickFootUnit`, escort); 5 nearest own
  property (defend); 6 own HQ (defend HQ; falls back to 5 without HQ); 7 hold position (never rolled);
  8-10 scripted targets (never rolled).
- Template 0 (CO none) weights, e.g. Tank [20,0,15,20,20,20,5], MdTank/Neo [25,0,20,20,10,20,5],
  Recon [0,0,45,25,25,0,5], Artillery [60,0,20,0,0,20,0], Rockets [90,0,0,0,0,10,0], AA
  [30,0,0,30,20,15,5], Missiles [10,0,0,30,0,55,5], Fighter [30,0,0,30,0,35,5], Bomber
  [10,0,10,50,0,25,5], B-Copter [35,0,0,40,0,20,5], Stealth/Pipe/ships [100,0,...] (ships return 0
  anyway). Templates of other COs change these (see 2.4).

`AiBuild_BuyAtSite` step 2 (the actual purchase, next frame): `CurrentPlayer_BuyUnit(x,y,type)`,
`aiOrder = unk_07`, serviceWanted = transportWanted = 0, aiTarget = none. Then `unk_0c_4`:
- Inf/Mech: if `Ai_CountFootUnitsByUnk0c4(self, 1) < profile.unk_08[1]` -> 1; else if
  `count(…, 0) < unk_08[0]` -> 0;
- otherwise (and for all other types): no weapon (`GetUnitMaxRange == 0`) -> 1; else
  `gAiTurnState->roll < profile.units[t].unk_05` -> 0, else 1. NOTE: `gAiTurnState->roll` is not a
  new draw: it is the `HwMod32(Rng_Next(),100)` made for the last unit that acted this turn
  (`AiTurn_RunQueue`), so all units built in one turn share it.
- Meaning of unk_0c_4: search-range multiplier (`AiUnit_GetSearchMovement`, ai_tile_search.c): range
  = (4 for foot, else movement) * (`unk_0c_4 ? unk_08[7] : unk_08[6]`) = x10 vs x4, capped; only
  used when `domainsOwn & SEA` (else always max). So 1 = "roams far", 0 = "stays local".
  Normal mods: unit unk_05 = 34 for ground combat types, 0 for others -> ~34 % local.

### 1.10 Summary of RNG draws in the build phase (for determinism)
Per foot build: 1 draw (`HwMod32(Rng_Next(),100)`, Mech roll), then RollOrder draws nothing for
Inf/Mech. Per other build: 1 draw in RollOrder only if the type has `orderWeights[0] >= 0` and is not
a ship. Profile build: 1 `Rng_Range(0,100)` per AI turn (UNCLEAR: inclusive bounds; `Rng_Range` at
0x02027a18 and `Rng_Next` at 0x02004470 are not decompiled). The engine's own RNG must match the
game's only if bit-exact replay is wanted; otherwise any deterministic RNG works.

---------------------------------------------------------------------------------------------------
## 2. Profile data tables

### 2.1 Where they are
arm9 (`main`) is loaded at **0x02000000**; in this ROM it is stored uncompressed at ROM offset
**0x4000** (header 0x20: offset 0x4000, entry 0x02000800, load 0x02000000, size 0x175198), so
`romOffset = 0x4000 + (addr - 0x02000000)`. (Generic way: read header words 0x20/0x28; if the arm9
is BLZ-compressed, decompress first; it is not in AWRE.)

| symbol | addr | ROM offset | size | layout |
|---|---|---|---|---|
| gUnitSupplyKind | 0x021619e8 | 0x1659E8 | 28 | u8 per unit type: 0/1 base/2 airport/3 port |
| data_02161a64 (DomainBits) | 0x02161a64 | 0x165A64 | 4 | [0,1,2,4]: domain bit per factory kind |
| gAiTargetGroupType | 0x02161b80 | 0x165B80 | 12 | [1,10,3,17,19,21,22,23,24,0,0,0] |
| data_02161b8c (AiProfileSet) | 0x02161b8c | 0x165B8C | 1218 = 42 x 29 | {u8 modsId; u8 templateIds[28]} |
| gAiProfileMods | 0x02162050 | 0x166050 | 2624 = 41 x 64 | {u8 unk_00[12]; u8 units[26][2]} |
| gAiProfileTemplates | 0x02162a90 | 0x166A90 | 11832 = 34 x 348 | see below |

AiProfileTemplate (0x15c = 348 bytes, little endian):
```
+0x00 u32 powerHook      -> AiProfile.unk_00: function pointer (BOOL hook(int kind)), CO power decision
+0x04 u8  powPctSolo     -> AiProfile.unk_04 when no tag partner
+0x05 u8  powRollSolo    -> AiProfile.unk_05 when no tag partner
+0x06 u8  powPctTag      -> AiProfile.unk_04 with a tag partner (back.id != 0)
+0x07 u8  powRollTag     -> AiProfile.unk_05 with a tag partner
+0x08 u8  tagChargePct   -> AiProfile.unk_06
+0x09 u8  tagRoll        -> AiProfile.unk_07
+0x0a 26 x AiUnitProfileTemplate (13 bytes each, unit types 1..26):
   +0 base1 +1 spread1  -> AiUnitProfile.threatMaxLimit (randomised)
   +2 base2 +3 spread2  -> AiUnitProfile.threatSumLimit (randomised)
   +4 u8  -> AiUnitProfile.unk_03 : fuel percent below which the unit wants supplies
   +5 u8  -> AiUnitProfile.unk_04 : hp below which the unit wants repairs (serviceWanted 2)
   +6 s8 orderWeights[7]          (negative first entry: no roll, order 0)
```
AiProfileMods (64 bytes): `unk_00[12]` -> `AiProfile.unk_08[0..11]`; `units[k][0]` ->
`AiUnitProfile.unk_00`, `units[k][1]` -> `AiUnitProfile.unk_05` (k = type-1).

Runtime AiProfile (`AiProfile_Build`, ai_turn_setup.c): `{u32 unk_00; u8 unk_04..07; u8
unk_08[12]; AiUnitProfile units[26]}`, AiUnitProfile = `{unk_00, threatMaxLimit, threatSumLimit,
unk_03, unk_04, unk_05, s8 orderWeights[7]}` (13 bytes).
Randomisation: one `roll = Rng_Range(0,100)` per build; forced to 0 for aiBehaviour DEFENSE, 100 for
ASSAULT or when the player's tag power runs the back half. `AiProfile_Randomise(base, spread, roll)
= clamp(base + spread*roll/100 - spread/2, 1, 255)`. `AiProfile_RerollThreatLimits` (before a CO
power, `AiProfile_RerandomiseForPlayer`) re-rolls the limits with roll 100 (0 for Defense).

### 2.2 Meaning of the profile fields
`AiProfile.unk_08[i]` (from mods, normal set value in brackets):
- [0] (2) foot quota with unk_0c_4 = 0 ; [1] (2) foot quota with unk_0c_4 = 1; [0]+[1] = foot cap in
  step 6.
- [2] (5) Mech chance percent per day (after day 3, max 80).
- [3] (10) T-Copter target: build while `TCopters*100/foot < [3]`.
- [4] (5) APC target: build while `(APC+TCopters)*100/foot < [4]`.
- [5] (3) max claims per capture property (`ai_find_target.c`: a property with
  claimCount >= [5] is skipped).
- [6] (4) / [7] (10) search range multipliers for unk_0c_4 = 0 / 1.
- [8] (7) site radius (`SITE_RADIUS`) for unitBalance/enemyCount and step-2 local hp sums.
- [9] (15) build flags: bit0 1 Piperunners, bit1 2 Black Bombs, bit2 4 Black Boats, bit3 8 Landers;
  `& 0xc` = wants sea transport (`AiProfile_WantsSeaTransport`).
- [10] (10) APC day limit (no APC after this day; 0 = no limit).
- [11] (10) T-Copter day limit, applies only when `gAiTurnState->propertyRegions == 1` (all
  properties on one landmass, `AiTurn_MarkReachableTiles`); 0 = no limit.
`AiUnitProfile.unk_00`: build permission and percent weight (100 or 0 in all ROM mods);
`unk_05`: unk_0c_4 roll threshold (34 ground combat, 0 others).
`AiProfile.unk_04/unk_05/unk_06/unk_07`: CO power use (ai_power.c): COP used when front charge <=
`coCost + (superCost - coCost) * unk_04 / 100` and `roll < unk_05` and the hook agrees; with a tag
partner the SCOP/tag is held unless `back.charge*100/superCost <= unk_06` and `roll <= unk_07`
(outside this note's scope).
`threatMaxLimit/threatSumLimit`: a tile counts as dangerous for the unit type when the threat map
reaches them (movement AI, outside scope).

### 2.3 Which template/mods a map uses: `AiProfile_BuildForPlayer(player)` (ai_turn_setup.c)
`setId = MapHeader.unk_41` (map header table `Ov000_gMapHeaders`, ov000 0x022dbd28, 0xa0 bytes per
map id; overlay 0 = FAT file 0 at ROM 0x179400, loaded at 0x022ad560, uncompressed -> header of map m
at ROM 0x1A7BC8 + 0xa0*m, unk_41 at +0x41). `co = players[player].front.id & PLAYER_CO_ID_MASK`.
- setId == 0: mods = `sets[1].modsId` (0), template = `sets[1].templateIds[co]`.
- setId != 0: mods = `sets[setId].modsId`; template = `sets[setId].templateIds[co]` if
  `coEffectsOn`; else if campaign mode and the current player is human-controlled:
  `sets[1].templateIds[co]`; else `sets[setId].templateIds[0]`.
Map counts by unk_41 (269 headers): versus lists (cases 2-6): 0 x82, 38 x55, 39 x1;
campaign (cases 0/1): each map its own set 2..34; War Room (7/8): mostly 1 or 38 (and 35, 36, 39, 41);
survival (9): 1, 37, 40; design room: 0.
**For a normal versus map use set 1: mods 0, template by CO.** Set 38 = mods 36 = mods 0 except
`unk_08[4] = 0` and `[10] = 0` (no APCs).
`sets[1].templateIds` by CO id (enum CoId order NONE, NELL, ANDY, MAX, OLAF, SAMI, GRIT, KANBEI,
SONJA, EAGLE, DRAKE, VON_BOLT, JUGGER, LASH, KOAL, HAWKE, HACHI, COLIN, JESS, SENSEI, JAKE, RACHEL,
SASHA, JAVIER, GRIMM, KINDLE, FLAK, ADDER):
`[0,2,3,4,9,5,10,17,18,13,14,21,22,23,24,25,6,11,15,19,7,8,12,20,16,26,27,28]`.
Sets 2..41 use the same list except: set 9 (JUGGER->31, LASH->32), set 23 (KANBEI->30,
KOAL->29), sets 35/37 (SENSEI->33); set 0 is all template 1 (empty template).
Set -> modsId: 0->1, 1->0, 2..10->2..10, 11->12, 12->13, 13->15, 14->16, 15->17, 16->18, 17->20,
18->21, 19->22, 20->23, 21->24, 22->25, 23->26, 24->28, 25->29, 26->30, 27->32, 28->33, 29->34,
30->11, 31->14, 32->19, 33->27, 34->31, 35->40, 36->39, 37->37, 38->36, 39->35, 40->37, 41->38.

### 2.4 Normal data (mods 0, template 0) in full
Mods 0: `unk_00 = [2,2,5,10,5,3,4,10,7,15,10,10]`; units (unk_00/unk_05):
Inf 100/34, Mech 100/34, MdTank 100/34, Mega 100/34, Tank 100/34, Recon 100/34, **APC 0/0**,
Neo 100/34, **Pipe 0/0**, Art 100/34, Rkt 100/34, Stealth 100/0, **BBomb 0/0**, AA 100/34,
Missiles 100/34, Fighter 100/0, Bomber 100/0, **BBoat 0/0**, BCopter 100/0, **TCopter 0/0**,
Battleship 100/0, Cruiser 100/0, **Lander 0/0**, Sub 100/0, Carrier 100/0, Oozium 0/0.
=> APC, T-Copter, Lander, Black Boat, Black Bomb, Piperunner are never picked by the scores; they come
only from their dedicated rules (step 8, Black Bomb/Piperunner substitution).
Other mods: several campaign mods set Megatank 0, Stealth 0, Sub 0 or Carrier 0, and `[3]/[4]/[10]/
[11]` to 0 (no T-Copters/APCs); flags [9] vary (1, 3, 5, 8, 12, 14, 15).
Template 0 header: hook 0x020995a4, [25,95,10,70,50,80]. Template 0 units (base1/sp1, base2/sp2,
fuel%, repairHp): Inf/Mech 255/0,255/0,10,20; MdTank 50/30,40/20,30,20; Mega 50/40,40/20,30,20;
Tank 40/30,30/20,20,20; Recon 100/80,50/40,20,20; APC 255/0,255/0,20,0; Neo 40/30,30/20,30,20;
Pipe/Art/Rkt/Msl 30/10,30/10; Stealth 255/0; BBomb 50/20,40/20; AA 40/30,30/20; Fighter/Bomber
50/40,30/10; BBoat/Lander 100/80,80/80; BCopter 80/100,40/20; TCopter/Sub 255/0; Battleship/Carrier
30/10; Cruiser 30/20,30/10. Templates per CO mostly differ in threat limits, service thresholds and
order weights (e.g. T13 attack-heavy [95,0,0,0,0,0,5], T12 capture-escort heavy [35,0,0,60,0,0,5],
T26 defensive [10,0,5,30,10,40,5]); template 1 is all zero (unused/empty).

To extract: read 34 templates x 348 bytes, 41 mods x 64 bytes, 42 sets x 29 bytes at the offsets
above; signed bytes for orderWeights only.

---------------------------------------------------------------------------------------------------
## 3. Transports

### 3.1 When they are built (step 8, `func_02090154`, ai_perform_action.c)
First `unk_08 = Ai_CountUnitsOfAiClass(1)` (own foot units, after this turn's step-6 builds). Then the
first of these that returns 1 (and is re-run next frame):
1. **T-Copter** `AiTurn_TryBuildTCopter` (ai_build_units.c): funds >= cost; if
   `propertyRegions == 1 && unk_08[11] != 0 && day > unk_08[11]` -> no. Then
   `AiTurn_TryBuildTCopterForFoot`: only if the player has **no port site** (`AiSites_HasType(3)`):
   for airports by `PickNearestFoot(AIRPORT)`: Mech fill 110 from the airport; reject the airport
   (kind 0xfe) if any reached unit stands on a tile `Map_IsCapturableByActingUnit`, or an enemy armed
   non-foot unit is reached; count own foot units `foot` and own empty T-Copters `c` reached;
   build if `(c+1)*3 <= foot`. Else fallback: site = `PickNearestFoot(AIRPORT)` or `PickFirst(AIRPORT)`;
   build if `foot > 0` and `TCopters*100/foot < unk_08[3]` (10 %: first T-Copter as soon as one
   foot unit exists, second at 11 foot units, ...). Profile `units[TCopter].unk_00` is NOT checked.
2. **Lander** `AiTurn_TryBuildLander` (ai_build_transport.c): flag bit 8, funds. First
   `AiTurn_TryBuildLanderNearSite`: ports by `AiSite_PickForLander(PORT)` (prefers ports whose
   distance to a unit waiting for transport `unk_0a` is small vs nearest foot `unk_09`); region = Mech
   fill 110 from the port, widened over sea by `RangeMap_SpreadOverSea` once per Lander move point;
   reject if an enemy non-foot ground unit is anywhere in it; own units in the land part: waiting
   (`transportWanted == 2`) foot `fw` / vehicles `vw`, not waiting foot `fn` / ground vehicles `vn`;
   empty Landers `el` and Black Boats `eb` anywhere in it; needs `vw + vn > 0`; if no capturable
   tile/own airport on the land part `fw += fn`; `fw = max(0, fw - 4*eb)`; build if
   `(el+1)*4 <= vw + fw`. Fallback: port by `PickForLander(PORT)`/`PickFirst(PORT)`; needs
   `Ai_CountVehiclesWantingTransport() > 0`; if the player already has Landers: build only if
   `(emptyLanders+1)*4 <= vehiclesWaiting + max(0, footWaiting - 4*emptyBoats)`.
3. **Black Boat as transport** `AiTurn_TryBuildBlackBoatTransport`: flag bit 4, funds. First
   `AiTurn_TryBuildBlackBoatNearSite` (ports by `PickNearestFoot(PORT)`; same region; reject if an
   enemy non-foot ground unit is reachable on land; `fw += fn` if nothing to capture;
   `el = max(0, el - vw/4)`; build if `(eb + 1 + el)*3 <= fw`, or if `fw != 0` and the player has no
   Lander/Black Boat at all). Fallback: needs foot units waiting; if the player has transports:
   build only if `(emptyBoats+1 + max(0, emptyLanders - vehiclesWaiting/4))*4 <= footWaiting`.
4. **Black Boat as support** `AiTurn_TryBuildBlackBoat`: flag bit 4, funds, port by
   `PickForBuild(PORT)`; build if `armedShips + 1 >= (boats+1)*3`.
5. **APC** `AiTurn_TryBuildApc`: funds; if `unk_08[10] != 0 && day > unk_08[10]` -> no; base by
   `PickNearestFootWithProperty(BASE)`; needs `foot > 0`; build if
   `(APC + TCopter)*100/foot < unk_08[4]` (5 %: first APC as soon as one foot unit exists and no
   APC/T-Copter, second needs > 40 foot units). Profile `units[APC].unk_00` is NOT checked.
All transports roll no order (weights -1).

### 3.2 Who wants a transport (MapUnit.transportWanted)
- 1 (land transport): `AiTurn_ClaimCaptureTargets` (ai_unit_claims.c): an own foot unit that just
  finished a capture (`unk_0c_5`, set by `AiUnit_MarkFinishingCapture` for hp > 60) claims the
  nearest unclaimed capturable/silo tile; if it is farther than its usable movement:
  `transportWanted = 1`, else clears unk_0c_5.
- 2 (sea transport or T-Copter): `AiUnit_SeekSeaTransport` (ai_transport_act.c) for a ground unit
  with hp >= 61 that fits a Lander, when the player owns a port or ship (`domainsOwn & SEA`) and
  (profile wants sea transport or owns a Lander/Black Boat), the unit has not claimed its landmass
  (`AiUnit_ClaimLandmass` false): first tries to board directly (`AiUnit_BoardSeaTransport`: an
  own Black Boat/Lander in reach with room; Black Boat beats Lander, later tile wins ties), then sets
  `transportWanted = 2` and moves to the meeting shoal/port with the lowest (unit + transport) move
  cost, or toward the nearest own port when no transport can get there.
- Foot units with no capture site in range: `AiFoot_BoardTransport` (ai_foot.c) boards any own
  transport with room in reach (preference: T-Copter never replaced; Lander not replaced by APC;
  Black Boat replaced only by Black Boat/T-Copter; APC only if `AiUnit_CanReachCaptureSite`).
  Boarding clears transportWanted.

### 3.3 APC / T-Copter behaviour (ai_unit_act.c)
- Empty (`AiEmptyTransport_Act`): `AiEmptyTransport_GoToFootUnit` picks an own Inf/Mech not already
  targeted by another transport (`gAiTransportsSentToUnit`) and a meeting tile that the foot unit
  can reach, is empty, a transport stop tile, and not a silo / capturable property / own factory;
  takes the tile closest to the transport (ties by a second fill when the foot unit has a target);
  moves there (waits) or toward it. Then `AiEmptyTransport_WaitNearBase`: go to the cheapest tile
  within 2 Infantry moves of an own base (bases where a unit already waited are skipped), to be ready
  for new infantry. Then `AiUnit_MoveToOtherMap`, `AiUnit_WaitInPlace`.
- Loaded (`AiLoadedTransport_Act`): `AiLoadedTransport_HeadForSite` (keep the old target if still
  reachable, free and unclaimed; else reachable capturable property/silo with the lowest
  `rangeMap + bonus`: HQ 0, base/silo 2, airport 3, port/com tower 4, other 6; later tile wins
  ties; claim it), `AiUnit_SeekSeaTransport`, then (with AI_STEP_ATTACK_DONE)
  `AiTransport_UnloadForCapture`: drop the cargo next to a free property it can capture this turn
  (score rangeMap + terrain bonus, HQ best; tie -> lower threatMax+threatSum), second pass for
  foot units: a flagged tile with a property within 3 (Inf) / 2 (Mech) tiles. Drop tile choice:
  `AiTransport_FindDropTiles` / `AiTransport_ScoreDropTile` (low threatSum first, then repair tile
  and terrain stars bonuses; ties by frame-count coin flip). Then head for site again.

### 3.4 Lander / Black Boat behaviour (ai_sea_units.c, ai_unload.c)
`AiSeaTransport_Act`: threat maps; empty Lander runs `func_020af5f8`, otherwise `AiUnit_SeekSupply`;
then `AiSeaTransport_Move`:
- Empty -> `AiSeaTransport_GoToFootUnit`: among own units with transportWanted 2 (only Inf/Mech for a
  Black Boat) reachable, score = transport move cost to the pick-up tile
  (`AiSeaTransport_FindPickupTile`: adjacent shoal/port, lowest cost, later tile wins) minus 1 per
  other waiting unit within 4 tiles; lowest score wins; move there or toward it. If none: Black Boat
  first repairs (`AiBlackBoat_RepairDamagedUnit`: adjacent reachable own unit < 10 shown hp, priority
  by hp band 51-70:5, 71-90:4, 31-50:3, 11-30:2, 1-10:1, tie -> more expensive) and moves toward
  units in need (`AiBlackBoat_GoToUnitInNeed`: damaged ship, lowest-fuel ship, damaged ground unit);
  then `AiSeaTransport_WaitNearPort` (cheapest reachable own port, +256 if no own base within 5;
  wait on a nearby port/shoal).
- Loaded -> `AiSeaTransport_MoveLoaded`: cargo ordered (foot unit first; APC last). Foot units / APC
  cargo use `func_020b5604` (unload score `AiSeaTransport_ScoreFootUnitsVsProperties`: enemy
  property value reachable + 2 minus team foot units reachable); other cargo by its aiOrder:
  0/1 armed-balance score (`AiSeaTransport_FewArmedUnitsInRange`: team armed ground units reachable
  < enemy ground units + 5), 2 enemy HQ, 3/5 properties, 4 foot units outnumber armed, 6 own HQ,
  8-10 cargo target. `AiSeaTransport_ScoreUnloadTiles` scores every shoal/port reachable whose cargo
  fill passes the test into rangeScratch2; then `AiTransport_UnloadInReach` (unload this turn on the
  best scored tile in reach: highest score, then lower threatMax + 2*threatSum) or
  `AiTransport_HeadForUnloadTile` (fewest turns, then highest score). The second cargo unit unloads
  too if `AiTransport_SecondCargoHasTaskAt` (its order's test, else orders 0, 3, 4, 2 are tried and
  the passing one becomes its new aiOrder).
(Exact sea-unload score semantics: UNCLEAR in the decompilation comments, "whether higher is better
is not known".)

---------------------------------------------------------------------------------------------------
## 4. Unclear / to verify
- `DeployCity` exact test (ownership) and why CITY counts as a base site.
- Gate `domainsOwn & AI_DOMAIN_SEA` on the AA step and `AiBuild_PickAntiAir` (looks like a bug or a
  mislabelled constant; reproduce as is).
- `Rng_Range(0,100)` bounds; damage helper third argument (0 vs 2); `Map_IsCapturableByActingUnit`
  in build code uses whatever unit acted last.
- `AiSite_PickInMostThreatenedGroup` / `AiSite_PickForFootUnit` retry quirks (group pointer not
  reset): copy the source literally if exact parity matters.
- Order 1/2 semantics; `func_0209dd7c`.
