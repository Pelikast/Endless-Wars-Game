#!/usr/bin/env python3
"""Diff matched Advance Wars 2 / Advance Wars 1 functions (Thumb) for the GBA AI research.

AW1 and AW2 share the compiled source of their computer player at other addresses (see
docs/research/gba-ai/aw1.md).  For every matched pair (AW2 address, AW1 address) of
tools/research/aw_pairs.tsv this tool disassembles both functions, normalises them so that
identical logic compares equal, aligns them instruction by instruction and prints only what
differs: other comparison constants or immediates, other literal numbers, other branch
conditions, instructions present on one side only, and calls whose callee is not the matched
counterpart.  It also lists "new pair candidates" (callees and code pointers that sit at the
same place in both functions but are not in the pairs file yet) and, with --follow, diffs them.

Usage (from the repository root; needs the two US ROMs, never committed):

    pip install capstone                      # 5.x, research tool only, never shipped
    python3 tools/research/aw_diff.py > report.txt
    python3 tools/research/aw_diff.py --only phase --tables 64 roms/AdvanceWars1.gba roms/AdvanceWars2.gba

Positional arguments are the AW1 then the AW2 ROM (defaults roms/AdvanceWars1.gba and
roms/AdvanceWars2.gba).  Options: --only TEXT (roles containing TEXT), --follow (also diff the
new pair candidates, to --depth levels), --tables N (compare the first N bytes of every pair of
data tables), --pairs FILE (default tools/research/aw_pairs.tsv: role, AW2 address, AW1 address,
kind = fn | data | ptrtable:N for a table of N function pointers paired entry by entry).

The report is disassembly of the ROMs: keep it outside the repository, never commit it.

Normalisation, and why: register allocation differs between the two builds, so registers are
erased (only sp, lr, pc stay); register-to-register moves, nops, stack-pointer adjustments and
sp-relative spills are dropped (frame layout, not logic); branch targets are erased, branch
conditions and immediates stay; `bcc over; b far` is one inverted conditional branch; an
instruction that only moved a few places is not a difference; literal-pool values keep their
number but ROM / RAM pointers become a class (ROM, EWRAM, IWRAM, IO ...) or the name of the
matched pair they point to.  AW2 reads most globals through a ROM cell that holds the RAM address
where AW1 loads the address directly: the cell chain is followed to the RAM address.  A literal
number that differs the same way in LAYOUT_MIN functions (the size of the game state, say) is a
layout constant: it is listed once and compared as equal.  Struct field offsets are not
normalised: the unit record is 0x5C bytes in AW2 and 0x68 in AW1, so field offsets differ
legitimately and show up as "immediate" hunks.

Where it gives up (reported per pair as a note, never silently): a switch whose jump table has
no bounding `cmp`, an undecodable halfword on a reachable path, a function longer than
MAX_FUNCTION_BYTES; a branch out of the function body is taken as a tail call, and a `bx rX`
as the end of the function.  Table sizes are not known, so a pointer into the middle of a known
table is a plain "ROM" pointer.
"""
from __future__ import annotations

import argparse
import difflib
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

try:
    import capstone
except ImportError:
    sys.exit("capstone is required: pip install capstone")

ROM_BASE = 0x08000000
MAX_FUNCTION_BYTES = 0x3000
MOVE_WINDOW = 8
LAYOUT_MIN = 3
MAX_CELL_LEVELS = 3
COND_BRANCH = re.compile(r"^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$")
REG = r"(?:r\d+|sb|sl|fp|ip)"
REGISTER = re.compile(rf"\b{REG}\b")
IMMEDIATE = re.compile(r"#(-?)(0x[0-9a-fA-F]+|\d+)")
LITERAL_LOAD = re.compile(r"^(\w+), \[pc(?:, #(0x[0-9a-fA-F]+|\d+))?\]$")
INVERTED = {a: b for x, y in (("beq", "bne"), ("bhs", "blo"), ("bmi", "bpl"), ("bvs", "bvc"), ("bhi", "bls"),
                            ("bge", "blt"), ("bgt", "ble")) for a, b in ((x, y), (y, x))}
