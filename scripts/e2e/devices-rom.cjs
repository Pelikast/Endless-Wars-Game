// Online battle between devices (docs/MATCHES.md § 13) on a ROM map with a computer army, through the single-file build with
// no server (LocalMatches, ROMs imported, no `?dev=norom`): the three ROMs are imported, a battle is made from the Battles
// screen on the Advance Wars 2 versus map "Delta Heights" (3 armies) chosen among the ROM maps, with the Armies window
// (Ann You, Bob A player, the third army Computer on Bob's team), joined by Bob with its code (his device checks the map's
// fingerprint against its own ROM), then played for two rounds by both seats in turn, the computer's turns presented on
// Bob's screen, both screens compared at every hand-over; Ann resigns, which ends the battle for Bob. The battle is listed
// under the ROM mission's name. Fails on any console error or warning.
// Needs the ROMs in roms/ (AdvanceWars1.gba, AdvanceWars2.gba, AdvanceWars3.nds; never committed).
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/devices-rom.cjs http://127.0.0.1:8765 /tmp/e2e-devices-rom [classic]   (screenshots go there, never in the repo)
const path = require('node:path');
const { startScenario } = require('./match-helpers.cjs');

const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'].map((f) => path.join(__dirname, '..', '..', 'roms', f));
const GAME_TAB = 'aw2';
const SERIES = 'Versus';
const MAP_NAME = 'Delta Heights';
const ROUNDS = 2;
/** Opening a seat presents every step played since it left, the other person's and the computer's, with their animations (~35 s on this map); the computer's turn after Bob's is computed and presented as long. */
const PRESENTED_MS = 90000;
/** Rows of the New battle window (map, Armies) and of the Armies window (who, team per army; a computer army adds a CO row). */
const SEATS_ROW = 1;
const WHO = [0, 2, 4];
const TEAM = [1, 3, 5];

