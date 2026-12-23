"""Extracts Advance Wars (AW1, US) and Advance Wars 2 (AW2, US) rules data.

Layouts found by comparing the ROM tables with Dual Strike's documented
ones (docs/research/README.md). Unit type ids are Dual Strike's (AW2
uses the same numbers; AW1's are one lower). Terrain ids 1-20 are the same
in the three games. Writes plain numbers only.
"""
import hashlib
import json
import struct
import sys

UNITS = [None, "infantry", "mech", "mdTank", "megatank", "tank", "recon", "apc", "neotank", "piperunner",
         "artillery", "rockets", "stealth", "blackBomb", "antiAir", "missiles", "fighter", "bomber",
         "blackBoat", "bCopter", "tCopter", "battleship", "cruiser", "lander", "sub", "carrier", "oozium"]
TERRAINS = [None, "plain", "river", "mountain", "wood", "road", "city", "sea", "hq", None, "airport",
            "port", "bridge", "shoal", "base", "pipe", "pipeSeam", "silo", "siloUsed", "reef", "lab"]
AW1_TERRAINS = ["plain", "river", "mountain", "wood", "road", "city", "sea", "hq", "airport", "port", "bridge",
                "shoal", "base", "reef"]
MOVE_TYPES = ["foot", "boots", "treads", "tires", "air", "sea", "lander", "pipe"]
GBA_CLASSES = {0: "foot", 1: "vehicle", 2: "plane", 3: "copter", 4: "navy"}
# Stat rows of an AW2 CO block, in order.
AW2_ROWS = ["foot", "vehicle", "plane", "copter", "navy", "directCombat", "indirectCombat", "transport"]
AW2_FLAGS = {0x01: "hiddenHp", 0x02: "deployFromCities", 0x04: "counterFirst", 0x08: "piercingVision",
             0x20: "doubleTerrain", 0x40: "terrainFirepower", 0x80: "airFuelSaving"}
AW2_COS = ["nell", "andy", "max", "olaf", "sami", "grit", "kanbei", "sonja", "eagle", "drake", "sturm",
           "flak", "lash", "adder", "hawke", "hachi", "colin", "jess", "sensei"]
# Power functions of AW2 blocks, named after their Dual Strike counterparts.
AW2_POWER_FUNCS = {0x080443D9: None, 0x080443ED: "Blizzard", 0x08044C45: "WinterFury", 0x080447ED: "SonjaFlash",
                   0x08044C81: "Tsunami", 0x08044CBD: "Typhoon", 0x08044A89: "MeteorStrike",
                   0x08044CF9: "BlackWave", 0x08044D35: "BlackStorm", 0x0804483D: "HachiFlash",
                   0x08044805: "GoldRush", 0x08045449: "CopterCommand", 0x08045461: "AirborneAssault"}
# Effects the AW2 code runs by CO id rather than through the block (same
# effect names as Dual Strike's unitBonus / calcBonus functions).
AW2_EXTRA = {
    ("andy", 1): {"unitBonus": "UnitRepair2HP"}, ("andy", 2): {"unitBonus": "UnitRepair5HP"},
    ("eagle", 2): {"unitBonus": "UnitNonInfantryMove"},
    ("jess", 1): {"unitBonus": "UnitResupply"}, ("jess", 2): {"unitBonus": "UnitResupply"},
    ("colin", 2): {"calcBonus": "MoneyMultiplier"},
}


class Rom:
    def __init__(self, path):
        with open(path, "rb") as f:
            self.data = f.read()
        self.code = self.data[0xAC:0xB0].decode("ascii")

    def at(self, addr, size):
        off = addr - 0x08000000 if addr >= 0x08000000 else addr
        return self.data[off:off + size]

    def u8(self, a): return self.at(a, 1)[0]
    def s8(self, a): return struct.unpack("b", self.at(a, 1))[0]
    def u16(self, a): return struct.unpack("<H", self.at(a, 2))[0]
    def s16(self, a): return struct.unpack("<h", self.at(a, 2))[0]
    def u32(self, a): return struct.unpack("<I", self.at(a, 4))[0]


def chart_row(rom, addr, columns, offset_type):
    """A weapon's damage row; column c is unit type c + offset_type."""
    out = {}
    for c in range(columns):
        v = rom.u8(addr + c)
        t = c + offset_type
        if v and 0 < t < len(UNITS):
            out[UNITS[t]] = v
    return out