REGION = {2: "EWRAM", 3: "IWRAM", 4: "IO", 5: "PAL", 6: "VRAM", 7: "OAM", 8: "ROM", 9: "ROM"}


class Rom:
    def __init__(self, path: Path):
        self.data = path.read_bytes()

    def has(self, addr: int, size: int = 1) -> bool:
        return ROM_BASE <= addr and addr - ROM_BASE + size <= len(self.data)

    def u32(self, addr: int) -> int:
        o = addr - ROM_BASE
        return int.from_bytes(self.data[o:o + 4], "little")

    def code(self, addr: int) -> bytes:
        o = addr - ROM_BASE
        return self.data[o:o + 4]


@dataclass(frozen=True)
class Pair:
    role: str
    aw2: int
    aw1: int
    kind: str  # "fn" or "data"


@dataclass
class Ins:
    addr: int
    text: str
    token: str | None  # None: dropped from the comparison (frame or register-allocation noise)
    kind: str = ""  # "call", "ptr", "fn", "num", "cond", "" : what a differing token is about
    value: int = 0  # callee, pointer or number behind the token


@dataclass
class Function:
    ins: list[Ins]
    notes: list[str]


def reg_name(name: str) -> str:
    return {"sb": "r9", "sl": "r10", "fp": "r11", "ip": "r12"}.get(name, name)


def canon_imm(m: re.Match) -> str:
    v = int(m.group(2), 0) * (-1 if m.group(1) else 1)
    return f"#{v}" if abs(v) < 10 else f"#{'-' if v < 0 else ''}0x{abs(v):x}"


def branch_target(ins) -> int:
    return int(ins.op_str.lstrip("#"), 0)


