// The challenge of the day on the single-file build (the device's own service, no server set up): a few days
// stocked by hand, then the screen's two tabs, a page, its level, a won game, the leaderboard, the marks, a
// previous challenge and the question asked over a game in progress. Fails on any console error.
// Usage: as run.cjs: node scripts/e2e/daily.cjs http://127.0.0.1:8765 /tmp/e2e-daily [classic]
// With the three ROMs in roms/ it imports them (ROM graphics and portraits); without, `?dev=norom`.
const path = require('node:path');
const fs = require('node:fs');
const { startScenario, SHEET } = require('./match-helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'].map((f) => path.join(ROOT, 'roms', f));

/** The demo island with both COs, one person against one computer: a tank beside a nearly beaten soldier wins at once. */
function challengeMap() {
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/web/src/maps/island.json'), 'utf8'));
  const plain = (x, y) => map.tiles[y * map.width + x]?.terrain === 'plain';
  let spot = null;
  for (let y = 0; y < map.height && !spot; y++) for (let x = 0; x + 1 < map.width && !spot; x++) if (plain(x, y) && plain(x + 1, y)) spot = [x, y];
  map.players = map.players.slice(0, 2).map((p, i) => ({ ...p, co: i ? 'aw2:max' : 'aw2:andy', ai: i === 1 }));
  map.units = [{ type: 'tank', owner: 0, x: spot[0], y: spot[1] }, { type: 'infantry', owner: 1, x: spot[0] + 1, y: spot[1], hp: 1 }];
  return { map, spot };
}

/** The day of the challenge `back` days ago (4:00 in Paris opens a day). */
function day(back) {
  const paris = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
  return paris.format(new Date(Date.now() - (4 + 24 * back) * 3600_000));
}

