"""Extracts Dual Strike (US, AWRE) rules data from a ROM.

Struct layouts and addresses come from the Dual Strike decompilation
(include/game/unit_stats.h, terrain.h, co_data.h; config/AWRE symbols).
Writes plain numbers only: no text, graphics or sound.
"""
import json
import struct
import sys

from nds import NdsRom

UNIT_STATS = 0x022F4FB8
TERRAIN_STATS = 0x022F4CB8
CO_TABLE = 0x0215360C
MAIN_BSS = (0x0216E020, 0x022AD560)
MAIN_DATA_END = 0x0216E020
MOVE_CHARTS = {  # ov000, 9 rows x 32 terrain ids each
    "default": 0x022F4718,
    "prairieDog": 0x022F4838,
    "pathfinder": 0x022F4958,
    "prairiePath": 0x022F4A78,
    "free": 0x022F4B98,
}

UNITS = [None, "infantry", "mech", "mdTank", "megatank", "tank", "recon", "apc", "neotank", "piperunner",
         "artillery", "rockets", "stealth", "blackBomb", "antiAir", "missiles", "fighter", "bomber",
         "blackBoat", "bCopter", "tCopter", "battleship", "cruiser", "lander", "sub", "carrier", "oozium"]
TERRAINS = [None, "plain", "river", "mountain", "wood", "road", "city", "sea", "hq", "objectPart", "airport",
            "port", "bridge", "shoal", "base", "pipe", "pipeSeam", "silo", "siloUsed", "reef", "lab",
            "minicannon", "comTower", "blackCrystal", "gboltWeakPoint", "laser", "blackCannon", "gbolt",
            "volcano", "blackObelisk", "deathray", "blocked"]
COS = [None, "nell", "andy", "max", "olaf", "sami", "grit", "kanbei", "sonja", "eagle", "drake", "vonBolt",
       "jugger", "lash", "koal", "hawke", "hachi", "colin", "jess", "sensei", "jake", "rachel", "sasha",
       "javier", "grimm", "kindle", "flak", "adder"]
UNIT_CLASSES = ["foot", "directVehicle", "indirectVehicle", "plane", "copter", "navy", "all",
                "directCombat", "indirectCombat", "transport", "explodes"]
DAMAGE_COLUMNS = UNITS[:27] + ["subDived", "stealthHidden", "tile", "objectA", "objectB"]


def load_symbols(paths):
    out = {}
    for p in paths:
        with open(p) as f:
            for line in f:
                parts = line.split()
                if len(parts) >= 3 and parts[1].startswith("kind:function"):
                    addr = int(parts[2].split(":")[1], 16)
                    out[addr & ~1] = parts[0]
    return out


