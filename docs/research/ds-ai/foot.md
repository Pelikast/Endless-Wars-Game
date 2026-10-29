# AW:DS computer player: foot units, captures, sites, service, special units

Source: sturmds decompilation (`src/game/main/ai/*.c`). The names are the decompilation's symbol names.
Rows and columns: every "scan the map" loop is `for y in 0..H-1 { for x in 0..W-1 }` (row-major, top-left first).
"Later wins ties" means the comparison that replaces the best is `>=` or `<=`.
`hp` is internal hp 0..100. "Shown hp" = `hp==0 ? 0 : (hp-1)/10+1` (1..10).

## 0. General mechanics (needed to read everything below)

- **AiUnit_PerformAction(x,y,action,arg3,arg4)** ends the routine: it `longjmp`s back to `AiTurn_RunQueue`.
  So in every queue routine **the first step that calls PerformAction decides the unit's action**. A step
  that returns without calling it does nothing, and the next step runs.
  - If (x,y) is the unit's own tile and action==WAIT(2), nothing is recorded (unit "waits in place"; sets `unk_08_7=1`).
  - Before recording, `AiUnit_AdjustAction` -> `AiUnit_UpgradeWaitAction`: **a WAIT by Infantry/Mech on a tile
    where `Map_IsCapturableByActingUnit` holds becomes CAPTURE (3).** So "move toward a property" captures as soon
    as the unit stops on any enemy/neutral property (urban terrain the team does not own).
  - `AiUnit_MarkFinishingCapture`: CAPTURE by a unit with hp>=61 whose capture completes this turn
    (`Unit_CaptureCompletes`) sets `unk_0c_5=1` (used by AiTurn_ClaimCaptureTargets, section 1.9).
- **AiTurn_RunQueue**, per queued unit: lifts the unit off `unitAt` (so its own tile counts as free while it
  thinks), clears `stepFlags`, rolls **`gAiTurnState->roll = Rng_Next() % 100`** (one roll per unit, reused by
  every tie-break of this unit), sets `unk_05 = Unit_GetUsableMovement(unit)` (moves this turn, capped by fuel).
- `rangeMap` after `RangeMap_FillUnitMoves(unit)`: move cost of each tile reachable this turn, -1 otherwise.
  `RangeMap_MarkAdjacentTiles(111)`: tiles next to the reachable area get 111 (lets the scan see enemy units
  next to reachable tiles; attack tile is chosen afterwards by FindAttackTile).
- **RangeMap_FillMovesOverTurns(x,y,type,maxCost)** (used for multi-turn targets): BFS on move costs where a step
  that overflows the current turn starts a new turn and the movement left over is lost:
  `turnEnd = moveRange*turns(from); if (turnEnd < cost) { cost = turnEnd + terrainCost; turns++ }`.
  `rangeScratch[tile] = turns` (origin 0, tiles reachable this turn 1, next turn 2, ...);
  `rangeMap[tile] = cumulative cost including wasted movement`; both -1 if not reached; a tile is improved only
  when the new cost is lower. Stops when cost > maxCost.
- **Search movement** (`AiActingUnit_GetSearchMovement` / `AiUnit_GetSearchMovement`): 110 (= no limit) unless the
  player owns a sea domain (`domainsOwn & SEA`: owns a port or a ship). With sea: foot units base 4 (others:
  movement this turn), times `gAiProfile->unk_08[7]` if `unit.unk_0c_4` else `unk_08[6]`, capped 110.
  ROM AiProfileMods typical: `unk_08[6]=4`, `unk_08[7]=10` -> foot search cost 16 (unk_0c_4=0) or 40 (unk_0c_4=1);
  a few mod sets have 32/32.
- **Unit_CapturePoints(unit)** = `shownHp * Player_GetCaptureRate(owner) / 100 + CaptureIncrease(owner)`
  (rate = 100 + CO bonus; CaptureIncrease = Force Rank bonus). Property falls at 20.
- **Unit_CaptureTurnsLeft(unit)**: 20 if shownHp==0; else count `progress += points` until >= 20.
- **Unit_CaptureEndsNextTurn(unit)**: `captureProgress != 0 && points + captureProgress >= 20`.
- **Map_IsSiloOrCapturableTile(x,y)**: terrain == SILO (any silo tile; a fired silo presumably changes terrain -
  unverified), or `Map_IsCapturableByActingUnit` = `Ov000_gUrbanTerrain[terrain]` (capturable terrain table, ROM
  data) and the tile is not owned by the acting unit's team. Neutral and enemy are treated **the same** everywhere
  in the foot logic (no enemy-vs-neutral weight).
