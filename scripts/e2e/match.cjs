// Online battle play-through of the single-file build (docs/MATCHES.md, lot 3): one browser, two local
// profiles (LocalMatches, kept in localStorage), a 2-seat fog battle made from the Battles screen, joined
// by typing its invitation code under Join, played turn by turn by both seats, then resigned; a rematch's
// code is then taken through an old invitation link (?join=). Fails on any console error.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/match.cjs http://127.0.0.1:8765 /tmp/e2e-match [classic]   (screenshots go there, never in the repo)
const { startScenario } = require('./match-helpers.cjs');
(async () => {
  const ctx = await startScenario(process.argv.slice(2));
  const { base, dev, page, shot, log, fail, sheet, signInWindow, shownCode, switchTo, openBattle, playTurn, leave, openWaiting, answer, waitingCards, lookup } = ctx;

  await ctx.openBattles();
  log('battles screen'); await shot('01-battles');
  await page.click('[data-cmd="signIn"]');
  await signInWindow('ann@example.test');
  await page.waitForSelector('[data-cmd="new"]');

  // New battle: the first demo map, fog on, then the invitation and its link.
  await page.click('[data-cmd="new"]');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  // The window's rows: map (0), Armies (1), fog (2), funds, turn time, CO.
  const fogOn = () => page.$eval(`${sheet} .ew-pick[data-row="2"] output`, (o) => o.textContent);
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
  await page.click(`${sheet} [data-cmd="step"][data-id="2"][data-step="1"]`);
  if ((await fogOn()) === before) fail('fog did not change');
  if ((await fogOn()) !== 'On') await page.click(`${sheet} [data-cmd="step"][data-id="2"][data-step="1"]`);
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

  // A battle that waits for players: its creator cancels it after a question (No keeps it), it goes from the list and its code is refused.
  await page.click('[data-cmd="new"]');
  await page.waitForSelector(`${sheet} [data-cmd="create"]`);
  await page.click(`${sheet} [data-cmd="create"]`);
  const cancelCode = await shownCode();
  await page.keyboard.press('Escape');
  await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});
  await openWaiting();
  if (await page.$(`${sheet} [data-cmd="leave"]`)) fail('the creator is offered Leave battle');
  if ((await page.textContent(`${sheet} .ew-invitecode`)).trim() !== cancelCode) fail('the waiting battle does not show its code');
  log('waiting window'); await shot('13-waiting');
  await page.click(`${sheet} [data-cmd="cancel"]`);
  await page.waitForSelector('.ew-choice');
  log('cancel asked'); await shot('14-cancel-asked');
  await answer(false);
  await page.waitForSelector('.ew-choice', { state: 'detached' });
  if (!(await page.$(`${sheet} [data-cmd="cancel"]`))) fail('answering No closed the battle\'s window');
  await page.keyboard.press('Escape');
  await page.waitForSelector(sheet, { state: 'detached' }).catch(() => {});
  if ((await waitingCards()) !== 1) fail('answering No did not keep the battle');
  await openWaiting();
  await page.click(`${sheet} [data-cmd="cancel"]`);
  await answer(true);
  await page.waitForSelector(sheet, { state: 'detached', timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => /Battle cancelled/.test(document.body.textContent ?? ''));
  if ((await waitingCards()) !== 0) fail('the cancelled battle is still listed');
  log('cancelled'); await shot('15-cancelled');
  await switchTo('ann@example.test');
  const refused = await lookup(cancelCode);
  if (!/cancelled by its creator/.test(refused) || (await page.$(`${sheet} [data-cmd="join"]`))) fail(`the cancelled code shows ${refused}`);
  log('cancelled code refused');
  await page.keyboard.press('Escape');

  await ctx.finish();
})().catch((e) => { console.error(e); process.exit(1); });