def terrain_row(rom, addr, count=21):
    return {TERRAINS[t]: rom.s8(addr + t) for t in range(1, min(count, len(TERRAINS))) if TERRAINS[t]}


def unit_class(gba_class, min_range):
    c = GBA_CLASSES[gba_class]
    if c == "vehicle":
        return "indirectVehicle" if min_range >= 2 else "directVehicle"
    return c


def keep_existing(units):
    """Drops chart columns of unit slots the game does not have (leftover data)."""
    for u in units.values():
        for w in ("primary", "secondary"):
            if w in u:
                u[w] = {k: v for k, v in u[w].items() if k in units or k == "subDived"}
                if not u[w]:
                    del u[w]
        if "carries" in u:
            u["carries"]["types"] = [t for t in u["carries"]["types"] if t in units]
    return units


def costs_only(row):
    return {t: v for t, v in row.items() if v > 0}


def aw2(rom):
    assert rom.code == "AW2E", rom.code
    units, move_rows = {}, {}
    for t in range(1, 25):
        e = 0x085D5ABC + t * 0x5C
        cost = rom.u16(e + 6) * 10
        if not cost:
            continue
        name = UNITS[t]
        move_type = MOVE_TYPES[rom.u8(e + 0x19)]
        min_r, max_r = rom.u8(e + 0x0E), rom.u8(e + 0x0F)
        u = {"cost": cost, "move": rom.u8(e + 0x0A), "ammo": rom.u8(e + 0x0B), "vision": rom.u8(e + 0x0C),
             "minRange": min_r, "maxRange": max_r, "fuel": rom.u8(e + 0x10), "moveType": move_type,
             "unitClass": unit_class(rom.u8(e + 0x18), min_r), "chargePerHp": 0}
        primary = chart_row(rom, e + 0x1E, 25, 0)
        secondary = chart_row(rom, e + 0x1E + 26, 25, 0)
        # Column 25: a dived Sub.
        if rom.u8(e + 0x1E + 25):
            primary["subDived"] = rom.u8(e + 0x1E + 25)
        if rom.u8(e + 0x1E + 26 + 25):
            secondary["subDived"] = rom.u8(e + 0x1E + 26 + 25)
        if primary:
            u["primary"] = primary
        if secondary:
            u["secondary"] = secondary
        carry = rom.u32(e + 0x14)
        if carry:
            raw = rom.at(carry, 28)
            u["carries"] = {"capacity": raw[0], "types": [UNITS[i] for i in range(1, 25) if raw[i + 1]]}
        repair, fuel = rom.u32(e + 0x54), rom.u32(e + 0x58)
        u["repairOn"] = [k for k, v in terrain_row(rom, repair).items() if v]
        u["fuelPerDay"] = rom.u8(fuel + 1)
        units[name] = u

    keep_existing(units)
    terrains = {TERRAINS[t]: {"defenseStars": struct.unpack("<i", rom.at(0x085D5848 + 20 * t + 4, 4))[0]}
                for t in range(1, 21) if TERRAINS[t]}
    # The engine's "brokenSeam" is the plain in the ROM, one star included.
    terrains["brokenSeam"] = dict(terrains["plain"])

    # Movement charts: 7 rows (foot..lander) of 32 terrain ids, named by content.
    chart_ids, charts = {}, {}
    names = iter(["default", "snow", "rain", "free"])
    for addr in sorted({rom.u32(0x085D3DD0 + c * 0x104 + 0x38 + b * 0x44 + 0x18 + w * 4)
                        for c in range(19) for b in range(3) for w in range(3)}):
        chart = {MOVE_TYPES[m]: costs_only(terrain_row(rom, addr + m * 32)) for m in range(7)}
        key = hashlib.sha1(json.dumps(chart, sort_keys=True).encode()).hexdigest()
        # A destroyed pipe seam is turned into the plain's tile code (emulator, Foul Play): plain costs.
        for row in chart.values():
            if "plain" in row:
                row["brokenSeam"] = row["plain"]
        if key not in charts:
            charts[key] = (next(names, f"aw2chart{len(charts)}"), chart)
        chart_ids[addr] = charts[key][0]
    move_charts = {name: chart for name, chart in charts.values()}

    cos = {}
    for c, co_id in enumerate(AW2_COS):
        rec = 0x085D3DD0 + c * 0x104
        blocks = []
        for b in range(3):
            o = rec + 0x38 + b * 0x44
            fn, flags = rom.u32(o + 4), rom.u32(o + 8)
            vision, good, bad, counter, cost, capture = struct.unpack("<6h", rom.at(o + 0x0C, 12))
            unknown = flags & ~sum(AW2_FLAGS)
            if unknown:
                raise SystemExit(f"{co_id}: unknown flags {unknown:#x}")
            block = {"goodLuck": good, "towerFirepower": 10}
            for k, v in (("vision", vision), ("badLuck", bad), ("counter", counter), ("costPercent", cost),
                         ("captureRate", capture)):
                if v:
                    block[k] = v
            skills = [n for bit, n in AW2_FLAGS.items() if flags & bit]
            if skills:
                block["skills"] = skills
            stats = {}
            for i, key in enumerate(AW2_ROWS):
                p = rom.u32(o + 0x24 + i * 4)
                fp, df, mv, rg = struct.unpack("<4h", rom.at(p, 8))
                row = {k: v for k, v in (("firepower", fp), ("defense", df), ("move", mv), ("range", rg)) if v}
                if not row:
                    continue
                for target in (["directVehicle", "indirectVehicle"] if key == "vehicle" else [key]):
                    stats[target] = row
            if stats:
                block["stats"] = stats
            weather = [chart_ids[rom.u32(o + 0x18 + w * 4)] for w in range(3)]
            if weather != ["default", "snow", "rain"]:
                block["weatherCharts"] = {w: weather[i] for i, w in enumerate(["clear", "snow", "rain"])}
            if b > 0:
                if fn not in AW2_POWER_FUNCS:
                    raise SystemExit(f"{co_id}: unknown power function {fn:#x}")
                if AW2_POWER_FUNCS[fn]:
                    block["activate"] = AW2_POWER_FUNCS[fn]
                block.update(AW2_EXTRA.get((co_id, b), {}))
                block.setdefault("calcBonus", "PowerDefaultBonus")
            blocks.append(block)
        power, super_ = struct.unpack("<ii", rom.at(rec + 0x0C, 8))
        cos[co_id] = {"id": co_id, "game": "aw2", "powerStars": power, "superStars": super_, "blocks": blocks}
        # Random weather: the CO adds to the chance of snow (+6) and rain (+8) in percent (sub_08042F7C,
        # sub_08042F5C, read by the chances' set-up 0x08035490); only Drake's rain is not 0.
        snow, rain = struct.unpack("<hh", rom.at(rec + 6, 4))
        add_weather_chance(cos[co_id], snow, rain)

    return {"game": "aw2", "units": units, "terrains": terrains, "moveCharts": move_charts,
            "weatherChart": {"snow": "snow", "rain": "rain"}, "cos": cos, "structures": aw2_structures(rom)}


