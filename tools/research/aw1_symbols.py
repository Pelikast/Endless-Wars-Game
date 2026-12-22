#!/usr/bin/env python3
"""Build tools/research/aw1_symbols.tsv: what our research already knows of Advance Wars 1's functions.

It is the bridge between docs/research/ and a raw decompilation of AW1 (functions named only by
their address): one row per function of the US ROM (AWRE) that the notes cite or that lies in the
computer player's code, with its role, its AW2 twin and where the notes speak of it.  A naming pass
starts from it, and a decompilation run can take the functions in the order of `tier`.

    python3 tools/research/aw_diff.py --follow > <outside the repo>/aw-diff.txt      # AW2 twins, optional
    python3 tools/research/aw1_symbols.py [--twins <outside the repo>/aw-diff.txt]

Columns: tier (1 AI function with a known role, 2 other AI function, 3 function cited elsewhere),
address, approximate size in bytes (to the next function found), number of direct callers, role,
confidence (`pair` = tools/research/aw_pairs.tsv, `note` = the words before the address in the
notes, to check; empty = unknown), AW2 twin, notes (file:line, separated by spaces).  Only
addresses and our own words: no byte of the ROM is written.
"""
from __future__ import annotations

import argparse
import re
import struct
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = 0x08000000
CODE_END = 0x7C000
# The computer player's code, from the first list helper to the end of the threat table.
AI = range(0x5E800, 0x6A000)
ADDRESS = re.compile(r"0x(080[0-7][0-9A-Fa-f]{4})")
# Notes on AW1 alone, and notes on several games: there, an AW2 or Dual Strike address may fall on an AW1
# function by chance, so only the lines that name AW1 count.
AW1_NOTES = ["FEEDBACK-2026-12.md", "research/emulator.md", "research/researcher-log.md"]
MIXED_NOTES = ["research/README.md", "research/scripts-audit.md", "research/ranks.md"]


def function_starts(rom: bytes, code_end: int = CODE_END) -> dict[int, int]:
    """Offset -> direct callers, for every `bl` target and every Thumb pointer to a `push {.., lr}`."""
    callers: dict[int, int] = defaultdict(int)
    for off in range(0, code_end, 2):
        hi, lo = struct.unpack_from("<HH", rom, off)
        if hi >> 11 != 0x1E or lo >> 11 != 0x1F:
            continue
        delta = (hi & 0x7FF) << 12 | (lo & 0x7FF) << 1
        target = off + 4 + (delta - (1 << 23) if delta & 1 << 22 else delta)
        if 0 <= target < code_end:
            callers[target] += 1
    for off in range(0, len(rom) - 3, 4):
        target = struct.unpack_from("<I", rom, off)[0] - BASE - 1
        if 0 <= target < code_end and target % 2 == 0 and struct.unpack_from("<H", rom, target)[0] >> 8 == 0xB5:
            callers[target] += 0
    return callers


def role_before(text: str) -> str:
    """The words that introduce an address in a note: `search radius `0x0805FDA8`` gives "search radius"."""
    words = re.split(r"[;:,.()|=→]|`[^`]*`|\*\*", text.rstrip("`( "))[-1]
    return re.sub(r"\s+", " ", words).strip(" -/+&'\"")[-60:]


def cited(starts: dict[int, int]) -> tuple[dict[int, list[str]], dict[int, str]]:
    where: dict[int, list[str]] = defaultdict(list)
    roles: dict[int, str] = {}
    mixed = [ROOT / "docs" / n for n in MIXED_NOTES]
    # The AI notes come first: they introduce a function by its role, a report by what is wrong with it.
    for file in sorted((ROOT / "docs/research/gba-ai").glob("*.md")) + mixed + [ROOT / "docs" / n for n in AW1_NOTES]:
        for number, line in enumerate(file.read_text().splitlines(), 1):
            if file in mixed and "AW1" not in line:
                continue
            for m in ADDRESS.finditer(line):
                at = int(m[1], 16) - BASE
                if at not in starts:
                    continue
                ref = f"{file.relative_to(ROOT / 'docs')}:{number}"
                if ref not in where[at]:
                    where[at].append(ref)
                role = role_before(line[: m.start()])
                if at not in roles and len(role) > 3 and not role.upper().startswith(("AW1", "AW2")):
                    roles[at] = role
    return where, roles


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--rom", type=Path, default=ROOT / "roms/AdvanceWars1.gba")
    args.add_argument("--twins", type=Path, help="report of aw_diff.py --follow")
    args.add_argument("--out", type=Path, default=ROOT / "tools/research/aw1_symbols.tsv")
    opt = args.parse_args()

    rom = opt.rom.read_bytes()
    starts = function_starts(rom)
    order = sorted(starts)
    size = {a: b - a for a, b in zip(order, order[1:] + [CODE_END])}
    where, roles = cited(starts)
    pairs: dict[int, tuple[str, str]] = {}
    tables: dict[int, str] = {}
    for line in (ROOT / "tools/research/aw_pairs.tsv").read_text().splitlines():
        if line and not line.startswith("#"):
            role, aw2, aw1, kind = line.split("\t")
            at = int(aw1, 16) - BASE
            if kind == "fn":
                pairs[at] = (role, aw2)
            elif kind.startswith("ptrtable:"):
                for i in range(int(kind.split(":")[1])):
                    entry = struct.unpack_from("<I", rom, at + 4 * i)[0] - BASE - 1
                    if entry in starts:
                        tables.setdefault(entry, f"{role} entry {i}")
    twins: dict[int, str] = {}
    if opt.twins:
        for aw2, aw1 in re.findall(r"AW2 ([0-9A-F]{8}) / AW1 ([0-9A-F]{8})", opt.twins.read_text()):
            twins.setdefault(int(aw1, 16) - BASE, aw2)

    rows = []
    for at in order:
        if at not in AI and at not in where and at not in pairs:
            continue
        role, aw2 = pairs.get(at, ("", twins.get(at, "")))
        role = role or tables.get(at, "")
        confidence = "pair" if role else "note" if at in roles else ""
        role = role or roles.get(at, "")
        tier = (1 if role else 2) if at in AI else 3
        rows.append((tier, size[at], at, role, confidence, aw2))
    rows.sort()
    lines = ["tier\taddress\tsize\tcallers\trole\tconfidence\taw2\tnotes"]
    for tier, bytes_, at, role, confidence, aw2 in rows:
        lines.append("\t".join([str(tier), f"{BASE + at:08X}", str(bytes_), str(starts[at]), role, confidence, aw2, " ".join(where.get(at, []))]))
    opt.out.write_text("\n".join(lines) + "\n")
    tiers = [sum(r[0] == t for r in rows) for t in (1, 2, 3)]
    print(f"{len(rows)} functions (tier 1: {tiers[0]}, 2: {tiers[1]}, 3: {tiers[2]}) -> {opt.out}")


if __name__ == "__main__":
    main()
