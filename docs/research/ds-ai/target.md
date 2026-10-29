# AW Dual Strike AI: target choice and move-tile choice (combat units)

Source: sturmds decompilation, `src/game/main/ai/*.c`, `src/game/main/combat/ai_attack_score.c`,
`src/game/main/combat/combat_*.c`, `src/game/itcm/range_map/*.c`. Every rule names the function.

Conventions used below:
- **hp** is the internal 0..100 value (shown hp = ceil(hp/10)). Chart damage is in percent.
- **costDiv10** = `Ov000_gUnitStats[type].costDiv10` = unit price / 10 (Tank 7000 -> 700).
- **Scan order** for "every tile" loops: `for y = 0..H-1 { for x = 0..W-1 }` (row-major).
  For "box" loops (neighbours, ranges): same row-major order inside the clamped box, filtered by
  Manhattan distance.
- **rangeMap** = s8 per tile; `-1` unreachable. `RangeMap_FillUnitMoves(u)` = cost to reach each tile
  with the unit's move points this turn (`Unit_GetMovePoints`: min(movement, fuel/fuelRate)),
  **blocked by units of other teams** (arg4=1, `RangeMap_QueueStep`). Own/allied units do not block
  passing (but tiles holding a unit are refused as end tiles by the pickers).
  `RangeMap_MarkAdjacentTiles(111)` writes 111 on every unreachable tile adjacent to a reached one
  ("attackable from a reachable tile").
- **AiUnit_PerformAction(x, y, action, target, arg)** ends the acting unit's routine immediately
  (`longjmp`). So in every step list below, the **first step that calls it wins**; later steps
  never run. Moving to its own tile with action 2 (wait) also longjmps but records nothing: the unit
  just stays (sets `unk_08_7`).
- While a unit acts it is **lifted off `unitAt`** (`AiTurn_RunQueue`), so its own tile counts as
  free in all searches, and it never blocks enemy move fills in the threat maps.
- `gAiTurnState->unk_05` = the acting unit's usable movement this turn
  (`Unit_GetUsableMovement`).
- `gAiTurnState->roll = Rng_Next() % 100`, rolled once per queued unit (`AiTurn_RunQueue`,
  `Ai_SwitchActingUnit`). **It is NOT used by any target or move-tile choice of combat units.**
  (Used only by foot capture tie-break `AiFoot_PickCaptureTarget` (roll < 50), CO power
  (`ai_power.c`), special units (`ai_special_units.c`, quartiles) and building.)

---------------------------------------------------------------------------------------------------

## 0. Per-unit step lists (where targeting/moving happens)

The queue routine depends on the unit's class and `aiOrder` (4 bits, 0..10).
`func_020af5f8` = service step (supply/repair request, see 5.3). `Ai_BuildThreatMaps` builds 4.

Direct units, `AiUnit_ActByOrder` (ai_unit_act.c):

| order | steps in order (first PerformAction wins) |
|---|---|
| 0 | BuildThreat, service, **PlanAttack**, RetreatTowardSite, **MoveToEnemyTarget**, SeekSeaTransport, HeadForObjectTarget, MoveToEnemyProperty, func_020aac28 (enemy HQ), MoveToOtherMap, **WaitInPlace** |
| 1 | **ClearThreatMaps** (ignores danger), SeekSupply, PlanAttack, MoveToEnemyTarget, SeekSeaTransport, HeadForObjectTarget, MoveToEnemyProperty, enemy HQ, OtherMap, WaitInPlace (no retreat) |
| 2 | if an enemy has an HQ (`func_0209dd7c`): BuildThreat, service, PlanAttack, RetreatTowardSite, **enemy HQ**, SeekSeaTransport, ObjectTarget, EnemyProperty, MoveToEnemyTarget, OtherMap, WaitInPlace; else = order 0 |
| 3 | ..., PlanAttack, Retreat, **capture-site tile** (`Ai_FindCaptureSiteTile`), SeaTransport, ObjectTarget, EnemyProperty, EnemyTarget, OtherMap, Wait |
| 4 | ..., PlanAttack, Retreat, **pick foot unit** (`AiTransport_PickFootUnit`), SeaTransport, ObjectTarget, EnemyTarget, EnemyProperty, OtherMap, Wait |
| 5 | ..., PlanAttack, Retreat, **nearest own property** (`Ai_FindNearestOwnPropertyTile`), ObjectTarget, EnemyTarget, SeaTransport, EnemyProperty, OtherMap, Wait |
| 6 | if own HQ: ..., PlanAttack, Retreat, **own HQ** (`Ai_FindOwnHqTile`), SeaTransport, ObjectTarget, OtherMap, Wait (never chases enemies); else = order 5 |
| 7 | `AiUnit_ActOrder7`: stays, no step at all (hold position, does not even attack) |
| 8 | ..., PlanAttack, Retreat, **aiTarget tile** via `func_020a9f9c` (needs reach in search movement + FindFiringTile), SeaTransport, ObjectTarget, Wait |
| 9 | ..., PlanAttack, Retreat, **aiTarget tile** via `Ai_FindReachableAiTarget` (whole-map fill), SeaTransport, ObjectTarget, Wait |
| 10 | ClearThreatMaps, SeekSupply, PlanAttack, aiTarget (as 8), SeaTransport, ObjectTarget, Wait |

"..." = `Ai_BuildThreatMaps(); func_020af5f8();`. Orders 8/9/10 use `MapUnit.aiTargetX/Y`
(6-bit, 63 = none). Order 7 also makes `Ai_CanEndMoveAt` accept any tile.