def thumb_movs(rom, addr, size):
    """(register, value) of each THUMB `movs rd, #imm8` in a function, in order."""
    out = []
    for off in range(0, size, 2):
        h = rom.u16(addr + off)
        if h & 0xF800 == 0x2000:
            out.append((h >> 8 & 7, h & 0xFF))
    return out


# Map object creation functions called by sub_0803E3D8 (aw2bhr): name, address, size, kind.
AW2_OBJECTS = [("laser", 0x0803E158, 0x58, 1), ("volcano", 0x0803E1B0, 0x58, 2),
               ("blackCannon", 0x0803E208, 0x58, 3), ("minicannon", 0x0803E260, 0x58, 4),
               ("deathray", 0x0803E2B8, 0x58, 5), ("factory", 0x0803E310, 0x44, 7)]


def aw2_structures(rom):
    """Numbers of AW2's map objects, the same model as Dual Strike's.

    Each creation function loads its kind (sub_0803DF98, then sub_0803E088);
    the next other immediate is the HP and the largest later r0 immediate the
    shot damage. Cone lengths: gUnknown_0849F6B8 (u16, stride 4, by kind);
    shot origins: gUnknown_0849F688 (Black Cannon) and gUnknown_0849F698
    (minicannon), {s32 x, s32 y} per facing. Units attack the objects with
    the column sub_080251D8 passes to sub_080433F8 (`movs r1, #col; movs r2, #1`)."""
    out = {}
    for name, addr, size, kind in AW2_OBJECTS:
        movs = thumb_movs(rom, addr, size)
        first = next(i for i, (_, v) in enumerate(movs) if v == kind)
        rest = [m for m in movs[first + 1:] if m[1] != kind]
        s = {"hp": rest[0][1]}
        damage = max([v for r, v in rest[1:] if r == 0 and v > 1], default=0)
        if damage:
            s["damage"] = damage
        cone = rom.u16(0x0849F6B8 + kind * 4) if kind in (3, 4) else 0  # the cannons
        if cone:
            s["range"] = cone
            table, count = (0x0849F688, 2) if kind == 3 else (0x0849F698, 4)
            s["shotOrigin"] = [list(struct.unpack("<ii", rom.at(table + i * 8, 8))) for i in range(count)]
        out[name] = s
    # sub_0803E3D8 places the objects; between two calls, the r0 immediates are
    # the stack arguments and r2/r3 the size. The volcano (4x4) and the
    # Deathray (3x3, one r0) get a fixed countdown and interval there; the
    # others take theirs from the map entry (+0x1C / +0x1E).
    groups, cur = [], []
    for off in range(0, 0x17C, 2):
        h = rom.u16(0x0803E3D8 + off)
        if h & 0xF800 == 0x2000:
            cur.append((h >> 8 & 7, h & 0xFF))
        elif h & 0xF800 == 0xF000:
            groups.append(cur)
            cur = []
    for g in groups:
        args = [v for r, v in g if r == 0]
        size = tuple(v for r, v in g if r in (2, 3))
        if size == (4, 4) and len(args) == 2:
            out["volcano"].update({"countdown": args[0], "interval": args[1]})
        elif size == (3, 3) and len(args) == 1:
            out["deathray"].update({"countdown": args[0], "interval": args[0]})
        elif size == (3, 3) and len(args) == 3:
            # 0x1B (facing up): startState, variant; 0x1A (down) shares the call with variant 0.
            out["blackCannon"]["upInterval"] = args[0]
    movs = thumb_movs(rom, 0x080251D8, 0xF0)
    col = next(v for (r, v), (r2, v2) in zip(movs, movs[1:]) if r == 1 and r2 == 2 and v2 == 1)
    for s in out.values():
        if s["hp"]:
            s["chart"] = UNITS[col]
    return out


