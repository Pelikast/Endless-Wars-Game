# Banc des rangs du 03/11/2026 (session 57), révision d'IA 1 : tableaux bruts

Tableaux bruts du banc (`apps/web/scripts/ranks.test.ts`, option `OUT`), gardés pour **ne pas refaire ces
mesures** tant que l'IA ne change pas (demande du propriétaire, 03/11/2026). La synthèse et les verdicts sont dans
`docs/research/ranks.md`, section « Session 57 : remesure contre l'IA GBA (AW1, AW2) ».

- **Valables pour** : `AI_REVISION = 1` (`packages/ai`), commit `af94226` (niveaux de la session 57) et suivants
  tant que `npm run -s golden:replay` reste identique à la référence pour les lignes Normal, Extreme et Impossible
  d'AW1 et d'AW2. Une nouvelle révision d'IA, ou un changement de règles, les rend périmés.
- **Fichiers** : `<jeu>-<groupe>.md` = premier passage (robot `extreme`, `SEEDS=2 DAYS=3 MINUTES=15`, adversaire
  Normal) ; `<jeu>-<groupe>.second` = missions sans le meilleur rang au par du jeu, rejouées ensuite ;
  `<jeu>-<groupe>-imp*.md` = second passage (robot `impossible`, `SEEDS=3`, mêmes plafond et limite ; `aw2-hard`
  réparti en trois lots `imp`, `impb`, `impc`).
- **Dual Strike** : pas remesuré (son IA Normal et son robot Difficile n'ont pas changé) ; ses chiffres de
  `ranks.md` restent valables.
- **Niveaux** (arène Facile / Normal / Difficile / Extrême / Impossible) : mesurés à la même révision,
  `docs/research/gba-ai/design.md` § 12.