Fog variant `AiUnit_ActByOrderFog` (direct units in fog): orders 0,2-6,8,9 and 1,10 =
`Ai_BuildThreatMaps; func_020af5f8; AiUnit_PlanAttack` only (attack phase, no move);
order 7 = `Ai_ClearThreatMaps; AiUnit_AttackAdjacent` (attack only from the current tile).

Indirect units have two passes:
- attack pass `AiUnit_ActByOrderGroup`: orders 0,2-6,8,9: BuildThreat, service, PlanAttack;
  orders 1,7,10: ClearThreatMaps, PlanAttack. Sets `AI_STEP_NO_ADJUST` unless serviceWanted == 2.
- move pass `AiIndirect_MoveByOrder` -> `AiIndirect_MoveOrderN`: same lists as the direct
  orders, **but PlanAttack runs only in fog or rain** (`fog != 0 || weather == RAIN`); order 7 =
  (PlanAttack if fog/rain) then wait in place.
So without fog an indirect unit fires only from where it stands (attack pass), then (if it did
not fire) moves in the move pass. (Phase ordering of the two passes: outside this scope.)

Infantry/Mech use `AiFoot_MoveAndAttack` (capture logic first, then `AiUnit_PlanAttack`).

`AiUnit_PlanAttack`: `UnitType_GetAttackKind` 0 (max range 1) -> `AiUnit_PickDirectAttack`;
1 (max range > 1) -> `Ai_PlanIndirectAttack`; others nothing.

---------------------------------------------------------------------------------------------------

## 1. Attack target choice

### 1.1 The score: `AiAttack_Score(flags, pos)` (combat/ai_attack_score.c)

Inputs: low 16 bits of `flags` = defender unit slot; flag bits:
`AI_ATTACK_HEAVY_HIT 0x10000`, `AI_ATTACK_SAFE 0x20000`, `AI_ATTACK_TANK_VALUE 0x40000`,
`AI_ATTACK_COST_VALUE 0x80000`, `AI_ATTACK_NO_CHIP 0x100000`. `pos` = tile the attacker fires from.

Step A - simulate (`Combat_SimulateChecked` -> `Combat_SimulateBattle`):
- attacker temporarily placed on `pos`; both `Combatant_Init`, `Combatant_PickWeapon`
  (distance = Manhattan), `Combatant_CalcDamage(att, isCounter=0, rollLuck=1)`,
  `Combatant_CalcDamage(def, isCounter=1, rollLuck=1)`.
- **Luck is rolled for real**: `Combatant_CalcDamage` adds `Rng_Next() % goodLuck` and subtracts
  `Rng_Next() % badLuck` (badLuck roll only when badLuck != 0); skipped when base damage is 0.
  `Player_GetGoodLuck` = 10 when CO effects are off, else tagStars*5 + skill luck + CO block value.
  => Each evaluated candidate consumes 1-4 RNG calls, and the estimate is one random luck sample
  (not average, not worst case). Order of calls: attacker good, attacker bad, defender good,
  defender bad.
- Strike order: defender first if `CounterFirst(defender owner)`, else attacker first
  (`Combat_StrikeAndCounter`: striker damage scaled by its shown hp/10, then
  `Combatant_TakeHit`: hpLost = (200 - defense) * damage / 100; the counter uses the remaining hp).
- `Combat_ClampHp`: if both would die, the one with lower hp dies and the other keeps 1 hp
  (tie: attacker survives).
- Result in `combatants[0]` (attacker) / `[1]` (defender): `.hp` (after), `.hpLost`, `.weapon`.

Step B - rejections (return 0 = "do not attack"):
1. `ATTACKER.weapon == NONE` -> 0.
2. `SAFE`: attacker hpLost >= 10 or attacker dies -> 0.
3. `HEAVY_HIT`: defender unarmed (attack kind 2) -> 0; defender survives with hpLost < 30 -> 0.
4. Compute (integer division):
   `loss   = (attacker.hp - ATT.hp)   * costDiv10(attacker) / 100`
   `damage = (defender.hp - DEF.hp)   * costDiv10(defender) / 100`
   i.e. **funds/10 destroyed on each side**, counter-damage included.