(async () => {
  const ctx = await startScenario(process.argv.slice(2), { roms: true });
  const { base, dev, page, shot, log, fail, sheet, signInWindow, shownCode, switchTo, openBattle, playTurn, leave } = ctx;

  /** The import screen, then the title and the main menu with the three ROMs, then the Battles tab of the online screen. */
  async function importAndOpenBattles() {
    await page.goto(`${base}/awm.html${dev ? `?${dev}` : ''}`);
    await page.waitForSelector('.romfile', { state: 'attached', timeout: 30000 });
    await page.setInputFiles('.romfile', ROMS);
    await page.waitForSelector('.ew-progress.busy', { state: 'attached', timeout: 30000 }).catch(() => {});
    await page.waitForSelector('.ew-progress:not(.busy)', { state: 'attached', timeout: 600000 });
    await page.click('[data-cmd="continue"]:not([disabled])');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-entry="battles"]', { timeout: 20000 });
    log('roms imported');
    await page.click('[data-entry="battles"]');
    await page.waitForSelector('[data-cmd="signIn"]');
  }

  /** The New battle window on the ROM map, the Armies window set (Ann You, Bob a player, the third army the computer, on Bob's team), then the invitation. */
  async function makeBattle() {
    await page.click('[data-cmd="new"]');
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    await page.click(`${sheet} [data-cmd="step"][data-id="0"][data-step="1"]`);
    await page.click(`.ew-tab[data-id="${GAME_TAB}"]`);
    await page.click(`.ew-item:has-text("${SERIES}")`);
    await page.waitForSelector(`.mapcard:has-text("${MAP_NAME}")`);
    await page.click(`.mapcard:has-text("${MAP_NAME}")`);
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    const named = await page.textContent(`${sheet} .ew-pick[data-row="0"]`);
    if (!named.includes(MAP_NAME) || !/3 armies/.test(named)) fail(`the map line shows ${named}`);
    log(`ROM map: ${GAME_TAB} ${SERIES} / ${MAP_NAME}`);

    await page.click(`${sheet} [data-cmd="step"][data-id="${SEATS_ROW}"][data-step="1"]`);
    await page.waitForSelector(`${sheet} .ew-pick[data-row="${WHO[2]}"]`);
    const value = (row) => page.$eval(`${sheet} .ew-pick[data-row="${row}"] output`, (o) => o.textContent);
    if ((await value(WHO[0])) !== 'You' || (await value(WHO[1])) !== 'A player' || (await value(WHO[2])) !== 'A player') fail('the Armies window does not start as You / A player / A player');
    await page.click(`${sheet} [data-cmd="step"][data-id="${WHO[2]}"][data-step="1"]`);
    if ((await value(WHO[2])) !== 'Computer') fail(`the third army is ${await value(WHO[2])}`);
    // Bob's army and the computer's on one team, Ann alone (the map's own teams are one per army).
    for (let i = 0; i < 4 && (await value(TEAM[2])) !== (await value(TEAM[1])); i++) await page.click(`${sheet} [data-cmd="step"][data-id="${TEAM[2]}"][data-step="1"]`);
    if ((await value(TEAM[2])) !== (await value(TEAM[1])) || (await value(TEAM[0])) === (await value(TEAM[1]))) fail('the teams could not be set');
    log('armies window'); await shot('01-armies');
    await page.click(`${sheet} [data-cmd="seatsDone"]`);
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    const body = await page.textContent(`${sheet} .ew-sheetbody`);
    if (!/2 players · 1 computer/.test(body)) fail(`the Armies line reads ${body}`);
    log('new battle'); await shot('02-new-battle');
    await page.click(`${sheet} [data-cmd="create"]`);
    const code = await shownCode();
    log(`invite ${code}`); await shot('03-invite');
    await page.keyboard.press('Escape');
    await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});
    return code;
  }

  /** Bob types the code under Join: his device checks the map against its own ROM, the window shows the plan, then he takes the seat. */
  async function joinBattle(code) {
    await switchTo('bob@example.test');
    await page.click('[data-cmd="joinCode"]');
    await page.waitForSelector(`${sheet} input[name="code"]`);
    await page.fill(`${sheet} input[name="code"]`, code);
    await page.click(`${sheet} [data-cmd="lookup"]`);
    await page.waitForSelector(`${sheet} [data-cmd="join"]`);
    const found = await page.textContent(`${sheet} .ew-sheetbody`);
    if (!/1 of 2 seats taken/.test(found) || !/Computer/.test(found)) fail(`the battle found shows ${found}`);
    if (!found.includes(MAP_NAME)) fail(`the join window does not name the ROM mission: ${found}`);
    log('join window'); await shot('04-join');
    await page.click(`${sheet} [data-cmd="join"]`);
    await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForSelector('.battlecard');
    const card = await page.textContent('.battlecard');
    if (!card.includes(MAP_NAME)) fail(`the battle just joined is listed as ${card}`);
    log('joined');
  }

  /** What a screen shows of the battle: the day, whose turn, every unit and every army's funds. */
  const snapshot = () =>
    page.evaluate(() => {
      const { session } = window.awm.ctrl;
      const s = session.state;
      const units = s.units.map((u) => [u.id, u.owner, u.type, u.x, u.y, u.hp]).sort((a, b) => a[0] - b[0]);
      return { day: s.day, current: s.current, funds: s.players.map((p) => p.funds), sig: JSON.stringify(units), broken: session.broken };
    });
  const same = (a, b, what) => {
    if (a.day !== b.day || a.current !== b.current || a.sig !== b.sig || a.funds.join() !== b.funds.join()) fail(`the screens disagree ${what}: ${JSON.stringify({ ...a, sig: '' })} against ${JSON.stringify({ ...b, sig: '' })}`);
  };
  /** Signs in as `who` and opens the battle on their turn: the list names it from the ROM mission, and takes the tap once it has read the ROM. */
  async function openSeat(who) {
    await switchTo(`${who}@example.test`);
    await page.click('.ew-tab[data-id="turn"]');
    await page.waitForFunction(() => !window.awmBattles.busy, null, { timeout: 90000 });
    const card = await page.textContent('.battlecard');
    if (!card.includes(MAP_NAME)) fail(`${who}'s battle is listed as ${card}`);
    await openBattle('turn');
    // openBattle returns on the previous game's handle while the ROM art of the next one loads: wait for this seat's own session.
    await page.waitForFunction((seat) => window.awm.ctrl.session.seat === seat, who === 'ann' ? 0 : 1, { timeout: 30000 });
  }

  await importAndOpenBattles();
  await page.click('[data-cmd="signIn"]');
  await signInWindow('ann@example.test');
  await page.waitForSelector('[data-cmd="new"]');
  const code = await makeBattle();
  await page.waitForSelector('.battlecard');
  const created = await page.textContent('.battlecard');
  log(`list right after creating: ${created}`);
  if (!created.includes(MAP_NAME)) fail(`the battle just created is listed as ${created}`);
  await joinBattle(code);

  // Rounds: Ann (army 1), then Bob (army 2) followed by the computer (army 3) on his screen; each opens the battle on their turn.
  let left = null;
  for (let round = 1; round <= ROUNDS; round++) {
    for (const who of ['ann', 'bob']) {
      await openSeat(who);
      // What the other seats (and the computer) played is presented before the turn begins.
      await page.waitForFunction(() => window.awm.ctrl.mode.kind !== 'remote', null, { timeout: PRESENTED_MS });
      const start = await snapshot();
      const mode = await page.evaluate(() => window.awm.ctrl.mode.kind);
      if (start.broken) fail(`${who}'s battle is broken: ${JSON.stringify(start.broken)}`);
      if (mode !== 'idle') fail(`${who} opened the battle in mode ${mode}`);
      if (start.current !== (who === 'ann' ? 0 : 1)) fail(`${who} opened the battle on army ${start.current}`);
      if (left) same(left, start, `at ${who}'s turn ${round}`);
      if (who === 'ann' && round > 1 && !(await page.evaluate(() => window.awm.ctrl.session.log.length))) fail("Ann's screen did not present the turns played since she left");
      if (round === 1 && who === 'ann') { log('game'); await shot('05-game'); }
      const r = await playTurn();
      log(`${who} round ${round}: ${r.n} moves`);
      if (!r.n) fail(`${who} moved no unit`);
      if (who === 'bob') {
        // The computer's turn after his own is presented on his screen, then the battle waits for Ann.
        await page.waitForSelector('.gm-plate.ai', { timeout: 5000 }).catch(() => fail('no "their turn" panel while the computer plays'));
        await page.waitForFunction(() => { const c = window.awm.ctrl; return c.mode.kind === 'remote' && !c.session.waiting && !c.session.unsent; }, null, { timeout: PRESENTED_MS });
        if (round === 1) await shot('06-computer-turn');
      }
      left = await snapshot();
      if (left.broken) fail(`${who}'s battle broke after the turn: ${JSON.stringify(left.broken)}`);
      if (who === 'bob' && (left.current !== 0 || left.day !== start.day + 1)) fail(`after Bob's round ${round} it is army ${left.current} on day ${left.day}`);
      if (who === 'bob' && left.sig === start.sig) fail("the computer's turn changed nothing on Bob's screen");
      await leave();
    }
  }

  // Ann resigns on her turn: Defeat for her, and the battle is over for Bob (his army and the computer's are one team).
  await openSeat('ann');
  await page.waitForFunction(() => window.awm.ctrl.mode.kind !== 'remote', null, { timeout: PRESENTED_MS });
  same(left, await snapshot(), "at Ann's last turn");
  await page.evaluate(async () => { const c = window.awm.ctrl; c.openMainMenu(); c.choose('exit'); c.choose('resign'); c.choose('resignYes'); await c.settled(); });
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  log('resigned'); await shot('07-defeat');
  await page.click('.ew-endbtns [data-cmd="quit"]');
  await page.waitForSelector('[data-cmd="new"]');

  await switchTo('bob@example.test');
  await page.click('.ew-tab[data-id="finished"]');
  await page.waitForFunction(() => !window.awmBattles.busy, null, { timeout: 90000 });
  await openBattle('finished');
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  const title = await page.$eval('.ew-endwin h1', (h) => h.textContent);
  log(`bob sees: ${title}`); await shot('08-victory');
  if (!/victor/i.test(title)) fail(`Bob's result is ${title}`);

  await ctx.finish();
})().catch((e) => { console.error(e); process.exit(1); });
