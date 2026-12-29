import { describe, expect, it } from 'vitest';
import type { GameId } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Controller } from '../src/game/controller.js';
import { mainMenuItems } from '../src/game/main-menu.js';
import { Session } from '../src/game/session.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { damageRows, damageSheetHtml } from '../src/ui/game/damage-sheet.js';
import { coEntries, windowKey } from '../src/ui/game/reference-sheets.js';
import { infoHtml } from '../src/ui/game/sheets.js';
import type { GameView } from '../src/ui/game/view.js';

setLanguage('en');

function start(base: GameId = 'awds', cos: [string | null, string | null] = [null, null], tagCos?: [string | null, string | null]) {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base, cos, ...(tagCos ? { tagCos } : {}), seed: 1 });
  const ctrl = new Controller(session);
  ctrl.tap(0, 0); // dismiss the "day 1" screen
  const view: GameView = { ctrl, color: () => '#f85840', num: new Intl.NumberFormat('en'), picture: (type) => `data:${type}` };
  return { session, ctrl, view };
}

describe('damage page', () => {
  it('gives the best weapon each way, for every unit of the rules', () => {
    const { rules } = start('aw1').session;
    const rows = damageRows(rules, 'tank');
    expect(rows).toHaveLength(Object.keys(rules.units).length);
    const against = (type: string) => rows.find((r) => r.type === type);
    // The machine gun beats the cannon on infantry; the cannon beats it on tanks.
    expect(against('infantry')?.dealt).toEqual({ weapon: 'secondary', chart: 75 });
    expect(against('tank')?.dealt).toEqual({ weapon: 'primary', chart: 55 });
    expect(against('fighter')?.dealt).toBeNull();
    expect(against('infantry')?.taken).toEqual({ weapon: 'secondary', chart: 5 });
  });

  it('says that a unit without a weapon has none, and keeps only what it takes', () => {
    const { rules } = start('aw2').session;
    const html = damageSheetHtml(rules, 'apc', (u) => `data:${u}`);
    expect(html).toContain(t('damage.unarmed', { unit: t('units.apc') }));
    expect(html).not.toContain(t('damage.dealt'));
    expect(html).toContain(t('damage.taken'));
    expect(damageSheetHtml(rules, 'tank', (u) => `data:${u}`)).toContain(t('damage.dealt'));
  });

  it('is offered on the info sheet only where a unit is seen', () => {
    const { session, view } = start();
    const u = session.state.units[0]!;
    expect(infoHtml(view, u.x, u.y)).toContain('data-cmd="damage"');
    expect(infoHtml(view, 0, 0)).not.toContain('data-cmd="damage"');
  });
});

describe('COs of a game', () => {
  it('adds one entry to the game menu when an army has a CO, watching too', () => {
    const none = start().session;
    expect(mainMenuItems(none).map((i) => i.id)).not.toContain('cos');
    const some = start('awds', [null, 'awds:andy']).session;
    expect(mainMenuItems(some).map((i) => i.id)).toContain('cos');
    expect(mainMenuItems(some, true).map((i) => i.id)).toEqual(['cos', 'settings', 'exit']);
  });

  it('lists each army’s CO, then its tag partner', () => {
    const { view } = start('awds', ['awds:andy', 'awds:max'], ['awds:eagle', null]);
    expect(coEntries(view).map((e) => [e.co.id, e.owner, e.back, e.partner?.id])).toEqual([
      ['andy', 0, false, 'eagle'],
      ['eagle', 0, true, 'andy'],
      ['max', 1, false, undefined],
    ]);
  });

  it('takes B / Escape to close and ← → to change CO', () => {
    const done: string[] = [];
    const root = { querySelector: () => null } as Partial<HTMLElement> as HTMLElement;
    const key = (k: string) => windowKey(root, k, () => done.push('close'), (dir) => done.push(`step ${dir}`));
    expect(['Escape', 'ArrowLeft', 'PageDown'].map(key)).toEqual([true, true, true]);
    expect(done).toEqual(['close', 'step -1', 'step 1']);
  });
});
