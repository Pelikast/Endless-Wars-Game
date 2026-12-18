// Touch play-through on a phone, held upright (393x852) and on its side (852x393), touch screen at
// device scale 3: imports the three ROMs, reaches a campaign mission by taps only, skips its
// dialogue, then with real taps on tile centres (`window.awm.display.tileRect`) selects a unit,
// moves it, attacks with the forecast, builds on a base, opens the game menu, ends the turn and
// waits for the computer's turn; on the HD-2D board (the default) and on the classic board
// (`?dev=classic`). The state is checked at each step; any console error fails the run.
// Usage: npm run build:single -w apps/web; (cd apps/web/dist-single && python3 -m http.server 8765 &)
//        node scripts/e2e/touch.cjs http://127.0.0.1:8765 /tmp/touch   (screenshots go there, never in the repo)
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..', '..');
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'].map((f) => path.join(ROOT, 'roms', f));

// ---- What the scenario touches: the screens are being restyled, keep these few and in one place. ----
const SEL = {
  romInput: '.romfile',
  importBusy: '.ew-progress.busy',
  importDone: '.ew-progress:not(.busy)',
  importContinue: '[data-cmd="continue"]:not([disabled])',
  title: '.ew-title',
  campaign: '[data-entry="campaign"]',
  installHint: '[data-cmd="dismissBanner"]',
  mission: '.mapcard',
  play: '[data-cmd="play"]:not([disabled])',
  /** While a game is in progress, Play asks first whether to replace it: the question, then Yes. */
  replaceAsk: '.ew-sheetbar .ew-ask',
  replaceYes: '[data-cmd="replace"]',
  dialogue: '.dialogue',
  dialogueSkip: '.dialogue-skip',
  menuItem: (id) => `.menu .item[data-cmd="choose"][data-id="${id}"]:not([disabled])`,
  buildItem: '.menu.build .item[data-cmd="choose"]:not([disabled])',
  forecast: '.menu.target .gm-forecast',
  fire: '.menu.target [data-cmd="confirm"]',
  gameMenu: '[data-cmd="menu"]:not([disabled])',
  mainMenu: '.menu.main',
  menuCancel: '.menu [data-cmd="cancel"]',
  /** What covers the board for a while (a battle screen, a power's cut-in, a dialogue): a tap there skips it. */
  boardCover: '#stage > :not(canvas):not(button):not(.board-safe)',
};
/** The campaign mission played: AW1's third, Air Ace! (a base, enemies in reach on day 1). */
const MISSION = 2;
const PHONES = [
  { name: 'upright', viewport: { width: 393, height: 852 } },
  { name: 'side', viewport: { width: 852, height: 393 } },
];
const BOARDS = [
  { name: 'hd2d', query: '' },
  { name: 'classic', query: '?dev=classic' },
];

