/**
 * Gathers maps for the challenges to come: seeds drawn at random (the code is public, so a seed one could
 * guess would give the maps away), each tried by the computer; those accepted are added to a file, one
 * line each, that must stay out of the repository. Several processes can add to the same file.
 *
 *   npm run -s daily:gather -- <seeds.jsonl> --minutes 60
 *   npm run -s daily:gather -- <seeds.jsonl> --order <challenges.json>
 *
 * `--order` puts the maps gathered in the order they will be played, for `npm run -s daily:stock`.
 */
import { randomInt } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { balancedTrial, generateChallenge, orderByVariety } from '../../packages/mapgen/src/index.js';

/** What a challenge is drawn again from. */
interface Kept {
  seed: number;
  handicap: number;
}

function gather(file: string, minutes: number): void {
  const end = Date.now() + minutes * 60_000;
  let tried = 0;
  let kept = 0;
  while (Date.now() < end) {
    const { challenge, report } = balancedTrial(randomInt(2 ** 32));
    tried++;
    if (!report.accepted) continue;
    kept++;
    const line: Kept = { seed: challenge.seed, handicap: challenge.handicap };
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  }
  console.log(`${kept} of ${tried} maps kept`);
}

function order(file: string, out: string): void {
  const kept = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Kept);
  const stock = orderByVariety([...new Map(kept.map((k) => [k.seed, k])).values()].map(({ seed, handicap }) => generateChallenge(seed, { handicap })));
  // The screens name a challenge by its day: the seed has no place in what players receive.
  writeFileSync(out, JSON.stringify(stock.map(({ map }) => ({ ...map, name: 'Daily challenge' }))));
  const count = (of: (c: (typeof stock)[number]) => string) => stock.reduce<Record<string, number>>((n, c) => ({ ...n, [of(c)]: (n[of(c)] ?? 0) + 1 }), {});
  console.log(`${stock.length} challenges`, count((c) => c.family), count((c) => c.features.base), count((c) => c.features.size), count((c) => (c.features.fog ? 'fog' : 'no fog')));
}

const [file, flag, value] = process.argv.slice(2).filter((a) => a !== '--');
if (file && flag === '--order' && value) order(file, value);
else if (file && flag === '--minutes' && Number(value) > 0) gather(file, Number(value));
else {
  console.log('usage: npm run -s daily:gather -- <seeds.jsonl> --minutes <n> | --order <challenges.json>');
  process.exit(1);
}
