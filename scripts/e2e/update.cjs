// A new version of the game: a build pretending to be 0.3.7 (same code, `__APP_VERSION__` overridden) is served
// with its service worker, then the current build takes its place. The main menu says so, "See the changes"
// lists what came since (keyboard, Escape, the browser's Back, touch scrolling sizes), Reload brings the new
// version; the Credits' What's new tab is shown too.
// Usage: node scripts/e2e/update.cjs /tmp/update   (builds and screenshots go there, never in the repo)
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const WEB = path.resolve(__dirname, '..', '..', 'apps', 'web');
const OLD = '0.3.7';
const NEW = require(path.join(WEB, 'package.json')).version;
const SIZES = { phone: { width: 360, height: 640 }, sideways: { width: 640, height: 360 }, desk: { width: 1280, height: 800 } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function buildInto(outDir, define) {
  const { build } = await import('vite');
  await build({ root: WEB, configFile: path.join(WEB, 'vite.config.ts'), logLevel: 'error', define, build: { outDir, emptyOutDir: true } });
}

(async () => {
  const out = path.resolve(process.argv[2]);
  fs.mkdirSync(out, { recursive: true });
  const oldDir = path.join(out, 'build-old');
  const newDir = path.join(out, 'build-new');
  await buildInto(oldDir, { __APP_VERSION__: JSON.stringify(OLD) });
  await buildInto(newDir, {});

  let root = oldDir;
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, name.endsWith('/') ? `${name}index.html` : name);
    if (!file.startsWith(root) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}/?dev=norom`;

  const errors = [];
  const fail = (text) => errors.push(`[e2e] ${text}`);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: SIZES.desk, deviceScaleFactor: 1, locale: 'en-GB' });
  const page = await context.newPage();
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    for (const [size, viewport] of Object.entries(SIZES)) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(out, `${name}-${size}.png`) });
    }
  };
  const version = () => page.$eval('.ew-menufoot span', (el) => el.textContent);
  const windowText = () => page.$eval('.ew-choice', (el) => el.innerText);
  const scrolled = () => page.$eval('.ew-cbody', (el) => el.scrollTop);
  const openChanges = async () => {
    await page.click('.ew-banner [data-cmd="changes"]');
    await page.waitForSelector('.ew-cbody', { timeout: 10000 });
  };
  const closed = async (how) => {
    await page.waitForSelector('.ew-choice', { state: 'detached', timeout: 5000 }).catch(() => fail(`${how} does not close the window`));
    await page.waitForSelector('.ew-banner [data-cmd="changes"]', { timeout: 5000 }).catch(() => fail(`no banner after ${how}`));
  };

  await page.goto(url);
  await page.waitForSelector('[data-entry="credits"]', { timeout: 30000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  if ((await version()) !== `v${OLD}`) fail(`the old build says ${await version()}`);
  if (await page.$('.ew-banner')) fail('a banner on the first visit');

  root = newDir;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await page.waitForSelector('.ew-banner [data-cmd="reload"]', { timeout: 30000 });
  // The banner's scale is that of the screen it was made on: it is made again (title and back) at each size,
  // which also gives the menu a history entry of its own for the browser's Back.
  const again = async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ew-banner [data-cmd="changes"]', { timeout: 10000 });
    await page.waitForTimeout(500);
  };
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport);
    await again();
    // It never covers an entry of the menu.
    const covered = await page.evaluate(() => {
      const b = document.querySelector('.ew-banner').getBoundingClientRect();
      return [...document.querySelectorAll('.ew-menuwin .ew-item')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
      }).length;
    });
    if (covered) fail(`${size}: the banner covers ${covered} entries`);
    await page.screenshot({ path: path.join(out, `1-banner-${size}.png`) });
  }

  await openChanges();
  const text = await windowText();
  const notes = JSON.parse(fs.readFileSync(path.join(newDir, 'changelog.json'), 'utf8')).releases[0].notes.en;
  for (const line of notes) if (!text.includes(line)) fail(`missing line: ${line}`);
  if (!text.includes(NEW) || text.includes(`${OLD} ·`)) fail('the window does not list the versions after the running one only');
  await shot('2-changes');
  await page.setViewportSize(SIZES.sideways);
  await page.waitForTimeout(500);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('PageDown');
  if (!((await scrolled()) > 0)) fail('the keys do not scroll the changes');
  await page.keyboard.press('Escape');
  await closed('Escape');
  await openChanges();
  await page.goBack();
  await closed('the browser’s Back');
  await openChanges();
  await page.click('.ew-choice [data-choice="0"]');
  await closed('Close');

  await page.setViewportSize(SIZES.desk);
  await openChanges();
  // Reload has the cursor: Enter alone brings the new version.
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await page.waitForSelector('[data-entry="credits"]', { timeout: 30000 });
  if ((await version()) !== `v${NEW}`) fail(`after Reload the menu says ${await version()}`);

  await page.click('[data-entry="credits"]');
  await page.waitForSelector('.ew-credits .ew-tab', { timeout: 20000 });
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.ew-changes', { timeout: 10000 });
  await shot('3-credits');
  await page.keyboard.press('ArrowLeft');
  await shot('4-credits-about');

  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
  server.close();
  process.exit(errors.length ? 1 : 0);
})();
