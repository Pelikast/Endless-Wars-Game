import type { GameId } from '@awm/engine';
import type { OnlineService } from '@awm/online';
import type { SceneSource } from '../brand/title-scene.js';
import { t } from '../i18n/index.js';
import type { Settings } from '../settings.js';
import { romLanguageChoices } from '../rom/language.js';
import { Account, type SignInReturn } from './account.js';
import { esc } from './dom.js';
import { acceptAttr, isIos, isStandalone } from './import-screen.js';
import { groupLabel, optionAbout, optionLabel, optionLineHtml, optionRows, stepOption, type OptionGroup, type OptionRow } from './options-ui.js';
import { SAVE_ROWS, savePreview, saveRows, type SaveCommand, type SavesView } from './options-saves.js';
import type { Hint } from './page.js';
import { notifyAbout, notifyValueLabel, type NotifyStatus } from './notify-ask.js';
import { romEntries, type RomEntry, type RomsView } from './roms-ui.js';
import { PickScreen, type ScreenHooks } from './setup/pick-screen.js';
import { FormWindow, type FormSpec } from './widgets/form.js';
import type { ListRow } from './widgets/list.js';

interface OptionsHooks extends ScreenHooks {
  settings(): Settings;
  change(s: Settings): void;
  roms(): RomsView;
  /** Options > ROMs commands (`romMain`, `romRe`, `romRemove`), asked first when they remove something. */
  romCommand(cmd: string, game: GameId): void;
  addRoms(files: File[]): void;
  saves(): SavesView;
  /** Save tab: `saveSync` tries the cloud again, `saveExport` downloads a save file, `saveReport` writes a problem report's file, `saveReportSend` sends it. */
  saveCommand(cmd: SaveCommand): void;
  /** True where a problem report can be sent to the server. */
  canSendReport(): boolean;
  /** A save file picked to import: once read and checked, the question to ask before `apply`; null when refused (`saves().message` says why). */
  readSave(file: File): Promise<{ text: string; apply(): void } | null>;
  /** Battle notifications on this device: the last line of the main tab. */
  notify?: NotifyHooks;
  account: OnlineService;
  /** Privacy and rules, opened from the Account tab; `signIn`: the sign-in to take up again after it. */
  privacy(signIn: SignInReturn | null): void;
}

/** What Options asks of battle notifications (app/notifications.ts). */
export interface NotifyHooks {
  status(): NotifyStatus;
  /** Turns them on (the browser's prompt: called within the player's gesture) or off; resolves with the status reached. */
  set(on: boolean): Promise<NotifyStatus>;
}

type Tab = OptionGroup | 'account' | 'saves' | 'roms';
const TABS: Tab[] = ['main', 'advanced', 'account', 'saves', 'roms'];
const tabLabel = (tab: Tab) => (tab === 'account' ? t('account.tab') : tab === 'saves' ? t('saves.tab') : tab === 'roms' ? t('roms.title') : groupLabel(tab));

/** The arrows on a setting's row: buttons of the screen (`step`), the row stays chosen. */
const arrow = (dir: 1 | -1) =>
  `<i class="ew-step" data-cmd="step" data-step="${dir}" aria-hidden="true"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></i>`;

/**
 * Options, opened from the main menu: tabs for the essential settings (sound,
 * language, the game's pace and scenes), the advanced ones, the account
 * (`account.ts`), the save and the ROMs. A setting's row shows its value between two arrows: ← → (or a
 * tap on an arrow, or A) changes it at once, the preview says what it does.
 * The ROMs tab lists the ROMs on this device, then Add; A on a ROM asks
 * what to do with it (main ROM, read again, remove). The Save tab shows the
 * cloud save's status and exports or imports a save file.
 */
