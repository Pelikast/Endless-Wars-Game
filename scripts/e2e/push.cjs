// Battle notices through the service worker of the regular build (docs/MATCHES.md, lot 4): a fake push,
// delivered to the worker by the DevTools protocol as a push service would, becomes a notification in the
// notice's language, and the open page is told (its battle would be read again at once). A real push
// subscription is not tried: Chromium registers with Google's push service (android.clients.google.com),
// which the cloud container cannot reach. Fails on any console error.
// Usage: npm run build -w apps/web; (cd apps/web/dist && python3 -m http.server 8766 &)
//        node scripts/e2e/push.cjs http://127.0.0.1:8766
const { chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const [base] = process.argv.slice(2);
  const errors = [];
  // The full Chromium in its new headless mode (the headless shell refuses every notification
  // permission), with a profile on disk (Chrome refuses the Push API in a profile that is not kept).
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'awm-push-'));
  const ctx = await chromium.launchPersistentContext(profile, { channel: 'chromium', viewport: { width: 1280, height: 800 } });
  await ctx.grantPermissions(['notifications'], { origin: base });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const t0 = Date.now();
  const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);

  const cdp = await ctx.newCDPSession(page);
  const registrations = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => registrations.push(...e.registrations));
  await cdp.send('ServiceWorker.enable');

  await page.goto(`${base}/?dev=norom&dev=matches`);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // The page records what the worker tells it (app/notifications.ts listens the same way).
  await page.evaluate(() => {
    window.workerMessages = [];
    navigator.serviceWorker.addEventListener('message', (e) => window.workerMessages.push(e.data));
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  const reg = registrations.find((r) => !r.isDeleted && r.scopeURL.startsWith(base));
  if (!reg) throw new Error('no service worker registration');
  log(`worker ready (${reg.scopeURL})`);

  const match = '00000000-0000-4000-8000-0000000000aa';
  const push = (notice) => cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(base).origin, registrationId: reg.registrationId, data: JSON.stringify(notice) });
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data })));

  await push({ k: 'turn', m: match, map: 'River', by: 'Ann', lang: 'fr' });
  await page.waitForFunction(() => window.workerMessages.length > 0, null, { timeout: 10000 });
  const first = await shown();
  const want = { title: 'À toi de jouer', body: 'Ann a joué sur River : à toi.', tag: match, data: { match } };
  if (JSON.stringify(first) !== JSON.stringify([want])) errors.push(`[e2e] notification: ${JSON.stringify(first)}`);
  const told = await page.evaluate(() => window.workerMessages);
  if (JSON.stringify(told) !== JSON.stringify([{ type: 'awm-push', match }])) errors.push(`[e2e] page told: ${JSON.stringify(told)}`);
  log(`turn notice shown: ${first[0]?.title} / ${first[0]?.body}`);

  // A newer notice of the same battle replaces it; a test notice stands on its own; junk shows nothing.
  await push({ k: 'ended', m: match, map: 'River', by: null, lang: 'de' });
  await push({ k: 'test', m: '', map: '', by: null, lang: 'en' });
  await push({ k: 'spam', m: 'x' });
  await page.waitForTimeout(1500);
  const all = (await shown()).map((n) => `${n.tag}: ${n.title}`).sort();
  const wantAll = [`${match}: Schlacht beendet`, 'test: Notifications work'];
  if (JSON.stringify(all) !== JSON.stringify(wantAll)) errors.push(`[e2e] notifications: ${JSON.stringify(all)}`);
  log(`after the end and a test: ${all.join(' | ')}`);

  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
  if (errors.length) {
    console.log('ERRORS:\n' + errors.join('\n'));
    process.exit(1);
  }
  log('push: no console error');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
