# Planned crossings on island maps (task T2, 27/12/2026)

**State: tried, not kept.** Switched on for Hard, a first planner decided no more games within 35 days and played much
worse than Hard without it on Ball Islands. Its code is in commit `6a1ac00`, taken out by the next one; the measures and
what they teach stay here.

**What the measures first hid**: Hard already crosses and wins these maps, only later than day 35. On aw1:31 (side 1,
seed 1, no planner) it holds 29 properties to 11 on day 30, 32 to 8 on day 40, and routs Normal on day 47; on aw2:4 it
wins on day 47 from side 1, and from side 0 holds 33 to 16 on day 50 (the game was stopped there). An arena of island maps needs about 60 days, and the thing to improve is how soon it wins.

## How it works

- **Need** (`operation.ts`): the land areas soldiers can walk. A crossing is needed when no area holds both the
  army's headquarters or bases and an enemy's (an area with an enemy headquarters and none of its own does not count,
  so a base captured over there keeps the plan). About 0.2 ms a call on a land map.
- **Stranded units**: land units away from the enemy's ground, not wanted for a property of their area (the nearest
  soldier of each is kept), with no enemy of their area within two moves.
- **Fire** (`fire.ts`): per tile, what the visible enemy units could take from a unit standing there next turn.
- **Sites** (`fields.ts`): landings scored by the turns at sea, the walk to a property, the distance to the enemy HQ
  and the fire on the drop; pickups by the later of the two arrivals.
- **Orders** (`orders.ts`), one per call: transports first (unload, sail, or go to the waiting units), then stranded
  units (board, or walk to the shore off the factories). They are taken as they are, without the look-ahead.
- **Purchases** (`purchase.ts`): with what the player under the planner leaves, Landers (two to five), a T-Copter,
  then soldiers and tanks to fill them.
- Everything is read again from the state at each call; nothing is kept between decisions.

## Measures

Hard against Normal, Andy for both, 35 days, seed 1, both sides, base 23a0b54. "Worth" is units in funds plus 1000
a property, Hard / Normal, at day 35. **No game was decided**, with or without the planner. "A" bought before the
player under it and held that player back from transports and crowded land units; "B" (the code as it stands) buys
after it.

| map, side | without | A | B |
| --- | --- | --- | --- |
| aw1:31, 0 | 76k / 452k | 212k / 537k | 61k / 604k |
| aw1:31, 1 | 635k / 59k | 364k / 224k | 463k / 51k |
| aw2:4, 0 | 445k / 132k | 94k / 623k | 181k / 442k |
| aw2:4, 1 | 512k / 104k | 201k / 499k | 192k / 467k |
| awds:41, 0 | 415k / 241k | not run | 415k / 241k |
| awds:41, 1 | 242k / 326k | not run | 242k / 326k |

Units landed on the enemy's areas / properties taken there: without, 2/0, 8/0, 14/2, 17/4, 1/0, 0/0; B, 5/0, 15/0,
12/1, 7/0, 1/0, 0/0 (same order). On awds:41 the planner gave no order at all.

Mean / slowest decision in ms (a shared machine, so rough): without, 137/429, 214/924, 449/1633, 486/1679,
399/1281, 332/918; B, 42/800, 26/255, 178/1407, 139/1353, 387/1242, 362/1133.

With the planner on for the three upper levels, the golden replay differed from the base only in the Hard, Extreme
and Impossible lines of the maps that need a crossing (aw1:7, aw1:20, aw1:60, aw1:150, aw2:2, awds:110). Extreme and
Impossible were not measured in play.

## Why it falls short

1. The levels already cross: the originals' transport routines ferry soldiers, and Hard's air force already puts it
   far ahead on worth on Ball Islands. The planner replaced that play with its own, which lands fewer units that die
   sooner.
2. A Lander carries two units and a round trip takes eight to ten turns. Small landings on a coast held by thirty
   units die in the enemy's next turn, whatever tile is chosen.
3. These games only end by taking the headquarters or by a rout, and neither follows from being ahead.
4. Money piles up where there is no airport (369,000 on aw1:31), which no transport cures.

## What could be tried next

- A finisher only: keep the player as it is and, once it is far ahead, send soldiers by T-Copter or Lander at the
  enemy headquarters under its air force.
- A convoy: hold loaded transports back until several can land together, then advance as one group.
- Spend the surplus at ports (ships for shore bombardment) on maps without airports.
