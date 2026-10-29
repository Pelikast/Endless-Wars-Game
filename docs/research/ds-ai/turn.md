# AW Dual Strike AI: turn flow, unit ordering, rolls, CO powers, orders, claims

Source: sturmds decompilation (AWRE, 100 % decompiled), `src/game/main/ai/*.c`.
ROM data quoted below was read from `roms/AdvanceWars3.nds` (arm9 is uncompressed,
ROM offset 0x4000, load 0x02000000, so file offset = addr - 0x02000000 + 0x4000).
"slot order" = ascending unit slot index (own units are slots first+1 .. first+50;
slot 0 of each 64 block is never used). All scans over the map are row-major
`for y { for x }` from (0,0).

## 0. General mechanics you must replicate

* **Action = first step that commits.** Every per-unit routine is a list of steps.
  A step that decides calls `AiUnit_PerformAction(x,y,action,target,arg)`
  (ai_perform_action.c) which records the action and `longjmp`s straight back to
  `AiTurn_RunQueue`; later steps never run. A step that finds nothing just returns
  and the next step runs. So the step lists in § 2 are priority lists.
* **"Wait on own tile" is NOT an action.** In `AiUnit_PerformAction`, after
  `AiUnit_AdjustAction`, if `(x,y)` is the unit's own tile and action is still 2
  (WAIT): set `unit->unk_08_7 = 1`, longjmp, `gUnitAction.pending` stays 0. The unit is
  put back on the map, NOT flagged WAITED, and will be queued again by every later
  phase whose filter it passes. (It just ends the turn unmoved if no later phase acts.)
  `unk_08_7` is read by `Ai_IsTileNeededByAlly` (ally that "stayed" is not counted as a
  supporter for tiles other than the acting unit's own tile).
* **Wait upgrade.** `AiUnit_AdjustAction` (ai_unit_target.c) runs on every action unless
  stepFlags has `AI_STEP_NO_ADJUST`(0x80): action 2 -> `AiUnit_WaitToAttack` (direct: best
  adjacent target from the end tile via `AiUnit_FindBestAdjacentTarget`; indirect: only if
  it did not move, `AiUnit_PickIndirectTarget`) unless `AI_STEP_UNIT_AT_TARGET`; action 10
  (JOIN) -> `AiUnit_HandleUnitAtTarget`; then always `AiUnit_UpgradeWaitAction`
  (Inf/Mech wait on capturable -> capture; Sub/Stealth hide/appear; APC supply; Black Boat
  repair; Cruiser/Carrier unload). So "move+wait" frequently becomes attack/capture.
* **Per acting unit reset** (`AiTurn_RunQueue`): actingUnit = entry; `gAiActiveUnitProfile =
  &gAiProfile->units[type-1]`; skip if WAITED or type 0; start pos saved; flags bits 0,1
  cleared; stepFlags = 0; unit removed from `unitAt` (its own tile counts as free) and
  flagged LOCKED; **`roll = (u8)HwMod32((s32)Rng_Next(), 100)`**; `unk_05 =
  Unit_GetUsableMovement(unit)` (moves this turn). Entry `0x40` (AI_QUEUE_RUN_ONCE) = a
  player-level routine run once; it does NOT re-roll.
* After a committed action: state SHOW_ACTION; `AiShowAction_Step0` restores
  `Rng_SetState(gUnitAction.rngState)` (state saved at decision time) before executing the
  action (combat luck uses that), step 2 sets WAITED + final x,y, then back to RUN_QUEUE
  (next entry). Actions 1,13-21,27 do not mark a unit waited.
* RNG: `Rng_Next`: `f = 4s+2; s = f*(f+1) >> 2` (u32). `AiTurn_Start` reseeds
  `Rng_SetState(Rng_Next() + MainLoop_GetFrameCount())` -> not reproducible in the original;
  a fan engine should seed deterministically here.
* **Signed modulo: no effect (corrected in session 44, step 1).** `HwMod32` is the DS
  divider in signed 32/32 mode and `Rng_Next` is declared `int` at these call sites, so a
  state of 2^31 or more would leave a remainder in -99..0. But `Rng_Next` ends with
  `>> 2` on a 32-bit product (ARM: `MUL r0, r2, r0` then `MOV r0, r0, LSR #2` at
  0x02004484/88 in the ROM), so every value it returns is below 2^30: the remainder is
  never negative, `roll` is a plain 0..99, `Rng_Range(0,100)` gives 0..100 and the combat
  luck `HwMod32(Rng_Next(), luck)` is never negative. (The earlier reading, "half the rolls
  are 157 or more", was wrong.) `AiBuild_RollOrder` uses an unsigned `%`.

## 1. Turn state machine and phase tables

`AiTurn_Update` (ai_turn_state.c) switches on `gAiTurnState->state` (one step per frame;
nothing runs while `EventScript_IsRunning`):
0 START `AiTurn_Start` -> 1 RUN_PHASE `AiTurn_RunPhase` -> 2 RUN_QUEUE `AiTurn_RunQueue`
(-> 3 SHOW_ACTION `AiTurn_ShowAction` -> back to 2) ... queue end (entry 0) -> 1 ...
last phase -> 4 END_ACTIONS `AiTurn_RunEndActions` (builds) -> 5 `AiTurn_RunPowerStep`
(tag swap) -> 6 `AiTurn_Restart` (`func_020ddb38` = end turn, state back to 0).

### 1.1 AiTurn_Start (ai_turn_run.c), in order
1. actingUnitIndex = first slot of current player; reseed RNG (above).
2. `AiProfile_BuildForPlayer(player)` (§ 2.4) — rebuilt EVERY turn (new random roll).
3. `AiTurn_FindUnitDomains`: domainsAny/Own/Enemy bits GROUND=1 AIR=2 SEA=4 from factory
   tiles (base/airport/port via `gTerrainFactoryKind`, data_02161a64 maps kind->bit);
   Own = tile owner == current player; Enemy = tile not owned by current team (neutral
   included). Copies -> factoryDomainsOwn/Enemy. Then units of all in-game players (slots
   1-50): sea mover -> SEA, air mover -> AIR (ground units add nothing).
4. `AiTurn_ClearCaptureMarks`: every site entry (unk_6088, MAP_SITE_COUNT) claimCount=0,
   unk_04=0, unk_05=0.
5. `AiTurn_MarkReachableTiles`: flood from each site as Infantry with 110 MP; counts
   separate land regions holding sites -> `propertyRegions`.
6. `AiTurn_ClearUnitMarks`: all players' units: transportWanted=0, unk_0c_5=0, unk_08_7=0.
7. `Ai_ClearTransportsSentToUnit` (gAiTransportsSentToUnit[64] = 0).
8. `AiTurn_CountCaptureTargets`: sum `Player_CountPropertiesPlusOne` of neutral + enemies.
9. `func_0208d964`: build step = 0.
10. `AiTurn_UpdateUnitModes` (ai_turn_setup.c), own units slot order, serviceWanted:
    * 1 -> `AiUnit_ClearSupplyWanted`: cleared when (type has no ammo or ammo>0) AND
      fuel > maxFuel>>1.
    * 2 -> `func_0208d3fc`: cleared when hp >= 61.
    * 0 -> `AiUnit_ChooseServiceWanted`: =2 if hp < profile.unk_04; else =1 if type has
      ammo and ammo==0; else =1 if (u8)(fuel*100/maxFuel) < profile.unk_03.
11. flags bit2 (`attackTiles`, tiles with hp e.g. pipe seams) = `func_0209dec0` (TRUE in
    game mode 2, else TRUE unless MapHeader.unk_42 bit0); bit3 (`attackObjects`, Black
    Hole MapObjects) = `Player_TeamHasNoBlackHole`.
12. phase = 0, actionStep = 0, state = RUN_PHASE.

`AiTurn_RunPhase`: fog = `map->fog != 0 || weather == RAIN`; calls
`gAiUnitPhases[phase]()` or `gAiUnitPhasesFog[phase]()`, then **phase++ before the queue
runs** (so while the queue of table index i runs, `gAiTurnState->phase == i+1`).

### 1.2 Phase table, no fog (gAiUnitPhases, ai_data_02161a64.c, 32 entries)
Filter for all unit phases: own unit, slots first+1..first+50, type != 0, not WAITED.
Order: slot order, then sort (stable bubble sort, see 1.4).

| idx | queue fn | units | sort | routine |
|---|---|---|---|---|
| 0,1 | QueueOoziums | type OOZIUM | slot | AiOozium_Act |
| 2 | QueueCoPowerCheck | once | - | AiPlayer_TryUsePower (phase==3 now) |
| 3 | QueueCapturingUnits | aiClass FOOT & captureProgress!=0 | slot | AiFoot_ContinueCapture |
| 4 | QueueBlackBombExplosions | BLACK_BOMB | slot | AiBlackBomb_Explode |
| 5 | QueueClass3Units | aiClass 3 (none in retail) | slot | AiClass3_Act |
| 6 | QueueBlackBoats | BLACK_BOAT | free cargo slots desc (2/1/0) | AiBlackBoat_Act (repair) |
| 7 | QueueIndirectUnits | aiClass INDIRECT (Arty, Rockets, Missiles, Piperunner, Battleship, Carrier) | max range asc | AiUnit_ActByOrderGroup (fire without moving) |
| 8 | QueueCoPowerCheck | once | - | AiPlayer_TryUsePower |
| 9 | QueueFootUnits | aiClass FOOT (Inf, Mech) | hp desc | AiFoot_MoveAndCapture |
| 10 | QueueDirectUnits | aiClass DIRECT, excluding aiOrder 4 unless `Map_IsSiloOrCapturableTile(unit tile)` | movement asc | AiUnit_ActByOrder |
| 11 | QueueDirectUnits | same | same | same |
| 12 | func_0208e89c | once | - | Ai_ClearTransportsSentToUnit |
| 13 | QueueFootUnits2 | FOOT | hp desc | AiFoot_MoveAndAttack |
| 14 | QueueDirectUnitsOrder4 | DIRECT & aiOrder==4 | movement asc | AiUnit_ActByOrder |
| 15 | func_0208e7dc | once | - | AiTurn_ClaimCaptureTargets |
| 16 | QueueEmptyTransports | aiClass TRANSPORT (APC, T-Copter), cargo[0]==0 | movement asc | AiEmptyTransport_Act |
| 17 | func_0208e77c | once | - | AiTurn_ReleaseCaptureClaims |
| 18 | func_0208e8fc | once | - | AiTurn_BuildCaptureMap |
| 19 | QueueTransportUnloads | TRANSPORT, cargo[0]!=0 | movement asc | AiTransport_Unload |
| 20 | QueueLoadedTransports | same | movement asc | AiLoadedTransport_Act |
| 21 | QueueIndirectMoves | INDIRECT | movement **desc** | AiIndirect_MoveByOrder |
| 22,23 | QueueSeaTransports | aiClass SEA_TRANSPORT (Lander, Black Boat) | AiQueue_SortSeaTransports | AiSeaTransport_Act |
| 24 | QueueFootUnits2 | FOOT | hp desc | AiFoot_MoveAndAttack |
| 25 | QueueBlackBombsForEagle | BLACK_BOMB, only if front CO == Eagle and CanUseSuperPower(p,0) | slot | AiBlackBomb_Act |
| 26 | QueueCoPowerCheck | once | - | AiPlayer_TryUsePower (phase==27) |
| 27 | QueueAllDirectUnits | DIRECT, any order | movement asc | AiUnit_ActByOrder |
| 28 | QueueIndirectMoves | INDIRECT | movement desc | AiIndirect_MoveByOrder |
| 29 | QueueBlackBombExplosions | BLACK_BOMB | slot | AiBlackBomb_Explode |
| 30 | QueueBlackBombs | BLACK_BOMB | slot | AiBlackBomb_Act |
| 31 | EndUnitActions | - | - | state = END_ACTIONS |

### 1.3 Phase table, fog or rain (gAiUnitPhasesFog, 38 entries)
0,1 Ooziums; 2 CoPowerCheck; 3 CapturingUnits; 4 BlackBombExplosions; 5 Class3;
6 BlackBoats; 7 IndirectUnits (fire); 8 CoPowerCheck; 9 FootUnits (MoveAndCapture);
**10 QueueAllDirectUnitsFog** (all DIRECT, sorted by **vision desc**, routine
`AiUnit_ActByOrderFog` = attack only, § 2.2); 11,12 DirectUnits; 13 ClearTransportsSent;
14 FootUnits2; 15 DirectUnitsOrder4; 16 ClaimCaptureTargets; 17 EmptyTransports;
18 ReleaseCaptureClaims; 19 BuildCaptureMap; 20 TransportUnloads; 21 LoadedTransports;
22 IndirectMoves; 23,24 SeaTransports; 25 BlackBombExplosions; 26 IndirectUnits (fire);
27 AllDirectUnits; 28 IndirectMoves; 29 FootUnits (MoveAndCapture); 30 BlackBombsForEagle;
**31 CoPowerCheck (phase==32)**; 32 AllDirectUnits; 33 IndirectMoves; 34 FootUnits2;
35 BlackBombExplosions; 36 BlackBombs; 37 End.
In fog, all direct sorts (QueueDirectUnits, Order4, AllDirectUnits) use **vision asc**
instead of movement asc (fog test inside the queue fn, same fog/rain test).

### 1.4 Sorting details (ai_action_queue.c)
* Keys are u8 (`gAiQueueSortKeys`). `AiQueue_SortDescending/Ascending`: bubble sort,
  `for i in 0..n-2: for j = n-2 down to i: if key[j] < key[j+1] (desc) / > (asc) swap`.
  Strict compare => **stable: equal keys keep slot order**.
* `AiQueue_SortByHp`: key = hp*2 + (aiTargetX != NO_TARGET ? 1 : 0); descending.
* `AiQueue_SortByMovement(desc)`: key = `GetUnitMovement(player,type)` (CO-modified);
  Bomber uses Fighter's movement + 1.
* `AiQueue_SortByMaxRange`: `GetUnitMaxRange(player,type)` asc.
* `AiQueue_SortByVision(desc)`: `Player_GetUnitVision(player,type)` (CO + rain).
* `AiQueue_SortBlackBoats`: 2 if cargo[0]==0, 1 if cargo[1]==0, else 0; desc.
* `AiQueue_SortSeaTransports` desc: on PORT or SHOAL: empty 5, full(2) 4, one aboard 3;
  elsewhere: empty 2, full 1, one aboard 0.
* Queue is built once per phase; units killed/moved meanwhile are re-checked at
  execution (WAITED or type 0 -> skip).

## 2. How one unit decides

### 2.1 Building blocks (what each step does; first to commit wins)
* `Ai_BuildThreatMaps` (ai_threat.c): per acting unit, fills `threatMax`/`threatSum` per
  tile from enemies (skipped entirely by `Ai_UnitUsesThreatMaps` when tag front half on,
  behaviour STRIKE, or Eagle front with Super ready before the last power check, non-foot
  units). `Ai_ClearThreatMaps` = treat everything as safe.
* `func_020af5f8` (service): `AiUnit_JoinDamagedUnit` (unless Black Hole flagged tile);
  then if serviceWanted: Inf/Mech `AiUnit_LaunchSilo`; 1 -> `AiUnit_GoToSupply`;
  2 -> `AiUnit_HeadForRepairTile`. `AiUnit_SeekSupply` = same, supply (1) only.
* `AiUnit_PlanAttack`: attack kind 0 -> `AiUnit_PickDirectAttack` (move+attack: best
  `AiAttack_Score` over every reachable visible enemy; ties -> later tile in row-major
  scan since it rejects only `rating < best`; then best object/hp-tile; with
  `AiUnit_TeammateOutdamages` it leaves a target with <=1 open side to a teammate);
  kind 1 -> `Ai_PlanIndirectAttack` (fire from current tile only).
* `AiUnit_RetreatTowardSite`: if `AiUnit_NeedsService` (hp <= 90, or air/sea unit with
  fuel < max/2): move to a free repair tile reachable THIS turn, lowest threat
  (threatMax + 2*threatSum), tie -> shortest distance to the order's site
  (`AiUnit_PickOrderSite`).
* `AiUnit_MoveToEnemyTarget` (`AiUnit_FindEnemyTarget`: nearest enemy it hurts >= 50 %,
  else nearest it hurts >= 20 %), `AiUnit_SeekSeaTransport`, `AiUnit_HeadForObjectTarget`,
  `AiUnit_MoveToEnemyProperty` (nearest enemy-team property type-filtered by
  `func_020a3dfc`), `func_020aac28` (nearest enemy HQ), `AiUnit_MoveToOtherMap`
  (two-map battles only, action 26).
* All "move toward" steps end in `AiUnit_MoveTowardTile(tx,ty)`: among tiles reachable
  this turn accepted by `AiTile_IsSafeStop` (threatMax < threatMaxLimit AND threatSum <
  threatSumLimit, `Ai_CanEndMoveAt`, armed land unit not on own/neutral port,
  not `Ai_IsTileNeededByAlly`, transportWanted 2 not on port/shoal), pick lowest move
  cost-to-target (rangeScratch), then lowest danger threatMax+2*threatSum, then lowest
  `Map_AxisDistanceGap`; on full tie the LATER scanned tile wins. Starts from own tile as
  incumbent if safe. Sub/Stealth prefer tiles not enemy-owned with no visible adjacent
  enemy. If nothing qualifies the step returns (falls through).
* `AiUnit_WaitInPlace` (last): sets AI_STEP_IGNORE_TERRAIN, `AiUnit_RetreatToRepair`,
  `AiUnit_MoveToSafestTile` (lowest threatMax+2*threatSum, then more terrain stars
  (0 here), then lower rangeMap; ties -> later tile), then wait on own tile (= no action).

### 2.2 Direct units: `AiUnit_ActByOrder` (ai_unit_act.c) by aiOrder
Prefix for all but 1/7/10: `Ai_BuildThreatMaps; func_020af5f8; AiUnit_PlanAttack;
AiUnit_RetreatTowardSite;` then:
* 0: MoveToEnemyTarget, SeekSeaTransport, HeadForObjectTarget, MoveToEnemyProperty,
  func_020aac28 (enemy HQ), MoveToOtherMap, WaitInPlace.
* 1: (no prefix) Ai_ClearThreatMaps, SeekSupply, PlanAttack, then as 0 without retreat.
* 2: if `func_0209dd7c` (some enemy-team player has an HQ): func_020aac28 (enemy HQ),
  SeekSeaTransport, HeadForObjectTarget, MoveToEnemyProperty, MoveToEnemyTarget,
  MoveToOtherMap, Wait. Else = order 0.
* 3: func_020aa9c4 (`Ai_FindCaptureSiteTile`: nearest reachable property not owned by
  own team, with an enemy on it or within Infantry move cost 5
  (`Ai_HasEnemyWithinMoves(x,y,1,5)`), site counter (&claimCount)[1] (direct) / [2]
  (indirect) < mods unk_08[5]; ties -> later tile), SeekSeaTransport, HeadForObject,
  MoveToEnemyProperty, MoveToEnemyTarget, OtherMap, Wait. NOTE: those counters
  (site unk_04/unk_05) are only ever cleared in the decompiled code, never incremented.
* 4: func_020aa4a4 (`AiTransport_PickFootUnit`: go to an own Inf/Mech in reach not yet
  claimed in gAiTransportsSentToUnit; cost = moveCost +256 unless it is the same unit as
  last time and unit->unk_0c_6, +512 if no enemy within 5 (Manhattan); lowest, ties ->
  later tile; claims it; = "escort infantry"), SeekSeaTransport, HeadForObject,
  MoveToEnemyTarget, MoveToEnemyProperty, OtherMap, Wait. These units are held back to
  phase 14 (after foot units moved) unless they stand on a capturable tile.
* 5: func_020aa1ec (`Ai_FindNearestOwnPropertyTile`: nearest own property with an enemy
  within Infantry cost 5; indirect also needs threatSum < limit; ties -> later),
  HeadForObject, MoveToEnemyTarget, SeekSeaTransport, MoveToEnemyProperty, OtherMap, Wait.
  = "defend threatened properties".
* 6: if own HQ exists: func_020aa068 (go to own HQ), SeekSeaTransport, HeadForObject,
  OtherMap, Wait (never chases enemies except via PlanAttack). Else = order 5.
* 7: wait on own tile immediately, no attack (`AiUnit_ActOrder7`). (In fog phase 10 the
  fog routine for 7 does `AiUnit_AttackAdjacent` = attack adjacent without moving.)
* 8: func_020a9f64 (move to a firing tile for the map-scripted aiTarget, if reachable
  within search range), SeekSeaTransport, HeadForObject, Wait.
* 9: func_020a9e44 (move toward aiTarget tile if reachable at all), SeekSeaTransport,
  HeadForObject, Wait.
* 10: Ai_ClearThreatMaps, SeekSupply, PlanAttack, func_020a9f64, SeekSeaTransport,
  HeadForObject, Wait.
`AiUnit_ActByOrderFog` (fog phase 10): orders 0,2-6,8,9 and 1,10: `Ai_BuildThreatMaps;
func_020af5f8; AiUnit_PlanAttack` only (identical bodies); 7: clear threat +
AttackAdjacent. Sets NO_ADJUST when serviceWanted==2.

### 2.3 Other routines
* Indirect, phase 7 `AiUnit_ActByOrderGroup`: sets NO_ADJUST when serviceWanted != 2;
  orders 1,7,10: ClearThreatMaps + PlanAttack; others: BuildThreatMaps, service, PlanAttack.
  (Fires from where it stands; units that fire are done.)
* Indirect, phases 21/28 `AiIndirect_MoveByOrder`: same chains as direct orders 0-10 but
  PlanAttack only in fog/rain; order 7: (fog: PlanAttack) then wait in place.
* Foot `AiFoot_ContinueCapture` (phase 3): BuildThreatMaps; if
  `Unit_CapturePoints >= 20` PickCaptureTarget; if behaviour != DEFENSE
  AttackCapturingUnit; `AiFoot_KeepCapturing` (capture where it stands).
* Foot `AiFoot_MoveAndCapture` (phase 9): BuildThreatMaps; if CapturePoints >= 20
  PickCaptureTarget; if behaviour != DEFENSE {AttackCapturingUnit; PickAttackTarget};
  if hp <= 60 JoinCapturingUnit; service; PickCaptureTarget; if hp > 60
  JoinCapturingUnit. (No move/wait fallback -> unit stays for phase 13.)
* Foot `AiFoot_MoveAndAttack` (phases 13, 24): same as MoveAndCapture, then PlanAttack,
  JoinCapturingUnitLoose, (hp<=60) RetreatToRepair, HeadForCaptureSite (skips claimed
  sites), SeekSeaTransport, set AI_STEP_ATTACK_DONE, HeadForCaptureSite again (claimed
  sites allowed), MoveToOtherMap, WaitInPlace.
* `AiFoot_PickCaptureTarget`: Inf/Mech only; free tiles in reach that are capturable or
  unfired silo; if `Unit_CaptureTurnsLeft >= 5` only silos. score = 4 if tile is current
  aiTarget else rangeMap cost; + HQ 25, BASE 20, SILO 15, AIRPORT 10, PORT/COM TOWER 5;
  **highest** score wins (`bestScore > score -> skip`); tie -> lower threatMax+threatSum;
  full tie -> **keep earlier if roll < 50, else take later**. Silos tracked separately
  (`siloScore <= score` -> later wins). If siloScore > bestScore and `Strike_FindBestSite`
  finds a worthwhile site: launch silo (action 22). Else capture best (claims the site if
  `Unit_CaptureTurnsLeft >= 2`).
* Transports: empty APC/T-Copter `AiEmptyTransport_Act` (service, GoToFootUnit,
  WaitNearBase, OtherMap, Wait); loaded: phase 19 `AiTransport_Unload` (unload for
  capture only), phase 20 `AiLoadedTransport_Act`. Sea: `AiSeaTransport_Act`.
* Ooziums `AiOozium_MoveToTarget`, Black Bombs `AiBlackBomb_*`, Black Boat repair.

### 2.4 Rolls and other randomness (all uses found)
| where | value | decides |
|---|---|---|
| `AiTurn_RunQueue`, `Ai_SwitchActingUnit` | roll = (u8)(Rng%100) per acting unit (0-99, see § 0) | below |
| `AiFoot_PickCaptureTarget` | roll < 50 | on equal score and equal threat: keep earlier tile; else later tile replaces |
| `AiOozium_MoveToTarget` (target and step tile) | roll <25 / <50 / <75 / else | tie-break direction among equal (dist, value): <25 prefers smallest y then smallest x; <50 largest x then smallest y; <75 smallest x then largest y; else largest y then largest x (each `continue` keeps incumbent) |
| `AiPlayer_TryUsePower` | roll > profile.unk_07 blocks Super (with partner); roll >= profile.unk_05 blocks CO Power | § 3 (roll is stale: last unit's roll) |
| `AiBuild_BuyAtSite` | roll < mods.units[type].unk_05 -> new unit unk_0c_4 = 0 else 1 (unarmed types always 1; Inf/Mech first fill quotas unk_08[1] (flag 1) then unk_08[0] (flag 0)) | stale roll (last unit's) |
| `AiTurn_TryBuildFootUnit` | `u32 r = HwMod32(Rng_Next(),100)`; Mech if r < min(80, unk_08[2]*day) (0 while day <= 3) and funds >= 20*Mech value/HP | Inf vs Mech |
| `AiBuild_RollOrder` | `(u8)((u32)Rng_Next() % total)` weighted pick over orderWeights[0..6] | aiOrder of built unit |
| `AiProfile_Build` | `Rng_Range(0,100)` once per turn | threat limits (below) |

`AiProfile_Randomise(base, spread, roll) = clamp(base + spread*roll/100 - (spread>>1),
1, 255)` (signed division, truncation). Roll forced: DEFENSE -> 0 (lowest limits =
most cautious), ASSAULT -> 100, tagPowerHalf == BACK -> 100. GENERAL/STRIKE -> random.
`AiProfile_RerollThreatLimits` (called via `AiProfile_RerandomiseForPlayer` right before
the AI performs any CO power action): roll = 100 (0 for DEFENSE), front CO's template;
only the two limits change.

**threatMaxLimit / threatSumLimit** (per acting unit type): a tile is "dangerous" when
`threatMax[tile] >= threatMaxLimit` or `threatSum[tile] >= threatSumLimit`. Used by:
`AiTile_IsSafeStop` (destination filter of every MoveTowardTile), `AiUnit_PickDirectAttack`
(attack tile with threatSum >= limit, or threatMax >= limit vs an empty unarmed target,
without `AiTile_HasStrongAllyInReach` -> passes `AI_ATTACK_COST_VALUE` = stricter scoring;
DEFENSE object attacks need both below limit; GENERAL object attacks need threatSum < limit
when >= 2 reachable adjacent tiles), `Ai_FindNearestOwnPropertyTile` (indirect),
`AiTile_HasStrongAllyInReach` (a waited ally counts only on tiles with threatSum >= limit).
Inf/Mech templates have 255/0 -> never dangerous.

## 3. CO power rules

### 3.1 When checked
`AiPlayer_TryUsePower` runs at table index 2 (phase==3), 8 (phase==9) and 26 (no fog,
phase==27) / 31 (fog, phase==32). Also state 5 `AiTurn_RunPowerStep` handles tag swap.

### 3.2 `AiPlayer_TryUsePower` (ai_power.c), exact order
P = current player, hook = `gAiProfile->unk_00` (function pointer from template; § 3.3).
1. if `func_020fa6f8()` (game-state callback, scripted maps) -> return.
2. if front.powerState != 0 (a power is on) -> return.
3. partner && CanUseSuperPower(P,0) && CanUseSuperPower(P,1): if hook && hook(2) ->
   reroll limits, **action 18 (Tag power)**; return either way.
4. front CO == COLIN && CanUseCoPower(P,0) && hook && hook(1) -> reroll, **action 16**.
5. if CanUseSuperPower(P,0):
   if partner: if `back.charge*100/SuperPowerCost(P,1)` (u32) > profile.unk_06 -> return
   (nothing at all this check); if roll > profile.unk_07 -> return.
   if hook && hook(2) -> reroll, **action 17 (Super)**. (hook FALSE -> fall to 6.)
6. if !CanUseCoPower(P,0) -> return. if partner && CanUseSuperPower(P,1) -> return.
   threshold = coCost + (superCost - coCost) * profile.unk_04 / 100;
   if front.charge > threshold -> return (too close to Super: save for it);
   if roll >= profile.unk_05 -> return; if hook && hook(1) -> reroll, **action 16**.
Profile power bytes (from template): no partner: unk_04 = tpl[4], unk_05 = tpl[5];
with partner: unk_04 = tpl[6], unk_05 = tpl[7]; always unk_06 = tpl[8], unk_07 = tpl[9].
Roll = `gAiTurnState->roll` of the last unit that acted before this check (never re-rolled
for once-entries; at index 2 usually last turn's value).

### 3.3 Hooks (hook(1) = CO Power, hook(2) = Super/Tag). "phase3" = `AiTurn_IsPhase3`
(phase == 3, i.e. the first check of the turn, before any unit except Ooziums moved).
* `AiTurn_IsPhase3` (0x020995a4): TRUE only at the first check (both kinds).
* `func_02099520`: always TRUE.
* `func_020991f4` (Andy): phase3 AND some own uncarried unit has hp < 91.
* `func_020991b0` (Olaf): TRUE unless weather SNOW; in snow only kind 2. (any check)
* `func_02098e7c` (Sonja): kind 1 needs fog/rain; then phase3.
* `func_020992c8` (Drake): fog/rain -> TRUE; else kind 2 at phase3 -> FALSE, else TRUE.
* `func_020994b8` (Colin): kind 1 and factoryDomainsOwn != 0 (owns a factory); kind 2 at
  phase3. (Step 4 above makes Colin's CO power fire whenever ready and hook agrees.)
* `func_020990c4` (Sasha): kind 2 at phase3; or funds >= 30000 and an enemy front CO has
  more charge than ours.
* `func_02099338` (Eagle): at the LAST check (phase 27 no fog / 32 fog) sets phase = 3 and
  returns TRUE -> after the power the unit pipeline restarts at table index 3, so all
  units act again (Lightning Strike). Eagle's non-foot units also skip threat maps
  before that check while his Super is ready (`Ai_UnitUsesThreatMaps`), and Black Bombs
  move at index 25/30 only for Eagle with Super ready.
* `AiPowerCheck_HasFactoryOrFreeCity` (Hachi): TRUE if factoryDomainsOwn != 0; else
  kind 1 FALSE; kind 2 if phase3 or own city with no unit on it.
* `AiPowerCheck_EnemiesOnProperties` (Kindle): kind 2 only at phase3; kind 1: count enemy
  units (not Oozium, not carried) and those on a property (not silo):
  onProp > 0 && (onProp*5 >= total || onProp >= 5).
Template per CO (set 1, mods 0; `data_02161b8c[1]`), [tpl4,5 | tpl6,7 | tpl8,9]:
NONE t0 IsPhase3 [25,95|10,70|50,80]; Nell t2 IsPhase3 [25,95|0,0|40,70];
Andy t3 f991f4 [15,95|10,70|50,80]; Max t4 IsPhase3 [25,95|5,70|50,80];
Olaf t9 f991b0 [0,0|0,0|40,80]; Sami t5 IsPhase3 [0,0|0,0|50,80];
Grit t10 IsPhase3 [25,95|5,70|50,80]; Kanbei t17 IsPhase3 [25,95|10,70|50,80];
Sonja t18 f02098e7c [50,95|0,0|20,50]; Eagle t13 f99338 [0,0|0,0|50,80];
Drake t14 f992c8 [50,95|30,70|50,80]; Von Bolt t21 IsPhase3 [0,0|0,0|50,80];
Jugger t22 IsPhase3 [35,85|5,50|50,80]; Lash t23 IsPhase3 [25,95|10,70|50,80];
Koal t24 IsPhase3 [50,95|5,70|50,80]; Hawke t25 always [15,95|5,50|50,80];
Hachi t6 FactoryOrFreeCity [100,100|75,95|75,95]; Colin t11 f994b8 [100,100|100,100|30,50];
Jess t15 IsPhase3 [25,95|10,70|50,80]; Sensei t19 IsPhase3 [15,70|5,70|50,80];
Jake t7 IsPhase3 [30,95|5,70|50,80]; Rachel t8 IsPhase3 [0,0|0,0|40,70];
Sasha t12 f990c4 [50,95|50,95|50,80]; Javier t20 IsPhase3 [20,95|10,70|50,80];
Grimm t16 IsPhase3 [20,95|10,70|50,80]; Kindle t26 EnemiesOnProps [100,100|10,70|50,80];
Flak t27 IsPhase3 [35,95|5,70|50,80]; Adder t28 IsPhase3 [50,95|5,70|50,80].
(unk_04 = 0 -> CO Power only when charge == coCost exactly; unk_05 = 0 -> never CO
Power since roll >= 0. E.g. Olaf/Sami/Eagle/Von Bolt/Rachel never use plain CO Power.)
Profile selection `AiProfile_BuildForPlayer`: set = MapHeader.unk_41 (0 -> set 1).
If set != 0: coEffectsOn -> templateIds[front CO]; campaign & player human in the other
screen -> set 1's template; else templateIds[0] (t0). Set 0 (default): set 1 mods/template.
Sets 2-41 differ mainly by modsId (and a few CO overrides: set 9 Jugger t31 Lash t32;
set 23 Kanbei t30 Koal t29; sets 35/37 Sensei t33).

### 3.4 Tag / swap (state 5, `AiTurn_RunPowerStep`)
* tagPowerHalf 0: if `AiCo_FrontCloserToSuper()` -> action 15 (swap CO); state 6.
  `AiCo_FrontCloserToSuper`: needs coEffectsOn, front.powerState == 0, partner. Let
  dF = SuperCost(P,0) - front.charge, dB = SuperCost(P,1) - back.charge.
  If dF == dB or (front.charge == 0 and back.charge == 0): TRUE iff
  `AiCo_TagRank(front) < AiCo_TagRank(back)`. Else TRUE iff dF < dB (signed).
  Ranks: Kanbei 0 if factoryDomainsOwn else 2; Max 1; Sonja 3 in fog/rain else 2;
  Sami 4; Grit 5; Hachi 6 / Colin 7 if factoryDomainsOwn else 2; all others 2.
  (Literal reading: swaps when the front CO is closer to its Super; unclear why.)
* tagPowerHalf 1 (front half of a Tag power ran): action 15; after it, if tagPowerHalf ==
  BACK -> state START: a full second AI turn (profile rebuilt with roll 100) for the back
  CO; else state 6.
* tagPowerHalf 2: state 6.
`AiPlayer_FrontCoNearerToSuper` (same dF < dB test, u32 compare; FRONT->TRUE, BACK->FALSE)
feeds `AiUnit_GetRepairValue` in end actions.

## 4. Orders and behaviours

### 4.1 MapUnit.aiOrder (4 bits, values 0-10)
Set from map pre-deploy rows (`Map_PlacePredeployedUnits`: aiOrder, aiTarget only kept
for 8/9/10, `unk_0c_4 = row.unk_0a`), from `AiBuild_RollOrder` for built units (0-6),
`Unit_Init` = 0. Semantics (from § 2.2 chains and `AiUnit_PickOrderSite`):
0 general attacker (nearest worthwhile enemy, then enemy properties, enemy HQ);
1 reckless attacker (no threat maps, no retreat, supply only);
2 HQ rush if an enemy HQ exists (else 0);
3 go to non-owned properties threatened by enemies (support capture);
4 escort own infantry (claims one foot unit per transport/escort);
5 defend own properties that have an enemy nearby;
6 guard own HQ (if own HQ, else 5);
7 hold position (never moves; indirect fires from place; direct attacks only adjacent in
  fog phase 10; `Ai_PlanIndirectAttack` skips its tile flags; other units never
  displace it: `AiUnit_HandleUnitAtTarget` returns; `AI_ORDER_ANY_TILE` in tile search);
8 move to firing range of aiTarget tile; 9 move onto/toward aiTarget tile;
10 = 8 without threat maps.
Order changes at runtime: `AiUnit_BoardSeaTransport` (ai_transport_act.c) sets
2/6 -> 0 (target cleared) when a unit boards a sea transport; `AiTransport_SecondCargoHasTaskAt` may
rewrite the second cargo's order to 0/3/4/2 on unload; `AiTransport_UnloadAt` copies the
first cargo's order (if < 7) to the second (non-foot, non-APC).
Foot units, transports, sea transports, Ooziums, Black Bombs ignore aiOrder (own
routines), except indirect/direct classes.

### 4.2 `AiBuild_RollOrder(type, excluded)` (ai_build_buy.c)
Return 0 if orderWeights[0] < 0 or type is a sea mover. If `Ai_HasOwnBaseNearHq()` (own
HQ and own base within Manhattan 4) and no enemy within Manhattan 6 of HQ
(`Ai_HasEnemyWithin`, ignores visibility): exclude order 6. weights[i] = (u8)orderWeights[i]
or 0; total = sum (u32); `r = (u8)((u32)Rng_Next() % total)`; first i with weights[i] >
r (r -= weights[i]); fallback 0. (total == 0 would divide by zero; u8 truncation of r
if total > 255.) Caller always passes excluded = 0 (`AiTurn_QueueBuildAtSite`).
Template 0 weights (orders 0..6): MdTank/Mega/Neo [25,0,20,20,10,20,5], Tank
[20,0,15,20,20,20,5], Recon [0,0,45,25,25,0,5], Pipe 100/0.., Arty [60,0,20,0,0,20,0],
Rockets [90,0,0,0,0,10,0], AA [30,0,0,30,20,15,5], Missiles [10,0,0,30,0,55,5], Fighter
[30,0,0,30,0,35,5], Bomber [10,0,10,50,0,25,5], B-Copter [35,0,0,40,0,20,5]; Inf, Mech,
APC, BBomb, BBoat, T-Copter, Lander, Oozium: -1 (order 0). Other templates differ (e.g.
Eagle t13 MdTank [95,0,0,0,0,0,5], Kindle t26 [10,0,5,30,10,40,5]).

### 4.3 AiUnitProfile fields
* `unk_00` (from mods.units[t][0]; mods0: 100 except APC, Piperunner, Black Bomb,
  Black Boat, T-Copter, Lander, Oozium = 0):
  build permission/weight: `AiProfile_AllowsBuild` needs != 0; build score `*= unk_00 /100`
  (ai_build_pick.c); Fighter/Cruiser/AA build paths require != 0.
* `threatMaxLimit`, `threatSumLimit`: § 2.4.
* `unk_03` = tpl unit byte 4: fuel percent below which serviceWanted = 1 (supply).
* `unk_04` = tpl unit byte 5: hp (0-100) below which serviceWanted = 2 (repair; cleared at
  hp >= 61). Template 0: Tank 20/20, MdTank 30/20, Inf 10/20.
* `unk_05` (mods.units[t][1]; mods0: 34 for Inf..Rockets, AA, Missiles; 0 for air/sea,
  so those always get unk_0c_4 = 1): percent chance (vs stale roll) that a newly
  built armed unit gets unk_0c_4 = 0.
* `orderWeights[7]`: § 4.2.
MapUnit.unk_0c_4 ("stays home"?): search range multiplier = unk_08[7] (mods0: 10) if set,
else unk_08[6] (mods0: 4), applied to 4 (foot) or moves (others) and capped 110, only when
own SEA domain exists (`AiUnit_GetSearchMovement`); foot units with it never board
Lander/Black Boat (`AiFoot_BoardTransportForSite`); cleared when an own Lander/BB is in
move range (`AiFoot_HeadForCaptureSite`). Exact intent unclear.
AiProfile global bytes unk_08[0..11] from mods (mods0 = [2,2,5,10,5,3,4,10,7,15,10,10]):
[0]/[1] foot quotas by unk_0c_4, [2] Mech %/day, [5] order-3 site cap, [6]/[7] search
multipliers, [8] site radius, [9] build-limit mask, [10],[11] day thresholds in builds.

### 4.4 Player.aiBehaviour (STRIKE 0, ASSAULT 1, GENERAL 2, DEFENSE 3)
* Profile roll: DEFENSE 0, ASSAULT 100 (also on power reroll: non-DEFENSE 100).
* DEFENSE: foot units skip AttackCapturingUnit + PickAttackTarget in their routines
  (`AiFoot_*`, ai_unit_act.c); `AiAttack_Score` with COST_VALUE returns 0 (no risky
  attacks); object attacks only from safe tiles; `Ai_ClearThreatInAntiAirCover` NOT run
  (it only ever runs on the Black Bomb's maps, func_0209b2b0, called by `AiBlackBomb_Act`
  and by end-of-turn step 8 when `Ai_WantsBlackBomb`: the other behaviours clear the bomb's
  threat under their own AA cover where no land or sea enemy reaches).
* ASSAULT: in threat maps, direct and unarmed acting units ignore enemy direct attackers.
* STRIKE: `Ai_UnitUsesThreatMaps` FALSE (no threat at all); AI_ATTACK_NO_CHIP filter off;
  no damage quartering for big own hp loss; Oozium attacks allowed (score 1).
* GENERAL: object-attack filter on threatSum (above).
* Initial value (Players_ApplyBattleSetup): never from the map or a script. Campaign: the
  map's last slot GENERAL, the others gPlayRecords.campaignAiBehaviour (the player's tactic for
  the computer ally on the other screen, Menu_CycleAiBehaviour); War Room: slot 1 the player's
  choice, others GENERAL; versus: the setup screen's setting (unk_2e2, GENERAL by default).
  Action 27 is that menu's change sent to the other consoles in link play (UnitAction_Send),
  not a script command.

## 5. Claims, capture marks, end-of-turn

* Site table `unk_6088` (per property: claimCount, unk_04, unk_05), all zeroed at turn
  start. claimCount++ by: `AiFoot_PickCaptureTarget` (when capture needs >= 2 turns),
  `AiFoot_HeadForCaptureSite` (old target kept or new tile, units hp >= 61),
  `AiTurn_ClaimCaptureTargets`. Read by HeadForCaptureSite (first pass skips claimed),
  `AiTurn_ClaimCaptureTargets`. Released by `AiFoot_BoardTransportForSite` (boat) and
  `AiTurn_ReleaseCaptureClaims`.
* `AiUnit_MarkFinishingCapture` (in PerformAction): capture action by unit hp >= 61 that
  completes this turn -> unk_0c_5 = 1.
* `AiTurn_ClaimCaptureTargets` (idx 15/16 fog): for own Inf/Mech with unk_0c_5, slot
  order: fill moves with `AiUnit_GetSearchMovement`, nearest (lowest rangeMap) capturable
  or silo tile with claimCount == 0, ties -> later tile (`best >= cost`); claim it, set
  aiTarget; if cost <= usable movement clear unk_0c_5 else transportWanted = 1 (APC).
  Purpose: let empty transports (next phase) ferry the capturer to its next site.
* `AiTurn_ReleaseCaptureClaims` (after empty transports): for those still flagged,
  claimCount-- on target (or on own tile if no target), clear target and flag.
* `gAiTransportsSentToUnit[64]` (per foot slot & 63): claimed by `AiTransport_PickFootUnit`
  (empty APC/T-Copter and order-4 escorts) so two transports don't go to the same foot
  unit; cleared at turn start and at idx 12 (13 fog), i.e. order-4 units (idx 14) and
  transports (idx 16) start fresh after foot units moved.
* `claimedLandmass` (`AiUnit_ClaimLandmass`, from SeekSeaTransport): ground direct unit
  with own ground factory and own sea domain; flood as Tank; abort if own base on the
  landmass; count non-silo properties P, own units with claimedLandmass U, of which foot
  F. Foot: claim if (P<=3 && F==0) || (P>3 && F<=1). Others: P<=3 && U==0; P<=6 &&
  U-F==0; P>6 && U-F<=1. Claimed units stay (search range 110, no other map, no boat).
* `AiTurn_BuildCaptureMap` (idx 18): rangeScratch2 per tile: bit7 reachable by infantry
  from a non-team site, bit6 within Mech move (Manhattan), bits0-5 weight +8 per
  HQ/base/airport/port/tower site, +1 other, cap 63. (consumer not traced.)
* `AiUnit_HandleUnitAtTarget` (JOIN target occupied by own unacted unit, not order 7):
  if that unit is capturing or has more hp: temporarily switch acting unit (new roll),
  it continues capturing or attacks within the overlap of both reaches; else it is
  written into the queue at the cursor and planned first. Queue-cursor manipulation is
  intricate; edge case only.

### End of turn (state 4, `AiTurn_RunEndActions`, ai_end_actions.c)
`AiBuild_BuyAtSite` first (2-frame purchase in progress). Then steps, stop when one needs
more frames, abort to state 5 when build->unk_07 >= 50: 0 `AiEndActions_Start` +
`AiEndActions_BuildThreatMaps`; 1 `func_02091eb0`; 2 `AiTurn_TrySiteAction` (skipped day 1
when unk_07 == 0); 3 `AiTurn_TryBuildFighter`; 4 `func_02091c54`; 5 `AiTurn_TryBuildCruiser`
(3-5 skipped on day 1 or unk_07 == 0); 6 `AiTurn_TryBuildFootUnit`; 7 `func_02092134`;
8 `func_02090154` (T-Copter, Lander, Black Boat transport, Black Boat, APC), then Black
Bomb want + `AiSite_ScorePiperunnerNeed`; 9 `func_02091904`; then state 5.
Built units: aiOrder = RollOrder, service/transport/target reset, unk_0c_4 as § 2.4.

## Unclear / to verify
* Purpose of `AiCo_FrontCloserToSuper` swap direction; `func_020fa6f8` callback owner.
* `HandleUnitAtTarget` queue rewrite after a longjmp.
* Site counters unk_04/unk_05 never incremented -> order 3 cap always passes when
  unk_08[5] > 0.
