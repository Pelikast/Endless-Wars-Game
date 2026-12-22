#!/usr/bin/env python3
"""Find, for every function of Advance Wars 1, the Advance Wars 2 function compiled from the same source.

Many AW2 functions are already matching C in the public decompilation aw2bhr
(https://github.com/npiriou/aw2bhr): the twin's C is the best first draft of an AW1 function.
aw_diff.py compares known pairs in detail; this tool finds the pairs, over the whole ROM.

    python3 tools/research/aw1_twins.py --aw2bhr <clone of aw2bhr> > tools/research/aw1_twins.tsv

Columns: AW1 address, approximate size, AW2 twin, score (0-1), margin over the second best match,
C file of the twin in aw2bhr (empty: not in C yet).  A pair is *likely* from a score of 0.3 with a
margin of 0.15: 118 of the 126 pairs of that kind that aw_diff.py also gives are the same (22/12/2026);
below, it is a lead.  Method: each function becomes the bag of its runs of 4
instructions (mnemonics only, since registers, offsets and addresses move between the two builds),
rare runs weighing more; the score is the weighted overlap.  Functions under 10 instructions are left out:
too many look alike.

aw2bhr carries no licence: read it on one's own machine, do not copy its code into this repository.
"""
from __future__ import annotations

import argparse
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import capstone

from aw1_symbols import BASE, ROOT, function_starts

RUN = 4
MIN_INSTRUCTIONS = 10
LIKELY_SCORE, LIKELY_MARGIN = 0.3, 0.15
C_FUNCTION = re.compile(r"^[A-Za-z_][\w \*]*?\bsub_([0-9A-F]{8})\s*\([^;{]*\)\s*\{", re.M)


def bags(rom: bytes, code_end: int) -> dict[int, tuple[int, Counter]]:
    """Function offset -> (size, its runs of mnemonics)."""
    md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_THUMB)
    starts = sorted(function_starts(rom, code_end))
    out = {}
    for at, end in zip(starts, starts[1:] + [code_end]):
        names = [i.mnemonic for i in md.disasm(rom[at : min(end, at + 0x2000)], BASE + at)]
        if len(names) >= MIN_INSTRUCTIONS:
            out[at] = (end - at, Counter(tuple(names[i : i + RUN]) for i in range(len(names) - RUN + 1)))
    return out


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--aw1", type=Path, default=ROOT / "roms/AdvanceWars1.gba")
    args.add_argument("--aw2", type=Path, default=ROOT / "roms/AdvanceWars2.gba")
    args.add_argument("--aw2bhr", type=Path)
    opt = args.parse_args()
    one, two = bags(opt.aw1.read_bytes(), 0x7C000), bags(opt.aw2.read_bytes(), 0x90000)
    in_c: dict[str, str] = {}
    if opt.aw2bhr:
        for file in opt.aw2bhr.glob("src/**/*.c"):
            for name in C_FUNCTION.findall(file.read_text(errors="replace")):
                in_c[name] = str(file.relative_to(opt.aw2bhr))

    seen = Counter(run for _, bag in [*one.values(), *two.values()] for run in bag)
    weight = {run: math.log((len(one) + len(two)) / n) for run, n in seen.items()}
    total = {at: sum(weight[r] * n for r, n in bag.items()) for at, (_, bag) in two.items()}
    holders = defaultdict(list)
    for at, (_, bag) in two.items():
        for run, n in bag.items():
            holders[run].append((at, n))

    print("aw1\tsize\taw2\tscore\tmargin\taw2bhr")
    likely = likely_c = 0
    for at, (size, bag) in sorted(one.items()):
        shared: dict[int, float] = defaultdict(float)
        for run, n in bag.items():
            for other, m in holders[run]:
                shared[other] += weight[run] * min(n, m)
        own = sum(weight[r] * n for r, n in bag.items())
        ranked = sorted(((s / (own + total[o] - s), o) for o, s in shared.items()), reverse=True)[:2]
        if not ranked:
            continue
        score, twin = ranked[0]
        margin = score - (ranked[1][0] if len(ranked) > 1 else 0)
        c = in_c.get(f"{BASE + twin:08X}", "")
        if score >= LIKELY_SCORE and margin >= LIKELY_MARGIN:
            likely += 1
            likely_c += bool(c)
        print(f"{BASE + at:08X}\t{size}\t{BASE + twin:08X}\t{score:.2f}\t{margin:.2f}\t{c}")
    print(f"{len(one)} functions, {likely} likely twins, {likely_c} of them in C in aw2bhr", file=sys.stderr)


if __name__ == "__main__":
    main()
