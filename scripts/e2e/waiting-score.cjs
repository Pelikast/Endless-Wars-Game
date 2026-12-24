// A score won signed out waits on the device: on the built client (LocalService, no ROM) a community map is
// published, played for its leaderboard by nobody signed in, the page reloaded, then signing in sends the game.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/waiting-score.cjs http://127.0.0.1:8765 /tmp/waiting   (screenshots go there, never in the repo)
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const SIZES = { phone: { width: 390, height: 844 }, desk: { width: 1280, height: 800 } };
const tiles = Array.from({ length: 25 }, (_, i) => (i === 0 ? { terrain: 'hq', owner: 0 } : i === 24 ? { terrain: 'hq', owner: 1 } : { terrain: 'plain' }));
// Two tanks next door to an infantry: won on the first day.
const MAP = {
  formatVersion: 1,
  name: 'Two tanks',
  width: 5,
  height: 5,
  tiles,
  units: [{ type: 'tank', owner: 0, x: 0, y: 1 }, { type: 'tank', owner: 0, x: 1, y: 0 }, { type: 'infantry', owner: 1, x: 4, y: 3 }],
  players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
  rules: { base: 'aw2' },
};

(async () => {
  const [base, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const errors = [];
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: SIZES.desk })).newPage();
  // The driver's own note about reading the canvas back for a screenshot is not the game's.
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    for (const [size, viewport] of Object.entries(SIZES)) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(out, `${name}-${size}.png`) });
    }
  };
  const waiting = () => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('awm-runs', 1);
    open.onsuccess = () => {
      const all = open.result.transaction('waiting').objectStore('waiting').getAll();
      all.onsuccess = () => { open.result.close(); resolve(all.result.map((r) => ({ kind: r.kind, user: r.user, runId: r.runId, rules: r.rules }))); };
    };
  }));
  const openOnline = async () => {
    await page.goto(`${base}/awm.html?dev=norom`);
    await page.waitForSelector('[data-entry="online"]', { timeout: 30000 });
    await page.click('[data-entry="online"]');
    await page.waitForFunction(() => !!window.awmOnline, null, { timeout: 30000 });
  };
  const openMap = async () => {
    await page.waitForSelector('.mapcard', { timeout: 20000 });
    await page.click('.mapcard');
    await page.waitForSelector('[data-cmd="ranked"]', { timeout: 20000 });
  };

  await openOnline();
  await page.evaluate(async (map) => {
    const s = window.awmOnline.service;
    await s.verifyCode('maker@example.com', '1');
    await s.publish(map, { description: 'A short one.', tags: [] });
    await s.signOut();
    await window.awmOnline.browse();
  }, MAP);
  await openMap();
  await shot('1-map-signed-out');
  await page.click('[data-cmd="ranked"]');
  await page.waitForFunction(() => !!window.awm, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const ticket = await page.evaluate(() => JSON.parse(localStorage.getItem('awm.save')).ranked);
  if (!ticket.device || ticket.ticket.runId !== '') errors.push('[e2e] the signed-out ticket is not the device’s own');
  // Each tank drives next to the infantry and fires (an attack is aimed, then confirmed).
  await page.evaluate(() => {
    const c = window.awm.ctrl;
    for (const [from, to] of [[[0, 1], [3, 3]], [[1, 0], [4, 2]]]) {
      if (c.mode.kind === 'turnStart') c.tap(0, 0);
      c.tap(...from);
      c.tap(...to);
      c.choose('attack');
      c.tap(4, 3);
      c.tap(4, 3);
    }
  });
  const kept = 'Score kept on this device: it will be sent when you sign in.';
  await page.waitForFunction((line) => document.body.innerText.includes(line), kept, { timeout: 60000 }).catch(() => errors.push('[e2e] the end window does not say the score is kept'));
  await shot('2-won-kept');
  const before = await waiting();
  if (before.length !== 1 || before[0].user !== null || before[0].runId !== null) errors.push(`[e2e] waiting after the win: ${JSON.stringify(before)}`);

  // The page is closed and opened again: the game still waits.
  await openOnline();
  if ((await waiting()).length !== 1) errors.push('[e2e] the game did not survive a reload');
  await openMap();
  await page.click('[data-cmd="signIn"]');
  await page.waitForSelector('input[name="email"]', { timeout: 20000 });
  await page.fill('input[name="email"]', 'player@example.com');
  await page.click('[data-cmd="sendCode"]');
  await page.waitForSelector('input[name="code"]', { timeout: 20000 });
  await page.fill('input[name="code"]', '12345678');
  await page.click('[data-cmd="verify"]');
  await page.waitForFunction(() => new Promise((resolve) => {
    const open = indexedDB.open('awm-runs', 1);
    open.onsuccess = () => {
      const count = open.result.transaction('waiting').objectStore('waiting').count();
      count.onsuccess = () => { open.result.close(); resolve(count.result === 0); };
    };
  }), null, { timeout: 30000, polling: 500 }).catch(() => errors.push('[e2e] the game was not sent at sign-in'));
  await openOnline();
  await openMap();
  await page.keyboard.press('PageDown');
  await page.waitForSelector('.ew-board li', { timeout: 20000 }).catch(() => errors.push('[e2e] the leaderboard is empty'));
  const lines = await page.$$eval('.ew-board li', (all) => all.map((li) => li.textContent));
  console.log('leaderboard: ' + JSON.stringify(lines));
  if (lines.length !== 1 || !lines[0].includes('player') || lines[0].includes('not verified')) errors.push('[e2e] the score is not on the leaderboard, verified');
  await shot('3-leaderboard');

  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})();
