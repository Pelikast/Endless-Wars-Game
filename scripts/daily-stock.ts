/**
 * Stocks the challenges of the day ahead of time, one map a day in the order of the file, and says how
 * many are left (supabase/README.md, "Challenge of the day"). Without `--send` it only checks the file and
 * prints what it would add: nothing is sent nor read.
 *   npm run -s daily:stock -- <challenges.json> <first day YYYY-MM-DD> [--send]
 *   npm run -s daily:stock -- --status
 * The server is the one the client is built for, with SUPABASE_SERVICE_ROLE_KEY in the environment.
 */
import { readFileSync } from 'node:fs';
import { challengeDay, challengeOpening, cleanMeta, isDay, mapColumns, planStock, stockStatus, type StockEntry, type StockPlan } from '@awm/online';
import { liveProject } from './live-project.js';

/** Rows sent in one request (a map is a few kilobytes), and days read back (PostgREST answers 1000 rows at most). */
const BATCH = 50;
const MAX_DAYS_READ = 1000;

const USAGE = 'usage: npm run -s daily:stock -- <challenges.json> <YYYY-MM-DD> [--send] | --status';

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

/** The days from `from` on that already have a challenge. */
async function stockedDays(project: ReturnType<typeof liveProject>, from: string): Promise<string[]> {
  const path = `/rest/v1/maps?select=daily_on&daily_on=gte.${encodeURIComponent(from)}&order=daily_on&limit=${MAX_DAYS_READ}`;
  return ((await project.asAdmin('GET', path)) as { daily_on: string }[]).map((r) => r.daily_on);
}

async function status(): Promise<void> {
  const today = challengeDay(new Date());
  const { left, last, missing } = stockStatus(await stockedDays(liveProject(), today), today);
  console.log(`Challenge of ${today}: ${missing === today ? 'MISSING' : 'stocked'}.`);
  console.log(`${left} day(s) left after it${last ? `, the last one ${last}` : ''}; first day without a challenge: ${missing}.`);
}

function printPlan(plan: StockPlan): void {
  for (const { day, map } of plan.add) {
    const cos = map.players.map((p) => p.co).join(' against ');
    console.log(`${day} (opens ${challengeOpening(day).toISOString()}) ${map.name}, ${map.width}x${map.height} ${map.rules.base}, ${cos}`);
  }
  for (const day of plan.kept) console.log(`${day} already stocked: left as it is`);
}

async function send(project: ReturnType<typeof liveProject>, add: readonly StockEntry[]): Promise<void> {
  for (let i = 0; i < add.length; i += BATCH) {
    // A plain insert: a day filled meanwhile refuses the whole batch, and none is ever replaced.
    const rows = add.slice(i, i + BATCH).map(({ day, map }) => ({ ...mapColumns(map, cleanMeta(undefined)), daily_on: day }));
    await project.asAdmin('POST', '/rest/v1/maps', rows);
    console.log(`sent ${Math.min(i + BATCH, add.length)} of ${add.length}`);
  }
}

async function stock(file: string, first: string, really: boolean): Promise<void> {
  const maps: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(maps)) stop('The file must hold a JSON array of maps, in play order.');
  const project = really ? liveProject() : null;
  const plan = planStock(maps, first, new Set(project ? await stockedDays(project, first) : []));
  if (plan.refused.length) stop(plan.refused.map((r) => `map ${r.index + 1}: ${r.reason}`).join('\n'));
  printPlan(plan);
  if (!project) {
    console.log(`Dry run: ${plan.add.length} challenge(s) checked, nothing sent nor read from the server (--send to add them).`);
    return;
  }
  await send(project, plan.add);
  console.log(`${plan.add.length} challenge(s) added, ${plan.kept.length} day(s) kept as they were.`);
}

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const [file, first] = args.filter((a) => !a.startsWith('--'));
if (flags.some((f) => f !== '--send' && f !== '--status')) stop(USAGE);
if (flags.includes('--status')) await status();
else if (file && isDay(first)) await stock(file, first, flags.includes('--send'));
else stop(USAGE);
