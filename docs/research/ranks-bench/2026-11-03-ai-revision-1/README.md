# Rank bench of 03/11/2026 (session 57), AI revision 1: raw tables

Raw tables of the bench (`apps/web/scripts/ranks.test.ts`, `OUT` option), kept so as **not to redo these
measurements** as long as the AI does not change (owner's request, 03/11/2026). The summary and verdicts are in
`docs/research/ranks.md`, section "Session 57: re-measurement against the GBA AI (AW1, AW2)".

- **Valid for**: `AI_REVISION = 1` (`packages/ai`), commit `af94226` (levels of session 57) and following as long
  as `npm run -s golden:replay` stays identical to the reference for the Normal, Extreme and Impossible lines of
  AW1 and AW2. A new AI revision, or a rules change, makes them obsolete.
- **Files**: `<game>-<group>.md` = first pass (`extreme` robot, `SEEDS=2 DAYS=3 MINUTES=15`, Normal opponent);
  `<game>-<group>.second` = missions without the best rank at the game's par, replayed afterwards;
  `<game>-<group>-imp*.md` = second pass (`impossible` robot, `SEEDS=3`, same cap and limit; `aw2-hard` split
  into three `imp`, `impb`, `impc` batches).
- **Dual Strike**: not re-measured (its Normal AI and its Hard robot have not changed); its figures in
  `ranks.md` remain valid.
- **Levels** (Easy / Normal / Hard / Extreme / Impossible arena): measured at the same revision,
  `docs/research/gba-ai/design.md` § 12.
