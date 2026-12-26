/**
 * Draws generated challenges to one PNG with the ROMs' own graphics (from roms/), through a Vite
 * server and a headless Chromium. The picture shows ROM art: keep it out of the repository.
 *
 *   npm run -s daily:sheet -- --out /tmp/sheet.png [--seed 1] [--count 24] [--columns 4] [--family river] [--scale 1]
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import type { Family, GenerateOptions } from '../../packages/mapgen/src/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'];

/** What this script asks of Playwright, which is installed beside the repository, not in it. */
interface Page {
  goto(url: string): Promise<unknown>;
  on(event: 'pageerror', listener: (error: Error) => void): void;
  waitForFunction(expression: string): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
}
interface Playwright {
  chromium: { launch(): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }> };
}

function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
}

const out = option('out', '');
if (!out) throw new Error('--out <file.png> is required');
const first = Number(option('seed', '1'));
const seeds = Array.from({ length: Number(option('count', '24')) }, (_, i) => first + i);
const family = option('family', '');
const options: GenerateOptions = family ? { family: family as Family } : {};
const roms = ROMS.map((name) => `/@fs${root}/roms/${name}`);

const server = await createServer({ configFile: false, root, logLevel: 'error', server: { port: 0, fs: { allow: [root] } } });
await server.listen();
const { chromium } = createRequire(import.meta.url)('playwright') as Playwright;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`${server.resolvedUrls!.local[0]}scripts/daily/sheet.html`);
  await page.waitForFunction('!!window.challengeSheet');
  const args = [seeds, Number(option('columns', '4')), roms, options, Number(option('scale', '1'))].map((a) => JSON.stringify(a)).join(',');
  const url = await page.evaluate<string>(`window.challengeSheet(${args})`);
  writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  console.log(`${seeds.length} maps drawn to ${out}`);
} finally {
  await browser.close();
  await server.close();
}