export class OptionsScreen extends PickScreen {
  private tab: Tab = 'main';
  // Rows hold a name and a value: the list takes most of a wide screen; upright, a few lines of help leave it the room.
  protected override listShare = 0.66;
  protected override previewMax = 80;
  private readonly account: Account;
  /** The account's window on screen. */
  private form: FormWindow | null = null;
  private unsubscribe: () => void;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private options: OptionsHooks,
  ) {
    super(root, platform, source, 'ew-options', options);
    this.screen.insertAdjacentHTML(
      'beforeend',
      `<input type="file" class="romfile"${acceptAttr('.gba,.nds,.zip')} multiple hidden><input type="file" class="progressfile"${acceptAttr('.json,application/json')} hidden>`,
    );
    this.el.addEventListener('change', this.onFile);
    this.account = new Account(options.account, {
      redraw: () => this.render(),
      sound: options.sound,
      privacy: (back) => options.privacy(back),
    });
    this.unsubscribe = options.account.onUserChange(() => this.render());
    this.refresh(0);
    this.begin();
  }

  /** The Account tab; `signIn`: with the sign-in window another screen asked for. */
  showAccount(signIn?: SignInReturn): void {
    this.pickTab('account');
    if (signIn) this.account.signIn(signIn);
  }

  /** Settings, texts, ROMs or the account changed: everything is drawn again, the cursor kept. */
  render(): void {
    if (this.gone) return;
    const spec = this.account.windowSpec();
    if (spec && this.form) return this.form.update(spec);
    if (spec) return this.openForm(spec);
    if (this.form) this.closeSheet();
    this.refresh(this.list.index);
  }

  override destroy(): void {
    this.unsubscribe();
    this.account.leave();
    super.destroy();
  }

  private openForm(spec: FormSpec): void {
    // The rows behind (signed in or out) are up to date when the window closes.
    this.refresh(this.list.index);
    this.openWindow((el) => {
      this.form = new FormWindow(el, spec, {
        step: () => {},
        press: (id, values) => this.account.press(id, values),
        close: () => this.account.close(),
        sound: this.options.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  protected override closeSheet(): void {
    this.form = null;
    super.closeSheet();
  }

  private settingRows(): OptionRow[] {
    return this.tab === 'main' || this.tab === 'advanced' ? optionRows(this.tab, romLanguageChoices(this.options.roms().records)) : [];
  }

  /** The notifications' line, after the main tab's settings; null elsewhere. */
  private notifyRow(i: number): NotifyHooks | null {
    return this.tab === 'main' && i === this.settingRows().length ? (this.options.notify ?? null) : null;
  }

  private roms(): RomEntry[] {
    return romEntries(this.options.roms());
  }

  protected tabs() {
    return { tabs: TABS.map((id) => ({ id, label: tabLabel(id) })), current: this.tab };
  }

  protected pickTab(id: string): void {
    this.tab = TABS.find((tab) => tab === id) ?? 'main';
    this.refresh(0);
  }

  protected title(): string {
    return esc(t('mainMenu.entries.options'));
  }

  /** A tab of settings: ← → step the chosen value (the other tabs open their rows with A). */
  private settingTab(): boolean {
    return this.tab === 'main' || this.tab === 'advanced';
  }

  protected rows(): ListRow[] {
    if (this.tab === 'account') return this.account.rows();
    if (this.tab === 'saves') return saveRows(this.options.saves());
    if (this.tab === 'roms') {
      const roms = this.roms().map((r) => ({
        html: `<span class="ew-name">${esc(t(`gamesShort.${r.game}`))}</span>${r.main ? `<span class="ew-mark">${esc(t('roms.main'))}</span>` : ''}`,
      }));
      return [...roms, { html: `<span class="ew-name ew-action">${esc(t('roms.add'))}</span>`, cmd: 'romAdd' }];
    }
    const s = this.options.settings();
    const rows = this.settingRows().map((row) => ({
      html: optionLineHtml(s, row, arrow),
      cls: 'ew-setting',
    }));
    const notify = this.notifyRow(rows.length);
    if (notify) {
      const value = `<span class="ew-pickval">${arrow(-1)}<output>${esc(notifyValueLabel(notify.status()))}</output>${arrow(1)}</span>`;
      rows.push({ html: `<span class="ew-name">${esc(t('notify.setting'))}</span>${value}`, cls: 'ew-setting' });
    }
    return rows;
  }

  protected preview(i: number): string {
    if (this.tab === 'account') return this.account.preview(i);
    if (this.tab === 'saves') return savePreview(i, this.options.saves());
    const notify = this.notifyRow(i);
    if (notify) return `<p class="ew-pname">${esc(t('notify.setting'))}</p><p class="ew-ptext">${esc(notifyAbout(notify.status()))}</p>`;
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
    return this.settingTab() ? ['move', 'change', 'back', 'tabs'] : ['move', 'ok', 'back', 'tabs'];
  }

  /** ← → change the chosen setting (the tabs are L / R). */
  protected override side(dir: 1 | -1): void {
    if (this.settingTab()) this.step(this.list.index, dir);
  }

  protected open(i: number): void {
    if (this.tab === 'account') return this.account.open(i);
    if (this.tab === 'saves') return this.openSave(i);
    const notify = this.notifyRow(i);
    if (notify) return this.openNotify(notify);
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

  /** A on the notifications' line: turn them on or off. */
  private openNotify(notify: NotifyHooks): void {
    const status = notify.status();
    if (status !== 'on' && status !== 'off') return;
    this.options.sound('ui:confirm');
    const choices = [
      status === 'on' ? { id: 'off', label: t('notify.off'), primary: true } : { id: 'on', label: t('notify.yes'), primary: true },
      { id: 'cancel', label: t('menu.cancel') },
    ];
    this.ask({ title: t('notify.setting'), text: notifyAbout(status), choices }, (id) => {
      if (id === 'on' || id === 'off') this.settle(notify.set(id === 'on').then(() => null));
    });
  }

  /** Draws the line again once `work` is done, and says what it gave (a text key), or that it failed. */
  private settle(work: Promise<string | null>): void {
    work
      .catch(() => 'notify.failed')
      .then((key) => {
        if (this.gone) return;
        this.render();
        if (key) this.ask({ title: t('notify.setting'), text: t(key), choices: [{ id: 'ok', label: t('notify.ok'), primary: true }] }, () => {});
      });
  }

  private openSave(i: number): void {
    const row = SAVE_ROWS[i];
    if (!row) return;
    this.options.sound('ui:confirm');
    // The cloud save waits for a sign-in: the way to it.
    if (row === 'saveSync' && this.options.saves().status === 'signedOut') return this.pickTab('account');
    if (row === 'saveImport') this.el.querySelector<HTMLInputElement>('.progressfile')?.click();
    else if (row === 'saveReport') this.askReport();
    else this.options.saveCommand(row);
    this.render();
  }

  /** Report a problem: nothing leaves the device before the player says how (sent, or a file of their own). */
  private askReport(): void {
    const choices = [
      ...(this.options.canSendReport() ? [{ id: 'saveReportSend', label: t('report.send'), primary: true }] : []),
      { id: 'saveReport', label: t('report.file') },
      { id: 'cancel', label: t('menu.cancel') },
    ];
    this.ask({ title: t('report.heading'), choices }, (id) => {
      if (id === 'saveReport' || id === 'saveReportSend') this.options.saveCommand(id);
    });
  }

  private async importSave(file: File): Promise<void> {
    const question = await this.options.readSave(file);
    if (this.gone) return;
    this.render();
    if (!question) return;
    const choices = [
      { id: 'no', label: t('menu.cancel') },
      { id: 'yes', label: t('saves.confirm'), primary: true },
    ];
    this.ask({ title: t('saves.confirmTitle'), text: question.text, choices }, (id) => {
      if (id === 'yes') question.apply();
      this.render();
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
    const notify = this.notifyRow(i);
    if (notify) {
      // ← → turn them on or off; blocked or impossible here, the preview says why.
      const status = notify.status();
      if (status !== 'on' && status !== 'off') return;
      this.options.sound('ui:menuCursor');
      this.settle(notify.set(status === 'off').then(() => null));
      return;
    }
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
    // The account window's fields report their changes here too: their text is theirs.
    if (input.type !== 'file') return;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files[0]) return;
    if (input.classList.contains('romfile')) this.options.addRoms(files);
    else void this.importSave(files[0]);
  };
}
