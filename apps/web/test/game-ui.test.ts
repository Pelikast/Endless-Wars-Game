import { describe, expect, it } from 'vitest';
import type { Unit } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { forecastHtml } from '../src/ui/game/forecast.js';
import { hudHtml } from '../src/ui/game/hud.js';
import { menuHtml, targetHtml } from '../src/ui/game/menus.js';
import { infoHtml } from '../src/ui/game/sheets.js';
import { tileCardHtml } from '../src/ui/game/tile-card.js';
import type { GameView } from '../src/ui/game/view.js';

setLanguage('en');

function start(cos: [string | null, string | null] = [null, null]) {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos, seed: 1 });
  const ctrl = new Controller(session);
  ctrl.tap(0, 0); // dismiss the "day 1" screen
  const pictures: string[] = [];
  const view: GameView = {
    ctrl,
    color: () => '#f85840',
    num: new Intl.NumberFormat('en'),
    picture: (type, owner) => {
      pictures.push(`${type}:${owner}`);
      return `data:${type}`;
    },
  };
  return { session, ctrl, view, pictures };
}

describe('game interface', () => {
  it('draws the top plate with its commands, disabled in the middle of an order', () => {
    const { ctrl, view } = start();
    const idle = hudHtml(view, true);
    expect(idle).toContain('data-cmd="menu"');
    expect(idle).toContain('data-cmd="endTurn"');
    expect(idle).toContain(`aria-label="${t('hud.topView')}"`);
    expect(idle).not.toMatch(/data-cmd="menu" disabled/);
    expect(hudHtml(view, false)).not.toContain('data-cmd="topView"');
    ctrl.tap(4, 3); // a unit selected
    expect(hudHtml(view, true)).toMatch(/data-cmd="menu" disabled/);
  });

  it('shows one power key, the strongest ready, once the meter is full', () => {
    const { session, view } = start(['awds:andy', null]);
    expect(hudHtml(view, false)).not.toContain('gm-cmd pow');
    session.state.players[0]!.charge = 1e6;
    const html = hudHtml(view, false);
    expect(html).toContain('data-cmd="superPower"');
    expect(html).not.toContain('data-cmd="power"');
    expect(html.match(/class="gm-star/g)?.length).toBeGreaterThan(0);
  });

  it('draws the build menu with each unit, its price, and the ones out of reach dimmed', () => {
    const { ctrl, view, pictures } = start();
    ctrl.tap(3, 2);
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.kind).toBe('build');
    if (ctrl.mode.kind !== 'menu') return;
    const html = menuHtml(view, ctrl.mode.menu);
    expect(html).toContain(`<h2 class="gm-title">${t('menu.buy')}</h2>`);
    expect(html).toContain('<img class="gm-pic" src="data:infantry"');
    expect(pictures).toContain('infantry:0');
    for (const it of ctrl.mode.menu.items) {
      const entry = html.match(new RegExp(`<button class="item[^"]*" role="menuitem" data-cmd="choose" data-id="${it.id}"[^>]*>`))?.[0] ?? '';
      expect(entry.includes(' disabled')).toBe(!it.enabled);
    }
    expect(html).toContain('data-cmd="cancel"');
  });

  it('titles the game menu and Quit’s choices, keeping their ids', () => {
    const { ctrl, view } = start();
    ctrl.openMainMenu();
    if (ctrl.mode.kind !== 'menu') throw new Error('no menu');
    expect(menuHtml(view, ctrl.mode.menu)).toContain(`>${t('menu.title')}</h2>`);
    ctrl.choose('exit');
    if (ctrl.mode.kind !== 'menu') throw new Error('no menu');
    const quit = menuHtml(view, ctrl.mode.menu);
    expect(quit).toContain(`>${t('menu.exit')}</h2>`);
    for (const id of ['resign', 'quit', 'cancel']) expect(quit).toContain(`data-id="${id}"`);
  });

  it('forecasts an attack in the target window, with Fire', () => {
    const { ctrl, view } = start();
    ctrl.tap(4, 3);
    ctrl.tap(6, 4);
    ctrl.choose('attack');
    if (ctrl.mode.kind !== 'target') throw new Error('no target');
    const html = targetHtml(view, ctrl.mode);
    expect(html).toContain('class="gm-forecast"');
    expect(html).toMatch(/<strong>\d+ %<\/strong>/);
    expect(html).toContain('data-cmd="confirm"');
    ctrl.cursor = [0, 0];
    expect(forecastHtml(view, ctrl.mode.pending.unit, 6, 4)).toBe('');
    expect(targetHtml(view, ctrl.mode)).not.toContain('data-cmd="confirm"');
  });

  it('opens the info sheet from the tile card, with the map’s rules two taps away', () => {
    const { ctrl, view } = start();
    ctrl.cursor = [4, 3];
    const card = tileCardHtml(view);
    expect(card).toContain('data-cmd="info"');
    expect(card).toContain('gm-unit');
    const sheet = infoHtml(view, 4, 3);
    expect(sheet).toContain('data-cmd="rules"');
    expect(sheet).toContain('data-cmd="closeInfo"');
    expect(sheet).toContain(t('objectives.title'));
  });

  it('shows the units aboard a transport on the plate and the sheet, hidden for an opponent in fog', () => {
    const { session, view } = start();
    const s = session.state;
    const [mine, theirs] = [s.units.find((u) => u.owner === 0)!, s.units.find((u) => u.owner === 1)!];
    const aboard = (transport: typeof mine) => {
      transport.type = 'apc';
      const rider: Unit = { ...structuredClone(transport), id: s.nextUnitId++, type: 'infantry', hp: 45, carriedBy: transport.id, cargo: [] };
      s.units.push(rider);
      transport.cargo = [rider.id];
    };
    aboard(mine);
    aboard(theirs);
    view.ctrl.cursor = [mine.x, mine.y];
    expect(tileCardHtml(view)).toContain(`aria-label="${t('info.cargo')}: Infantry, ${t('info.hp')} 5"`);
    expect(infoHtml(view, mine.x, mine.y)).toMatch(/class="gm-aboard"><li><img [^>]*src="data:infantry"/);
    view.ctrl.cursor = [theirs.x, theirs.y];
    expect(tileCardHtml(view)).toContain('gm-cargo');
    s.fog = true;
    session.view = () => ({ team: session.viewerTeam(), vis: new Uint8Array(s.tiles.length).fill(1) });
    expect(tileCardHtml(view)).not.toContain('gm-cargo');
    expect(infoHtml(view, theirs.x, theirs.y)).not.toContain('gm-aboard');
    view.ctrl.cursor = [mine.x, mine.y];
    expect(tileCardHtml(view)).toContain('gm-cargo');
  });
});