(async () => {
  const [base, out] = process.argv.slice(2);
  if (!base || !out) throw new Error('usage: node scripts/e2e/touch.cjs <base url> <screenshot folder>');
  fs.mkdirSync(out, { recursive: true });
  const errors = [];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...PHONES[0], isMobile: true, hasTouch: true, deviceScaleFactor: 3, locale: 'fr-FR' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const t0 = Date.now();
  let run = '';
  const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${run} ${s}`);
  const shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(out, `${run}-${n}.png`) }); };
  const fail = (s) => { throw new Error(`${run}: ${s}`); };

  // ---- Small helpers: taps, the game's state, waits. ----
  const tap = async (sel) => { await page.waitForSelector(sel, { timeout: 20000 }); await page.tap(sel); await page.waitForTimeout(350); };
  const game = (fn, arg) => page.evaluate(fn, arg);
  const state = () => game(() => { const c = window.awm.ctrl; const s = c.session.state; return { mode: c.mode.kind, menu: c.mode.kind === 'menu' ? c.mode.menu.kind : null, day: s.day, current: s.current, played: c.session.log.length, funds: s.players[s.current].funds }; });
  const waitFor = (fn, arg, timeout = 30000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
  /** Closes the dialogue scenes due (they take every tap); `settle` ms without one ends the wait (a scene can follow a banner). */
  const skipDialogue = async (settle = 1500) => {
    for (let quiet = 0, i = 0; quiet < settle && i < 100; i++) {
      const open = await page.$(SEL.dialogue);
      if (open) {
        quiet = 0;
        // Skip the scene; a layer without its button takes a tap to go on.
        await ((await page.$(SEL.dialogueSkip)) ?? open).tap().catch(() => {});
      } else quiet += 250;
      await page.waitForTimeout(250);
    }
  };
  /** Waits for the board to be bare: the battle screens and cut-ins over, the dialogue scenes skipped. */
  const boardBare = async () => {
    for (let i = 0; i < 4 && (await page.$(SEL.boardCover)); i++) {
      if (await page.$(SEL.dialogue)) await skipDialogue();
      else await page.waitForFunction((sel) => !document.querySelector(sel), SEL.boardCover, { timeout: 60000, polling: 100 }).catch(() => {});
    }
    if (await page.$(SEL.boardCover)) fail('something stays over the board');
  };
  /** Taps the centre of tile (x, y) on the board, after bringing it into view. */
  const tapTile = async (x, y) => {
    await boardBare();
    await game(([x, y]) => window.awm.display.ensureVisible(x, y, 2), [x, y]);
    const where = () => game(([x, y]) => {
      const r = window.awm.display.tileRect(x, y);
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      const hit = document.elementFromPoint(cx, cy);
      return { cx, cy, onBoard: !!hit && hit.tagName === 'CANVAS', hit: hit ? hit.tagName + '.' + hit.className : '' };
    }, [x, y]);
    // The camera glides there: tap once the tile stands still.
    let p = await where();
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(150);
      const q = await where();
      const still = Math.abs(q.cx - p.cx) < 0.5 && Math.abs(q.cy - p.cy) < 0.5;
      p = q;
      if (still) break;
    }
    if (!p.onBoard) fail(`tile ${x},${y} is not on the board at ${p.cx.toFixed(0)},${p.cy.toFixed(0)} (${p.hit})`);
    await page.touchscreen.tap(p.cx, p.cy);
    await page.waitForTimeout(400);
  };

  // ---- Import (the file input is the only way in), then one play-through per phone and board. ----
  await page.goto(`${base}/awm.html`);
  await page.waitForSelector(SEL.romInput, { state: 'attached', timeout: 30000 });
  await page.setInputFiles(SEL.romInput, ROMS);
  await page.waitForSelector(SEL.importBusy, { state: 'attached', timeout: 30000 }).catch(() => {});
  await page.waitForSelector(SEL.importDone, { state: 'attached', timeout: 600000 });
  await tap(SEL.importContinue);
  log('imported');

  for (const phone of PHONES) {
    for (const board of BOARDS) {
      run = `${phone.name}-${board.name}`;
      await page.setViewportSize(phone.viewport);
      await page.goto(`${base}/awm.html${board.query}`);
      await tap(SEL.title);
      // The install hint shows once over the menu of a touch browser tab.
      if (await page.$(SEL.installHint)) await tap(SEL.installHint);
      await tap(SEL.campaign);
      // The campaign page opens on the series of the first game: a tap picks the first, the next opens its missions.
      await page.waitForSelector('.ew-item', { timeout: 20000 });
      await page.waitForTimeout(400);
      await tap('.ew-item >> nth=0');
      if (!(await page.$(SEL.mission))) await tap('.ew-item >> nth=0');
      await page.waitForSelector(SEL.mission, { timeout: 20000 });
      await page.waitForTimeout(400);
      // A mission's first tap picks it, the next opens its setup (or it is open already).
      const pick = `${SEL.mission} >> nth=${MISSION}`;
      await tap(pick);
      if (!(await page.$(SEL.play))) await tap(pick);
      await shot('01-setup');
      await tap(SEL.play);
      // From the second run on, the game left behind is still in progress: Play asks before replacing it.
      await page.waitForTimeout(300);
      if (await page.$(SEL.replaceAsk)) {
        const ask = await page.textContent(SEL.replaceAsk);
        if (!/\d/.test(ask ?? '')) fail(`the replace question names no day: ${ask}`);
        await shot('01b-replace');
        await tap(SEL.replaceYes);
      }
      await waitFor(() => !!(window.awm && window.awm.ctrl));
      await page.waitForTimeout(1500);
      const hd2d = await game(() => !!window.awm.display.diorama);
      if (hd2d !== (board.name === 'hd2d')) fail(`the ${board.name} board is not on screen`);
      await skipDialogue();
      await waitFor(() => window.awm.ctrl.mode.kind === 'idle');
      log('mission on screen'); await shot('02-board');

      // Select a unit and move it: a ready unit, one of its end tiles, Wait.
      const mover = await game(() => {
        const s = window.awm.ctrl.session.state;
        const u = s.units.find((v) => v.owner === s.current && !v.done && v.carriedBy === null);
        return u && { id: u.id, x: u.x, y: u.y };
      });
      if (!mover) fail('no unit to move');
      await tapTile(mover.x, mover.y);
      const dest = await game((id) => {
        const c = window.awm.ctrl; const s = c.session.state;
        if (c.mode.kind !== 'selected' || c.mode.unit !== id) return null;
        const free = [...c.mode.ends].filter((i) => !s.units.some((v) => v.y * s.width + v.x === i));
        const i = free[free.length - 1];
        return i === undefined ? null : [i % s.width, Math.floor(i / s.width)];
      }, mover.id);
      if (!dest) fail(`tapping unit ${mover.id} did not select it`);
      await shot('03-selected');
      await tapTile(dest[0], dest[1]);
      if ((await state()).menu !== 'actions') fail(`no action menu after the move to ${dest}`);
      await shot('04-actions');
      const before = (await state()).played;
      await tap(SEL.menuItem('wait'));
      const moved = await game((id) => { const u = window.awm.ctrl.session.state.units.find((v) => v.id === id); return u && { x: u.x, y: u.y, done: u.done }; }, mover.id);
      if ((await state()).played !== before + 1 || !moved.done || moved.x !== dest[0] || moved.y !== dest[1]) fail(`the move was not played: ${JSON.stringify(moved)}`);
      log(`moved unit ${mover.id} to ${dest}`);

      // Attack with the forecast: a ready unit next to an enemy from one of its end tiles.
      const attacks = await game(() => {
        const c = window.awm.ctrl; const s = c.session.state;
        return s.units.filter((u) => u.owner === s.current && !u.done && u.carriedBy === null).map((u) => ({ id: u.id, x: u.x, y: u.y }));
      });
      let attacked = false;
      for (const a of attacks) {
        await tapTile(a.x, a.y);
        const spots = await game(() => {
          const c = window.awm.ctrl; const s = c.session.state;
          if (c.mode.kind !== 'selected') return [];
          const team = s.players[s.current].team;
          return [...c.mode.ends].map((i) => [i % s.width, Math.floor(i / s.width)])
            .filter(([x, y]) => s.units.some((v) => v.carriedBy === null && s.players[v.owner].team !== team && Math.abs(v.x - x) + Math.abs(v.y - y) === 1));
        });
        for (const [x, y] of spots.slice(0, 3)) {
          if ((await state()).mode !== 'selected') await tapTile(a.x, a.y);
          await tapTile(x, y);
          if (await page.$(SEL.menuItem('attack'))) {
            await shot('05-actions-attack');
            await tap(SEL.menuItem('attack'));
            if (!(await page.$(SEL.forecast))) fail('no forecast on the target');
            await shot('06-forecast');
            const n = (await state()).played;
            await tap(SEL.fire);
            await waitFor((n) => window.awm.ctrl.session.log.length === n + 1 && window.awm.ctrl.mode.kind === 'idle', n);
            attacked = true;
            break;
          }
          if ((await state()).mode === 'menu') await tap(SEL.menuCancel);
        }
        if (attacked) break;
        if ((await state()).mode === 'selected') await game(() => window.awm.ctrl.cancel());
      }
      if (!attacked) fail('no attack could be made');
      await boardBare();
      log('attacked'); await shot('07-attacked');

      // Build on a base: an own empty base, the first unit the funds allow.
      const baseTile = await game(() => {
        const s = window.awm.ctrl.session.state;
        const i = s.tiles.findIndex((t, i) => t.terrain === 'base' && t.owner === s.current && !s.units.some((v) => v.y * s.width + v.x === i));
        return i < 0 ? null : [i % s.width, Math.floor(i / s.width)];
      });
      if (!baseTile) fail('no empty base');
      await tapTile(baseTile[0], baseTile[1]);
      await shot('08-build');
      if ((await state()).menu !== 'build') fail(`no build menu on the base ${baseTile}`);
      const units = await game(() => window.awm.ctrl.session.state.units.length);
      await tap(SEL.buildItem);
      if ((await game(() => window.awm.ctrl.session.state.units.length)) !== units + 1) fail('nothing was built');
      log('built');

      // The game menu, then End: the computer plays its turn and hands back.
      await tap(SEL.gameMenu);
      if (!(await page.$(SEL.mainMenu))) fail('the game menu did not open');
      await shot('09-game-menu');
      const day = (await state()).day;
      await tap(SEL.menuItem('endTurn'));
      await skipDialogue();
      log('turn ended');
      const deadline = Date.now() + 240000;
      while (Date.now() < deadline) {
        await skipDialogue(250);
        const s = await state();
        if (s.current === 0 && s.day === day + 1 && (s.mode === 'idle' || s.mode === 'turnStart')) break;
        if (s.mode === 'gameOver') fail('the game ended');
        await page.waitForTimeout(500);
      }
      const after = await state();
      if (after.current !== 0 || after.day !== day + 1) fail(`the computer's turn did not end: ${JSON.stringify(after)}`);
      log(`computer played, day ${after.day}`); await shot('10-next-day');
    }
  }
  await browser.close();
  // Headless Chromium reports GPU stalls and a muted audio start as warnings: not ours.
  const bad = errors.filter((e) => !/favicon|GPU stall|AudioContext/i.test(e));
  console.log(bad.length ? `CONSOLE ERRORS (${bad.length}):\n` + bad.join('\n') : 'no console errors');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(2); });
