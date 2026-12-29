# GBA AI: the profile record (0x130 bytes), field by field, and its selection

Session 53. Same layout in AW1 and AW2 ([code] readers below, [data] values checked in both ROMs).
The record is `4 + 12 × 25` bytes: a 4-byte header, then 25 rows of 12 bytes indexed by unit type
(Dual Strike numbering), row `t` at `4 + 12 t`. Row 0 (no unit type) and the unused mode bytes of
the Mech row hold more header fields. Copied at turn start to RAM (AW2 `0x02029D84`, pointer
`gUnknown_085766E0`; AW1 `0x0202370C`, pointer `0x083B7AF0`).

## 1. Header and global fields

| offset | name | reader | typical values | meaning |
| --- | --- | --- | --- | --- |
| `0x00` | `minSoldiers` | `sub_08060894`, `sub_0805DFF4` | 5 (AW1 Final Battle 2, AW2 some 7) | soldier quotas apply only from this many soldiers; also the foot claim limit when `soldiers / [0x09]` is 0 |
| `0x01` | `soldiersPerFreeProperty` | `sub_08060894` | 20 | buy no soldier when `soldiers × 100 > this` (the divisor, army record 0's holdings plus one, is always 1: `build.md` § 4.1) |
| `0x02` | `soldierShare` | `sub_08060894` | 20 (30) | … and `soldiers × 100 / units > this` |
| `0x03` | `mechPerDay` | `sub_08060D78` | 5 (AW1 Final Battle 30) | Mech chance = 0 up to day 3, then `day × this`, at most 80 |
| `0x04` | `tCopterQuota` | `sub_0806096C` | 0, 10, 20 | buy a T-Copter when `T-Copters × 100 / soldiers < this` (airport on the map) |
| `0x05` | `apcQuotaAirport` | `sub_080609B8` | 0, 5 | APC quota when the map has an airport |
| `0x06` | `apcQuota` | `sub_080609B8` | 5, 0 | APC quota otherwise |
| `0x07` | `landerQuota` | `sub_08060A20` | 0, 20, 30 | buy a Lander when `landers × 100 / land units < this / 2` (port on the map) |
| `0x08` | `compositionMax` | `sub_08060FFC` | 100 | composition step buys nothing when the lowest share exceeds this |
| `0x09` | `footClaimDivisor` | `sub_0805DFF4` | 5, 10 | soldiers per property claim (`foot.md` § 3) |
| `0x0A` | `tCopterClaimDivisor` | `sub_08059978` | 0, 10 | T-Copter destination claims |
| `0x0B` | `apcClaimDivisor` | `sub_080598BC` | 3, 10 | APC destination claims |
| `0x0C` | `propertyClaimDivisor` | `sub_0805EE40`, `sub_0805EF00` | 3, 10 | mode 3 claims (`modes.md` § 5) |
| `0x0D` | — | none found in the C | 1, 3 | not read by the code examined |
| `0x0E` | `radiusFactor` | `sub_08058F30` | 100 | search radius factor (dead in AW2, `modes.md` § 1); AW1: `maxTravelTurns` (`GetAiTravelCostLimit` 0x0805FDA8), never applied, 100 in the records that have army bytes |
| `0x0F` | `landerRadius` | lander routines | 127 | flood radius of the lander / cargo routines |
| `0x21` | `indirectShareMax` | `sub_08060AB0` | 20 | Mech row byte 5: counter purchase of an indirect refused when own indirect share > this |
| `0x22` | `landerMinLandUnits` | `sub_08060A20` | 0, 2, 5 | Mech row byte 6: Lander only with more land units than this |
| `0x23` | `counterMoneyMax` | `sub_08060AB0` | 50, 60 | Mech row byte 7: counter purchase only when `price × 100 / funds ≤ this` |

Row 1 (Infantry) and row 2 (Mech) keep `[4] = 0xFF` ("no mode": a bought soldier gets mode 0) and
weight `[11] = 0` (soldiers are bought by the soldier step only).

## 2. Per-type row (12 bytes)

| byte | meaning | readers |
| --- | --- | --- |
| 0 | risk tolerance / fire chance: attack refused when `lost (+50 if destroyed) ≥ row[0]`; indirect units and soldiers fire only when `row[0] > roll` (AW1 soldiers: `row[0] < roll`, foot.md § 3) | `sub_08058A2C`, `sub_0805DB0C`, `sub_0805DFF4`, `sub_08059760` |
| 1 | careful chance: careful when `row[1] ≥ roll`; 100 also lifts the "no farther from the goal" bound; escape when `row[1] > roll` | `sub_080591E4`, `sub_08059464`, transports |
| 2 | supply threshold, % of max fuel | `sub_08061DCC` |
| 3 | repair threshold, HP 0-100 | `sub_08061DCC` |
| 4-10 | cumulative mode thresholds for bought / factory units: mode `i + 1` for the first `i` with `row[4+i] ≠ 0xFF` and `row[4+i] > r` (r = `rand % 100`); none → 1; `row[4] = 0xFF` → 0 for types ≤ 2 (and type 0), else 1 | `sub_08061178` |
| 11 | purchase weight (composition target) | `sub_08060F00`, `sub_08060FFC`, `sub_08060AB0` |

## 3. Which record (`sub_08061788`; AW1 `0x0806820C`) [code + data]

- **AW2**: `record = gUnknown_085771C4[ gUnknown_0857690C[sel][co] ]` (19 COs per row), `co` =
  the army's CO (`army + 0x1D`), `sel` = the map's `+0x27` byte (map table `0x085C77A0`, the
  campaign mission number) when non-zero, else by the facility mix `gUnknown_030046B8`
  (`sub_08061F34`: **bit 0 = an airport on the map, bit 1 = a port**; bases do not count):
  `sel = gUnknown_08576908[mix] = [2, 3, 4, 1]` (none → 2, airport → 3, port → 4, both → 1).
  Rows 5-38 hold one record per campaign mission for every CO (row 12: Eagle → record 0); rows 1-4
  hold four records per CO (44-121); row 0 → record 42 (all zero, unused). So in AW2 the campaign
  record depends on the **mission only** (one exception); versus depends on the CO and the mix.
- **AW1**: map table `0x082873EC` (0x3C bytes): `+0x23` = selector row (`0x0828723C`, 12 COs per
  row), `+0x22` = 0xFF or a base record whose header is kept and whose rows are added
  (`0x08068350`, copy `0x08068464`); records `0x0811A918`; versus `sel = 0x083B7CF4[mix]` (32-35)
  [code, session 52]. Campaign table in `aw1.md` § 3.
- The record is reloaded at every AI turn start (state 0), so it follows the current CO (tag or
  CO change in scripts).

## 4. Extraction for the port (`design.md` § 3)

Per record: the 4 header bytes and the 25 rows (all 0x130 bytes; they are all read). Selector
tables: AW2 `0x0857690C` (39 × 19) and `0x08576908`; AW1 `0x0828723C` (rows × 12),
`0x083B7CF4`, and the map bytes `+0x22`/`+0x23` (AW1) or `+0x27` (AW2).
