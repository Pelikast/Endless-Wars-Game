// Online battle play-through of the single-file build (docs/MATCHES.md, lot 3): one browser, two local
// profiles (LocalMatches, kept in localStorage), a 2-seat fog battle made from the Battles screen, joined
// by typing its invitation code under Join, played turn by turn by both seats, then resigned; a rematch's
// code is then taken through an old invitation link (?join=). Fails on any console error.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/match.cjs http://127.0.0.1:8765 /tmp/e2e-match [classic]   (screenshots go there, never in the repo)
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
(async () => {
  const [base, out, mode] = process.argv.slice(2);
  const dev = `dev=norom${mode === 'classic' ? '&dev=classic' : ''}`;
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
  const fail = (s) => { errors.push(`[e2e] ${s}`); };
  const sheet = '.ew-setup:not([hidden])';

  /** The sign-in window (either screen's): e-mail, code (any code signs in locally). */
  async function signInWindow(email) {
    await page.fill(`${sheet} input[name="email"]`, email);
    await page.click(`${sheet} [data-cmd="sendCode"]`);
    await page.waitForSelector(`${sheet} input[name="code"]`);
    await page.fill(`${sheet} input[name="code"]`, '12345678');
    await page.click(`${sheet} [data-cmd="verify"]`);
  }
  /** The code the invitation window shows (ABCD-EFGH). */
  async function shownCode() {
    await page.waitForSelector(`${sheet} .ew-invitecode`);
    const code = (await page.textContent(`${sheet} .ew-invitecode`)).trim();
    if (!/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code)) fail(`bad invitation code ${code}`);
    return code;
  }
  /** Online screen → Account tab → Sign out, then Sign in as `email`, then the Battles tab. */
  async function switchTo(email) {
    await page.waitForFunction(() => !!window.awmBattles && !window.awmBattles.gone);
    await page.click('.ew-back');
    await page.waitForSelector('.ew-tab[data-id="account"]');
    await page.click('.ew-tab[data-id="account"]');
    if (await page.$('[data-cmd="signOut"]')) await page.click('[data-cmd="signOut"]');
    await page.waitForSelector('[data-cmd="signIn"]');
    await page.click('[data-cmd="signIn"]');
    await signInWindow(email);
    await page.waitForSelector('[data-cmd="signOut"]');
    await page.click('.ew-tab[data-id="battles"]');
    await page.waitForSelector('[data-cmd="new"]');
  }
  /** Opens the first battle of the Battles screen's `tab`. */
  async function openBattle(tab) {
    await page.click(`.ew-tab[data-id="${tab}"]`);
    await page.waitForSelector('.battlecard');
    await page.click('.battlecard');
    // A finished battle opens its window first (Rematch, See the board).
    if (tab === 'finished') await page.click('.ew-sheetbar [data-cmd="watch"]');
    await page.waitForFunction(() => !!window.awm && 'seat' in window.awm.ctrl.session, null, { timeout: 20000 });
    await page.waitForTimeout(1500);
  }
  /** The seat's turn through the controller: every unit that can moves one tile further and waits, then End. */
  async function playTurn() {
    const moved = await page.evaluate(async () => {
      const ctrl = window.awm.ctrl;
      const s = ctrl.session.state;
      let n = 0;
      for (const u of s.units.filter((x) => x.owner === s.current && !x.done && x.carriedBy === null)) {
        ctrl.tap(u.x, u.y);
        const m = ctrl.mode;
        const end = m.kind === 'selected' ? [...m.ends].find((i) => i !== u.y * s.width + u.x) : undefined;
        if (end === undefined) { ctrl.cancel(); continue; }
        ctrl.tap(end % s.width, Math.floor(end / s.width));
        ctrl.choose('wait');
        await ctrl.settled();
        if (ctrl.mode.kind !== 'idle') return { error: `after a move: ${ctrl.mode.kind}`, toast: ctrl.toast };
        n++;
      }
      ctrl.openMainMenu();
      ctrl.choose('endTurn');
      await ctrl.settled();
      return { n, mode: ctrl.mode.kind };
    });
    if (moved.error) fail(`${moved.error} (${moved.toast})`);
    else if (moved.mode !== 'remote') fail(`after End: ${moved.mode}`);
    return moved;
  }
  /** Back to the Battles screen through the game menu (Quit → Back to menu). */
  async function leave() {
    await page.evaluate(() => { const c = window.awm.ctrl; c.openMainMenu(); c.choose('exit'); c.choose('quit'); });
    await page.waitForFunction(() => !!window.awmBattles && !window.awmBattles.gone, null, { timeout: 20000 });
    await page.waitForSelector('[data-cmd="new"]');
  }

  await page.goto(`${base}/awm.html?${dev}`);
  await page.waitForSelector('[data-entry="online"]', { timeout: 30000 });
  await page.click('[data-entry="online"]');
  await page.waitForSelector('.ew-tab[data-id="battles"]');
  await page.click('.ew-tab[data-id="battles"]');
  await page.waitForSelector('[data-cmd="signIn"]');
  log('battles screen'); await shot('01-battles');
  await page.click('[data-cmd="signIn"]');
  await signInWindow('ann@example.test');
  await page.waitForSelector('[data-cmd="new"]');

  // New battle: the first demo map, fog on, then the invitation and its link.
  await page.click('[data-cmd="new"]');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  const fogOn = () => page.$eval(`${sheet} .ew-pick[data-row="1"] output`, (o) => o.textContent);
  const on = await page.evaluate(() => window.awmBattles && true);
  if (!on) fail('no awmBattles hook');
  // The map line opens the "Choose the map" step: Back leaves the window as it was, a map chosen comes back to it.
  const mapLine = `${sheet} [data-cmd="step"][data-id="0"][data-step="1"]`;
  await page.click(mapLine);
  await page.waitForSelector('.ew-tab[data-id="demo"]');
  await page.keyboard.press('Escape');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  await page.click(mapLine);
  await page.click('.ew-tab[data-id="community"]');
  await page.waitForSelector('.mapcard, .ew-item.off');
  await page.click('.ew-tab[data-id="demo"]');
  await page.waitForSelector('.mapcard');
  log('map chooser'); await shot('02a-chooser');
  await page.click('.mapcard');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  const before = await fogOn();
  await page.click(`${sheet} [data-cmd="step"][data-id="1"][data-step="1"]`);
  if ((await fogOn()) === before) fail('fog did not change');
  if ((await fogOn()) !== 'On') await page.click(`${sheet} [data-cmd="step"][data-id="1"][data-step="1"]`);
  log('new battle'); await shot('02-new-battle');
  await page.click(`${sheet} [data-cmd="create"]`);
  const code = await shownCode();
  log(`invite ${code}`); await shot('03-invite');
  if (await page.$(`${sheet} input[name="link"]`)) fail('the invitation still offers a link');
  await page.keyboard.press('Escape');
  await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});

  // Another player: sign in, then Join with the code typed in lower case (a wrong one is refused first).
  await switchTo('bob@example.test');
  await page.click('[data-cmd="joinCode"]');
  await page.waitForSelector(`${sheet} input[name="code"]`);
  const field = await page.$eval(`${sheet} input[name="code"]`, (i) => ({ caps: i.getAttribute('autocapitalize'), auto: i.getAttribute('autocomplete'), accept: i.hasAttribute('accept') }));
  if (field.caps !== 'characters' || field.auto !== 'off' || field.accept) fail(`code field attributes ${JSON.stringify(field)}`);
  await page.fill(`${sheet} input[name="code"]`, 'ZZZZ-ZZZZ');
  await page.click(`${sheet} [data-cmd="lookup"]`);
  await page.waitForFunction(() => /No battle has this code/.test(document.querySelector('.ew-setup:not([hidden])')?.textContent ?? ''));
  log('wrong code refused'); await shot('04-wrong-code');
  await page.fill(`${sheet} input[name="code"]`, code.toLowerCase());
  await page.click(`${sheet} [data-cmd="lookup"]`);
  await page.waitForSelector(`${sheet} [data-cmd="join"]`);
  const found = await page.textContent(`${sheet} .ew-sheetbody`);
  if (!/ann/i.test(found) || !/1 of 2 seats taken/.test(found)) fail(`the battle found shows ${found}`);
  await page.click(`${sheet} [data-cmd="step"][data-id="0"][data-step="1"]`);
  log('join window'); await shot('05-join');
  await page.click(`${sheet} [data-cmd="join"]`);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  await page.waitForSelector('.battlecard');
  log('joined'); await shot('06-joined');

  // Two rounds: Ann (seat 0) then Bob, each on their turn; the other seat's panel shows after End.
  for (let round = 0; round < 2; round++) {
    for (const who of ['ann', 'bob']) {
      await switchTo(`${who}@example.test`);
      await openBattle('turn');
      // The other seat's turn, replayed from the view this device last showed, ends on the seat's own turn.
      await page.waitForFunction(() => window.awm.ctrl.mode.kind !== 'remote', null, { timeout: 30000 });
      const seat = await page.evaluate(() => ({ seat: window.awm.ctrl.session.seat, mode: window.awm.ctrl.mode.kind, fog: window.awm.ctrl.session.state.fog, replayed: window.awm.ctrl.session.log.length }));
      if (seat.mode !== 'idle') fail(`${who} opened the battle in mode ${seat.mode}`);
      // Opened again, the battle starts from the view this device last showed the seat: the other's turn is replayed.
      if (round > 0 && !seat.replayed) fail(`${who} did not see the other seat's turn replayed`);
      if (!seat.fog) fail('the battle has no fog');
      if (round === 0 && who === 'ann') { log('game'); await shot('07-game'); }
      const r = await playTurn();
      log(`${who} round ${round + 1}: ${r.n} moves`);
      await page.waitForTimeout(1200);
      if (round === 0 && who === 'ann') await shot('08-their-turn');
      if (!(await page.$('.gm-plate.ai'))) fail('no "their turn" panel after End');
      await leave();
    }
  }

  // Ann resigns: Defeat for her (Back to menu only), Victory for Bob, and the battle under Finished.
  await switchTo('ann@example.test');
  await openBattle('turn');
  await page.evaluate(async () => { const c = window.awm.ctrl; c.openMainMenu(); c.choose('exit'); c.choose('resign'); c.choose('resignYes'); await c.settled(); });
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  log('resigned'); await shot('09-defeat');
  const annEnd = await page.$$eval('.ew-endbtns button', (b) => b.map((x) => x.dataset.cmd));
  if (annEnd.join() !== 'quit') fail(`result buttons ${annEnd}`);
  await page.click('.ew-endbtns [data-cmd="quit"]');
  await page.waitForSelector('[data-cmd="new"]');
  await switchTo('bob@example.test');
  // Bob asks for a rematch: its invitation shows, and the new battle waits for players.
  await page.click('.ew-tab[data-id="finished"]');
  await page.waitForSelector('.battlecard');
  await page.click('.battlecard');
  await page.waitForSelector('.ew-sheetbar [data-cmd="rematch"]');
  await shot('10-finished');
  await page.click('.ew-sheetbar [data-cmd="rematch"]');
  const rematchCode = await shownCode();
  log(`rematch invited ${rematchCode}`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.ew-tab[data-id="waiting"]');
  await page.click('.ew-tab[data-id="waiting"]');
  if (!(await page.$('.battlecard'))) fail('the rematch is not under Waiting');
  await openBattle('finished');
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  const title = await page.$eval('.ew-endwin h1', (h) => h.textContent);
  log(`bob sees: ${title}`); await shot('11-victory');
  if (title !== 'Victory!' && !/victor/i.test(title)) fail(`Bob's result is ${title}`);

  // An invitation link shared before codes (?join=): the page opens on Join with the code looked up already.
  await page.goto(`${base}/awm.html?${dev}&join=${rematchCode}&game=aw2`);
  await page.waitForSelector(`${sheet} [data-cmd="join"]`, { timeout: 30000 });
  if (!/1 of 2 seats taken/.test(await page.textContent(`${sheet} .ew-sheetbody`))) fail('the old link did not look its code up');
  await page.click(`${sheet} [data-cmd="join"]`);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  if (new URL(page.url()).searchParams.get('join')) fail('the join link stayed in the address');
  log('old link joined'); await shot('12-old-link');

  await browser.close();
  // Headless Chromium reports GPU stalls as warnings: not ours.
  const bad = errors.filter((e) => !/favicon|GPU stall/i.test(e));
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  log('ok');
})().catch((e) => { console.error(e); process.exit(1); });