class Side:
    """One ROM plus the names of the known pairs on that side."""

    def __init__(self, rom: Rom, names: dict[int, str], stops: set[int], alias: dict[int, int]):
        self.rom, self.names, self.stops, self.alias = rom, names, stops, alias
        self.md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_THUMB)

    # ---- function body discovery -------------------------------------------------------
    def decode(self, addr: int):
        return next(self.md.disasm(self.rom.code(addr), addr, 1), None)

    def literal(self, ins) -> int | None:
        m = LITERAL_LOAD.match(ins.op_str)
        if ins.mnemonic != "ldr" or not m:
            return None
        return self.rom.u32(((ins.address + 4) & ~3) + (int(m.group(2), 0) if m.group(2) else 0))

    def switch_targets(self, body: dict, at: int, start: int, notes: list[str]) -> list[int]:
        """Jump-table targets of a `mov pc, rX` at `at`: table address from the nearest literal
        load, bound from the nearest `cmp rX, #K` (without a bound the table cannot be sized)."""
        table = count = None
        for a in sorted((a for a in body if at - 0x40 <= a < at), reverse=True):
            ins = body[a]
            lit = self.literal(ins)
            if table is None and lit is not None and self.rom.has(lit) and lit & 3 == 0:
                table = lit
            m = re.match(r"^r\d+, #(0x[0-9a-fA-F]+|\d+)$", ins.op_str)
            if count is None and ins.mnemonic == "cmp" and m:
                count = int(m.group(1), 0) + 1
        if table is None or count is None:
            notes.append(f"gave up on the switch at {at:08X}: no table or no bound")
            return []
        targets = [self.rom.u32(table + 4 * i) & ~1 for i in range(count)]  # `mov pc` ignores bit 0
        return [t for t in targets if start <= t < start + MAX_FUNCTION_BYTES]

    def walk(self, start: int) -> tuple[dict, list[str]]:
        """Reachable instructions of the function at `start`; literal pools are never decoded."""
        body: dict = {}
        notes: list[str] = []
        work = [start]
        while work:
            a = work.pop()
            while a not in body:
                if not start <= a < start + MAX_FUNCTION_BYTES:
                    if a >= start + MAX_FUNCTION_BYTES:
                        notes.append(f"gave up: path leaves the {MAX_FUNCTION_BYTES:#x} byte window at {a:08X}")
                    break
                if a != start and a in self.stops:
                    break
                ins = self.decode(a)
                if ins is None:
                    notes.append(f"gave up: undecodable halfword at {a:08X}")
                    break
                body[a] = ins
                m, ops = ins.mnemonic, ins.op_str
                nxt = a + ins.size
                if COND_BRANCH.match(m):
                    work.append(branch_target(ins))
                elif m == "b":
                    work.append(branch_target(ins))
                    break
                elif m == "bx" or (m == "pop" and "pc" in ops):
                    break
                elif m in ("mov", "add") and ops.startswith("pc,"):
                    work.extend(self.switch_targets(body, a, start, notes))
                    break
                a = nxt
        return body, notes

    # ---- normalisation -------------------------------------------------------------------
    def pointer_class(self, value: int) -> tuple[str, str]:
        """(token text, kind) for a literal-pool value."""
        if value in self.names:
            return "@" + self.names[value], "ptr"
        region = REGION.get(value >> 24)
        if region is None:
            value = self.alias.get(value, value)
            return f"num {value:#x}", "num"
        if region == "ROM" and value & 1 and self.rom.has(value - 1, 2) and self.rom.data[value - ROM_BASE] == 0xB5:
            return "FN", "fn"  # odd pointer onto a `push {..., lr}`: a function
        return region, "ptr"

    def normalise(self, ins) -> Ins:
        m, ops, a = ins.mnemonic, ins.op_str, ins.address
        text = f"{m} {ops}".strip()

        def ins_(token, kind="", value=0):
            return Ins(a, text, token, kind, value)

        if m == "bl":
            target = branch_target(ins)
            return ins_(f"bl @{self.names[target]}" if target in self.names else "bl ?", "call", target)
        if m == "b":
            target = branch_target(ins)
            if target in self.stops or not self.in_window(a, target):
                return ins_("b tail", "call", target)  # a jump into another function
            return ins_("b", "", target)
        if COND_BRANCH.match(m):
            return ins_(m.replace("cs", "hs").replace("cc", "lo"), "cond", branch_target(ins))
        if m == "bx":
            return ins_("bx lr" if ops == "lr" else "bx r")
        if m in ("push", "pop"):
            return ins_(f"{m} lr" if "lr" in ops or "pc" in ops else m)
        if m == "nop" or (m in ("mov", "movs", "cpy") and re.fullmatch(r"(r\d+|sb|sl|fp|ip), (r\d+|sb|sl|fp|ip)", ops)):
            return ins_(None)
        if m == "adds" and re.fullmatch(r"r\d+, r\d+, #0", ops):
            return ins_(None)
        if m in ("add", "sub") and re.fullmatch(r"sp, #\w+", ops):
            return ins_(None)
        if re.search(r"\[sp(, #\w+)?\]", ops) and m.startswith(("ldr", "str")):
            return ins_(None)
        if m == "mov" and ops.startswith("pc,"):
            return ins_("switch")
        lit = self.literal(ins)
        if lit is not None:
            text_, kind = self.pointer_class(lit)
            text += f"   ; ={lit:#x}"
            return ins_(f"ldr ={text_}", kind, lit)
        if m == "add" and re.fullmatch(r"r\d+, pc, #\w+", ops):
            return ins_("adr")
        ops = IMMEDIATE.sub(canon_imm, REGISTER.sub("r", ops))
        ops = re.sub(r"(sp, )#\w+", r"\1#", ops) if "sp" in ops else ops
        return ins_(f"{m} {ops}".strip())

    @staticmethod
    def in_window(src: int, target: int) -> bool:
        return src - MAX_FUNCTION_BYTES < target < src + MAX_FUNCTION_BYTES

    def ram_cell(self, ins: Ins) -> tuple[int, int] | None:
        """(RAM address, levels) when a literal points to a chain of ROM cells ending in a RAM address."""
        if ins.token != "ldr =ROM":
            return None
        addr = ins.value
        for levels in range(1, MAX_CELL_LEVELS + 1):
            if not self.rom.has(addr, 4) or addr & 3:
                return None
            addr = self.rom.u32(addr)
            if addr >> 24 in (2, 3):
                return addr, levels
        return None

    @staticmethod
    def clobbered(raw) -> set[str]:
        m, ops = raw.mnemonic, raw.op_str
        if m == "bl":
            return {"r0", "r1", "r2", "r3"}
        if m in ("b", "bx") or COND_BRANCH.match(m) or m.startswith(("str", "stm", "cmp", "cmn", "tst", "push")):
            return set()
        if m in ("pop", "ldm", "ldmia"):
            return {reg_name(r) for r in re.findall(REG, ops)}
        first = re.match(REG, ops)
        return {reg_name(first.group())} if first else set()

    def instructions(self, body: dict) -> list[Ins]:
        """Normalised instructions in address order.  AW2 reaches most globals through one or two
        ROM cells holding the RAM address (`ldr r4, =cell; ldr r5, [r4]`) where AW1 loads the RAM
        address directly: the load of the cell is read as the load of that RAM address and the
        dereferences of the cell register (and of its copies) are dropped.  Control flow is ignored,
        which is enough for compiler output where a cell register is not reused for something else."""
        out: list[Ins] = []
        cells: dict[str, tuple[int, int]] = {}  # register -> (RAM address, derefs left to reach it)
        for a in sorted(body):
            raw = body[a]
            ins = self.normalise(raw)
            dest = re.match(REG, raw.op_str)
            deref = re.fullmatch(f"({REG}), \\[({REG})\\]", raw.op_str)
            copy = re.fullmatch(f"({REG}), ({REG})(?:, #0)?", raw.op_str)
            cell = self.ram_cell(ins)
            held = cells.get(reg_name(deref.group(2))) if raw.mnemonic == "ldr" and deref else None
            copied = cells.get(reg_name(copy.group(2))) if copy and ins.token is None else None
            for reg in self.clobbered(raw):
                cells.pop(reg, None)
            if cell is not None and dest:
                cells[reg_name(dest.group())] = cell
                token, kind = self.pointer_class(cell[0])
                ins = Ins(a, f"{ins.text}   ; cell of {cell[0]:#x}", f"ldr ={token}", kind, cell[0])
            elif held is not None and deref:
                ins.token = None  # the dereference of a cell: its load above already stands for it
                if held[1] > 1:
                    cells[reg_name(deref.group(1))] = (held[0], held[1] - 1)
            elif copied is not None and copy:
                cells[reg_name(copy.group(1))] = copied
                continue
            prev = out[-1] if out else None
            if ins.token == "b" and prev and prev.kind == "cond" and prev.value == a + 2 and prev.addr == a - 2:
                # `bcc over; b far` is how a conditional branch beyond reach is encoded: one inverted test
                prev.token = INVERTED[prev.token]
                prev.text += f" ; {ins.text}"
                prev.value = ins.value
            else:
                out.append(ins)
        return out

    def function(self, start: int) -> Function:
        body, notes = self.walk(start)
        return Function(self.instructions(body), notes)