(async () => {
  const roms = ROMS.every((f) => fs.existsSync(f));
  const ctx = await startScenario(process.argv.slice(2), { roms });
  const { page, base, dev, shot, log, fail } = ctx;
  await page.goto(`${base}/awm.html${dev ? `?${dev}` : ''}`);
  if (roms) {
    await page.waitForSelector('.romfile', { state: 'attached', timeout: 30000 });
    await page.setInputFiles('.romfile', ROMS);
    await page.waitForSelector('.ew-progress.busy', { state: 'attached', timeout: 30000 }).catch(() => {});
    await page.waitForSelector('.ew-progress:not(.busy)', { state: 'attached', timeout: 600000 });
    await page.click('[data-cmd="continue"]:not([disabled])');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector('[data-entry="daily"]', { timeout: 30000 });
  await page.waitForTimeout(800);
  log('menu'); await shot('01-menu');
  await page.click('[data-entry="daily"]');
  await page.waitForSelector('[data-cmd="retry"]', { timeout: 20000 });
  await page.waitForTimeout(500);
  log('nothing stocked'); await shot('02-nothing');

  const { map, spot } = challengeMap();
  await page.evaluate(({ days, map }) => { for (const d of days) window.awmDaily.service.putChallenge(d, map); }, { days: [day(2), day(1), day(0)], map });
  await page.click('[data-cmd="retry"]');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`, { timeout: 20000 });
  await page.waitForTimeout(800);
  log('today'); await shot('03-today');
  if (await page.$(`${SHEET} [data-row="co"]`)) fail('a challenge offers a CO choice');
  const level = () => page.textContent(`${SHEET} .ew-pick output`);
  const before = await level();
  await page.click(`${SHEET} .ew-pick [data-step="-1"]`);
  await page.waitForFunction(({ sheet, before }) => document.querySelector(`${sheet} .ew-pick output`)?.textContent !== before, { sheet: SHEET, before });
  log(`level ${before} -> ${await level()}`);

  // Sign in from the page, which leads back to it.
  await page.click(`${SHEET} [data-cmd="signIn"]`);
  await ctx.signInWindow('ann@example.test');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('.ew-setup [data-cmd="signIn"]'), null, { timeout: 20000 });
  log('signed in, back on the page');

  const win = async () => {
    await page.waitForFunction(() => !!window.awm, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 4 && (await page.$('.dialogue')); i++) await page.keyboard.press('Enter');
    await page.evaluate(async ([x, y]) => {
      const c = window.awm.ctrl;
      c.tap(x, y); c.tap(x, y); c.choose('attack'); c.tap(x + 1, y); c.tap(x + 1, y);
      await c.settled();
    }, spot);
    await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 30000 });
    await page.waitForTimeout(1200);
  };
  await page.click(`${SHEET} [data-cmd="ranked"]`);
  await win();
  log('won'); await shot('04-won');
  const end = await page.textContent('.ew-endwin');
  if (!/\d\d\W\d\d\W\d\d/.test(end)) fail('the end window does not name the challenge by its date');
  await page.click('.ew-endbtns [data-cmd="quit"]');
  await page.waitForSelector(`${SHEET} .ew-board li.ew-me`, { timeout: 30000 });
  await page.waitForTimeout(800);
  log('leaderboard'); await shot('05-board');
  if ((await page.textContent('.ew-top .ew-tab.on')) !== (await page.textContent('.ew-top .ew-tab[data-id="today"]'))) fail('the page of today is not over its tab');

  await page.click(`${SHEET} .ew-tab[data-id="rate"]`);
  await page.click(`${SHEET} .ew-pick [data-step="1"]`);
  await page.click(`${SHEET} [data-cmd="sendRating"]`);
  await page.waitForSelector(`${SHEET} .ew-status`);
  await page.waitForTimeout(500);
  log('rated'); await shot('06-rated');

  await page.click(`${SHEET} .ew-tab[data-id="map"]`);
  if (!(await page.$(`${SHEET} .ew-form .ew-mark`))) fail('the won challenge carries no mark');

  // Back from today's page leaves for the menu, by Escape as by the browser's button.
  const inMenu = async () => {
    await page.waitForSelector('[data-entry="daily"]', { timeout: 20000 });
    if (await page.$('.ew-daily')) fail('Back from the page of today did not leave the screen');
  };
  const openDaily = async () => {
    await page.click('[data-entry="daily"]');
    await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`, { timeout: 20000 });
    await page.waitForTimeout(600);
  };
  await page.keyboard.press('Escape');
  await inMenu();
  await openDaily();
  await page.goBack();
  await inMenu();
  await openDaily();
  log('back from today');

  await page.click('.ew-top .ew-tab[data-id="previous"]');
  await page.waitForSelector(SHEET, { state: 'detached', timeout: 5000 }).catch(() => {});
  if ((await page.$$('.mapcard')).length !== 2) fail('the previous challenges are not the two older days');
  const box = () => page.$eval('.ew-preview', (el) => `${el.offsetWidth}x${el.offsetHeight}`);
  const size = await box();
  await page.waitForSelector('.ew-preview .ew-matchup .ew-mini', { timeout: 10000 });
  await page.waitForSelector('.ew-preview .ew-podium');
  if (roms && !(await page.$('.ew-preview .ew-face img'))) fail('the preview has no portrait');
  if ((await box()) !== size) fail('the preview box changed size');
  await page.waitForTimeout(400);
  log('previous'); await shot('08-previous');
  // The tab of today is today's page: over it again, without a row to pick.
  await page.click('.ew-top .ew-tab[data-id="today"]');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`, { timeout: 10000 });
  await page.click('.ew-top .ew-tab[data-id="previous"]');
  await page.click('.mapcard.on');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`);
  await page.waitForTimeout(600);
  log('a previous page'); await shot('09-previous-page');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.mapcard', { timeout: 10000 });
  await page.click('.mapcard.on');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`);

  // A game in progress: left, Continue names it by its date, another Play asks first.
  await page.click(`${SHEET} [data-cmd="ranked"]`);
  await page.waitForFunction(() => !!window.awm && window.awm.ctrl.session.log.length === 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.goBack();
  await page.waitForSelector('[data-entry="continue"]', { timeout: 20000 });
  await page.hover('[data-entry="continue"]');
  await page.waitForTimeout(500);
  log('continue'); await shot('10-continue');
  if (!/\d\d\W\d\d\W\d\d/.test(await page.textContent('.ew-about'))) fail('Continue does not name the challenge');
  await page.click('[data-entry="daily"]');
  await page.waitForSelector(`${SHEET} [data-cmd="ranked"]`, { timeout: 20000 });
  await page.click(`${SHEET} [data-cmd="ranked"]`);
  await page.waitForSelector('.ew-choice');
  log('replace asked'); await shot('11-replace');
  await ctx.answer(false);
  await page.waitForSelector('.ew-choice', { state: 'detached' });
  await page.goBack(); await page.waitForSelector('[data-entry="daily"]', { timeout: 20000 });
  log('back in the menu');
  await ctx.finish();
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(2); });