def main(rom_path, decomp_dir, out_path):
    rom = NdsRom(rom_path)
    assert rom.game_code == "AWRE", rom.game_code
    # The decoded ARM9 also holds the ITCM/DTCM autoloads after .data.
    base, data = rom.modules["main"]
    rom.modules["main"] = (base, data[:MAIN_DATA_END - base])
    cfg = f"{decomp_dir}/config/AWRE/arm9"
    syms = load_symbols([f"{cfg}/symbols.txt", f"{cfg}/overlays/ov000/symbols.txt"])

    def read_ptr(addr, size):
        # .bss (all zero in the original): main 0x0216e020-0x022ad560, and
        # anything past ov000's initialized data.
        if MAIN_BSS[0] <= addr < MAIN_BSS[1]:
            return bytes(size)
        mod = rom.find_module(addr, ["ov000", "main"])
        return rom.read(mod, addr, size) if mod else bytes(size)

    charts = {}
    chart_by_addr = {}
    for name, addr in MOVE_CHARTS.items():
        raw = rom.read("ov000", addr, 0x120)
        charts[name] = [{TERRAINS[t]: struct.unpack_from("b", raw, r * 32 + t)[0] for t in range(1, 32)} for r in range(9)]
        for r in range(9):
            chart_by_addr[addr + r * 32] = (name, r)
        chart_by_addr[addr] = (name, None)

    terrains = {}
    for t in range(1, 32):
        raw = rom.read("ov000", TERRAIN_STATS + t * 0x18, 0x18)
        terrains[TERRAINS[t]] = {"defenseStars": struct.unpack_from("<i", raw, 0x14)[0]}

    units = {}
    for u in range(1, 27):
        raw = rom.read("ov000", UNIT_STATS + u * 0x6C, 0x6C)
        cost10, ammo_cost, move, ammo, vision, charge, rmin, rmax, fuel, unk17 = struct.unpack_from("<HHBBBBBBBB", raw, 0x0C)
        carry_ptr, = struct.unpack_from("<I", raw, 0x18)
        ucls, unk1d, move_type, move_group, ai_cls, target_mask, cat_mask = struct.unpack_from("<7B", raw, 0x1C)
        chart = [[raw[0x23 + w * 32 + c] for c in range(32)] for w in range(2)]
        repair_ptr, fuel_ptr = struct.unpack_from("<II", raw, 0x64)
        carries = None
        if carry_ptr:
            data = read_ptr(carry_ptr, 28)
            carries = {"raw": list(data)} if data else None
        repair = read_ptr(repair_ptr, 32) if repair_ptr else None
        daily = read_ptr(fuel_ptr, 32) if fuel_ptr else None
        units[UNITS[u]] = {
            "cost": cost10 * 10, "ammoCost": ammo_cost, "move": move, "ammo": ammo, "vision": vision,
            "chargePerHp": charge, "minRange": rmin, "maxRange": rmax, "fuel": fuel, "unk17": unk17,
            "unitClass": UNIT_CLASSES[ucls] if ucls < len(UNIT_CLASSES) else ucls, "unk1d": unk1d,
            "moveType": move_type, "moveGroup": move_group, "aiClass": ai_cls,
            "targetMask": target_mask, "categoryMask": cat_mask,
            "primary": {DAMAGE_COLUMNS[c]: v for c, v in enumerate(chart[0]) if v and c > 0},
            "secondary": {DAMAGE_COLUMNS[c]: v for c, v in enumerate(chart[1]) if v and c > 0},
            "carries": carries,
            "repairTerrain": [TERRAINS[t] for t in range(1, 32) if repair and struct.unpack_from("b", repair, t)[0]],
            "dailyFuel": {TERRAINS[t]: struct.unpack_from("b", daily, t)[0] for t in range(1, 32) if daily and struct.unpack_from("b", daily, t)[0]},
        }

    cos = {}
    for c in range(1, 28):
        base = CO_TABLE + c * 0x220
        raw = rom.read("main", base, 0x220)
        power_stars, super_stars = struct.unpack_from("<II", raw, 0x1C)
        unk24, army_style, nation = struct.unpack_from("<BBB", raw, 0x24)
        tag_partners = []
        for i in range(3):
            pco, pstars, _ = struct.unpack_from("<HHI", raw, 0x6C + i * 8)
            if pco:
                tag_partners.append({"co": COS[pco] if pco < 28 else pco, "stars": pstars})
        tag_fp = {COS[i]: raw[0x84 + i] for i in range(1, 28) if raw[0x84 + i] != 100}
        blocks = []
        for b in range(3):
            o = 0xA0 + b * 0x80
            activate, = struct.unpack_from("<I", raw, o + 4)
            skills1, skills2, unk0a, unk0b = struct.unpack_from("<4B", raw, o + 8)
            fields = struct.unpack_from("<10h", raw, o + 0x18)
            terrain_fp_ptr, = struct.unpack_from("<I", raw, o + 0x2C)
            affects, unit_bonus, calc_bonus = struct.unpack_from("<III", raw, o + 0x34)
            move_ptrs = struct.unpack_from("<4I", raw, o + 0x44)
            stat_ptrs = struct.unpack_from("<11I", raw, o + 0x54)
            stat_rows = {}
            for i, p in enumerate(stat_ptrs):
                d = read_ptr(p, 8) if p else None
                if d:
                    fp, df, mv, rg = struct.unpack_from("<4h", d)
                    if fp or df or mv or rg:
                        stat_rows[UNIT_CLASSES[i]] = {k: v for k, v in (("firepower", fp), ("defense", df), ("move", mv), ("range", rg)) if v}
            tfp = read_ptr(terrain_fp_ptr, 32) if terrain_fp_ptr else None
            blocks.append({
                "activate": syms.get(activate & ~1, hex(activate)) if activate else None,
                "affectsUnit": syms.get(affects & ~1, hex(affects)) if affects else None,
                "unitBonus": syms.get(unit_bonus & ~1, hex(unit_bonus)) if unit_bonus else None,
                "calcBonus": syms.get(calc_bonus & ~1, hex(calc_bonus)) if calc_bonus else None,
                "skills1": skills1, "skills2": skills2,
                "vision": fields[0], "repair": fields[1], "goodLuck": fields[2], "badLuck": fields[3],
                "counter": fields[4], "costPercent": fields[5], "captureRate": fields[6],
                "towerFirepower": fields[7], "towerDefense": fields[8], "terrainStarCut": fields[9],
                "terrainFirepower": {TERRAINS[t]: struct.unpack_from("b", tfp, t)[0] for t in range(1, 32) if tfp and struct.unpack_from("b", tfp, t)[0]},
                "moveCharts": [chart_by_addr.get(p, (hex(p), None))[0] if p else None for p in move_ptrs],
                "statRows": stat_rows,
            })
        cos[COS[c]] = {"powerStars": power_stars, "superStars": super_stars, "armyStyle": army_style,
                       "nation": nation, "tagPartners": tag_partners, "tagFirepower": tag_fp, "blocks": blocks}

    out = {"game": "awds", "source": "AWRE rev 0", "terrains": terrains, "units": units,
           "moveCharts": charts, "cos": cos, "structures": structures(rom, cfg)}
    with open(out_path, "w") as f:
        json.dump(out, f, indent=1)


