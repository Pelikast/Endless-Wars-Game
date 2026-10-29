import type { GameId } from '@awm/engine';
import type { SceneSource } from '../brand/title-scene.js';
import { t } from '../i18n/index.js';
import type { Settings } from '../settings.js';
import { esc } from './dom.js';
import { acceptAttr, isIos, isStandalone } from './import-screen.js';
import { OPTION_ROWS, optionAbout, optionLabel, optionValue, stepOption, valueLabel, type OptionGroup, type OptionRow } from './options-ui.js';
import type { Hint } from './page.js';
import { romEntries, type RomEntry, type RomsView } from './roms-ui.js';
import { PickScreen, type ScreenHooks } from './setup/pick-screen.js';
import type { ListRow } from './widgets/list.js';

interface OptionsHooks extends ScreenHooks {
  settings(): Settings;
  change(s: Settings): void;
  roms(): RomsView;
  /** Options > ROMs commands (`romMain`, `romRe`, `romRemove`), asked first when they remove something. */
  romCommand(cmd: string, game: GameId): void;
  addRoms(files: File[]): void;
}

type Tab = OptionGroup | 'roms';
const TABS: Tab[] = ['sound', 'display', 'game', 'roms'];

/** The arrows on a setting's row: buttons of the screen (`step`), the row stays chosen. */
const arrow = (dir: 1 | -1) =>
  `<i class="ew-step" data-cmd="step" data-step="${dir}" aria-hidden="true"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></i>`;

/**
 * Options, opened from the main menu: tabs for sound, display, the game and
 * the ROMs. A setting's row shows its value between two arrows: ← → (or a
 * tap on an arrow, or A) changes it at once, the preview says what it does.
 * The ROMs tab lists the ROMs on this device, then Add; A on a ROM asks
 * what to do with it (main ROM, read again, remove).
 */
export class OptionsScreen extends PickScreen {
  private tab: Tab = 'sound';
  // Rows hold a name and a value: the list takes most of a wide screen.
  protected override listShare = 0.66;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private options: OptionsHooks,
  ) {
    super(root, platform, source, 'ew-options', options);
    this.screen.insertAdjacentHTML('beforeend', `<input type="file" class="romfile"${acceptAttr('.gba,.nds,.zip')} multiple hidden>`);
    this.el.addEventListener('change', this.onFile);
    this.refresh(0);
    this.begin();
  }

  /** Settings, texts or ROMs changed: everything is drawn again, the cursor kept. */
  render(): void {
    if (!this.gone) this.refresh(this.list.index);
  }

  private settingRows(): OptionRow[] {
    return OPTION_ROWS.filter((r) => r.group === this.tab);
  }

  private roms(): RomEntry[] {
    return romEntries(this.options.roms());
  }

  protected tabs() {
    return { tabs: TABS.map((id) => ({ id, label: t(id === 'roms' ? 'roms.title' : `settings.tabs.${id}`) })), current: this.tab };
  }

  protected pickTab(id: string): void {
    this.tab = TABS.find((tab) => tab === id) ?? 'sound';
    this.refresh(0);
  }

  protected title(): string {
    return esc(t('mainMenu.entries.options'));
  }

  protected rows(): ListRow[] {
    if (this.tab === 'roms') {
      const roms = this.roms().map((r) => ({
        html: `<span class="ew-name">${esc(t(`gamesShort.${r.game}`))}</span>${r.main ? `<span class="ew-mark">${esc(t('roms.main'))}</span>` : ''}`,
      }));
      return [...roms, { html: `<span class="ew-name ew-action">${esc(t('roms.add'))}</span>`, cmd: 'romAdd' }];
    }
    const s = this.options.settings();
    return this.settingRows().map((row) => ({
      html: `<span class="ew-name">${esc(optionLabel(row))}</span><span class="ew-pickval">${arrow(-1)}<output>${esc(valueLabel(row, optionValue(s, row)))}</output>${arrow(1)}</span>`,
      cls: 'ew-setting',
    }));
  }

  protected preview(i: number): string {
    if (this.tab !== 'roms') {
      const row = this.settingRows()[i];
      return row ? `<p class="ew-pname">${esc(optionLabel(row))}</p><p class="ew-ptext">${esc(optionAbout(row))}</p>` : '';
    }
    const { status } = this.options.roms();
    const line = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    const rom = this.roms()[i];
    if (rom) return `<p class="ew-pname">${esc(t(`games.${rom.game}`))}</p><p class="ew-ptext">${esc(rom.note)}</p>${line}`;
    const ios = isIos() && !isStandalone() ? `<p class="ew-ptext">${esc(t('import.ios'))}</p>` : '';
    return `<p class="ew-ptext">${esc(t('roms.hint'))} ${esc(t('roms.mainHint'))}</p>${ios}${line}`;
  }

  protected hints(): Hint[] {
    return this.tab === 'roms' ? ['move', 'ok', 'back', 'tabs'] : ['move', 'change', 'back', 'tabs'];
  }

  /** ← → change the chosen setting (the tabs are L / R). */
  protected override side(dir: 1 | -1): void {
    if (this.tab !== 'roms') this.step(this.list.index, dir);
  }

  protected open(i: number): void {
    if (this.tab !== 'roms') return this.step(i, 1);
    const rom = this.roms()[i];
    this.options.sound('ui:confirm');
    if (!rom) {
      this.el.querySelector<HTMLInputElement>('.romfile')?.click();
      return;
    }
    const choices = [
      ...(rom.main ? [] : [{ id: 'romMain', label: t('roms.main'), primary: true }]),
      ...(rom.kept ? [{ id: 'romRe', label: t('roms.reextract') }] : []),
      { id: 'romRemove', label: t('roms.remove') },
      { id: 'cancel', label: t('menu.cancel') },
    ];
    this.ask({ title: t(`games.${rom.game}`), text: rom.note, choices }, (id) => {
      if (id === 'romRemove') this.confirmRemove(rom.game);
      else if (id && id !== 'cancel') this.options.romCommand(id, rom.game);
    });
  }

  private confirmRemove(game: GameId): void {
    const text = t('roms.confirmRemove', { game: t(`gamesShort.${game}`) });
    this.ask({ title: t('roms.remove'), text, choices: [{ id: 'no', label: t('menu.cancel') }, { id: 'yes', label: t('roms.remove') }] }, (id) => {
      if (id === 'yes') this.options.romCommand('romRemove', game);
    });
  }

  protected override command(cmd: string, el: HTMLElement): void {
    if (cmd !== 'step') return;
    const i = Number(el.closest<HTMLElement>('[data-i]')?.dataset.i);
    if (Number.isInteger(i)) this.step(i, Number(el.dataset.step) < 0 ? -1 : 1);
  }

  private step(i: number, dir: 1 | -1): void {
    const row = this.settingRows()[i];
    if (!row) return;
    this.options.sound('ui:menuCursor');
    this.options.change(stepOption(this.options.settings(), row, dir));
    // The language may have changed: tabs, rows and preview are drawn again.
    this.refresh(i);
  }

  protected back(): void {
    this.options.back();
  }

  private onFile = (e: Event) => {
    const input = e.target as HTMLInputElement;
    if (!input.classList.contains('romfile') || !input.files?.length) return;
    this.options.addRoms([...input.files]);
    input.value = '';
  };
}
