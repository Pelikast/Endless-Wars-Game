# GBA AI: profiles, their selection per mission, purchases, modes of new units

## 1. Profile record (0x130 bytes) [code + data]

Copied at turn start into RAM (AW2 `gUnknown_02029D84`, pointer `gUnknown_085766E0`; AW1
`0x0202370C`, pointer `0x083B7AF0`):

- header `+00..+03`: `[0]` minimum soldiers before the infantry quota applies (5), `[1]` / `[2]`
  soldier shares in % (20 / 20), `[3]` Mech chance gained per day after day 3 (5 %, capped at 80);
  `+0x04..` small per-transport quotas used by `sub_0806096C` / `sub_080609B8` / `sub_08060A20`;
  `+0x0C`, `+0x0E`, `+0x0F` search-radius factors (`move.md` § 2), `+0x22` lander threshold.
- 25 rows of 12 bytes from `+0x04`, row of type `t` at `4 + 12 t` (Dual Strike numbering):
  `[0]` risk / fire chance (attack cut-off `attack.md` § 3, indirect and foot fire chance
  `turn.md` § 2), `[1]` careful chance (`move.md` § 2), `[2]` fuel %, `[3]` repair HP,
  `[4..10]` cumulative mode thresholds (AW1 `[4..8]`, modes 1-5), `[11]` purchase weight.

## 2. Which record (`sub_08061788`; AW1 `0x0806820C`) [code + data]

AW2: `record = gUnknown_085771C4[ gUnknown_0857690C[sel][co] ]`, 19 COs per selector row, where
`sel = mission.unk27` (map table `0x085C77A0 + 0x27`, the campaign mission number) when non-zero,
else the facility mix: `sel = [2, 3, 4, 1][gUnknown_030046B8]` (≤ 3) or 4. Rows 5-38 hold one
record per campaign mission for every CO (row 12 gives Eagle record 0, the only exception); rows
1-4 hold four variants per CO (records 44-121) for versus and War Room maps.

AW1: map table `0x082873EC` (0x3C bytes, `aw1.ts`): `+0x23` = selector row (`0x0828723C`, 12 COs
per row), `+0x22` = 0xFF, or a base record whose header is kept and whose rows are **added** to the
CO's record (`0x08068350`); records at `0x0811A918`. Versus: `sel = 0x083B7CF4[facility mix]`
(32-35), else 4. The AW1 campaign table per mission is in `aw1.md` § 3.

So the original **does** have per-mission AI settings: one profile per campaign mission (AW2) or per
mission and CO (AW1), and per-unit modes on placed units (AW2). Measured AW2 campaign (Black Hole CO
of each mission): almost every mission has Tank `[90, 10]`, Artillery `[90, 100]`, Infantry
`[90, 10]`; Show Stopper, Sea of Hope and The Hunt's End (records 25, 30, 31) and the Hawke / Sturm missions have Tank
`[100, 0-10]` (bolder). Typical tank mode thresholds `20, 40, 60, 80, 100` (modes 1-5 each 20 %).

## 3. Purchases (state 5, `sub_080606D0`) [code]

`v = 0` until day 3, then `day × header[3]` (≤ 80): the Mech chance. For each factory
(`sub_08060DAC` count) `sub_08060718` picks one type, first rule that sets it:

1. `sub_08060894` Infantry or Mech (Mech when `rand % 100 < v`), unless the army already has at
   least `header[0]` soldiers that make more than `header[2]` % of its units, and the soldiers per
   property left to take (`sub_08061DA8`) exceed `header[1]` % (reading of the ratio inferred).
2. `sub_08060930`: T-Copter (with an airport, share < quota), APC (share < quota), Lander (with a
   port, enough land units).
3. `sub_08060AB0` (asm, 336 lines): counter purchase against the enemy's army (`sub_08062C94`)
   [not read].
4. `sub_08060A7C`: Sub when the enemy has more of type 0x15 (Battleship) than we have Subs.
5. `sub_08060D4C`: **composition quota**: for every type, `share = owned × 1000 / units × 10 /
   row[11]`; types the army cannot build or afford (`cost × 10 > funds`), and Fighter / Bomber
   without an enemy airport, are skipped; the most under-represented type wins (`sub_08060FFC`).

Then `sub_080610D0` builds it if affordable and the army has fewer than 64 units, and **rolls its
mode** (§ 4). Compared with Dual Strike: no anti-air / fighter / cruiser emergency steps, no savings,
a fixed composition target instead of "enemy HP by target group".

## 4. Mode of a new unit `sub_08061178(type − 1)`; AW1 `0x08067B78` [code]

`r = rand % 100`; mode = first `i + 1` (i = 0..6) with `row[4 + i] ≠ 0xFF` and `row[4 + i] > r`;
if `row[4] == 0xFF`: 0 for Infantry / Mech / (type 3), else 1. Dual Strike's `AiBuild_RollOrder`
is the descendant (orders 0-6, different numbering).

## 5. Black Hole factory (`sub_080607E8`) [code, already ported]

On each Black Hole turn of a mission whose factory table is set, the 3 tiles below the Factory
get `table[(day & 31) × 3 + column]` when free; each new unit gets a rolled mode. The engine
already spawns them (`docs/research/README.md` « Usine »); the AI port must roll their mode.