# ---- pairs ------------------------------------------------------------------------------------


def load_pairs(path: Path, aw2: Rom, aw1: Rom) -> list[Pair]:
    pairs: list[Pair] = []
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        role, a2, a1, kind = (c.strip() for c in line.split("\t"))
        x2, x1 = int(a2, 16), int(a1, 16)
        if kind.startswith("ptrtable:"):  # a table of function pointers: pair the entries one by one
            for i in range(int(kind.split(":")[1])):
                f2, f1 = aw2.u32(x2 + 4 * i) & ~1, aw1.u32(x1 + 4 * i) & ~1
                pairs.append(Pair(f"{role}[{i}]", f2, f1, "fn"))
            pairs.append(Pair(role, x2, x1, "data"))
        else:
            pairs.append(Pair(role, x2, x1, kind))
    seen: set[tuple[int, int]] = set()
    unique = []
    for p in pairs:  # the same function reached by two roles is diffed once, under its first role
        if (p.aw2, p.aw1) not in seen:
            seen.add((p.aw2, p.aw1))
            unique.append(p)
    return unique


# ---- diff -------------------------------------------------------------------------------------


@dataclass
class Result:
    pair: Pair
    hunks: list[str] = field(default_factory=list)
    ratio: float = 1.0
    notes: list[str] = field(default_factory=list)
    candidates: list[tuple[str, int, int]] = field(default_factory=list)  # (kind, aw2, aw1)
    numbers: list[tuple[int, int]] = field(default_factory=list)  # literal numbers that differ
    error: str = ""