5. **HQ emergency**: if defender is capturing (`captureProgress != 0`) on an HQ tile that is not
   an enemy tile of the attacker (`Unit_IsEnemyTile(...) == 0`, i.e. the AI's own/team HQ) and
   `Unit_CaptureEndsNextTurn(defender)`, skip all checks 6-9 (goto bonuses).
6. `TANK_VALUE`: defender unarmed -> 0; damage < costDiv10(Tank)*60/100 -> 0 (unsigned compare).
7. `COST_VALUE` and attacker type > Mech and != Recon: defender unarmed -> 0; if
   costDiv10(attacker) >= costDiv10(Medium Tank): damage < 40% of Md Tank costDiv10 -> 0, else
   damage < 40% of Tank costDiv10 -> 0; defender survives with hpLost < 20 -> 0;
   player `aiBehaviour == DEFENSE` -> 0.
8. `NO_CHIP` and defender != Sub and aiBehaviour != STRIKE: defender survives with hpLost < 20 -> 0;
   defender unarmed sea unit -> 0.
9. Oozium defender: killed -> return 0xffff; else attacker indirect or foot -> 1; else
   aiBehaviour STRIKE ? 1 : -1. (-1 is nonzero, but every caller also requires
   `rating >= best` with best starting at 0, so -1 is effectively a refusal.)
10. Chip / costly trade discounts:
    - defender not Megatank: if defender survives and its hp loss <= 10 -> `damage >>= 2`;
      if attacker hp loss >= 70 and behaviour != STRIKE -> `damage >>= 2`.
    - Megatank: if survives, loss <= 10 and `Unit_CanRepairAt(defender, its tile)` -> `damage >>= 2`;
      if loss <= 10 and attacker loss >= 70 and != STRIKE -> `damage >>= 1`.

Step C - bonuses (`mult` starts at 1):
- Fighter vs Fighter, Bomber vs Cruiser, Bomber vs Anti-Air: `damage += damage>>1; loss >>= 1`.
  Else if defender Megatank: `damage <<= 1`.
- Kill on a tile where the defender would be repaired (`DEF.hp == 0 && Unit_CanRepairAt`):
  `damage += costDiv10(def)*20/100`.
- Infantry defender `damage <<= 1`; Mech `damage = damage*3>>1`. If it is capturing and the tile is
  not an enemy tile of the attacker (`Unit_IsEnemyTile != 1`, i.e. ours; neutral unclear):
  HQ `mult <<= 3`, Base `<<= 2`, Airport/Port/ComTower `<<= 1`; and if the capture ends next turn:
  if killed and defender.hp < 50 -> `damage = damage*50/defender.hp`; `mult <<= 1`; HQ again `<<= 1`.
- By defender attack kind: unarmed (2): empty `damage >>= 2`, carrying and survives `damage >>= 1`;
  direct (0) `mult <<= 1`; indirect (1) `mult *= 3`; Black Bomb (3): if killed:
  (hp < 80 -> damage = damage*80/hp), `mult <<= 1`, `damage += costDiv10*50/100`; else `damage >>= 1`.
- **Bad trade test**: if `damage*mult - loss*2 < 0`: if `UnitType_BestBaseDamage(def, att) <= 1`
  and attacker survives -> `loss = 0`; else return 0.
- Focus bonus: `damage += (damage * AiAttack_CountTeamUnitsInReach(defender)) >> 5`.
  Count = AI-team units the defender could attack next turn (`Unit_CanBeAttackedBy`):
  direct defender: AI-team units within Manhattan distance <= defender move range, air units count
  2, plus the acting unit (2 if air); indirect defender
  (`AiAttack_CountTeamUnitsInFireRange`): AI-team units in [minRange, maxRange], times 3.
  (Protects the team: a more dangerous defender is worth more.)
- Safe-spot bonus: if at `pos` `threatMax <= 50 && threatSum == 0` and attacker not dived:
  `damage += min(costDiv10(defender), 800)`.
- `score = (u32)(damage*mult - loss*2) >> 3`; if any of the top 16 bits set -> 0xffff; if 0 -> 1.

So: value in funds/10 of HP destroyed, counter-damage cost subtracted twice, kill/capture/type
multipliers, no terrain term (terrain only acts through the simulated damage), CO only through
the simulated battle (firepower, defense, luck, counter-first). **Minimum score to attack: any
nonzero return** (the floor is 1); refusal only through the zero returns above.

### 1.2 Direct units: `AiUnit_PickDirectAttack` (ai_unit_move.c)

- flags = `AI_ATTACK_NO_CHIP` if acting unit is a Cruiser and `AiUnit_CruiserCanReachSub` (an enemy
  Sub within its search movement + 1), except on map id 238; else 0.
- `RangeMap_FillUnitMoves(acting)` + `MarkAdjacentTiles(111)`; scan all tiles row-major where
  rangeMap >= 0 (reachable or adjacent to reachable).
- Per tile: map objects / hp tiles first if `AI_TARGET_FLAGS` allow (see 1.6), else the unit:
  enemy team, `Map_IsTileVisible` (in sight and not a hidden unit), `FindAttackTile(x,y,pos)`
  (best adjacent stand tile, see 2.1) must succeed.
- Tile danger flag: if at `pos` `threatSum >= profile.threatSumLimit`, or (`threatMax >=
  threatMaxLimit` and target is an empty unarmed unit), and not `AiTile_HasStrongAllyInReach`
  -> add `AI_ATTACK_COST_VALUE` (i.e. only big-value hits allowed from a dangerous tile).
  `AiTile_HasStrongAllyInReach(pos, target)`: fill from pos with acting type, movement unk_05,
  no blocking; any AI-team unit (not acting) on a reached tile that is direct, not Inf/Mech/Recon,
  hp >= 60, chart damage vs target > 0, and (not yet acted, or acted but standing on a tile with
  threatSum >= limit).
- `rating = AiAttack_Score(flags | tileFlag | slot, pos)`.
  Accept if `rating != 0 && rating >= unitScore` (**ties: the later tile in row-major order wins**).
- Leave-room rule: if `AiUnit_TeammateOutdamages(target)` (acting unit is ground/sea direct, the
  simulated hit leaves the target alive with hpLost < 30, and an un-acted, non-capturing, direct,
  non-air AI unit within 4 tiles of the target has
  `other.hp * Ai_BestDamage(other,target) > acting.hp * Ai_BestDamage(acting,target) + 2000`):
  count the target's 4 sides with rangeMap >= 0 and not holding an already-waited unit; if <= 1
  open side, skip this target, and if the acting unit stands on one of those sides set
  `holdsLastSide`.
- End: best unit -> `AiUnit_PerformAction(pos, 4 /*attack unit*/, slot)`; else best object
  (action 5); else if `holdsLastSide` -> `AiUnit_MoveToSafestTile` (step aside); else fall through
  to the next step.

Note: the target loop scans **tiles**, and for each tile the attack position is fixed by
`FindAttackTile` before scoring. Only one stand tile is scored per target.

### 1.3 Indirect units: `Ai_PlanIndirectAttack` (ai_unit_move.c)

Fires from its current tile only (pos = own tile).
- flags (unless aiOrder 7):
  - on own-team **Base** with hp > 80 -> `AI_ATTACK_TANK_VALUE` (needs >= 60% of a Tank's value);
  - else if on an own-team factory tile (base/airport/port), or (ground unit with hp <= 70 and
    `Map_IsOwnedNonRepairTile(x,y) == 0`) -> `AI_ATTACK_HEAVY_HIT` (kill or >= 30 hp, armed target).
    [`Map_IsOwnedNonRepairTile` not decompiled; semantics from name.]
- Box scan, row-major, tiles with minRange <= dist <= `GetUnitMaxRange` (CO-adjusted).
  Objects / hp tiles if flags allow; else enemy, visible unit:
  `score = AiAttack_Score(flags | slot, pos)`; keep if `score != 0 && score >= best` (**later wins
  ties**).
- Unit attack first (action 4), else best tile/object attack (action 5, from own tile).

### 1.4 Opportunistic attack after a move: `AiUnit_AdjustAction` -> `AiUnit_WaitToAttack` (ai_unit_target.c)

Every `AiUnit_PerformAction` with action 2 (wait), unless `AI_STEP_NO_ADJUST` or
`AI_STEP_UNIT_AT_TARGET`, is upgraded:
- direct: `AiUnit_FindBestAdjacentTarget(x,y)`: the 4 neighbours of the destination (box order
  row-major), enemy, visible, `AiAttack_Score(slot | AI_ATTACK_SAFE, dest)`; keep if
  `bestScore < score` (**strict: first wins ties**). If found -> action 4.
- indirect: only if the destination is its own tile: `AiUnit_PickIndirectTarget` (same, range
  ring, SAFE flag, strict `<`, first wins).
So every move toward a target (MoveTowardTile, MoveToSafestTile, retreat...) ends with an attack if
an adjacent enemy can be hit while losing < 10 hp and surviving. Then `AiUnit_UpgradeWaitAction`
(capture for Inf/Mech, Sub/Stealth dive/surface, APC supply, Black Boat repair, carrier unload).
Note: the upgrade changes the action, so the chosen tile itself was **not** picked for attacking.

### 1.5 Other attack pickers (same score)
- `AiUnit_AttackAdjacent` (fog, order 7): neighbours of own tile, `AiAttack_Score(slot, ownTile)`,
  `rating >= best` (later wins), no threat/side checks.
- `AiUnit_TryAttackBeforeRepair` (first step of `AiUnit_HeadForRepairTile`): like
  PickDirectAttack with flag `HEAVY_HIT`, `score >= best` later wins, side rule; on success clears
  `serviceWanted`.
- `AiUnit_PickDirectAttackInReachOf(other)` / `AiUnit_AttackFromPlaceThenMove(mover)`: used by
  `AiUnit_HandleUnitAtTarget` (action 10 = join, when another own unit stands on the target):
  flags `HEAVY_HIT | SAFE`, only tiles both units can reach; then `AiUnit_MoveToSafestTile`.
- `AiFoot_PickAttackTarget` (Infantry/Mech, ai_foot.c): vehicles are targets only if indirect, or
  for a Mech with ammo; foot targets only if capture ends next turn, or (hp > 30 and (capturing or
  hp > 60) and own capture points < 12); infantry vs vehicle needs hpLost >= 15 or kill; plus
  silo preference.

### 1.6 Map objects / hp tiles (`AI_TARGET_FLAGS->attackObjects / attackTiles`)
`rating = Unit_BestDamageToTargetKind(acting, kind) * acting.hp / 100`; skip unless
`rating >= hp || rating >= 10`; needs a weapon (`Combat_CalcDamageToTarget`). Selection keeps the
lowest-hp object that it can destroy, preference logic:
`if rating >= bestHp { if rating < hp || bestHp > hp: skip } else if bestHp < hp: skip`.
DEFENSE behaviour: non-foot unit that would not destroy it skips dangerous stand tiles
(threatMax >= limit or threatSum >= limit). GENERAL behaviour: skip stand tiles with threatSum >=
limit when `Ai_CountReachableAdjacentTiles(unitAttackX, unitAttackY) >= 2` (uses the current best
*unit* attack tile, -1 if none; looks like an original bug). Also needs `Ai_CanEndMoveAt`.
Unit targets always take precedence (performed first).

### 1.7 Randomness in target choice
- No `roll` threshold anywhere in attack choice.
- The luck sample inside `AiAttack_Score` (RNG-driven, see 1.1).
- `FindAttackTile` tie: `MainLoop_GetFrameCount() & 1` (see 2.1) - frame-counter, not RNG.
For a deterministic re-implementation, both must be replaced (e.g. average luck, fixed tie rule).

---------------------------------------------------------------------------------------------------

## 2. Tile to attack from

### 2.1 Direct: `FindAttackTile(targetX, targetY, pos)` + `AiTile_ScoreAttackFrom` (ai_tile_search.c)

Candidates: the 4 neighbours of the target (box row-major: up, left, right, down).
`AiTile_ScoreAttackFrom(x,y)`:
- -1 if off map, occupied (`unitAt != 0`; the acting unit's own tile is free), rangeMap < 0 or
  rangeMap > `unk_05` (so the 111 marks are excluded).
- `threat = threatMax + 2*threatSum`
- `score = max(0, 15 - rangeMap)` (cheaper-to-reach tiles slightly better, 0..15)
- terrain: unless the tile is a factory (base/airport/port) owned by the unit's team:
  `score += (Unit_GetTerrainStars(player, type, terrain)/10 + 1) << 4`
  (`Unit_GetTerrainStars` = stars*10 minus each enemy front CO's `terrainStarCut`*10, >= 0; air
  units get 0) -> 16 per (star+1).
- `TerrainFirepower(player,type,x,y) != 0` and `minRange != 0` -> `+0x100`.
- `score += (768 - threat) << 9`  (**dominant term: lowest threat wins**).
- not a factory tile and `Unit_CanRepairAt` -> `+0x80000`.
- `Unit_IsBlackHoleOnFlaggedTile` -> `+0x100000`.
- `threat < 20` -> `+0x200000`.
Priority therefore: low-threat (<20) > black-hole flagged tile > repair tile > threat value >
firepower bonus > defence stars > cost to reach.

Selection: `bestScore = 0`; skip `score < bestScore`; on `score == bestScore` skip when
`MainLoop_GetFrameCount() & 1` (coin flip per frame: with an odd frame the first tile wins, with an
even frame the last tile wins). FALSE if none (note: a first candidate scoring exactly 0 on an odd
frame is skipped and leaves pos unset - edge case). Same picker with an extra
`Ai_IsTransportStopTile` filter: `AiUnit_FindStandTileNextTo`.

The `pos` check `Ai_CanEndMoveAt` is **not** applied for unit attacks (only for object attacks);
occupancy is handled by the -1.

### 2.2 Indirect: no choice when attacking (own tile). When moving toward a target, the stand tile
is `AiUnit_FindFiringTile(pos)` (ai_tile_search.c): among tiles in the box around the target with
`minRange <= dist <= GetUnitBaseMaxRange` (base range, no CO bonus) and `0 <= rangeMap <= 110`,
take the **smallest dist** (closest to the target, i.e. usually exactly minRange), ties -> lower
rangeMap cost, full ties -> later tile. Direct units: pos unchanged (returns TRUE).

---------------------------------------------------------------------------------------------------

## 3. When not attacking: where the unit moves

### 3.1 Destination ("site") per order (ai_find_target.c, ai_transport_act.c)

Search fills usually use `AiActingUnit_MarkAttackRange(AiActingUnit_GetSearchMovement())`:
fill from the unit (blocking off) with movement = 110 (whole map) unless the player owns sea
domain and the unit is a ground unit without `claimedLandmass`, in which case
`(Inf/Mech ? 4 : unk_05) * gAiProfile->unk_08[7 if unk_0c_4 else 6]`, capped 110; then mark
`range` rings with 111+i (indirect: CO max range; direct: minRange = 1).

- **`AiUnit_FindEnemyTarget`** (orders 0,1,2-fallback and as later steps): over enemy players
  1..N, slots ascending; enemy unit not carried, on a marked tile (reachable or within weapon range
  of reach); indirect actor needs `Player_CanSeeUnitAt` (woods/reef cover in fog); hidden Sub
  (unless actor is Cruiser) / Stealth need `Unit_IsVisibleToCurrentPlayer`; dived target needs
  `Ai_BestDamageVsDived > 0`. `score = Ai_BestDamage(actor, target)` (chart + current CO
  firepower, both weapons, ignoring ammo); `cost = rangeMap` at the target (Cruiser vs Sub:
  cost >> 2). Skip score < 20. **Strong (>= 50)**: lowest cost, `cost <= best` -> later wins ties;
  weak (20..49) likewise. Strong preferred; else weak. Then `AiUnit_FindFiringTile` (indirect).
  NB: direct actors are **not** restricted by vision here (fog knowledge "cheat"; only Sub/Stealth
  hidden).
- `func_020aac60` (enemy HQ): `Ai_FindNearestEnemyHqTile`: lowest rangeMap among enemy HQs
  (players ascending, `<=` later wins) -> FindFiringTile.
- `Ai_FindCaptureSiteTile` (order 3): capturable tile, site claim counter < `gAiProfile->unk_08[5]`,
  `Ai_HasEnemyWithinMoves(x,y,1,5)`, lowest rangeMap (`best < v` skip -> later wins ties).
- `Ai_FindNearestOwnPropertyTile` (order 5): own property, reachable (fill 110), enemy within
  moves (`Ai_HasEnemyWithinMoves(x,y,1,5)`), indirect: threatSum < threatSumLimit; lowest cost,
  later wins ties.
- `Ai_FindOwnHqTile` (order 6), `Ai_FindReachableAiTarget` (order 9), `func_020a9f9c` (8/10):
  fixed coordinates.
- `AiUnit_MoveToEnemyProperty`: reachable tile owned by another team, `func_020a3dfc(type,tile)`
  accepts, lowest rangeMap (later wins ties).
- `AiUnit_HeadForObjectTarget`: units dealing >= 10 to kind 4: object/hp tile with the lowest
  `AiTile_GetLowestAdjacentReach`.
- All destinations are then reached with **`AiUnit_MoveTowardTile(tx, ty)`**.

### 3.2 `AiUnit_MoveTowardTile(tx, ty)` (ai_unit_move.c) - the step tile

1. `rangeScratch = RangeMap_FillMoves(tx, ty, actingType, 110, arg4=0)` = move cost **from the
   destination** to every tile (no unit blocking), -1 unreached.
2. `rangeMap = RangeMap_FillUnitMoves(acting)` (this turn's reach, enemy-blocked).
3. `bestCost` = own tile's scratch cost if `AiTile_IsSafeStop(own tile)`, else 0x7fff.
   `bestDanger = 768`, `bestDist = 0`.
4. Row-major over tiles with rangeMap >= 0:
   - skip if `scratch > bestCost`; skip if `!AiTile_IsSafeStop(x,y)`;
   - `danger = threatMax + 2*threatSum`; `dist = Map_AxisDistanceGap(tx,ty,x,y) = ||dx|-|dy||`
     (prefers tiles on the target's diagonals);
   - if `scratch == bestCost`: skip if `danger > bestDanger`; skip if `danger == bestDanger &&
     dist > bestDist`; (equal everything -> **later tile replaces**);
   - if `scratch < bestCost`: replace regardless of danger.
   Lexicographic: min cost-to-destination, then min danger, then min axis gap, then last.
5. Sub/Stealth: a parallel "preferred" pick with the same rules among tiles that are not enemy-owned
   and have no visible enemy adjacent (`Ai_HasVisibleEnemyWithin(x,y,1)`); performed first if any.
6. `AiUnit_PerformAction(best, WAIT)` (then 1.4 may turn it into an attack). No safe tile -> the
   step does nothing and the next step in the order list runs.
Quirk: tiles from which the destination is unreachable have scratch -1, which is `<= bestCost` and
lowest, so they win. (s8 maps; 110 cap.)

`AiTile_IsSafeStop(x,y)` (the threat filter):
- `threatMax < gAiActiveUnitProfile->threatMaxLimit` **and** `threatSum < threatSumLimit`
  (both strict);
- `Ai_CanEndMoveAt(x,y)`;
- armed non-sea unit may not stop on a port unless enemy-owned (`Unit_IsEnemyTile`);
- not `Ai_IsTileNeededByAlly(x,y)`;
- unit waiting for a T-Copter (`transportWanted == 2`) not on port/shoal.

`Ai_CanEndMoveAt(x,y)` (ai_tile_search.c): aiOrder 7 -> TRUE. Occupied -> FALSE. Not a property ->
TRUE. Property not owned by the team: Inf/Mech TRUE; others FALSE if an AI-team Inf/Mech that has
not waited is within 3 tiles (leave it for capture); on a port FALSE if an AI-team un-waited
Lander/Black Boat within Lander movement; else TRUE. Own property: non-factory TRUE; factory:
TRUE if the property supplies the unit's kind and `AI_TARGET_FLAGS->unk_1` (bit 1 of
`gAiTurnState->flags`, set by `func_020af5f8` when servicing); own port FALSE while funds >= a
Battleship's price; Lander TRUE with an own base within 6, Black Boat within 3; else FALSE
(keep factories free for production).

`Ai_IsTileNeededByAlly(x,y)`: TRUE (avoid) when (a) the player has sea domain and an AI-team unit
with transportWanted 2 stands on an adjacent shoal/port, or (b) an enemy adjacent to (x,y) has
exactly one free side reachable by the acting unit (rangeMap >= 0 and empty) and an own, un-waited
(and `unk_08_7` clear unless (x,y) is the acting unit's tile) direct non-Inf/Mech unit of the same
move group (ground/sea; air actors never) stands within 4 tiles. (Do not block the last free side.)

### 3.3 Fallback `AiUnit_WaitInPlace` -> `AiUnit_MoveToSafestTile` (ai_unit_move.c)
Sets `AI_STEP_IGNORE_TERRAIN`, runs `AiUnit_RetreatToRepair`, then `AiUnit_MoveToSafestTile`:
reachable tiles, free, not `Ai_IsTileNeededByAlly`, `Ai_CanEndMoveAt`;
minimise `threat = threatMax + 2*threatSum`, then maximise terrain stars (0 here because of
IGNORE_TERRAIN; counted when called from elsewhere), then minimise rangeMap; full tie -> later
tile. Own tile has rangeMap 0, so the unit stays when its tile ties for the minimum threat.
Finally waits on its own tile.
Note: no profile limit here, just the minimum threat.

---------------------------------------------------------------------------------------------------

## 4. Threat maps

Two u8 per-tile maps in `MapTiles`: **threatMax** (direct attackers, max) and **threatSum**
(indirect attackers, sum), built **per acting unit** (`Ai_BuildThreatMaps`, once per queued unit:
`threatMapsBuilt` is cleared for each unit) because they depend on the actor's type.

`Ai_BuildThreatMaps` (ai_threat.c): clear both; `Ai_AddObjectThreat` (objects' fire range into
threatSum, if attackable objects); `Ai_MarkObjectTileThreat` (threatSum = 255 on tiles of an
active kind-2 object); then `Ai_AddEnemyThreat(p)` for each player in game on another team.

`Ai_UnitUsesThreatMaps(type)` gates all of it: FALSE when the player's tag power half is FRONT,
behaviour is STRIKE, or CO Eagle with SCOP ready (both COs if tag) early in the turn
(phase < 32 with fog/rain, < 27 without) for non-foot units. Then maps stay 0 -> no danger.

`Ai_AddEnemyThreat(player)`, for slots first+1 .. first+50:
1. `Ai_AddOoziumThreat(unit)`: visible Oozium -> threatSum = 255 on its enterable neighbours.
2. skip carried / paralysed.
3. `damage = Ai_RatedBaseDamage(enemy, actor)` = `UnitType_BestBaseDamage` (chart, both weapons,
   no CO, ammo ignored), x1.5 Fighter->Fighter, x2 Anti-Air->Fighter. Skip if `< 25`.
4. skip unless `Ai_EnemyWithinReach(actor, enemy, 0)`: Manhattan distance <=
   `Unit_GetUsableMovement(actor) + enemyMoveRange + 1` (direct) or `+ GetUnitBaseMaxRange`
   (other), +1 slack if the actor is an unarmed carrier with cargo.
5. dived actor: skip enemies with `Ai_BestDamageVsDived == 0`.
6. enemy Sub/Stealth: skip unless `Unit_IsVisibleToCurrentPlayer`.
7. skip unless `Player_CanSeeUnitAt(currentPlayer, enemy tile)` (only fog/rain + woods/reef cover
   without adjacent AI unit or Piercing Vision hides; **map vision is not checked**).
8. `threat = enemy.hp (+20 on a black-hole flagged tile) (+ repairHp*10 if Unit_CanRepairAt)`,
   cap 100; `threat = damage * threat / 100`, cap 255. (Expected damage in internal hp.)
9. Direct enemy:
   - skip all direct enemies if behaviour ASSAULT and actor is direct or unarmed;
   - if actor is direct and `CounterFirst(currentPlayer)`: skip enemies with
     `UnitType_BestBaseDamage(actor, enemy) * actor.hp >= 4500`;
   - `RangeMap_FillMoves(enemy, enemyType, Player_GetUnitMoveRange(owner), arg4=1)` (blocked by
     units not of the enemy's team; the acting unit is off the map) + `MarkAdjacentTiles(111)`;
   - for every marked tile (reach + 1 ring), if `Player_CanSeeUnitAt(enemyPlayer, tile)` or actor
     is air: `threatMax = max(threatMax, threat)`.
10. Indirect enemy: ground actors skip it if `inSight[enemy tile] == 0`; for tiles with
    `minRange <= dist <= GetUnitBaseMaxRange(owner)` (no CO range bonus, no movement), same
    visibility test: `threatSum = min(255, threatSum + threat)`.

Uses:
- `AiTile_IsSafeStop` (move toward a site): `threatMax < threatMaxLimit && threatSum <
  threatSumLimit`.
- `AiTile_ScoreAttackFrom`: `(768 - (threatMax + 2*threatSum)) << 9`, `+0x200000` if < 20.
- `AiAttack_Score`: +min(cost/10, 800) if `threatMax <= 50 && threatSum == 0` at pos.
- `AiUnit_PickDirectAttack`: COST_VALUE flag on dangerous stand tiles (1.2).
- `AiUnit_MoveToSafestTile`, `AiUnit_RetreatToRepair`, `AiUnit_RetreatTowardSite`: minimise
  `threatMax + 2*threatSum`.
- `AiUnit_HeadForRepairTile`: skip tiles in reach with `threatMax > limit` or `threatSum > limit`
  (non-strict here).
- `Ai_FindNearestOwnPropertyTile` (indirect): `threatSum < threatSumLimit`.
- Carrier unload: `threatMax + threatSum > 40` skipped (UNLOAD_MAX_THREAT).
- Foot capture tie-break: lower `threatMax + threatSum`.

Profile limits: `gAiActiveUnitProfile = &gAiProfile->units[actingType - 1]`. Built per turn by
`AiProfile_Build`: `threatMaxLimit = clamp(base1 + spread1*roll/100 - spread1/2, 1, 255)`,
`threatSumLimit` same with base2/spread2; **one** `roll = Rng_Range(0,100)` for the whole profile,
forced to 0 for DEFENSE behaviour, 100 for ASSAULT or tag power BACK. Values come from
`gAiProfileTemplates` (ROM 0x02162a90, 26 entries of {base1,spread1,base2,spread2,...} per CO
template) - not decoded in the decomp; must be extracted from the ROM.

Variants (not for normal combat units): `AiBlackBomb_AddEnemyThreat` (Black Bomb),
`Ai_AddEnemyThreatToFighter` (build check, adds instead of max), `AiEndActions_AddEnemyThreat`
(vs Anti-Air), `Ai_AddIndirectEnemyThreat`, `AiOozium_BuildThreatMaps`,
`Ai_ClearThreatInAntiAirCover` (zeroes threat under own AA cover, Black Bomb only).
Orders 1 and 10 (and indirect attack pass for 1/7/10, fog order 7) call `Ai_ClearThreatMaps`
instead: such units ignore danger entirely.

---------------------------------------------------------------------------------------------------

## 5. Indirect specifics, retreat, orders

### 5.1 Indirect units
- Attack only from the current tile (`Ai_PlanIndirectAttack`), with the TANK_VALUE / HEAVY_HIT
  flags of 1.3 depending on standing on an own base/factory and hp.
- Move pass: PlanAttack only in fog/rain; otherwise move toward `AiUnit_FindFiringTile(target)`
  (closest firing tile, base max range) with `AiUnit_MoveTowardTile` (threat-filtered). Search
  marks CO max-range rings around the reach (`AiActingUnit_MarkAttackRange`), so enemies within
  reach+range count as targets.
- After a move they never fire (move-then-fire impossible; `AiUnit_WaitToAttack` requires own tile).
- `Ai_FindNearestOwnPropertyTile` skips tiles with threatSum >= limit for indirect units.
- `AiTile_ScoreAttackFrom` gives +0x100 for a terrain-firepower tile only when minRange != 0
  (all armed units have minRange >= 1, so it applies to any armed unit).

### 5.2 Retreat when damaged
- `AiUnit_RetreatTowardSite` (step right after PlanAttack in orders 0,2-6,8,9): if
  `AiUnit_NeedsService` (hp <= 90, or air/sea with fuel < half): site = `AiUnit_PickOrderSite`
  (the order's destination, own tile if none); `rangeScratch` = cost from the site (110).
  Among this turn's reachable free tiles where `Unit_CanRepairAt` or black-hole flag, not needed by
  ally, `Ai_CanEndMoveAt`: min `threatMax + 2*threatSum`, then min distance to the site (110 if
  unreached), last wins full ties. Only tiles reachable **this turn**; otherwise nothing.
  => an AI unit at <= 90 hp that did not attack will hop onto any reachable repair property.
- `AiUnit_RetreatToRepair` (in WaitInPlace and MoveToSafestTile unless IGNORE_TERRAIN): same filter,
  min threat then min rangeMap.
- `func_020af5f8` service step (before PlanAttack): `AiUnit_JoinDamagedUnit` (hp <= 50, no cargo:
  join a same-type own unit with hp <= 90 and sum <= 100, highest hp, later wins); then if
  `serviceWanted` (set by `AiUnit_ChooseServiceWanted`: 2 if hp < profile.unk_04; 1 if no ammo or
  fuel% < profile.unk_03): 1 -> `AiUnit_GoToSupply`; 2 -> `AiUnit_HeadForRepairTile`
  (first `AiUnit_TryAttackBeforeRepair` with HEAVY_HIT; else lowest score = rangeMap (+unk_05 on
  factories, 0 on black-hole tiles) among repair tiles with fuel to get there; tiles in reach must
  have threatMax <= limit and threatSum <= limit; reachable -> wait there, else MoveTowardTile).
  Sets `AI_TARGET_FLAGS->unk_1`, which lets `Ai_CanEndMoveAt` accept own factories of its kind.
- Foot units: `AiUnit_RetreatToRepair` when hp <= 60 (AiFoot_MoveAndAttack).

### 5.3 aiOrder / unit fields
- `aiOrder` (4 bits): 0 attack-move toward enemies; 1 aggressive (no threat maps, no retreat);
  2 go for enemy HQ (if any); 3 capture sites; 4 transport pickup; 5 hold near own properties
  (only those with enemies within 5 moves); 6 defend own HQ (no enemy chasing); 7 **hold
  position** (never moves; direct units do not attack except fog `AiUnit_AttackAdjacent`;
  indirect still fire from place; any tile accepted by `Ai_CanEndMoveAt`; `AiUnit_HandleUnitAtTarget`
  ignores units with order 7); 8/10 go to `aiTarget` (needs search-movement reach); 9 go to
  `aiTarget` anywhere reachable; 10 additionally ignores threat. Names are inferred from the
  routines (no names in the code). Map scripts set them (meaning per map).
- `aiTargetX/Y` (6 bits, 63 = none): fixed destination for 8/9/10; cleared for foot units by
  `Ai_ClearActingUnitTarget` before any attack/move; used as "already chosen" bonus by transports
  and foot capture.
- `serviceWanted` 0/1/2 (5.2); `transportWanted` 2 = waits for a T-Copter (avoid port/shoal);
  `claimedLandmass` -> full 110 search movement.
- Player `aiBehaviour`: STRIKE (no threat maps; no chip/cost penalties in the score), DEFENSE
  (COST_VALUE always 0; profile roll 0; extra object-threat checks; foot units do not attack
  first), ASSAULT (direct/unarmed actors ignore enemy direct threats; profile roll 100),
  GENERAL (object-attack tile check).

---------------------------------------------------------------------------------------------------

## 6. Unclear / caveats
- `Unit_CanRepairAt`, `Unit_IsEnemyTile`, `Map_IsOwnedNonRepairTile`, `CounterFirst`,
  `UnitType_BestBaseDamage`, `Combatant_PickWeapon` defence values: not read in detail here
  (asm or other module). `Unit_IsEnemyTile` on neutral tiles unknown (matters for the capture
  multiplier).
- `AiAttack_Score` for Oozium returning -1: effectively rejected by callers (`< best` with best 0).
- `MoveTowardTile` scratch -1 quirk (unreachable-from-destination tiles look cheapest).
- `FindAttackTile` frame-parity tie-break; pos may stay unset if the only tile scoring 0 is skipped.
- Profile numbers (threat limits, unk_03/unk_04 service thresholds, search factors unk_08[5..7])
  live in ROM tables `gAiProfileTemplates` (0x02162a90) and `gAiProfileMods` (0x02162050).
- Phase order of the queues (which units act first, direct before indirect, etc.) is decided in
  `ai_action_queue.c` / `ai_turn_run.c` (outside this scope); it matters because each unit's
  threat maps and `unitAt` see the moves of units already processed.
