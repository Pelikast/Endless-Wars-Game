// What the online battle scenarios share (match.cjs, devices.cjs): one browser with a console watch, the
// local profiles' sign-in (LocalMatches takes any e-mail and any code), the invitation code, switching
// profile on the Battles screen, opening a battle, playing a seat's turn through the game controller,
// and the final console check. Each scenario passes its own `argv` (base URL, output directory, [classic]).
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const SHEET = '.ew-setup:not([hidden])';

/** Opens the browser on the single-file build; `ctx.finish()` closes it and exits on any console error or warning.
 *  `options.roms`: the scenario imports the ROMs, so `ctx.dev` has no `dev=norom`. */
async function startScenario(argv, options = {}) {
  const [base, out, mode] = argv;
  const dev = [options.roms ? '' : 'dev=norom', mode === 'classic' ? 'dev=classic' : ''].filter(Boolean).join('&');
  fs.mkdirSync(out, { recursive: true });
  const errors = [];
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const t0 = Date.now();
  const ctx = {
    base, out, dev, page, errors, browser, sheet: SHEET,
    shot: (n) => page.screenshot({ path: path.join(out, n + '.png') }),
    log: (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`),
    fail: (s) => { errors.push(`[e2e] ${s}`); },
  };

  /** The sign-in window (either screen's): e-mail, code (any code signs in locally). */
  ctx.signInWindow = async (email) => {
    await page.fill(`${SHEET} input[name="email"]`, email);
    await page.click(`${SHEET} [data-cmd="sendCode"]`);
    await page.waitForSelector(`${SHEET} input[name="code"]`);
    await page.fill(`${SHEET} input[name="code"]`, '12345678');
    await page.click(`${SHEET} [data-cmd="verify"]`);
  };
  /** The code the invitation window shows (ABCD-EFGH). */
  ctx.shownCode = async () => {
    await page.waitForSelector(`${SHEET} .ew-invitecode`);
    const code = (await page.textContent(`${SHEET} .ew-invitecode`)).trim();
    if (!/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code)) ctx.fail(`bad invitation code ${code}`);
    return code;
  };
  /** Battles → Back (main menu) → Community maps → Account tab → Sign out, Sign in as `email` → Back → Online battles. */
  ctx.switchTo = async (email) => {
    await page.waitForFunction(() => !!window.awmBattles && !window.awmBattles.gone);
    await page.click('.ew-back');
    await page.waitForSelector('[data-entry="online"]');
    await page.click('[data-entry="online"]');
    await page.waitForSelector('.ew-tab[data-id="account"]');
    await page.click('.ew-tab[data-id="account"]');
    if (await page.$('[data-cmd="signOut"]')) await page.click('[data-cmd="signOut"]');
    await page.waitForSelector('[data-cmd="signIn"]');
    await page.click('[data-cmd="signIn"]');
    await ctx.signInWindow(email);
    await page.waitForSelector('[data-cmd="signOut"]');
    if (await page.$('.ew-tab[data-id="battles"]')) ctx.fail('the online screen still has a Battles tab');
    await page.click('.ew-back');
    await page.waitForSelector('[data-entry="battles"]');
    await page.click('[data-entry="battles"]');
    await page.waitForSelector('[data-cmd="new"]');
  };
  /** Opens the first battle of the Battles screen's `tab` on the game screen. */
  ctx.openBattle = async (tab) => {
    await page.click(`.ew-tab[data-id="${tab}"]`);
    await page.waitForSelector('.battlecard');
    await page.click('.battlecard');
    // A finished battle opens its window first (Rematch, See the board).
    if (tab === 'finished') await page.click('.ew-sheetbar [data-cmd="watch"]');
    await page.waitForFunction(() => !!window.awm && 'seat' in window.awm.ctrl.session, null, { timeout: 20000 });
    await page.waitForTimeout(1500);
  };
  /** From the Waiting tab, opens the first battle that waits for players: its window with the code (when this device holds it) and Cancel battle or Leave battle. */
  ctx.openWaiting = async () => {
    await page.click('.ew-tab[data-id="waiting"]');
    await page.click('.battlecard:has-text("Waiting for players")');
    await page.waitForSelector(`${SHEET} [data-cmd="cancel"], ${SHEET} [data-cmd="leave"]`);
  };
  /** Answers the question Cancel battle or Leave battle asks first: Yes (the second choice) or No. */
  ctx.answer = async (yes) => {
    await page.waitForSelector('.ew-choices [data-choice]');
    await page.click(`.ew-choices [data-choice="${yes ? 1 : 0}"]`);
  };
  /** How many battles of the Waiting tab wait for players. */
  ctx.waitingCards = async () => {
    await page.click('.ew-tab[data-id="waiting"]');
    return (await page.$$('.battlecard:has-text("Waiting for players")')).length;
  };
  /** Types a code under Join and returns what the window says (the battle found, or why it is refused). */
  ctx.lookup = async (code) => {
    await page.click('[data-cmd="joinCode"]');
    await page.waitForSelector(`${SHEET} input[name="code"]`);
    await page.fill(`${SHEET} input[name="code"]`, code);
    await page.click(`${SHEET} [data-cmd="lookup"]`);
    await page.waitForFunction(() => /cancelled|already started|expired|seats taken/.test(document.querySelector('.ew-setup:not([hidden])')?.textContent ?? ''));
    return page.textContent(`${SHEET} .ew-sheetbody`);
  };
  /** The seat's turn through the controller: every unit that can moves one tile further and waits, then End. */
  ctx.playTurn = async () => {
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
    if (moved.error) ctx.fail(`${moved.error} (${moved.toast})`);
    else if (moved.mode !== 'remote') ctx.fail(`after End: ${moved.mode}`);
    return moved;
  };
  /** Back to the Battles screen through the game menu (Quit → Back to menu). */
  ctx.leave = async () => {
    await page.evaluate(() => { const c = window.awm.ctrl; c.openMainMenu(); c.choose('exit'); c.choose('quit'); });
    await page.waitForFunction(() => !!window.awmBattles && !window.awmBattles.gone, null, { timeout: 20000 });
    await page.waitForSelector('[data-cmd="new"]');
  };
  /** From the title page to the Battles screen (main menu entry), signed out. */
  ctx.openBattles = async () => {
    await page.goto(`${base}/awm.html?${dev}`);
    await page.waitForSelector('[data-entry="battles"]', { timeout: 30000 });
    await page.click('[data-entry="battles"]');
    await page.waitForSelector('[data-cmd="signIn"]');
  };
  /** Closes the browser and ends the process: status 1 when the console held an error (headless Chromium's GPU stalls are not ours). */
  ctx.finish = async () => {
    await browser.close();
    const bad = errors.filter((e) => !/favicon|GPU stall/i.test(e));
    if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
    ctx.log('ok');
  };
  return ctx;
}

module.exports = { startScenario, SHEET };
