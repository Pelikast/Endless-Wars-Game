# Using a raw decompilation of AW1 with our research

Written on 22/12/2026. The owner decompiles AW1 (US, `AWRE`) on their own computer: matching C, functions
named by their address. That code stays private and **never enters this repository**; what we keep here is
what we learn from it, in our own words.

## What links the two

| File (`tools/research/`) | What it gives |
| --- | --- |
| `aw1_symbols.tsv` (`aw1_symbols.py`) | 295 AW1 functions: every function of the AI zone `0x0805E800`-`0x0806A000` (227; 114 with a known role) and those our notes cite. Tier, size, role, confidence, AW2 twin, notes |
| `aw1_twins.tsv` (`aw1_twins.py`) | For nearly 3,000 AW1 functions, the closest AW2 function, its score and, when it has one, its C file in the public decompilation [aw2bhr](https://github.com/npiriou/aw2bhr). About 1,200 likely twins, 1,002 of them already in C |
| `aw_pairs.tsv` (`aw_diff.py`) | The pairs checked by hand, and an instruction diff of any of them |

The address is the key everywhere: a function named `sub_080XXXXX` joins the three tables directly.

## Finishing the decompilation

1. **AI first**: tier 1, then tier 2 of `aw1_symbols.tsv`. In a tier, the smallest first.
2. **Start from the twin**: give the model the twin's matching C (aw2bhr) and the instruction diff
   (`aw_diff.py`), not the assembly alone. AW1 and AW2 share source and compiler family; what differs is mostly field
   offsets (the unit record is 0x5C bytes in AW2, 0x68 in AW1), globals and constants.
   aw2bhr's `docs/agbcc-codegen.md` explains how to make agbcc match. It has no licence: read it on one's own
   machine, publish none of it.
3. **Near misses** (same logic, other registers): a permuter, not more model calls.
4. **Know when to stop**: for understanding the game, C that is equivalent but not identical is enough if its
   difference is only register choice. A large function outside the AI may stay in assembly.

## Naming

Names come from evidence, in this order: known role (`aw1_symbols.tsv`), twin's name, then a model that reads
the C with its callees already named (leaves first). A model proposes `{name, module, summary, evidence,
confidence}`; **a script applies the renames**, from one symbol map, and the ROM is rebuilt after each batch:
its hash must not change. Structures and globals are named before functions: they make the rest readable.

## Crossing with the port

Once the AI zone is readable, review it function by function: role and C on one side, our module
(`packages/ai/src/gba/`) on the other, verdict *same / different / not ported*. Each difference is
confirmed in the emulator (`emulator.md`), then becomes a test and a correction. Start with
the functions of tier 2: no note describes them, so that is where unknown behaviour hides.