def hunk_label(a: list[Ins], b: list[Ins]) -> str:
    if not b:
        return "AW2 only"
    if not a:
        return "AW1 only"
    if len(a) != len(b):
        return "changed"
    names = {"num": "constant", "cond": "condition", "call": "callee", "ptr": "pointer"}
    return "/".join(sorted({names.get(x.kind, "immediate") if x.token.split()[0] == y.token.split()[0] else "changed"
                            for x, y in zip(a, b)}))


def moved(opcodes: list, a: list[Ins], b: list[Ins]) -> tuple[set[int], set[int]]:
    """Indices of unmatched instructions that reappear within MOVE_WINDOW places on the other side:
    the two builds schedule independent instructions in another order, which is not a logic change."""
    lost = [(i, a[i].token) for tag, i1, i2, _, _ in opcodes if tag != "equal" for i in range(i1, i2)]
    gained = [(j + i1 - j1, j, b[j].token) for tag, i1, _, j1, j2 in opcodes if tag != "equal" for j in range(j1, j2)]
    gone_a: set[int] = set()
    gone_b: set[int] = set()
    for i, token in lost:
        for pos, j, other in gained:
            if j not in gone_b and other == token and abs(pos - i) <= MOVE_WINDOW:
                gone_a.add(i)
                gone_b.add(j)
                break
    return gone_a, gone_b


def diff_pair(pair: Pair, s2: Side, s1: Side) -> Result:
    res = Result(pair)
    try:
        f2, f1 = s2.function(pair.aw2), s1.function(pair.aw1)
    except Exception as exc:  # a malformed function must not stop the whole run
        res.error = f"{type(exc).__name__}: {exc}"
        return res
    res.notes = [f"AW2 {n}" for n in f2.notes] + [f"AW1 {n}" for n in f1.notes]
    a = [i for i in f2.ins if i.token is not None]
    b = [i for i in f1.ins if i.token is not None]
    sm = difflib.SequenceMatcher(None, [i.token for i in a], [i.token for i in b], autojunk=False)
    res.ratio = sm.ratio()
    opcodes = sm.get_opcodes()
    gone_a, gone_b = moved(opcodes, a, b)
    for tag, i1, i2, j1, j2 in opcodes:
        if tag == "equal" or (tag == "replace" and i2 - i1 == j2 - j1):
            for x, y in zip(a[i1:i2], b[j1:j2]):
                if x.token == y.token and x.token in ("bl ?", "ldr =FN"):
                    res.candidates.append(("fn", x.value & ~1, y.value & ~1))
                elif x.token == y.token == "ldr =ROM":
                    res.candidates.append(("data", x.value, y.value))
                elif x.kind == y.kind == "num" and x.value != y.value and min(x.value, y.value) >= 0x100:
                    res.numbers.append((x.value, y.value))
        if tag == "equal":
            continue
        left = [a[i] for i in range(i1, i2) if i not in gone_a]
        right = [b[j] for j in range(j1, j2) if j not in gone_b]
        if not left and not right:
            continue
        lines = [f"  @@ {hunk_label(left, right)} @@"]
        lines += [f"  - {x.addr:08X}  {x.text}" for x in left]
        lines += [f"  + {y.addr:08X}  {y.text}" for y in right]
        res.hunks.append("\n".join(lines))
    return res


