import { describe, expect, it, vi } from 'vitest';
import { setLanguage, t } from '../src/i18n/index.js';
import { loadSettings } from '../src/settings.js';
import { optionsSheetHtml, SHEET_TABS, sheetKey, type SheetTab } from '../src/ui/game/options-sheet.js';
import { OPTION_ROWS } from '../src/ui/options-ui.js';

// The console's pixel images are drawn on a canvas, which Node has not.
vi.mock('../src/ui/console.js', () => ({ consoleStyle: () => '' }));
setLanguage('en');

/** The page of one tab, cut out of the window. */
function page(current: SheetTab): string {
  const pages = optionsSheetHtml(loadSettings(), current, '<p>REPORT</p>').split('<div class="gm-optpanel');
  const shown = pages.filter((p) => p.startsWith(' on"'));
  expect(shown).toHaveLength(1);
  return shown[0]!.split('gm-optclose')[0]!;
}

const keysOn = (tab: SheetTab) => [...page(tab).matchAll(/data-set="(\w+)"/g)].map((m) => m[1]).filter((k, i, all) => all.indexOf(k) === i);

describe('settings window during a game', () => {
  it('has every setting but the ROMs’ language on exactly one tab', () => {
    const shown = SHEET_TABS.flatMap(keysOn);
    expect(shown.sort()).toEqual(OPTION_ROWS.map((r) => r.key).filter((k) => k !== 'romLang').sort());
  });

  it('draws each tab with its settings, the report page its own', () => {
    expect(keysOn('sound')).toEqual(['music', 'sfx', 'musicSource']);
    expect(keysOn('game')).toEqual(['lang', 'aiSpeed', 'battle', 'capture', 'dialogue']);
    expect(keysOn('display')).toEqual(['board', 'art', 'camInvertX', 'camInvertY', 'fps', 'showFps']);
    expect(page('report')).toContain('<p>REPORT</p>');
    for (const tab of SHEET_TABS) {
      const html = optionsSheetHtml(loadSettings(), tab, '');
      expect(html).toContain('role="tablist"');
      expect(html).toMatch(new RegExp(`aria-selected="true" data-cmd="tab" data-id="${tab}"`));
      expect(page(tab)).toContain(`role="tabpanel" aria-label="${t(`settings.tabs.${tab}`)}"`);
      expect(html).toContain('data-cmd="closeModal"');
    }
  });

  it('changes tab with L and R, and with ← → off a setting', () => {
    expect(sheetKey('PageUp', 0, 4, true)).toEqual({ do: 'tab', dir: -1 });
    expect(sheetKey('PageDown', 3, 4, false)).toEqual({ do: 'tab', dir: 1 });
    expect(sheetKey('ArrowLeft', 3, 4, false)).toEqual({ do: 'tab', dir: -1 });
    expect(sheetKey('ArrowRight', -1, 4, false)).toEqual({ do: 'tab', dir: 1 });
  });

  it('walks the lines, steps a setting, presses a button and closes', () => {
    expect(sheetKey('ArrowDown', 3, 4, false)).toEqual({ do: 'focus', at: 0 });
    expect(sheetKey('ArrowUp', 0, 4, true)).toEqual({ do: 'focus', at: 3 });
    expect(sheetKey('ArrowUp', -1, 4, false)).toEqual({ do: 'focus', at: 3 });
    expect(sheetKey('ArrowDown', -1, 4, false)).toEqual({ do: 'focus', at: 0 });
    expect(sheetKey('ArrowLeft', 1, 4, true)).toEqual({ do: 'step', dir: -1 });
    expect(sheetKey('Enter', 1, 4, true)).toEqual({ do: 'step', dir: 1 });
    expect(sheetKey(' ', 3, 4, false)).toEqual({ do: 'press' });
    expect(sheetKey('Escape', 0, 4, true)).toEqual({ do: 'close' });
    expect(sheetKey('Backspace', 3, 4, false)).toEqual({ do: 'close' });
    expect(sheetKey('i', 0, 4, true)).toBeNull();
  });
});