- **Claim marks** `unk_6088[propIndex].claimCount` (one entry per property, index = `MapTiles.unk_1928[tile]`):
  cleared at turn start (`AiTurn_ClearCaptureMarks`); incremented when a foot unit commits to a tile.
- Threat maps (`Ai_BuildThreatMaps`, first step of every foot routine): per tile `threatMax`, `threatSum`
  (enemy threat; built elsewhere). Profile limits per unit type: `gAiActiveUnitProfile->threatMaxLimit/threatSumLimit`.

## 1. Foot units (Infantry, Mech)

### 1.1 Turn order (phase table `gAiUnitPhases`, no fog)
0-1 Ooziums, 2 CO power check, **3 QueueCapturingUnits (AiFoot_ContinueCapture)**, 4 Black Bomb explosions,
5 class-3 (APC supply), 6 Black Boats, 7 indirects, 8 CO power, **9 QueueFootUnits (AiFoot_MoveAndCapture)**,
10-11 direct units, 12 func_0208e89c, **13 QueueFootUnits2 (AiFoot_MoveAndAttack)**, 14 direct order 4,
**15 AiTurn_ClaimCaptureTargets**, 16 empty transports (APC/T-Copter go fetch foot units), **17 AiTurn_ReleaseCaptureClaims**,
18 func_0208e8fc, 19 unloads, 20 loaded transports, 21 indirect moves, 22-23 sea transports, **24 QueueFootUnits2 again**,
25 Black Bombs (Eagle with SCOP), 26 CO power, 27 all direct, 28 indirect moves, 29 Black Bomb explosions,
30 Black Bombs, 31 end (builds). Fog table (`gAiUnitPhasesFog`) differs in the middle (foot queues at 3, 9, 14, 29, 34).
Queues only hold units with `!(flags & WAITED)`; a unit acts once, in the first queue whose routine makes it act.

Queues: `AiAction_QueueCapturingUnits`: own slots 1..50, aiClass FOOT, `captureProgress != 0`, slot order.
`AiAction_QueueFootUnits` / `QueueFootUnits2`: all own foot units not yet waited, sorted by `AiQueue_SortByHp`:
key = `hp*2 + (aiTargetX != NO_TARGET ? 1 : 0)`, descending, stable bubble sort (equal keys keep slot order).

### 1.2 Routines (exact step order)
**AiFoot_ContinueCapture** (units already capturing):
1. Ai_BuildThreatMaps
2. if `Unit_CapturePoints >= 20`: AiFoot_PickCaptureTarget (unit can take a property in one turn; may leave)
3. if `aiBehaviour != DEFENSE`: AiFoot_AttackCapturingUnit
4. AiFoot_KeepCapturing (always acts: CAPTURE in place).

**AiFoot_MoveAndCapture** (phase 9) = steps 1..7 below then returns (no action -> unit stays for later queues).
**AiFoot_MoveAndAttack** (phases 13, 24):
1. Ai_BuildThreatMaps
2. if `Unit_CapturePoints >= 20`: AiFoot_PickCaptureTarget
3. if `aiBehaviour != DEFENSE`: AiFoot_AttackCapturingUnit; AiFoot_PickAttackTarget
4. if `hp <= 60`: AiFoot_JoinCapturingUnit
5. func_020af5f8 (service step, section 3)
6. AiFoot_PickCaptureTarget
7. if `hp > 60`: AiFoot_JoinCapturingUnit
8. AiUnit_PlanAttack (generic direct attack, AiUnit_PickDirectAttack - not in this scope)
9. AiFoot_JoinCapturingUnitLoose
10. if `hp <= 60`: AiUnit_RetreatToRepair
11. AiFoot_HeadForCaptureSite (claimed tiles skipped)
12. AiUnit_SeekSeaTransport (meet a Lander/Black Boat; not in this scope)
13. `stepFlags |= AI_STEP_ATTACK_DONE`; AiFoot_HeadForCaptureSite again (claimed tiles allowed)
14. AiUnit_MoveToOtherMap (two-map battles)
15. AiUnit_WaitInPlace: sets AI_STEP_IGNORE_TERRAIN; AiUnit_RetreatToRepair (acts if hp<=90!); AiUnit_MoveToSafestTile; WAIT in place.