def table_compare(aw2: Rom, x2: int, aw1: Rom, x1: int, n: int, matched: dict[int, int]) -> str:
    """Byte compare of two tables.  Aligned ROM pointers are equal unless the AW2 one is a matched
    pair and the AW1 one is not its counterpart (addresses always move, what they point to does not)."""
    diffs, off = [], 0
    while off < n:
        w2, w1 = aw2.u32(x2 + off), aw1.u32(x1 + off)
        if off % 4 == 0 and off + 4 <= n and w2 >> 25 == 4 and w1 >> 25 == 4:
            if (w2 & ~1) in matched and matched[w2 & ~1] != w1 & ~1:
                diffs.append(f"+{off:#x}: pointer {w2:08X} vs {w1:08X} (expected {matched[w2 & ~1]:08X})")
            off += 4
            continue
        b2, b1 = aw2.data[x2 + off - ROM_BASE], aw1.data[x1 + off - ROM_BASE]
        if b2 != b1:
            diffs.append(f"+{off:#x}: {b2:02X} vs {b1:02X}")
        off += 1
    if not diffs:
        return f"equal over {n} bytes (unmatched ROM pointers ignored)"
    shown = "; ".join(diffs[:12]) + (" ..." if len(diffs) > 12 else "")
    return f"{len(diffs)} differences over {n} bytes: {shown}"


@dataclass
class Analysis:
    results: list[Result] = field(default_factory=list)
    candidates: dict[tuple[int, int], list[str]] = field(default_factory=dict)  # function pairs seen aligned
    tables: dict[tuple[int, int], list[str]] = field(default_factory=dict)  # ROM data pointers seen aligned
    layout: dict[tuple[int, int], set[str]] = field(default_factory=dict)  # differing literal numbers


def analyse(pairs: list[Pair], rom2: Rom, rom1: Rom, args: argparse.Namespace, alias: dict[int, int]) -> Analysis:
    s2 = Side(rom2, {p.aw2: p.role for p in pairs}, {p.aw2 for p in pairs if p.kind == "fn"}, {})
    s1 = Side(rom1, {p.aw1: p.role for p in pairs}, {p.aw1 for p in pairs if p.kind == "fn"}, alias)
    out = Analysis()
    known = {(p.aw2, p.aw1) for p in pairs}
    queue = [(p, 0) for p in pairs if p.kind == "fn" and args.only in p.role]
    while queue:
        pair, depth = queue.pop(0)
        res = diff_pair(pair, s2, s1)
        out.results.append(res)
        for number in res.numbers:
            out.layout.setdefault(number, set()).add(pair.role)
        for kind, c2, c1 in res.candidates:
            if (c2, c1) in known or not (rom2.has(c2) and rom1.has(c1)):
                continue
            (out.candidates if kind == "fn" else out.tables).setdefault((c2, c1), []).append(pair.role)
            if kind == "fn" and args.follow and depth < args.depth:
                queue.append((Pair(f"auto {c2:08X}/{c1:08X} (in {pair.role})", c2, c1, "fn"), depth + 1))
                known.add((c2, c1))
                s2.stops.add(c2)
                s1.stops.add(c1)
    return out


def layout_aliases(layout: dict[tuple[int, int], set[str]]) -> dict[int, int]:
    """Literal numbers that differ the same way in at least LAYOUT_MIN functions, one AW1 value per AW2
    value and the reverse: sizes and offsets of the big state struct, which move with the build.
    They are listed in the report and then compared as equal, so that they do not bury real changes."""
    by2: dict[int, set[int]] = {}
    by1: dict[int, set[int]] = {}
    for (c2, c1), roles in layout.items():
        if len(roles) >= LAYOUT_MIN:
            by2.setdefault(c2, set()).add(c1)
            by1.setdefault(c1, set()).add(c2)
    return {c1: next(iter(c2s)) for c1, c2s in by1.items() if len(c2s) == 1 and len(by2[next(iter(c2s))]) == 1}