def aw1(rom, aw2_rules):
    assert rom.code == "AWRE", rom.code
    units, rows_by_type = {}, {}
    for i in range(24):
        e = 0x08283044 + i * 0x70
        cost = rom.u16(e + 0x10) * 10
        if not cost:
            continue
        t = i + 1
        name = UNITS[t]
        min_r, max_r = rom.u8(e + 8), rom.u8(e + 9)
        ref = aw2_rules["units"][name]  # same unit in AW2, for its move type
        u = {"cost": cost, "move": rom.u8(e + 4), "ammo": rom.u8(e + 5), "vision": rom.u8(e + 6),
             "minRange": min_r, "maxRange": max_r, "fuel": rom.u8(e + 10), "moveType": ref["moveType"],
             "unitClass": ref["unitClass"], "chargePerHp": 0}
        primary = chart_row(rom, 0x08283ABC + i * 24, 24, 1)
        secondary = chart_row(rom, 0x08283CFC + i * 24, 24, 1)
        # AW1 has no dived-Sub column: only Cruisers and Subs can hit one.
        if name in ("cruiser", "sub") and "sub" in primary:
            primary["subDived"] = primary["sub"]
        if primary:
            u["primary"] = primary
        if secondary:
            u["secondary"] = secondary
        carry = rom.u32(e + 0x18)
        if carry:
            raw = rom.at(carry, 26)
            u["carries"] = {"capacity": raw[0], "types": [UNITS[t] for t in range(1, 25) if raw[t + 1]]}
        repair = terrain_row(rom, e + 0x1C, 20)
        u["repairOn"] = [k for k, v in repair.items() if v and k in AW1_TERRAINS]
        u["fuelPerDay"] = rom.u8(e + 0x30 + 1)
        units[name] = u
        # Ids 15-18 hold leftovers in AW1 rows (no pipes or silos in AW1).
        row = {t: v for t, v in costs_only(terrain_row(rom, e + 0x44, 20)).items() if t in AW1_TERRAINS}
        prev = rows_by_type.setdefault(ref["moveType"], row)
        if prev != row:
            raise SystemExit(f"aw1 {name}: movement row differs from other {ref['moveType']} units")
    keep_existing(units)
    return {"game": "aw1", "units": units, "moveCharts": {"default": rows_by_type}}