So the priority is: instant capture > kill an enemy finishing a capture on our/neutral HQ/base/airport > best attack
> merge (low hp) > service > capture in reach > merge > generic attack > loose merge > retreat (hp<=60) >
walk to property > sea transport > walk to claimed property > other map > retreat/safest tile.

### 1.3 AiFoot_PickCaptureTarget (capture or silo in reach this turn)
- Only types <= MECH. `RangeMap_FillUnitMoves`. `siloOnly = Unit_CaptureTurnsLeft(unit) >= 5` (e.g. shown hp <= 4
  at 100% rate: only silos, never starts a capture).
- Scan reachable tiles (`rangeMap >= 0`) with no unit (`unitAt == 0`; own tile counts as free), `siloOnly` ->
  terrain must be SILO, and `Map_IsSiloOrCapturableTile`.
- **score** = `4` if (x,y) is the unit's current `aiTarget`, else `rangeMap[y][x]` (move cost to reach it this
  turn, 0 on own tile); plus terrain bonus: **HQ +25, BASE +20, SILO +15, AIRPORT +10, PORT +5, COM_TOWER +5**,
  others (city, lab...) +0. **Higher is better** (so a farther tile in reach scores higher than a nearer one).
- Non-silo tiles: skip if `bestScore > score`; `threat = threatMax + threatSum` of the tile;
  on `score == bestScore`: skip if `bestThreat < threat`; if `bestThreat == threat` skip when `roll < 50`
  (roll >= 50 -> the later tile wins, roll < 50 -> the first stays). Initial bestScore -1, bestThreat 0x7fff.
- Silo tiles tracked separately: `if (siloScore <= score)` take it (later wins ties). Initial -1.
- If `siloScore > bestScore`: `Strike_FindBestSite(site, player, visibleOnly=1, STRIKE_MODE_AI_FUNDS)` (net funds
  damage >= 9000); if it returns 1 -> LAUNCH_SILO (22) from the silo at that site. Otherwise falls through.
- If a capture tile was found: if `Unit_CaptureTurnsLeft >= 2` -> `claimCount++` on it; clear own aiTarget;
  **CAPTURE (3)** at it (moves there and captures).

### 1.4 AiFoot_KeepCapturing
Types <= MECH with `captureProgress != 0`: if `CaptureTurnsLeft >= 2` claimCount++ on own tile; clear aiTarget;
CAPTURE on own tile. (Always acts for a capturing unit, so ContinueCapture never falls through.)

### 1.5 AiFoot_AttackCapturingUnit
Types <= MECH. Range this turn + adjacent marks. Scan tiles with rangeMap>=0 whose terrain is **HQ, BASE or
AIRPORT** and that are neutral (`tile>>5 == 0`) or owned by our team (`Map_IsTileOwnedByTeamOf`). The unit there
must be enemy-team Infantry/Mech with `Unit_CaptureEndsNextTurn`, tile visible (`Map_IsTileVisible`), and
`FindAttackTile` finds a side. **First match in scan order** -> ATTACK_UNIT (no damage scoring at all).

### 1.6 AiFoot_PickAttackTarget
Range this turn + `MarkAdjacentTiles(111)`. Per tile (rangeMap>=0):
- Silo bookkeeping: free SILO tile with `rangeMap < siloRank` (init 110, so only really reachable tiles; nearest,
  first wins ties) is remembered.
- Target unit must exist and be on another team.
- If target is a vehicle (type > MECH) and its attack kind is not INDIRECT: Infantry skips it; Mech skips it when
  `ammo == 0`. (Infantry only attack indirect vehicles; Mech attacks any vehicle with bazooka ammo, indirects always.)
- If target is foot and not `Unit_CaptureEndsNextTurn(target)`: skip if `target.hp <= 30`; skip if
  `captureProgress == 0 && hp <= 60`; skip if `Unit_CapturePoints(acting) >= 12`.