def arm_movs(rom, addr, size):
    """(register, value) of each ARM `mov rd, #imm` in a function, in order."""
    out = []
    for off in range(0, size, 4):
        w = struct.unpack("<I", rom.read("main", addr + off, 4))[0]
        if w & 0x0FEF0000 == 0x03A00000:
            rot, imm = (w >> 8 & 0xF) * 2, w & 0xFF
            out.append((w >> 12 & 0xF, (imm >> rot | imm << (32 - rot)) & 0xFFFFFFFF))
    return out


def object_numbers(rom, fn, kind):
    """HP and shot damage a Map_Add*Object function passes to Map_AddObject.

    The function loads its kind for MapObject_GetKindOffset, then again for
    Map_AddObject; the next other immediate is the HP and the largest later
    r0 immediate is the damage (unk_07; 0 when there is none)."""
    movs = arm_movs(rom, *fn)
    first = next(i for i, (_, v) in enumerate(movs) if v == kind)
    rest = [m for m in movs[first + 1:] if m[1] != kind]
    hp = rest[0][1]
    damage = max([v for r, v in rest[1:] if r == 0 and v > 1], default=0)
    return hp, damage


def structures(rom, cfg):
    """Numbers of the map objects (include/game/map_object.h): HP, shot damage,
    cone length and shot origin per facing, heal radius and HP."""
    fns = {}
    with open(f"{cfg}/symbols.txt") as f:
        for line in f:
            parts = line.split()
            if len(parts) >= 3 and parts[1].startswith("kind:function"):
                size = int(parts[1].split("size=")[1].rstrip(")"), 16)
                fns[parts[0]] = (int(parts[2].split(":")[1], 16) & ~1, size)
    data = {}
    with open(f"{cfg}/symbols.txt") as f:
        for line in f:
            parts = line.split()
            if len(parts) >= 3 and parts[1].startswith("kind:data"):
                data[parts[0]] = int(parts[2].split(":")[1], 16)

    def ints(name, n):
        return list(struct.unpack(f"<{n}i", rom.read("main", data[name], n * 4)))

    cones = ints("gMapObjectConeLengths", 7)
    origins = {3: ints("gBlackCannonShotOrigins", 4), 4: ints("gMinicannonShotOrigins", 8)}
    out = {}
    for name, fn, kind in (("minicannon", "Map_AddMinicannonObject", 4), ("blackCannon", "Map_AddBlackCannonObject", 3),
                           ("volcano", "Map_AddVolcanoObject", 2), ("deathray", "Map_AddDeathrayObject", 5),
                           ("blackCrystal", "Map_AddBlackCrystalObject", 9),
                           ("blackObelisk", "Map_AddBlackObeliskObject", 10),
                           ("gboltWeakPoint", "Map_AddGrandBoltWeakPointObject", 11)):
        hp, damage = object_numbers(rom, fns[fn], kind)
        s = {"hp": hp}
        if damage:
            s["damage"] = damage
        if kind < len(cones) and cones[kind]:
            s["range"] = cones[kind]
            o = origins[kind]
            s["shotOrigin"] = [o[i:i + 2] for i in range(0, len(o), 2)]
        out[name] = s
    # Map_DrawSpecialTerrain: the volcano with tiles to hit (variant 1) gets
    # its state / startState as stack arguments, from registers set by movs.
    addr, size = fns["Map_DrawSpecialTerrain"]
    regs, stack, calls = {}, {}, []
    for off in range(0, size, 4):
        w = struct.unpack("<I", rom.read("main", addr + off, 4))[0]
        if w & 0x0FEF0000 == 0x03A00000 and not w & 0xF00:
            regs[w >> 12 & 0xF] = w & 0xFF
        elif w & 0x0FFF0000 == 0x058D0000:
            stack[w & 0xFFF] = regs.get(w >> 12 & 0xF)
        elif w & 0x0F000000 == 0x0B000000:
            target = (addr + off + 8 + (((w & 0xFFFFFF) ^ 0x800000) - 0x800000) * 4) & 0xFFFFFFFF
            if target == fns["Map_AddVolcanoObject"][0]:
                calls.append(dict(stack))
            stack = {}
    out["volcano"].update({"countdown": calls[1][0], "interval": calls[1][4]})
    # ObjectHealScan_StartNext: crystal offsets list, heal steps; then the obelisk's list.
    heal = [v for _, v in arm_movs(rom, *fns["ObjectHealScan_StartNext"]) if v not in (10,)]
    out["blackCrystal"].update({"heal": heal[2], "healRange": heal[0]})
    out["blackObelisk"].update({"heal": heal[2], "healRange": heal[1]})
    return out