def report(an: Analysis, pairs: list[Pair], rom2: Rom, rom1: Rom, alias: dict[int, int], args: argparse.Namespace) -> None:
    matched = {p.aw2: p.aw1 for p in pairs}
    same = diff = bad = 0
    for r in an.results:
        head = f"== {r.pair.role}  AW2 {r.pair.aw2:08X} / AW1 {r.pair.aw1:08X}"
        if r.error:
            bad += 1
            print(f"{head}  NOT ANALYSABLE: {r.error}")
        elif not r.hunks:
            same += 1
            print(f"{head}  same" + ("  (partial: see notes)" if r.notes else ""))
        else:
            diff += 1
            suspect = "  SUSPECT PAIR" if r.ratio < 0.5 and r.pair.role.startswith("auto") else ""
            print(f"{head}  {len(r.hunks)} hunk(s), similarity {r.ratio:.2f}{suspect}")
            print("\n".join(r.hunks))
        for n in r.notes:
            print(f"  note: {n}")

    print(f"\n## Summary: {same} identical, {diff} with differences, {bad} not analysable ({len(an.results)} pairs)")
    print(f"\n## Layout constants compared as equal ({len(alias)}; literal numbers that differ the same way in {LAYOUT_MIN}+ functions)")
    for c1, c2 in sorted(alias.items()):
        print(f"  AW2 {c2:#x} = AW1 {c1:#x}  in {len(an.layout[(c2, c1)])} functions")
    if not args.only:
        print(f"\n## New pair candidates ({len(an.candidates)}; same place in matched functions, not in the pairs file)")
        for (c2, c1), roles in sorted(an.candidates.items()):
            clash = sum(k[0] == c2 for k in an.candidates) > 1 or sum(k[1] == c1 for k in an.candidates) > 1
            print(f"  AW2 {c2:08X} / AW1 {c1:08X}  x{len(roles)}  in {', '.join(sorted(set(roles)))[:90]}" + ("  CONFLICT" if clash else ""))
    print(f"\n## Table pointers at the same place, pair not known ({len(an.tables)})")
    for (t2, t1), roles in sorted(an.tables.items()):
        print(f"  table AW2 {t2:08X} vs AW1 {t1:08X}  in {', '.join(sorted(set(roles)))[:80]}")
        if args.tables:
            print("      " + table_compare(rom2, t2, rom1, t1, args.tables, matched))
    if args.tables:
        print("\n## Data tables of the pairs file")
        for p in pairs:
            if p.kind == "data" and rom2.has(p.aw2, args.tables) and rom1.has(p.aw1, args.tables) and args.only in p.role:
                print(f"  {p.role}  AW2 {p.aw2:08X} / AW1 {p.aw1:08X}: {table_compare(rom2, p.aw2, rom1, p.aw1, args.tables, matched)}")


def default_rom(name: str) -> Path:
    """roms/<name> of this checkout, else of the main checkout (roms/ is git-ignored, so a linked
    worktree does not have it)."""
    repo = Path(__file__).resolve().parents[2]
    common = subprocess.run(["git", "-C", str(repo), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True).stdout.strip()
    for root in (repo, Path(common).parent if common else repo):
        if (root / "roms" / name).is_file():
            return root / "roms" / name
    return repo / "roms" / name


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("aw1", nargs="?", type=Path, default=default_rom("AdvanceWars1.gba"))
    ap.add_argument("aw2", nargs="?", type=Path, default=default_rom("AdvanceWars2.gba"))
    ap.add_argument("--pairs", type=Path, default=Path(__file__).with_name("aw_pairs.tsv"))
    ap.add_argument("--only", default="", help="only roles containing this text")
    ap.add_argument("--follow", action="store_true", help="also diff the new pair candidates")
    ap.add_argument("--depth", type=int, default=2, help="levels of candidates followed (default 2)")
    ap.add_argument("--tables", type=int, default=0, metavar="N", help="compare the first N bytes of data tables")
    args = ap.parse_args()

    rom1, rom2 = Rom(args.aw1), Rom(args.aw2)
    pairs = load_pairs(args.pairs, rom2, rom1)
    first = analyse(pairs, rom2, rom1, args, {})
    alias = layout_aliases(first.layout)
    report(analyse(pairs, rom2, rom1, args, alias) if alias else first, pairs, rom2, rom1, alias, args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