- Visible, `FindAttackTile` OK, `score = AiAttack_Score(slot, pos)` (combat agent's scope; 0 = rejected).
- Infantry vs vehicle: skip if the simulated defender survives (`combatants[1].hp != 0`) and `hpLost < 15`.
- `score < bestScore` -> skip (ties: later wins). bestScore starts 0.
- If `AiUnit_TeammateOutdamages(target)` (our hit costs < 30 hp and a not-yet-moved own non-air, non-indirect,
  non-capturing unit within 4 tiles does `hp*bestDamage` > ours + 2000): require >= 2 open sides around the target
  (4-neighbours with rangeMap>=0 and no waited unit); else skip.
- After the scan: **silo first**: if a silo was found and Strike_FindBestSite(...,AI_FUNDS)==1 -> LAUNCH_SILO.
  Then if bestScore>0: clear aiTarget, ATTACK_UNIT from pos.
- `FindAttackTile`: among the 4 neighbours, the highest `AiTile_ScoreAttackFrom` (needs free tile, rangeMap <=
  unk_05; score = max(0,15-cost) + terrain-stars term (not on own factory) + `(768 - (threatMax+2*threatSum)) << 9`
  + bonuses for repair tile / low threat (<20)...); tie -> **coin flip on `MainLoop_GetFrameCount() & 1`**
  (frame-dependent: not RNG; re-implementation must choose a deterministic rule).

### 1.7 Merging (Join)
**AiFoot_JoinCapturingUnit** (run at step 4 if hp<=60, step 7 if hp>60): scan tiles in reach this turn holding one
of **our own** units (`Unit_IsCurrentPlayers`) of the **same type**, `captureProgress != 0`, shownHp(target) != 10.
With `t` = target shown hp, `o` = own shown hp: JOIN if
(a) target's tile is HQ/BASE/AIRPORT/PORT/COM_TOWER and `t+o <= 15`, or (b) `o < 7 && t+o <= 12`, or (c) `t+o <= 10`.
First matching tile in scan order.
**AiFoot_JoinCapturingUnitLoose** (step 9): same filter; skip when `t >= 7 && o >= 7`; JOIN if `t+o <= 15`. First match.
(Generic `AiUnit_JoinDamagedUnit`, section 3, also runs in step 5.)

### 1.8 AiFoot_HeadForCaptureSite (multi-turn target)
1. If own sea domain and `unk_0c_4 == 1`: if any own Lander/Black Boat (own slots 1..50, slot order) stands on a
   tile in this turn's range -> `unk_0c_4 = 0`.
2. `RangeMap_FillMovesOverTurns(unit, AiActingUnit_GetSearchMovement())` (turns in rangeScratch).
3. **Keep old target**: if `aiTarget != NO_TARGET(63)` and `hp >= 61` and target reached (`rangeMap>=0`) and still
   `Map_IsSiloOrCapturableTile` and `claimCount == 0` and no unit stands on it: claimCount++; if turns
   (`rangeScratch`) > 2 -> `AiFoot_BoardTransportForSite(turns)`; then `AiUnit_MoveTowardTile(target)`.
   (If MoveTowardTile finds no stop tile it returns and the code falls into step 4 **with rangeMap/rangeScratch
   already overwritten by MoveTowardTile** and the old target still claimed - original quirk.)
4. aiTarget := NO_TARGET. Scan all reached tiles that are silo/capturable; skip if `claimCount != 0` unless
   AI_STEP_ATTACK_DONE is set (second call). **score = 2*turns - (1 if HQ/BASE/AIRPORT/PORT/COM_TOWER)**
   (`Terrain_IsHqBaseAirportPortOrTower`); cities, labs, silos get no bonus. **Lowest score wins**; skip if
   `score > best`; on equal score skip if `bestRange > range` (range = rangeMap = cumulative cost), i.e. ties go
   to the **higher** cumulative cost, later tile on equal cost. Init best=0x7fff.
   Note: occupied tiles are NOT excluded here.
5. Found: if `hp >= 61` claimCount++; aiTarget := tile; if `(score>>1) > 2 && hp >= 61 && !claimedLandmass`:
   `AiFoot_BoardTransportForSite(score>>1)` and, if that did not act, `transportWanted = 1` (wants APC).
   Then `AiUnit_MoveTowardTile(tile)`.
   Not found: if `hp >= 61 && !claimedLandmass`: `AiFoot_BoardTransport()`; if not acted `transportWanted = 2`
   (wants T-Copter; Lander/Black Boat builders also count 2 as "needs sea transport").
- HP <= 60 units never claim and never ask for transports.

**AiUnit_MoveTowardTile(tx,ty)** (shared): rangeScratch := unit-type move cost FROM the target (110 limit);
rangeMap := this turn's reach. Candidates: reachable tiles passing `AiTile_IsSafeStop` (threatMax < profile
threatMaxLimit, threatSum < threatSumLimit, `Ai_CanEndMoveAt`, armed non-sea unit not on a non-enemy port, not
`Ai_IsTileNeededByAlly`, `transportWanted==2` units not on port/shoal). Initial bestCost = cost of own tile if it is a
safe stop else 0x7fff. Pick lowest cost-to-target; tie: lower `threatMax + 2*threatSum`; tie: lower
`Map_AxisDistanceGap` to target; still tied: later tile. WAIT there (-> CAPTURE if on a property). No candidate -> returns.
(Unclear: tiles unreachable from the target have scratch -1 and would win; probably cannot happen for a
reachable target.)

