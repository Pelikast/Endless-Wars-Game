/**
 * Gathers maps for the challenges to come: seeds drawn at random (the code is public, so a seed one could
 * guess would give the maps away), each tried by the computer; those accepted are added to a file, one
 * line each, that must stay out of the repository. Several processes can add to the same file.
 *
 *   npm run -s daily:gather -- <seeds.jsonl> --minutes 60
 *   npm run -s daily:gather -- <seeds.jsonl> --retry <still-good.jsonl>
 *   npm run -s daily:gather -- <seeds.jsonl> --order <challenges.json>
 *
 * `--retry`, after the computer player changed, tries the maps gathered again as they are and adds those
 * that still pass to another file. `--order` puts the maps gathered in the order they will be played, for `npm run -s daily:stock`.
 */
import { randomInt } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { balancedTrial, generateChallenge, orderByVariety, trialChallenge, type Costs } from '../../packages/mapgen/src/index.js';

/** What a challenge is drawn again from, and the longest its computer thought about one action (milliseconds). */
interface Kept {
  seed: number;
  handicap: number;
  slowest: number;
}

/**
 * The server replays a ranked game within about 2 s of CPU a call and starts no action after 1.2 s
 * (`BUDGET_MS`, supabase/functions/_shared/runs.ts): an action longer than the rest could never be checked.
 */
const SLOWEST_MS = 600;

const readKept = (file: string): Kept[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Kept);

const slowestOf = (costs: Costs): number => Math.round(Math.max(...Object.values(costs).map((c) => c.maxMs)));

function gather(file: string, minutes: number): void {
  const end = Date.now() + minutes * 60_000;
  let tried = 0;
  let kept = 0;
  while (Date.now() < end) {
    const costs: Costs = {};
    const { challenge, report } = balancedTrial(randomInt(2 ** 32), undefined, costs, () => performance.now());
    tried++;
    const slowest = slowestOf(costs);
    if (!report.accepted || slowest > SLOWEST_MS) continue;
    kept++;
    const line: Kept = { seed: challenge.seed, handicap: challenge.handicap, slowest };
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  }
  console.log(`${kept} of ${tried} maps kept`);
}

function retry(file: string, out: string): void {
  const all = readKept(file);
  let good = 0;
  for (const { seed, handicap } of all) {
    const { map, features } = generateChallenge(seed, { handicap });
    const costs: Costs = {};
    const report = trialChallenge(map, undefined, costs, () => performance.now());
    const slowest = slowestOf(costs);
    const refusal = report.rejection ?? (slowest > SLOWEST_MS ? `slowest ${slowest} ms` : null);
    if (refusal) {
      console.log(`${seed} (${features.base}, handicap ${handicap}): ${refusal}`);
      continue;
    }
    good++;
    appendFileSync(out, `${JSON.stringify({ seed, handicap, slowest } satisfies Kept)}\n`);
  }
  console.log(`${good} of ${all.length} maps still pass`);
}

function order(file: string, out: string): void {
  const kept = readKept(file);
  const stock = orderByVariety([...new Map(kept.map((k) => [k.seed, k])).values()].map(({ seed, handicap }) => generateChallenge(seed, { handicap })));
  // The screens name a challenge by its day: the seed has no place in what players receive.
  writeFileSync(out, JSON.stringify(stock.map(({ map }) => ({ ...map, name: 'Daily challenge' }))));
  const count = (of: (c: (typeof stock)[number]) => string) => stock.reduce<Record<string, number>>((n, c) => ({ ...n, [of(c)]: (n[of(c)] ?? 0) + 1 }), {});
  console.log(`${stock.length} challenges`, count((c) => c.family), count((c) => c.features.base), count((c) => c.features.size), count((c) => (c.features.fog ? 'fog' : 'no fog')));
}

const [file, flag, value] = process.argv.slice(2).filter((a) => a !== '--');
if (file && flag === '--order' && value) order(file, value);
else if (file && flag === '--retry' && value) retry(file, value);
else if (file && flag === '--minutes' && Number(value) > 0) gather(file, Number(value));
else {
  console.log('usage: npm run -s daily:gather -- <seeds.jsonl> --minutes <n> | --retry <still-good.jsonl> | --order <challenges.json>');
  process.exit(1);
}