if __name__ == "__main__":
    # awds.py ROM DECOMP_DIR RAW_OUT [ENGINE_OUT]
    main(*sys.argv[1:4])


# --- Conversion to the engine's GameRules shape (packages/engine/src/rules.ts) ---

MOVE_TYPES = ["foot", "boots", "treads", "tires", "air", "sea", "lander", "pipe", "oozium"]
KEPT_TERRAINS = ["plain", "river", "mountain", "wood", "road", "city", "sea", "hq", "airport", "port", "bridge",
                 "shoal", "base", "pipe", "pipeSeam", "silo", "siloUsed", "reef", "lab", "comTower"]
SKILLS1 = {0x01: "hiddenHp", 0x02: "deployFromCities", 0x04: "counterFirst", 0x08: "piercingVision",
           0x10: "doubleTerrain", 0x20: "snowFirepower", 0x40: "airFuelSaving"}
SKILLS2 = {0x04: "damageToFunds", 0x08: "indirectDefense20", 0x10: "indirectDefense40",
           0x20: "indirectDefense80", 0x40: "fundsPerProperty", 0x80: "terrainFirepower"}


def to_engine(raw):
    units = {}
    for name, u in raw["units"].items():
        def chart(row):
            out = {k: v for k, v in row.items() if k in UNITS[1:] or k in ("subDived", "stealthHidden", "tile")}
            # TargetKind_GetChartColumn: map objects take OBJECT_A (OBJECT_B
            # only on the second screen of a two-front battle), the Grand Bolt
            # weak points the Oozium column.
            if row.get("objectA"):
                out["structure"] = row["objectA"]
            if row.get("oozium"):
                out["weakPoint"] = row["oozium"]
            return out or None

        primary, secondary = chart(u["primary"]), chart(u["secondary"])
        if primary and u["ammo"] == 0:
            raise SystemExit(f"{name}: primary weapon without ammo")
        entry = {
            "cost": u["cost"], "move": u["move"], "moveType": MOVE_TYPES[u["moveType"]],
            "unitClass": u["unitClass"], "fuel": u["fuel"],
            "fuelPerDay": u["dailyFuel"].get("plain", 0), "vision": u["vision"], "ammo": u["ammo"],
            "minRange": u["minRange"], "maxRange": u["maxRange"],
            "repairOn": [t for t in u["repairTerrain"] if t in KEPT_TERRAINS],
            "chargePerHp": u["chargePerHp"],
        }
        if primary:
            entry["primary"] = primary
        if secondary:
            entry["secondary"] = secondary
        if u["carries"]:
            data = u["carries"]["raw"]
            entry["carries"] = {"capacity": data[0],
                                "types": [UNITS[t] for t in range(1, 26) if data[t + 1]]}
        units[name] = entry

    terrains = {t: raw["terrains"][t] for t in KEPT_TERRAINS}
    # A destroyed pipe seam is plain ground in every chart.
    terrains["brokenSeam"] = dict(raw["terrains"]["plain"])

    charts = {}
    for chart_id, rows in raw["moveCharts"].items():
        chart = {}
        for i, row in enumerate(rows):
            costs = {t: row[t] for t in KEPT_TERRAINS if row[t] > 0}
            costs["brokenSeam"] = row["plain"] if row["plain"] > 0 else None
            chart[MOVE_TYPES[i]] = {k: v for k, v in costs.items() if v}
        charts[chart_id] = chart

    cos = {}
    for co_id, co in raw["cos"].items():
        blocks = []
        for i, b in enumerate(co["blocks"]):
            skills = [n for bit, n in SKILLS1.items() if b["skills1"] & bit]
            skills += [n for bit, n in SKILLS2.items() if b["skills2"] & bit]
            unknown = (b["skills1"] & ~sum(SKILLS1)) | (b["skills2"] & ~sum(SKILLS2))
            if unknown:
                raise SystemExit(f"{co_id}: unknown skill bits {unknown:#x}")
            block = {"goodLuck": b["goodLuck"], "towerFirepower": b["towerFirepower"]}
            for key, src in (("vision", "vision"), ("repair", "repair"), ("badLuck", "badLuck"),
                             ("counter", "counter"), ("costPercent", "costPercent"),
                             ("captureRate", "captureRate"), ("towerDefense", "towerDefense"),
                             ("terrainStarCut", "terrainStarCut")):
                if b[src]:
                    block[key] = b[src]
            if b["statRows"]:
                block["stats"] = b["statRows"]
            if skills:
                block["skills"] = skills
            if b["terrainFirepower"]:
                block["terrainFirepower"] = {t: v for t, v in b["terrainFirepower"].items() if t in KEPT_TERRAINS}
            if b["moveCharts"][0] and b["moveCharts"][0] != "default":
                block["moveChart"] = b["moveCharts"][0]
            if i > 0:
                if b["activate"] and b["activate"] != "CoNoPower":
                    block["activate"] = b["activate"]
                if b["unitBonus"] and b["unitBonus"] != "UnitNoBonus":
                    block["unitBonus"] = b["unitBonus"]
                    block["affects"] = b["affectsUnit"]
                if b["calcBonus"]:
                    block["calcBonus"] = b["calcBonus"]
            blocks.append(block)
        entry = {"id": co_id, "game": "awds", "powerStars": co["powerStars"],
                 "superStars": co["superStars"], "blocks": blocks}
        # Tag battles: luck stars of the listed partners (Player_GetGoodLuck: +5 good luck
        # each) and the firepower bonus during a tag power (CoRecord.tagFirepower - 100).
        tag = {}
        if co["tagPartners"]:
            tag["stars"] = {p["co"]: p["stars"] for p in co["tagPartners"]}
        if co["tagFirepower"]:
            tag["firepower"] = {k: v - 100 for k, v in co["tagFirepower"].items()}
        if tag:
            entry["tag"] = tag
        cos[co_id] = entry

    structures = {k: dict(v, **({"chart": "weakPoint" if k == "gboltWeakPoint" else "structure"} if v["hp"] else {}))
                  for k, v in raw["structures"].items() if k != "deathray"}  # no Deathray on any DS map, never fires

    return {"game": "awds", "units": units, "terrains": terrains, "moveCharts": charts,
            "fuelRate": {"snow": 2}, "cos": cos, "structures": structures}


if __name__ == "__main__" and len(sys.argv) > 4:
    with open(sys.argv[3]) as f:
        engine = to_engine(json.load(f))
    with open(sys.argv[4], "w") as f:
        json.dump(engine, f, indent=1, sort_keys=True)
        f.write("\n")
