# GBA AI: foot soldiers (captures, silos, goals, rides)

Session 53. AW2 addresses; AW1 at the end. Labels as in `README.md`.

## 1. Phase 1: capture `sub_0805D888` [code]

1. **Silo target draw**: `sub_0805C290(army, 1)` draws `rand % 3` and runs one of three pickers
   (AW2 only, see § 2). This happens on **every** call, on maps without silos too.
2. Guard (`service.md` § 3).
3. Standing on a property not owned by the army (`sub_0804236C`: city, HQ, airport, port, base,
   lab) → capture (action 3).
4. Reach flood; row-major scan:
   - empty capturable property: score = cost + 8 for an HQ, cost + 4 for city / base / airport /
     port (`gUnknown_085767F2 ≠ 0`), cost for a lab; **the highest score wins** (strictly greater,
     first in row-major wins ties): the farthest reachable one, HQ first;
   - a missile silo (code 17) with no unit, when the picker returned a target: **fire at once**
     (action 0x14 at the silo, target position) — the first such silo in row-major order wins,
     even if a capture tile was found earlier in the scan.
5. After the scan: move and capture the best tile (action 3).

## 2. Silo pickers (AW2) [code]

For each enemy unit as blast centre (radius 2 diamond, `sub_0801F9C0(x, y, 2)`), sum over units in
the blast with HP > 10, skipping hidden subs and units invisible in fog: enemy +, own team −:
picker 0 `sub_0805C2DC` HP × price / 10; picker 1 `sub_0805C514` HP; picker 2 `sub_0805C720`
HP × price / 10 × 2 for units with min range > 1. The centre unit with the highest sum
(strictly > 0, first slot wins) is the target.

Read in session 55 (C `c_0805C2DC.c`): the centres are the units of the armies in the enemy mask
(slot order, carried ones too: a unit on board keeps the coordinates of its **boarding tile**, not its
transport's, `modes.md` § 5 "The phantom"); the blast counts the tiles of the
diamond with a unit, visible to the army (`sub_08020DBC`, the capture routine passes 1), not a
dived Sub nor an unseen one, over 10 HP; the team's own units subtract. The value uses
`sub_08042C9C(current army, type) / 10` (price / 100 with the AI's own CO cost). The return value
is the centre's slot (0 = none). Port: `gba/silo.ts`.

## 3. Phase 9: soldiers `sub_0805DFF4` [code]

In order (each step may end the evaluation by acting):
1. foot join (`service.md` § 4);
2. the capture routine of § 1 again (another silo draw);
3. attack when `row[0] > roll` or a CO power is on (`sub_0804415C`; AW1 reversed, `row[0] < roll`: `blo` at 0x08064C66, a sign error of the game kept as is): `attack.md`;
4. goal: search flood; list `sub_0804151C` = capturable properties in the flood
   (`sub_0804236C`), distance = flood cost, plus `sub_08058058` = missile silos with distance
   `max(0, cost − 5)` (AW2); `q = own soldiers / profile[0x09]` (0 → `profile[0x00]`; **AW1 keeps the 0** and
   counts carried soldiers, `0x0805F11C`, `0x0805EFCC`);
   `sub_08058144` takes the nearest (strictly nearer; **first entry wins ties**,
   `sub_08057EC0`) whose foot claim counter (`gUnknown_084995A0[i].unk03[0]`) is ≤ q, and claims it;
5. found → transport request `sub_0805BFDC` (T-Copter with an airport on the map, else APC; § 4),
   then `sub_080591E4` toward it;
6. none (C `c_0805DFF4.c`, read in session 56) → on a map with an airport: request state 2,
   board a transport it reaches this turn (`sub_0805FB70`), then a T-Copter flood from the
   soldier (radius 120, not stopped by units): when it reaches a property the team does not own
   (`sub_08059A0C`), the soldier's own flood stopped by enemies and `sub_0805C0AC`: the **last**
   own T-Copter (slot order) with an empty first cargo slot on that flood → `sub_080591E4` toward
   it; otherwise (or on a map without an airport) the fallback (`modes.md` § 6), which on a map with
   a port overwrites the request with 3. A goal found clears the request (`unit + 9` bits 3-5 := 0)
   before `sub_0805BFDC`.

## 4. Asking for a ride `sub_0805BFDC(x, y, transportType, request)` [code, C read in session 55]

With `walk` = the flood cost to the goal: nothing when `walk ≤ 2 × move`; else flood with the
transport's type, `ride = cost × 3 / transportMove`; nothing when `4 × walk / move ≤ ride`; else
`unit + 9` bits 3-5 := request (1 APC, 2 T-Copter) and `sub_0805FB70`: a transport of that kind
found by `sub_0805FC1C` [structure read] → load onto it (action 7, the transport's cargo bits 6-7
incremented, request cleared). Otherwise the soldier walks; empty transports come to requesting
soldiers (`transport.md`).

## 5. AW1 [code]

Capture `0x08064660`: guard, capture in place, scan, capture — **no silo picker and no `rand % 3`**
(AW1 has no silos). Phase 9 `0x08064C44`: join `0x08065068`, capture `0x08064660`, fire check,
attack `0x080652B0`, search radius, list `0x08025DD0` (no silo list), class count `0x0805EFCC`,
claim `0x0805F11C`, ride request `0x08063068`, move `0x08060044`, board `0x08066564`, property list
`0x08060824`, T-Copter finder `0x08063138`, fallback `0x08066018`. AW1's ride request (unit `+9`) lasts
across turns until a property is found or the soldier boards (`0x08064C44`); it also stays in the slot of
a dead unit (`0x080242E0`, `0x08061A60`). The ride test uses the type's own movement (`0x08063068`).

## 6. Port notes (session 55)

- Silo goals of phase 9 (`sub_08058058`, AW2, Infantry and Mech only): every silo of the search
  flood at `max(0, cost − 5)`, listed after the properties (so a property wins a tie); the claim
  counter is the property's (`gba/foot.ts`).
- No goal (session 56, `gba/foot.ts`): the T-Copter search and the fallback. The replay rebuilds the
  request of a soldier that acted with no goal from where it stands: 2 while an empty T-Copter is
  in its flood, else 3 on a map with a port, else 2 on a map with an airport.
- Ride: `walk` is the search flood's cost at the goal; the ride flood's value is read as a signed
  byte, so a goal the transport cannot reach gives `ride = -3 / move = 0` and the request is made
  anyway (C integer division). The request lives in the unit across turns in the original; the
  replay keeps it for the turn it is made (and finds it again for the soldiers that acted, from
  where they stand). This is AW2's port: since 29/12/2026 AW1's requests are kept on the units
  (`Unit.aiRide`) as in the original.
