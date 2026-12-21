// Real play-through of the single-file build: import the three ROMs, title, menu, campaign, play a few
// moves, open the editor. Captures screenshots and fails on any console error.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/run.cjs http://127.0.0.1:8765 /tmp/e2e [classic]   (screenshots go there, never in the repo;
//        the board is HD-2D, the default; `classic`: the same play-through on the classic board, `?dev=classic`)
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..', '..');
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'].map((f) => path.join(ROOT, 'roms', f));
(async () => {
  const [base, out, mode] = process.argv.slice(2);
  const classic = mode === 'classic';
  const query = classic ? '?dev=classic' : '';
  fs.mkdirSync(out, { recursive: true });
  const errors = [];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const shot = (n) => page.screenshot({ path: path.join(out, n + '.png') });
  const t0 = Date.now();
  const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
  await page.goto(`${base}/awm.html${query}`);
  await page.waitForSelector('.romfile', { state: 'attached', timeout: 30000 });
  log('import screen'); await shot('01-import');
  await page.setInputFiles('.romfile', ROMS);
  await page.waitForSelector('.ew-progress.busy', { state: 'attached', timeout: 30000 }).catch(() => {});
  await page.waitForSelector('.ew-progress:not(.busy)', { state: 'attached', timeout: 600000 });
  log('import done'); await shot('02-imported');
  await page.click('[data-cmd="continue"]:not([disabled])');
  await page.waitForTimeout(1500);
  log('title'); await shot('03-title');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-entry="campaign"]', { timeout: 20000 });
  await page.waitForTimeout(800);
  log('menu'); await shot('04-menu');
  await page.click('[data-entry="campaign"]');
  // Campaign: it opens on the series list, the cursor on the first series; A shows its missions (.mapcard rows), the cursor on the next one to win; A opens its setup window.
  await page.waitForSelector('.ew-item.on', { timeout: 20000 });
  await page.waitForTimeout(400);
  await page.click('.ew-item.on');
  await page.waitForSelector('.mapcard.on', { timeout: 20000 });
  await page.waitForTimeout(800);
  log('campaign'); await shot('05-campaign');
  await page.click('.mapcard.on');
  await page.waitForTimeout(400);
  await shot('05b-mission');
  await page.click('[data-cmd="play"]:not([disabled])');
  await page.waitForFunction(() => !!window.awm, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  log('game'); await shot('06-game');
  const hd2d = await page.evaluate(() => !!(window.awm.display && window.awm.display.diorama));
  if (hd2d === classic) errors.push(`[e2e] the ${classic ? 'classic' : 'HD-2D'} board is not on screen`);
  // Skip the briefing dialogue, then poke the board with the keyboard.
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(250); }
  await shot('07-after-dialogue');
  for (const k of ['ArrowRight', 'ArrowDown', 'Enter', 'ArrowRight', 'Enter', 'Enter', 'Escape', 'Escape']) { await page.keyboard.press(k); await page.waitForTimeout(350); }
  await shot('08-moves');
  const state = await page.evaluate(() => { const g = window.awm; const s = g && g.ctrl && g.ctrl.session && g.ctrl.session.state; return s ? { day: s.day, current: s.current, units: s.units.length } : null; });
  log('state ' + JSON.stringify(state));
  // Game menu, then back to the main menu and the editor.
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  const menuBtn = await page.$('[data-cmd="menu"]'); if (menuBtn) { await menuBtn.click(); await page.waitForTimeout(500); }
  await shot('09-game-menu');
  // Undo: a unit waits where it stands, Undo in the menu takes it back. Then Restart: the same mission from its first day.
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  const played = () => page.evaluate(() => window.awm.ctrl.session.log.length);
  const before = await page.evaluate(() => {
    const c = window.awm.ctrl; const s = c.session.state;
    const u = s.units.find((v) => v.owner === s.current && !v.done && v.carriedBy === null);
    if (u) { c.tap(u.x, u.y); c.tap(u.x, u.y); c.choose('wait'); }
    return c.session.log.length;
  });
  await page.click('[data-cmd="menu"]'); await page.waitForTimeout(400);
  await page.click('[data-id="undo"]:not([disabled])'); await page.waitForTimeout(500);
  if ((await played()) !== before - 1) errors.push('[e2e] Undo did not take the last action back');
  await page.click('[data-cmd="menu"]'); await page.waitForTimeout(400);
  const game = await page.evaluateHandle(() => window.awm);
  // Restart is behind Quit.
  await page.click('[data-id="exit"]'); await page.waitForTimeout(300);
  await page.click('[data-id="restart"]'); await page.waitForTimeout(300);
  await page.click('[data-id="restartYes"]');
  await page.waitForFunction((old) => window.awm && window.awm !== old && window.awm.ctrl.session.log.length === 0, game, { timeout: 30000 });
  await page.waitForTimeout(1500);
  log('undone, restarted'); await shot('09b-restarted');
  await page.goBack(); await page.waitForTimeout(800);
  await page.waitForSelector('[data-entry="editor"]', { timeout: 20000 }).catch(() => {});
  if (!(await page.$('[data-entry="editor"]'))) { await page.goBack(); await page.waitForTimeout(800); }
  await page.waitForSelector('[data-entry="editor"]', { timeout: 20000 });
  await page.click('[data-entry="editor"]');
  await page.waitForSelector('[data-cmd="newMap"]', { timeout: 20000 });
  await page.waitForTimeout(600);
  log('maps page'); await shot('10-maps');
  await page.click('[data-cmd="newMap"]');
  await page.waitForFunction(() => !!window.awmEditor, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  log('editor'); await shot('11-editor');
  // Try: a throw-away game. The mission in progress stays behind Continue, and back in the editor its history is still there.
  const saved = () => page.evaluate(() => localStorage.getItem('awm.save'));
  const kept = await saved();
  await page.evaluate(() => { const ed = window.awmEditor.ctrl; ed.setTool('terrain'); ed.terrain = 'base'; ed.owner = 0; ed.tap(3, 3); ed.setTool('unit'); ed.unitOwner = 0; ed.tap(2, 2); ed.unitOwner = 1; ed.unitType = 'tank'; ed.tap(6, 6); });
  await page.click('[data-cmd="test"]');
  await page.waitForFunction(() => window.awm && window.awm.ctrl && window.awm.ctrl.session.setup.mapId.startsWith('my:'), null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  for (let i = 0; i < 6 && (await page.$('.dialogue')); i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(250); }
  // A base's build menu on a low screen: the focused unit stays inside the scrolling list while the cursor goes down (gamepad / keys).
  await page.setViewportSize({ width: 1280, height: 360 }); await page.waitForTimeout(500);
  await page.evaluate(() => { const c = window.awm.ctrl; c.tap(3, 3); });
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => { const m = window.awm.ctrl.mode; return m.kind === 'menu' && m.menu.kind === 'build'; }))) errors.push('[e2e] the base did not open its build menu');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('ArrowDown'); await page.waitForTimeout(60);
    const inside = await page.evaluate(() => {
      const box = document.querySelector('.gm .menu .items'); const el = box && box.querySelector('.focus');
      if (!box || !el) return false;
      const b = box.getBoundingClientRect(); const r = el.getBoundingClientRect();
      return r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
    });
    if (!inside) { errors.push('[e2e] the focused unit of the build menu scrolled out of its list'); break; }
  }
  log('build menu scroll'); await shot('11a-build-menu');
  await page.evaluate(() => window.awm.ctrl.cancel());
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(500);
  await page.evaluate(() => { const c = window.awm.ctrl; const s = c.session.state; const u = s.units.find((v) => v.owner === s.current); if (u) { c.tap(u.x, u.y); c.tap(u.x, u.y); c.choose('wait'); } });
  if ((await saved()) !== kept) errors.push('[e2e] the test-play took the save slot of the game in progress');
  log('test-play'); await shot('11b-test-play');
  await page.click('[data-cmd="menu"]'); await page.waitForTimeout(400);
  await page.click('[data-id="exit"]'); await page.waitForTimeout(300);
  await page.click('[data-id="quit"]');
  await page.waitForFunction(() => !!window.awmEditor && window.awmEditor.ctrl.map.units.length === 2, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  if (!(await page.evaluate(() => window.awmEditor.ctrl.canUndo))) errors.push('[e2e] the editor lost its undo history across Try');
  if ((await saved()) !== kept) errors.push('[e2e] leaving the test-play changed the save slot');
  log('back in the editor'); await shot('11c-editor-again');
  await page.goBack(); await page.waitForTimeout(800);
  await shot('12-back');
  await browser.close();
  // Headless Chromium reports GPU stalls as warnings: not ours.
  const bad = errors.filter((e) => !/favicon|GPU stall/i.test(e));
  console.log(bad.length ? `CONSOLE ERRORS (${bad.length}):\n` + bad.join('\n') : 'no console errors');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(2); });