# AW1 CO table (0x124 bytes per CO, same order as AW2's): header, then one
# block of 0x80 bytes per power state (day-to-day, CO Power).
AW1_CO_TABLE = 0x08284980
AW1_COS = ["nell", "andy", "max", "olaf", "sami", "grit", "kanbei", "sonja", "eagle", "drake", "sturm", "sturm2"]
# Movement charts of the CO blocks, by address (clear, snow, rain).
AW1_CHARTS = {0x082844BC: "default", 0x08284548: "snow", 0x082845D4: "rain", 0x08284804: "free",
              0x08284660: "samiClear", 0x082846EC: "samiSnow", 0x08284778: "samiRain"}
# What a CO Power does besides the block (header +0x10 starts it; the per-unit
# effects are the CO's filter/apply pair at 0x08285838).
AW1_POWER = {
    "andy": {"unitBonus": "UnitRepair2HP"},  # 0x0801C238: block +0x0A + row +0x04 + 2 shown HP
    "olaf": {"activate": "Blizzard"},  # 0x0801C170: weather 1 (snow)
    "eagle": {"unitBonus": "UnitNonInfantryMove"},  # 0x0801C214 / 0x0801C320: clears "done" on non-foot units
    "drake": {"activate": "TsunamiNoFuel"},  # 0x0801C614: every enemy -10 HP, never below 1, fuel untouched
    "sturm": {"activate": "MeteorStrike"},  # 0x0801CC5C: strike of 0x50 (8 HP)
    "sturm2": {"activate": "MeteorStrike4"},  # 0x0801CC74: strike of 0x28 (4 HP)
}
AW1_ROLES = {"directCombat", "indirectCombat", "transport"}


def aw1_role(u):
    if u["minRange"] >= 2:
        return "indirectCombat"
    return "directCombat" if u.get("primary") or u.get("secondary") else "transport"


def aw1_rows(rom, block, units):
    """Per-unit-type rows (12 bytes: +5 firepower %, +6 damage taken %, +7 move,
    +8 vision, +9 range, +0A fuel per day, +0B terrain defense x10), written as
    the engine's rows: one per combat role (foot units: their class row), else
    one per unit class."""
    sb = lambda b: b - 256 if b > 127 else b
    rows, vision, fuel = {}, set(), set()
    for name, u in units.items():
        r = rom.at(rom.u32(block + 0x1C + UNITS.index(name) * 4), 12)
        if r[0] or r[1] or r[4]:
            raise SystemExit(f"aw1 CO row {r.hex()}: unknown charge or repair offset")
        rows[name] = {k: v for k, v in (("firepower", r[5] - 100), ("defense", 100 - r[6]), ("move", sb(r[7])),
                                        ("range", sb(r[9])), ("terrain", r[11])) if v}
        vision.add(r[8])
        if sb(r[10]):
            fuel.add((u["unitClass"] in ("plane", "copter"), sb(r[10])))
    for key_of in (lambda u: "foot" if u["unitClass"] == "foot" else aw1_role(u), lambda u: u["unitClass"]):
        out = {}
        if all(out.setdefault(key_of(u), rows[n]) == rows[n] for n, u in units.items()):
            return {k: v for k, v in out.items() if v}, vision, fuel
    raise SystemExit(f"aw1 CO block {block:#x}: rows fit neither roles nor classes")


def add_weather_chance(co, snow, rain):
    chance = {k: v for k, v in (("snow", snow), ("rain", rain)) if v}
    if chance:
        co["weatherChance"] = chance