### 1.9 Boarding transports
**AiFoot_BoardTransport** (no capture site reachable): if `claimedLandmass` or `AiUnit_ClaimLandmass()` -> `transportWanted=0`, return.
Else scan reachable tiles holding own transports with room: APC/T-Copter need `cargo[0]==0`, Lander/Black Boat
`cargo[1]==0`. Replacement rule by currently held type: none/APC -> any candidate replaces; Lander -> replaced by
anything but APC; Black Boat -> replaced by Black Boat or T-Copter only; T-Copter -> never replaced.
If the pick is an APC it is used only if `AiUnit_CanReachCaptureSite(apc)` (APC's 110-cost flood reaches any
silo/capturable tile) else return. A boat gets `aiTarget = its own tile`. `transportWanted=0`, clear aiTarget, BOARD (7).
**AiFoot_BoardTransportForSite(turns)**: same, plus: when held type is Lander/Black Boat and `unk_0c_4==1` the
candidate is skipped; boats are never taken when `unk_0c_4==1` or `turns <= 4`. Taking a boat decrements the
claim of the unit's aiTarget.
**AiUnit_ClaimLandmass** (only if player started with a ground factory AND has sea domain, ground direct unit, not
already claimed): Tank-flood 110 from the unit; count non-silo properties, own units with claimedLandmass, and foot
ones among them; if an own BASE is on the landmass -> FALSE. Foot unit claims (stays) when `props<=3 && footClaimers==0`
or `props>3 && footClaimers<=1`.
`unk_0c_4` is set at build (`ai_build_buy.c`): 1 while fewer foot units with 1 than `gAiProfile->unk_08[1]` (typ. 2),
else 0 while fewer with 0 than `unk_08[0]` (typ. 2), else (foot units are armed) `roll < profile.units[type].unk_05 ? 0 : 1`.

### 1.10 Claims at end of foot phases
- **AiTurn_ClaimCaptureTargets** (phase 15, once): every own foot unit with `unk_0c_5` (it is finishing a capture
  this turn with hp>=61): flood with search movement; among silo/capturable tiles with claimCount==0 pick the
  lowest rangeMap (`best >= cost` -> later wins ties); claimCount++, aiTarget := it; if cost <= usable movement
  clear unk_0c_5, else `transportWanted = 1` (empty APCs come to it in phase 16).
- **AiTurn_ReleaseCaptureClaims** (phase 17): units still with unk_0c_5: decrement the claim of aiTarget (or own
  tile), clear aiTarget and unk_0c_5.
