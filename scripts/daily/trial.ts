/**
 * Tries generated challenges computer against computer (packages/mapgen/src/trial.ts) and reports
 * each map, the acceptance rate, the causes of refusal and what each level costs per decision.
 *
 *   npm run -s daily:trial -- --seed 1 --count 20 [--jobs 2] [--quiet]
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { balancedTrial, type Costs, type TrialReport } from '../../packages/mapgen/src/index.js';

interface Row {
  seed: number;
  label: string;
  area: number;
  seconds: number;
  report: TrialReport;
  costs: Costs;
}

function option(name: string, fallback: number): number {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : Number(process.argv[at + 1]);
}

function tryMap(seed: number): Row {
  const costs: Costs = {};
  const start = performance.now();
  const { challenge, report } = balancedTrial(seed, undefined, costs, () => performance.now());
  const { map, family, features, handicap } = challenge;
  const label = `${handicap ? `h${handicap > 0 ? '+' : ''}${handicap} ` : ''}${family} ${features.base} ${map.width}x${map.height} ${features.cos.join(' v ')}${features.fog ? ' fog' : ''}${features.weather === 'clear' ? '' : ` ${features.weather}`}`;
  return { seed, label, area: map.width * map.height, seconds: (performance.now() - start) / 1000, report, costs };
}

function line({ seed, label, seconds, report }: Row): string {
  const normal = report.normal.map((g) => `${g.result[0]!.toUpperCase()}${g.day}`).join(' ');
  const beaten = Object.entries(report.beaten).map(([level, win]) => `${level}:${win ? `${win.by} d${win.day}` : 'NO'}`);
  return `${String(seed).padStart(4)} ${(report.accepted ? 'ok' : report.rejection ?? '').padEnd(20)} ${seconds.toFixed(0).padStart(4)}s  ${label} | ${normal} | ${beaten.join(' ')}`;
}

function summary(rows: Row[]): void {
  const causes: Record<string, number> = {};
  for (const r of rows) causes[r.report.rejection ?? 'accepted'] = (causes[r.report.rejection ?? 'accepted'] ?? 0) + 1;
  console.log(`\n${rows.filter((r) => r.report.accepted).length}/${rows.length} accepted`, causes);
  const mean = (list: Row[]) => (list.reduce((n, r) => n + r.seconds, 0) / Math.max(1, list.length)).toFixed(1);
  console.log(`seconds per map: mean ${mean(rows)}, accepted ${mean(rows.filter((r) => r.report.accepted))}, max ${Math.max(...rows.map((r) => r.seconds)).toFixed(0)}`);
  console.log('level: actions, mean ms, max ms (all maps), then on maps of 220 tiles or more');
  for (const level of ['easy', 'normal', 'hard', 'extreme', 'impossible'] as const) {
    const of = (list: Row[]) => {
      const costs = list.flatMap((r) => r.costs[level] ?? []);
      const actions = costs.reduce((n, c) => n + c.actions, 0);
      return `${actions}, ${(costs.reduce((n, c) => n + c.ms, 0) / Math.max(1, actions)).toFixed(1)}, ${Math.max(0, ...costs.map((c) => c.maxMs)).toFixed(0)}`;
    };
    console.log(`  ${level.padEnd(10)} ${of(rows)} | ${of(rows.filter((r) => r.area >= 220))}`);
  }
}

/** Runs this script again on every `jobs`-th seed, gathering the rows each child prints as JSON. */
function shard(first: number, count: number, jobs: number): Promise<Row[]> {
  const rows: Row[] = [];
  const self = fileURLToPath(import.meta.url);
  const runner = fileURLToPath(new URL('../../node_modules/.bin/vite-node', import.meta.url));
  const children = Array.from({ length: jobs }, (_, job) => {
    const child = spawn(runner, [self, '--', '--seed', String(first + job), '--count', String(Math.ceil((count - job) / jobs)), '--step', String(jobs), '--json'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let pending = '';
    child.stdout.on('data', (data: Buffer) => {
      const lines = (pending + data.toString()).split('\n');
      pending = lines.pop() ?? '';
      for (const text of lines.filter((l) => l.startsWith('{'))) {
        const row = JSON.parse(text) as Row;
        rows.push(row);
        console.log(line(row));
      }
    });
    return new Promise<void>((done, failed) => child.on('close', (code) => (code ? failed(new Error(`job ${job} exited with ${code}`)) : done())));
  });
  return Promise.all(children).then(() => rows.sort((a, b) => a.seed - b.seed));
}

const first = option('seed', 1);
const count = option('count', 10);
const step = option('step', 1);
const jobs = Math.min(option('jobs', 1), count);
if (process.argv.includes('--json')) {
  for (let i = 0; i < count; i++) process.stdout.write(`${JSON.stringify(tryMap(first + i * step))}\n`);
} else if (jobs > 1) {
  summary(await shard(first, count, jobs));
} else {
  const rows = Array.from({ length: count }, (_, i) => tryMap(first + i * step));
  for (const row of rows) console.log(line(row));
  summary(rows);
}