def aw1_cos(rom, units):
    cos = {}
    for c, co_id in enumerate(AW1_COS):
        rec = AW1_CO_TABLE + c * 0x124
        blocks = []
        for s in range(2):
            b = rec + 0x24 + s * 0x80
            raw = rom.at(b, 0x10)
            if raw[2:6] != bytes(4) or raw[0x0A] or raw[0x0E:] != bytes(2):
                raise SystemExit(f"aw1 {co_id}: unknown block bytes {raw.hex()}")
            if raw[8] != raw[9]:
                raise SystemExit(f"aw1 {co_id}: charge and cost rates differ")
            if raw[0x0D] not in (0, 7):
                raise SystemExit(f"aw1 {co_id}: capture shift {raw[0x0D]}")
            block = {"goodLuck": 10 + raw[6], "towerFirepower": 10}
            # Luck: random % (10 + good) - bad (0x0802329C), a fixed penalty.
            for k, v in (("luckPenalty", raw[7]), ("costPercent", raw[9] - 100), ("chargePercent", raw[8] - 100),
                         ("firepower", raw[0x0B] - 100), ("defense", 100 - raw[0x0C]),
                         # Capture: shown HP + (shown HP >> (8 - n)) (0x0802614C); Sami 7 = +50 %.
                         ("captureRate", 50 if raw[0x0D] == 7 else 0)):
                if v:
                    block[k] = v
            skills = []
            if raw[0] == 0:
                skills.append("hiddenHp")
            if raw[1]:
                skills.append("piercingVision")
            stats, vision, fuel = aw1_rows(rom, b, units)
            if len(vision) != 1:
                raise SystemExit(f"aw1 {co_id}: vision differs by unit")
            if vision != {0}:
                block["vision"] = vision.pop()
            if fuel:
                if fuel != {(True, -2)}:
                    raise SystemExit(f"aw1 {co_id}: fuel offsets {fuel}")
                skills.append("airFuelSaving")
            if skills:
                block["skills"] = skills
            if stats:
                block["stats"] = stats
            charts = [AW1_CHARTS[rom.u32(b + 0x10 + w * 4)] for w in range(3)]
            if charts != ["default", "snow", "rain"]:
                block["weatherCharts"] = {w: charts[i] for i, w in enumerate(["clear", "snow", "rain"])}
            if s == 1:
                block.update(AW1_POWER.get(co_id, {}))
            blocks.append(block)
        cost = rom.u32(rec + 8)
        # AW1 has one power: its cost is in funds of damage (0x0801BFEC), not stars.
        cos[co_id] = {"id": co_id, "game": "aw1", "powerStars": round(cost / 10000), "superStars": 0,
                      "powerCharge": cost, "blocks": [blocks[0], blocks[1], blocks[1]]}
        # Random weather: bytes +4 (snow) and +5 (rain) of the CO record are added to the chances in percent
        # by the set-up 0x080356C0; only Drake's rain (+7) is not 0.
        add_weather_chance(cos[co_id], rom.u8(rec + 4), rom.u8(rec + 5))
    return cos


def aw1_chart(rom, addr):
    return {MOVE_TYPES[m]: {t: v for t, v in costs_only(terrain_row(rom, addr + m * 20, 20)).items() if t in AW1_TERRAINS}
            for m in range(7)}


def aw1_complete(aw1_rules, aw2_rules, rom):
    """Adds what AW1 keeps outside the unit table: terrain stars (0x082840E4,
    20 bytes per terrain, +8 = stars x10), the movement charts the CO blocks
    point to, and the COs."""
    out = dict(aw1_rules)
    out["terrains"] = {TERRAINS[t]: {"defenseStars": rom.u8(0x082840E4 + t * 20 + 8) // 10}
                       for t in range(1, 21) if TERRAINS[t] in AW1_TERRAINS}
    # Movement reads these charts (0x0803A7FC: block chart for the weather,
    # moveType * 20 + terrain), not the unit rows: tires cost 3 in woods, not 4.
    out["moveCharts"] = {name: aw1_chart(rom, addr) for addr, name in AW1_CHARTS.items()}
    out["weatherChart"] = {"snow": "snow", "rain": "rain"}
    out["cos"] = aw1_cos(rom, aw1_rules["units"])
    return out


if __name__ == "__main__":
    # gba.py AW1_ROM AW2_ROM OUT_DIR
    aw2_rules = aw2(Rom(sys.argv[2]))
    aw1_rom = Rom(sys.argv[1])
    aw1_rules = aw1_complete(aw1(aw1_rom, aw2_rules), aw2_rules, aw1_rom)
    for name, data in (("aw2", aw2_rules), ("aw1", aw1_rules)):
        with open(f"{sys.argv[3]}/{name}.json", "w") as f:
            json.dump(data, f, indent=1, sort_keys=True)
            f.write("\n")