- Turn start (`AiTurn_ClearUnitMarks`): `transportWanted`, `unk_0c_5`, `unk_08_7` cleared on all units.
  `aiTarget` persists between turns (feeds 1.3's "score 4" and 1.8 step 3).

### 1.11 Other capture helpers (used by transports, not by foot routines)
- `Ai_FindCaptureSiteNear(x,y,dist,out)`: within Manhattan dist, silo/capturable, skip if claimed AND
  `Ai_IsCaptureSiteTaken`; value HQ 5, BASE 4, SILO 3, AIRPORT 2, PORT/TOWER 1, else 0; `value >= best` (later wins).
- `Ai_IsCaptureSiteTaken(x,y)`: own unit capturing on it, or an own Infantry within 3 infantry-move-cost / Mech
  within 3 and Manhattan <= 2 whose aiTarget is (x,y).
- `Ai_ScoreReachableUnclaimedEnemyProperties`: +1 per reached non-owned property not claimed, +30 per HQ (even claimed).
- `AiTurn_MarkReachableTiles`: infantry flood (110) from each property; counts land regions -> `propertyRegions`.
- `AiTurn_CountCaptureTargets`: `captureTargets = sum Player_CountPropertiesPlusOne(neutral + each enemy-team player)`.
- `AiFoot_ListReachableSilos` / `func_020bf6f4`: list reachable silos (UI/menu helper; returns count).

## 2. Sites (ai_sites.c, ai_site_pick.c) = the AI's own factories, for BUILDING

They are not capture targets. `AiSites_Collect` makes one 12-byte `AiSite` per entry of the property list that
`Map_IsFreeDeployCity` accepts (`DeployCity(tile)` - a factory the player can deploy from - and no unit on it):
`type = gTerrainFactoryKind[terrain]` (1 base, 2 airport, 3 port), a CITY counts as base (deploy-city rule);
init kind 127, group -1, unitBalance 0, enemyCount 0, enemyDistance/propertyMoves/unk_09/unk_0a 0xff, score 0.

`AiSites_BuildGroups`: for each site without a group, infantry flood (110) from it; all sites reached join group
`count`. For the group (`AiSiteGroup`): over reached tiles: own-team unit with max range != 0 -> `threat--`; own foot
hp>=61 -> `skipFoot=1`; own AA/Fighter hp>=61 -> air-ok; enemy non-harmless unit -> `threat += 2`, enemy ground non-foot
-> ground flag, enemy air (not T-Copter) -> air flag; reached property not owned by team -> `propertyCount++`,
lowers the first site's propertyMoves. `skipFoot=1` also when an enemy ground vehicle is in reach or no property to
take. `needAntiAir` = enemy air present and no own AA/Fighter >60hp. `unk_03_2` from `AiSite_RateLandmass`.
Then `AiSiteGroup_RateSurroundings(group)`: per site: `enemyDistance` = min Manhattan distance to any enemy unit
that `AiSite_UnitCanReach` (base: ground units must be in this infantry flood, ships need cargo; port: no ground units);
within Manhattan `gAiProfile->unk_08[8]` (typ. 7) and reachable by a Tank flood of that cost (ground units):
own-team unit `unitBalance--`, enemy `unitBalance += (port or foot) ? 1 : 2`, `enemyCount++`; `propertyMoves` = infantry
cost to nearest non-owned property. `func_02092134`: unk_09 = min infantry cost to an own foot unit; unk_0a for
units with transportWanted 2 that fit a Lander.

Pickers (all skip `kind >= 0xfd` and sites next to an unguarded enemy Oozium `AiSite_NearUnguardedOozium`; scan in
site order; strict comparisons => **first site wins ties** unless noted):
- `AiSite_PickForFootUnit` (Infantry/Mech build): first group with `!skipFoot` and not used up -> its base with lowest
  propertyMoves; else marks a group used and retries (pointer not reset: quirk). Fallbacks in `AiTurn_TryBuildFootUnit`:
  `PickNearestToPropertyAnyGroup(BASE)`, `PickFirst(BASE)`. Mech if `Rng%100 < min(80, unk_08[2]*day)` (0 for day<=3)
  and funds >= 20*mech value/hp; else Infantry. If the group already had skipFoot, stop when foot count >=
  `unk_08[0]+unk_08[1]`.
- `AiSite_PickForBuild(type)`: if >= 2 groups `PickInMostThreatenedGroup` (highest threat > 0, then most enemyCount),
  else/then `PickMostEnemiesAnyGroup` (enemyCount > 0), `PickNearestEnemyPenalized` (enemyDistance, +255 for base in a
  group with unk_03_2), `PickFirst`.
- `PickBestBalance` (unitBalance > 0), `PickNearestFoot` (min unk_09), `PickForLander`, `PickAirport` (threatMax,
  threatSum < 40; most enemies then nearest; later wins exact ties), `PickPortForCruiser`, `PickPortAgainstSubs`,
  `PickBlackBombAirport*` (threatMax+threatSum <= 50), `PickPiperunnerSite` (max score), `AiBuildSlot_PickSafeSite`
  (group needAntiAir; threats < 50). Details belong to the build agent.

## 3. Service: repair / resupply

### 3.1 serviceWanted (turn start, `AiTurn_UpdateUnitModes`, every own unit, profile of its type)
- state 0 -> `AiUnit_ChooseServiceWanted`: `hp < profile.unk_04` -> **2 (repair)**; else if the type uses ammo
  (`UnitStats.ammo != 0`) and `ammo == 0` -> **1 (supply)**; else if `(u8)(fuel*100 / maxFuel) < profile.unk_03` -> **1**.
- state 1 -> `AiUnit_ClearSupplyWanted`: cleared when (type has no ammo or ammo > 0) AND `fuel > maxFuel/2`.
- state 2 -> `func_0208d3fc`: cleared when `hp >= 61`.
- Also cleared: on build, by `AiUnit_TryAttackBeforeRepair` (it attacks instead), `AiUnit_JoinDamagedUnit`,
  and on the supplied unit by `AiClass3_SupplyUnit` / `AiBlackBoat_RepairUnit`.
- ROM values (`gAiProfileTemplates` 0x02162a90, 34 templates x 0x15c; per type `units[type-1]` at +10+13*(type-1),
  byte +4 = unk_03 fuel%, +5 = unk_04 hp): Infantry & Mech: **fuel% < 10, hp < 20** in 28 of 34 templates
  (others: hp 0/10/15/40, fuel 0). Tanks/Recon/APC/Art/AA/Missiles fuel 20, Md/Mega/Neo/Rockets/air/sea fuel 30;
  hp 20 typical; APC, Piperunner, T-Copter, Lander, Black Boat, Black Bomb, Oozium hp 0 (never ask for repair).

### 3.2 func_020af5f8 (service step; step 5 of foot routines and in many other routines)
1. Unless `Unit_IsBlackHoleOnFlaggedTile(own tile)`: `AiUnit_JoinDamagedUnit`.
2. If `serviceWanted == 0` return. Foot units: `AiUnit_LaunchSilo` first (free silo in reach with the **highest**
   rangeMap, strict > so first wins; launch if Strike_FindBestSite AI_FUNDS == 1).
3. `flags |= 2`; serviceWanted 1 -> `AiUnit_GoToSupply`; 2 -> `AiUnit_HeadForRepairTile`.
(`AiUnit_SeekSupply` = same but only for serviceWanted 1.)

**AiUnit_JoinDamagedUnit**: acting `hp <= 50` and carries nothing; over own slots 1..50 (slot order): same type, in
this turn's reach, not itself, `hp <= 90`, not BH-flagged tile, `hp + acting.hp <= 100`, carries nothing, not carried;
pick highest hp (`>=`, later slot wins ties). Foot: LaunchSilo first. `serviceWanted = 0`; JOIN.

**AiUnit_HeadForRepairTile** (serviceWanted 2):
1. `AiUnit_TryAttackBeforeRepair`: direct units only; like PickAttackTarget but any enemy, `AiAttack_Score(HEAVY_HIT|slot)`
   (needs killing or >= 30 hp damage), later wins ties, open-sides rule; if found: serviceWanted=0, ATTACK.
2. Flood with 110 (arg 1). Tiles with rangeMap>=0, `Unit_CanRepairAt` (own-army property whose terrain repairs this
   type: `UnitStats.repairTerrain`) or BH-flagged, free, `AiUnit_HasFuelForTile` (ground always OK).
   `score = cost`, `+ unk_05` (moves this turn) if the terrain is a factory (base/airport/port) -> **cities/HQ
   preferred over factories** (keeps factories free for building). If reachable this turn (`cost <= unk_05`): skip if
   `Ai_IsTileNeededByAlly`, skip if threatMax > profile.threatMaxLimit or threatSum > threatSumLimit; BH-flagged -> score 0.
   `score <= best` -> later wins ties. Init 0x7fff.
3. Clear aiTarget. Reachable this turn -> WAIT there. Else if the unit already stands on a repair tile and
   AI_STEP_NO_ADJUST is set -> WAIT in place. Else `AiUnit_MoveTowardTile(tile)`.

**AiUnit_GoToSupply** (serviceWanted 1): flood 110 + adjacent marks. For each tile in order, if occupied:
own-or-any **APC** that has WAITED and FindAttackTile next to it -> WAIT beside it (immediately, first found);
Cruiser/Carrier within this turn (cost <= unk_05) that can carry this type and `cargo[1]==0` -> BOARD. (No team check
on these units - unclear whether enemies can be on reached tiles.) Free tiles: repair tile as above (no threat filter),
fuel ok, `score = cost (+unk_05 on factory)`, skip `Ai_IsTileNeededByAlly`, BH-flagged 0, `<=` later wins.
Reachable -> WAIT, else MoveTowardTile.

**AiUnit_RetreatToRepair** (foot step 10 when hp<=60; also inside WaitInPlace): only if `AiUnit_NeedsService`
(`hp <= 90`, or air/sea with fuel < max/2). Tiles in this turn's reach: repair tile (CanRepairAt or BH-flagged),
free, not NeededByAlly, `Ai_CanEndMoveAt`. **Lowest `threatMax + 2*threatSum`**, tie -> lower move cost, later wins
exact ties. With AI_STEP_UNIT_AT_TARGET: tiles with rangeScratch<0 excluded; if best is own tile set AI_STEP_STAY and
return. Else WAIT there. (So it heals on the safest own property in reach, not the nearest.)
`AiUnit_RetreatTowardSite` (indirect orders 8/9): same but ties by distance from `AiUnit_PickOrderSite`'s site.

Supplying others: `AiClass3_SupplyUnit` (APC routine): units in reach+adjacent with `Tile_HasUnitToSupply` and
`serviceWanted == 1`, least fuel (`>=`, later wins) -> SUPPLY from FindAttackTile; clears their serviceWanted.
`AiBlackBoat_RepairUnit`: same with `Tile_HasUnitToRepair` (also < 10 shown hp) -> REPAIR(24) with direction.
`AiUnit_UpgradeWaitAction` also makes a moved APC supply and a moved Black Boat repair automatically.

## 4. Special units (ai_special_units.c)

### Black Bomb
- Phases 4 and 29 (`AiBlackBomb_Explode` -> **AiBlackBomb_ChooseExplosionTile**): start score =
  `AiBlackBomb_GetStartScore` = `valuePerHp(BlackBomb) * hp / 2` (map 226: 1); if fuel < 10 start = 1.
  For every free tile in reach: `AiBlackBomb_ScoreExplosionAt` = sum over units at Manhattan 1..3 (not centre) that are
  not Oozium/Black Bomb, armed (attack kind != NONE), hp > 10, visible: `AiBlackBomb_ScoreUnit` =
  `valuePerHp(type) * loss`, `loss = hp>50 ? 50 : hp-1`, **negative for units on the bomb's team**.
  `score >= best` -> later wins ties. Explode (action 23) at the best tile; nothing if none reaches the start score.
- Phases 25 (Eagle with SCOP available) and 30 (`AiBlackBomb_Act`): `func_0209b2b0(0)` builds threat maps, then
  **AiBlackBomb_MoveTowardEnemy**: over enemy players (1..4, in game, other team), slots 1..50: nearest enemy by
  Manhattan (strict < first wins); preferred = nearest enemy NOT in reach-or-adjacent (marks 110..112), not carried,
  hp >= 61, `valuePerHp >= valuePerHp(BlackBomb)/4`. MoveTowardTile(preferred) else MoveTowardTile(nearest).
### Oozium (phases 0-1, `AiOozium_Act`)
`AiOozium_BuildThreatMaps` (unit threat only), then **AiOozium_MoveToTarget**: flood 110 from the Oozium; target =
enemy unit with lowest move cost (`> bestDist` skip, init 255); on equal cost higher `hp * costDiv10`; on equal value a
roll-based positional tie-break: roll<25 prefer smaller y then smaller x... precisely: roll<25 keep best if
`bestY<y || (bestY==y && bestX<x)` (prefers top-most, then left-most = first in scan); 25..49 keep if
`bestX>x || (==, bestY<y)`; 50..74 keep if `bestX<x || (==, bestY>y)`; >=75 keep if `bestY>y || (==, bestX>x)`.
Then flood from the target; step to one of the 4 neighbours of the Oozium with cost-to-target <= current
(own tile's cost): enemy unit there -> allowed, own-team unit -> skip, empty -> only if threatMax==0 and threatSum==0.
Lowest cost; equal cost -> same roll tie-break on (stepX, stepY) (note: compared against `value` = current best cost,
initially the Oozium's own tile cost; first tie before any pick reads uninitialised stepY - original quirk).
Occupied by enemy -> OOZIUM_EAT (25), else WAIT. No step -> nothing (falls to nothing else; routine ends without action).

### Silos (foot units)
`AiUnit_LaunchSilo` (in service step / JoinDamagedUnit), and silo branches of PickCaptureTarget and PickAttackTarget.
All require `Strike_FindBestSite(..., visibleOnly=1, STRIKE_MODE_AI_FUNDS)` == 1 (net funds damage >= 9000).

## 5. Unclear / to verify
- `Ov000_gUrbanTerrain` (which terrains count as capturable; labs?), `DeployCity`, `gTerrainFactoryKind` are ROM tables.
- `AiAttack_Score`, `AiUnit_PickDirectAttack`, `Ai_CanEndMoveAt`, `Ai_IsTileNeededByAlly`, `AiUnit_SeekSeaTransport`,
  transport routines: outside this note.
- Whether a fired silo stops matching TERRAIN_SILO (assumed yes).
- `FindAttackTile` tie by frame-counter parity (non-deterministic in the original).
- MoveTowardTile's -1 cost for tiles unreachable from the target.
