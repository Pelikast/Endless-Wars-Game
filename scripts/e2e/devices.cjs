// Online battle between devices (docs/MATCHES.md § 13) through the single-file build, with no server (LocalMatches,
// `?dev=norom`, no ROM): a 3-army map is saved from the map editor (Ann is army 1, Bob army 2, the computer army 3,
// Bob's and the computer's armies on one team), a battle is made on it from the Battles screen with the Armies window
// (You / A player / Computer), joined by Bob with its code, then played for three rounds by both seats in turn, the computer's
// turns presented on the human's screen, both screens compared at every hand-over; Ann resigns, which ends the battle for Bob.
// Fails on any console error or warning.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/devices.cjs http://127.0.0.1:8765 /tmp/e2e-devices [classic]   (screenshots go there, never in the repo)
const { startScenario } = require('./match-helpers.cjs');

const MAP_NAME = 'Three armies';
const ROUNDS = 3;
/** Rows of the New battle window (map, Armies, fog, funds, turn time, CO) and of the Armies window (who, team per army). */
const SEATS_ROW = 1;
const COMPUTER_WHO_ROW = 4;

(async () => {
  const ctx = await startScenario(process.argv.slice(2));
  const { base, dev, page, shot, log, fail, sheet, signInWindow, shownCode, switchTo, openBattle, playTurn, leave, openWaiting, answer, waitingCards, lookup } = ctx;

  /** The map editor: a new map with a third army, a name, a base and two units each, saved by leaving the editor. */
  async function saveThreeArmyMap() {
    await page.goto(`${base}/awm.html?${dev}`);
    await page.waitForSelector('[data-entry="editor"]', { timeout: 30000 });
    await page.click('[data-entry="editor"]');
    await page.waitForSelector('[data-cmd="newMap"]');
    await page.click('[data-cmd="newMap"]');
    await page.waitForFunction(() => !!window.awmEditor, null, { timeout: 30000 });
    const menu = '[data-cmd="panel"][data-id="menu"]';
    await page.click(menu);
    await page.click('[data-cmd="panel"][data-id="map"]');
    await page.fill('input[data-map="name"]', MAP_NAME);
    await page.keyboard.press('Escape');
    await page.click(menu);
    await page.click('[data-cmd="panel"][data-id="players"]');
    await page.click('[data-cmd="addPlayer"]');
    // The map's own teams: Ann alone, Bob's army and the computer's together.
    await page.selectOption('select[data-player="2"][data-pf="team"]', '1');
    await page.keyboard.press('Escape');
    const players = await page.evaluate(() => window.awmEditor.ctrl.map.players.map((p) => p.team));
    if (players.join() !== '0,1,1') fail(`the editor's teams are ${players}`);
    await page.evaluate(() => {
      const ed = window.awmEditor.ctrl;
      const place = (owner, x, y) => {
        ed.setTool('terrain');
        ed.terrain = 'hq';
        ed.owner = owner;
        ed.tap(x, y);
        ed.terrain = 'base';
        ed.tap(x + 1, y);
        ed.setTool('unit');
        ed.unitOwner = owner;
        ed.unitType = 'infantry';
        ed.tap(x, y + 1);
        ed.unitType = 'tank';
        ed.tap(x + 1, y + 1);
      };
      place(0, 1, 1);
      place(1, 17, 1);
      place(2, 9, 11);
    });
    await shot('00-editor');
    await page.click('.ed-back');
    await page.waitForSelector('[data-entry="online"]', { timeout: 20000 });
    log('map saved');
  }

  /** The New battle window on the saved map, the Armies window set (Ann You, Bob a player, the third army the computer), then the invitation. */
  async function makeBattle() {
    await page.click('[data-cmd="new"]');
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    await page.click(`${sheet} [data-cmd="step"][data-id="0"][data-step="1"]`);
    await page.click('.ew-tab[data-id="own"]');
    await page.waitForSelector('.mapcard');
    await page.click('.mapcard');
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    const named = await page.textContent(`${sheet} .ew-pick[data-row="0"]`);
    if (!named.includes(MAP_NAME) || !/3 armies/.test(named)) fail(`the map line shows ${named}`);

    await page.click(`${sheet} [data-cmd="step"][data-id="${SEATS_ROW}"][data-step="1"]`);
    await page.waitForSelector(`${sheet} .ew-pick[data-row="${COMPUTER_WHO_ROW}"]`);
    const who = (row) => page.$eval(`${sheet} .ew-pick[data-row="${row}"] output`, (o) => o.textContent);
    if ((await who(0)) !== 'You' || (await who(2)) !== 'A player' || (await who(COMPUTER_WHO_ROW)) !== 'A player') fail('the Armies window does not start as You / A player / A player');
    await page.click(`${sheet} [data-cmd="step"][data-id="${COMPUTER_WHO_ROW}"][data-step="1"]`);
    if ((await who(COMPUTER_WHO_ROW)) !== 'Computer') fail(`the third army is ${await who(COMPUTER_WHO_ROW)}`);
    log('armies window'); await shot('01-armies');
    await page.click(`${sheet} [data-cmd="seatsDone"]`);
    await page.waitForSelector(`${sheet} [data-cmd="create"]`);
    const body = await page.textContent(`${sheet} .ew-sheetbody`);
    if (!/Friendly battle, not ranked/.test(body)) fail('the New battle window has no limits paragraph');
    if (!/2 players · 1 computer/.test(body)) fail(`the Armies line reads ${body}`);
    log('new battle'); await shot('02-new-battle');
    await page.click(`${sheet} [data-cmd="create"]`);
    const code = await shownCode();
    log(`invite ${code}`); await shot('03-invite');
    await page.keyboard.press('Escape');
    await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});
    return code;
  }

  /** Bob types the code under Join: the window shows the plan and the limits, then he takes the seat. */
  async function joinBattle(code) {
    await switchTo('bob@example.test');
    await page.click('[data-cmd="joinCode"]');
    await page.waitForSelector(`${sheet} input[name="code"]`);
    await page.fill(`${sheet} input[name="code"]`, code);
    await page.click(`${sheet} [data-cmd="lookup"]`);
    await page.waitForSelector(`${sheet} [data-cmd="join"]`);
    const found = await page.textContent(`${sheet} .ew-sheetbody`);
    if (!/1 of 2 seats taken/.test(found) || !/Computer/.test(found) || !/Friendly battle, not ranked/.test(found)) fail(`the battle found shows ${found}`);
    log('join window'); await shot('04-join');
    await page.click(`${sheet} [data-cmd="join"]`);
    await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForSelector('.battlecard');
    log('joined');
  }

  /** What a screen shows of the battle: the day, whose turn, every unit and every army's funds. */
  const snapshot = () =>
    page.evaluate(() => {
      const { session } = window.awm.ctrl;
      const s = session.state;
      const units = s.units.map((u) => [u.id, u.owner, u.type, u.x, u.y, u.hp]).sort((a, b) => a[0] - b[0]);
      return {
        day: s.day,
        current: s.current,
        counts: s.players.map((p) => units.filter((u) => u[1] === p.index).length),
        funds: s.players.map((p) => p.funds),
        sig: JSON.stringify(units),
        broken: session.broken,
      };
    });
  const same = (a, b, what) => {
    if (a.day !== b.day || a.current !== b.current || a.sig !== b.sig || a.funds.join() !== b.funds.join()) fail(`the screens disagree ${what}: ${JSON.stringify({ ...a, sig: '' })} against ${JSON.stringify({ ...b, sig: '' })}`);
  };

  await saveThreeArmyMap();
  await ctx.openBattles();
  await page.click('[data-cmd="signIn"]');
  await signInWindow('ann@example.test');
  await page.waitForSelector('[data-cmd="new"]');
  const code = await makeBattle();
  await joinBattle(code);

  // Rounds: Ann (army 1), then Bob (army 2) followed by the computer (army 3) on his screen; each opens the battle on their turn.
  let left = null;
  for (let round = 1; round <= ROUNDS; round++) {
    for (const who of ['ann', 'bob']) {
      await switchTo(`${who}@example.test`);
      await openBattle('turn');
      // What the other seats (and the computer) played is presented before the turn begins.
      await page.waitForFunction(() => window.awm.ctrl.mode.kind !== 'remote', null, { timeout: 30000 });
      const start = await snapshot();
      const mode = await page.evaluate(() => window.awm.ctrl.mode.kind);
      if (start.broken) fail(`${who}'s battle is broken: ${JSON.stringify(start.broken)}`);
      if (mode !== 'idle') fail(`${who} opened the battle in mode ${mode}`);
      if (start.current !== (who === 'ann' ? 0 : 1)) fail(`${who} opened the battle on army ${start.current}`);
      if (left) same(left, start, `at ${who}'s turn ${round}`);
      if (who === 'ann' && round > 1) {
        const shown = await page.evaluate(() => window.awm.ctrl.session.log.length);
        if (!shown) fail("Ann's screen did not present the turns played since she left");
      }
      if (round === 1 && who === 'ann') { log('game'); await shot('05-game'); }
      const r = await playTurn();
      log(`${who} round ${round}: ${r.n} moves`);
      if (!r.n) fail(`${who} moved no unit`);
      if (who === 'bob') {
        // The computer's turn after his own is presented on his screen, then the battle waits for Ann.
        await page.waitForSelector('.gm-plate.ai', { timeout: 5000 }).catch(() => fail('no "their turn" panel while the computer plays'));
        await page.waitForFunction(() => { const c = window.awm.ctrl; return c.mode.kind === 'remote' && !c.session.waiting && !c.session.unsent; }, null, { timeout: 30000 });
        if (round === 1) await shot('06-computer-turn');
      }
      left = await snapshot();
      if (left.broken) fail(`${who}'s battle broke after the turn: ${JSON.stringify(left.broken)}`);
      if (who === 'bob' && (left.current !== 0 || left.day !== start.day + 1)) fail(`after Bob's round ${round} it is army ${left.current} on day ${left.day}`);
      if (who === 'bob' && left.sig === start.sig) fail("the computer's turn changed nothing on Bob's screen");
      await leave();
    }
  }

  // Ann resigns on her turn: Defeat for her (Back to menu only), and the battle is over for Bob, the two armies left being one team.
  await switchTo('ann@example.test');
  await openBattle('turn');
  await page.waitForFunction(() => window.awm.ctrl.mode.kind !== 'remote', null, { timeout: 30000 });
  same(left, await snapshot(), "at Ann's last turn");
  await page.evaluate(async () => { const c = window.awm.ctrl; c.openMainMenu(); c.choose('exit'); c.choose('resign'); c.choose('resignYes'); await c.settled(); });
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  log('resigned'); await shot('07-defeat');
  const annEnd = await page.$$eval('.ew-endbtns button', (b) => b.map((x) => x.dataset.cmd));
  if (annEnd.join() !== 'quit') fail(`result buttons ${annEnd}`);
  await page.click('.ew-endbtns [data-cmd="quit"]');
  await page.waitForSelector('[data-cmd="new"]');

  await switchTo('bob@example.test');
  await openBattle('finished');
  await page.waitForFunction(() => window.awm.ui.endShown, null, { timeout: 20000 });
  const title = await page.$eval('.ew-endwin h1', (h) => h.textContent);
  log(`bob sees: ${title}`); await shot('08-victory');
  if (!/victor/i.test(title)) fail(`Bob's result is ${title}`);
  await page.click('.ew-endbtns [data-cmd="quit"]');
  await page.waitForSelector('[data-cmd="new"]');

  // A second battle on the same map, three people and no computer: Bob makes it, Ann joins and leaves it (her seat is free again,
  // the battle goes from her list only), then Bob cancels it and its code is refused.
  await page.click('[data-cmd="new"]');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  await page.click(`${sheet} [data-cmd="step"][data-id="0"][data-step="1"]`);
  await page.click('.ew-tab[data-id="own"]');
  await page.waitForSelector('.mapcard');
  await page.click('.mapcard');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  await page.click(`${sheet} [data-cmd="create"]`);
  const second = await shownCode();
  await page.keyboard.press('Escape');
  await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});
  await switchTo('ann@example.test');
  await page.click('[data-cmd="joinCode"]');
  await page.waitForSelector(`${sheet} input[name="code"]`);
  await page.fill(`${sheet} input[name="code"]`, second);
  await page.click(`${sheet} [data-cmd="lookup"]`);
  await page.waitForSelector(`${sheet} [data-cmd="join"]`);
  await page.click(`${sheet} [data-cmd="join"]`);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  await openWaiting();
  if (await page.$(`${sheet} [data-cmd="cancel"]`)) fail('a player who joined is offered Cancel battle');
  log('leave window'); await shot('09-leave');
  await page.click(`${sheet} [data-cmd="leave"]`);
  await answer(true);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => /You left the battle/.test(document.body.textContent ?? ''));
  if ((await waitingCards()) !== 0) fail('the battle Ann left is still in her list');
  log('left');
  await switchTo('bob@example.test');
  await openWaiting();
  const seats = await page.textContent(`${sheet} .ew-sheetbody`);
  if (/\bAnn\b/.test(seats) || !/Free seat/i.test(seats)) fail(`Ann's seat is not free: ${seats}`);
  await page.click(`${sheet} [data-cmd="cancel"]`);
  await answer(true);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  if ((await waitingCards()) !== 0) fail('the cancelled battle is still in its creator\'s list');
  await switchTo('ann@example.test');
  const refused = await lookup(second);
  if (!/cancelled by its creator/.test(refused)) fail(`the cancelled code shows ${refused}`);
  log('cancelled'); await shot('10-cancelled');

  await ctx.finish();
})().catch((e) => { console.error(e); process.exit(1); });
