# GBA AI: choosing an attack

AW2 addresses; AW1 runs the same code (`aw1.md`: `0x080652B0`, `0x0805F7AC`, `0x0805F914`).

## 1. Entry: `sub_0805E718` [code]

```
sub_08062474();                       // threat bitmap of the acting unit (below), built once per unit
if (sub_080587FC(sub_08058744())) {   // reach this turn, then scan targets
    p = sub_0805878C();               // best candidate
    if (p) sub_0805D648(p.x, p.y, 4 or 5, target…);   // move there and attack
}
```

`sub_08058744`: indirect units (`sub_08042D50(army, type) == 1`) fire from where they stand;
direct units get their movement flood for this turn (`sub_08020354`). There is **no wait step
before** the attack and no look at the next turn: a unit attacks whenever some target scores ≥ 0.

## 2. Candidate scan `sub_080587FC` [code, structure; inner loop partly inferred]

Row-major over every tile the unit can stand on this turn; for each enemy unit it can hit from
there (adjacent for direct units, `sub_08058BB4` / `sub_08058C54` pick the stand tile; range for
indirect units), the battle forecast is computed (`gUnknown_030013B0` / `gUnknown_030013D0`,
via `sub_080251BC`) and scored by `sub_08058A2C`; the best score is kept in `gUnknown_03003338`.
A capture in progress (`+0x193A` capture map) and property type feed the score.

## 3. Score `sub_08058A2C(target)` [code]

Let `lost` = HP% the attacker loses to the counter (`+0x12` of the attacker's forecast), plus
**50 if the attacker would be destroyed**; `dealt` = HP% the target loses, **at least 50 when it
is destroyed**.

1. **Risk cut-off**: if `lost ≥ row[0]` of the attacker's profile row → refuse (score −1).
   `row[0]` is 90 or 100 in most profiles (`build.md`), so the AI refuses only near-suicidal
   trades; with 100 it even accepts losing the unit when the counter is under 50.
2. **Multiplier `m`**:
   - target is a foot soldier **capturing** a property the AI's army owns: HQ ×32, base /
     airport / port ×8, other ×1, times `((capture points done)/5 + 1)`, times 100;
   - otherwise 100 if the target is an indirect unit (`sub_08042D50 == 1`), 150 if not;
   - transports (target AI class 2): ×2 when **loaded**, ÷8 when empty. [web] matches the
     community remark "the AI loves going out of its way to attack APCs" (loaded ones).
3. `score = dealt × (m >> 4) − 6 × lost`; refused if negative.

No unit price anywhere: the GBA AI values **HP percentages**, not funds (Dual Strike's
`AiAttack_Score` weighs `HP × price / 10` of both sides and has many refusal flags). So a Tank
will happily trade with a Md Tank, and focus-fire / "never a bad trade" behaviour does not exist.
Whether the forecast includes luck is not settled [inferred: the forecast routine is the one the
battle preview uses; to check in stage 1].

## 4. Attack tile `sub_08058CE8` (called for left, right, up, down) [code]

A neighbour of the target is a candidate when it is on the map, empty or the attacker's own tile,
and reachable this turn (`gUnknown_03003340 ≤ 0x78`). Its value = terrain stars (not for air
units) **+ 100 when no enemy can reach it** (threat bitmap below). The best value wins; **ties go
to the later side** (order left, right, up, down → down wins).

## 5. Threat bitmap `sub_08062474` / `sub_08062560` [code]

For every enemy army (`unk2c` mask), every enemy unit that can damage the acting unit
(`gUnknown_085D5ABC[type].unk1c & unk1d of the acting type`, i.e. weapon class against target
class) and is not hidden: flood its movement (direct) or its range (indirect) and OR its class
bit into `map + 0x3262`. **Presence only, no damage values** (Dual Strike keeps the biggest hit
and the sum of indirect fire per tile and compares them with per-type limits). Used by the attack
tile (§ 4), by "careful" movement (`move.md` § 2) and by `sub_080623C4` (pick the best list
entry that is not threatened, `sub_080620FC`).

## 6. Differences with Dual Strike that matter for play

| | GBA (AW1, AW2) | Dual Strike (our Normal today) |
| --- | --- | --- |
| attack decision | first in each unit's list, any target scoring ≥ 0 | many refusal flags (chip, cost value, heavy hit, tank value), safe-tile bonus |
| value | HP% dealt × (1.0 indirect / 1.5 direct target) − 6 × HP% lost | `HP × price/10`, ×2 direct, ×3 indirect, ÷4 unarmed, etc. |
| risk | refuse only when `lost (+50 if killed) ≥ row[0]` (90-100) | danger limits per type and CO, rolled per turn |
| attack tile | stars + 100 if unthreatened; later side wins | least danger, repair, stars, cost; coin flip |
