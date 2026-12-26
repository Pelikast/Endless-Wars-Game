import { GAMES, type GameId } from '@awm/engine';
import { RomError } from '@awm/rom';
import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import { importRom, IMPORT_STEPS, type ImportStep } from '../rom/import.js';
import type { LanguageWish } from '../rom/language.js';
import { esc, focusNav } from './dom.js';
import { consoleScale, consoleStyle } from './console.js';

interface ImportHooks {
  /** Kits were saved for a game (graphics, music, battle screen may have changed). */
  imported(game: GameId): void;
  /** The player goes on to the game. */
  done(): void;
  /** What decides the language the games' texts are read in (the settings). */
  wish(): LanguageWish;
  /** The page "How do I get my game's file?" opened or closed: the browser's Back closes it too. */
  howto(open: boolean): void;
}

/** A file to import, with its handle when the browser gave one (File System Access). */
interface PickedFile {
  file: File;
  handle?: FileSystemFileHandle;
}

type ShowOpenFilePicker = (o: object) => Promise<FileSystemFileHandle[]>;

/** Opens the system file picker; with File System Access, handles come along (the file's place is remembered). */
async function pickFiles(input: HTMLInputElement | null, multiple = true): Promise<PickedFile[] | null> {
  const picker = (window as Window & { showOpenFilePicker?: ShowOpenFilePicker }).showOpenFilePicker;
  if (!picker) {
    input?.click();
    return null;
  }
  try {
    const handles = await picker({
      multiple,
      types: [{ description: 'ROM', accept: { 'application/octet-stream': ['.gba', '.nds', '.zip'] } }],
    });
    return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
  } catch (e) {
    // Cancelled; or refused (some browsers): the plain input works everywhere.
    if ((e as DOMException)?.name !== 'AbortError') input?.click();
    return [];
  }
}

/** Files dropped on the page, with their handles where the browser offers them. */
async function droppedFiles(dt: DataTransfer): Promise<PickedFile[]> {
  type Item = DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> };
  const items = [...dt.items].filter((i) => i.kind === 'file') as Item[];
  // Every getAsFileSystemHandle call must start before the first await (the list is cleared after).
  const handles = items.map((i) => i.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null));
  const files = items.map((i) => i.getAsFile());
  const out: PickedFile[] = [];
  for (let n = 0; n < items.length; n++) {
    const h = await handles[n];
    const file = files[n];
    if (file) out.push(h?.kind === 'file' ? { file, handle: h as FileSystemFileHandle } : { file });
  }
  return out;
}

export const isIos = () =>
  typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
/** The accept attribute of a file input: iOS greys out files whose type it does not know (.gba, .nds, .sav), so it gets none there. */
export const acceptAttr = (types: string) => (isIos() ? '' : ` accept="${types}"`);
export const isStandalone = () =>
  typeof matchMedia === 'function' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true);

const PLATFORM: Record<GameId, string> = { aw1: 'gba', aw2: 'gba', awds: 'nds' };
/** The games' own names: the player must know which cartridge to copy (the rest of the interface says AW1, AW2, DS). */
const GAME_NAMES: Record<GameId, string> = { aw1: 'Advance Wars', aw2: 'Advance Wars 2: Black Hole Rising', awds: 'Advance Wars: Dual Strike' };

/** One game of the list, ticked once imported. */
function slotHtml(game: GameId, on: boolean): string {
  return `<li class="ew-slot${on ? ' on' : ''}">
    <span class="ew-check" role="img" aria-label="${esc(t(on ? 'import.imported' : 'import.missing'))}"></span>
    <b>${esc(GAME_NAMES[game])}</b><span class="ew-dim">${PLATFORM[game].toUpperCase()}</span></li>`;
}

/** The short page "How do I get my game's file?": copying one's own cartridge is the only way described. */
function howtoHtml(): string {
  const lines = (['what', 'copy', 'move', 'own'] as const).map((k) => `<p>${esc(t(`import.howto.${k}`))}</p>`).join('');
  return `<div class="ew-col ew-howtocol"><section class="ew-win ew-howto" role="dialog" aria-labelledby="ew-howto-title">
      <h1 id="ew-howto-title">${esc(t('import.howto.title'))}</h1>${lines}
    </section>
    <button class="ew-btn wide" data-cmd="back">${esc(t('mainMenu.back'))}</button></div>`;
}

/**
 * First screen when no game is on this device, so all a newcomer sees of the
 * game at first: what it is, which games' files it needs, that they stay on
 * the device, and where to tap. The player imports their own copies (file
 * picker, drag and drop, zip), each recognised by its header, with the
 * progress of the extraction and each game ticked once imported.
 */
export class ImportScreen {
  private logo: LogoView;
  private have: Set<GameId>;
  private busy: { name: string; step: ImportStep } | null = null;
  private messages: { text: string; error?: boolean }[] = [];
  private dragging = false;
  /** The page "How do I get my game's file?" is on screen instead. */
  private howto = false;
  /** Destroyed: an import still running must not draw over the next screen. */
  private closed = false;

  constructor(
    private root: HTMLElement,
    private hooks: ImportHooks,
    have: GameId[] = [],
  ) {
    this.have = new Set(have);
    this.logo = new LogoView('title', 320);
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('dragover', this.onDragOver);
    root.addEventListener('dragleave', this.onDragLeave);
    root.addEventListener('drop', this.onDrop);
    window.addEventListener('resize', this.onResize);
  }

  destroy(): void {
    this.closed = true;
    this.logo.destroy();
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('dragover', this.onDragOver);
    this.root.removeEventListener('dragleave', this.onDragLeave);
    this.root.removeEventListener('drop', this.onDrop);
    window.removeEventListener('resize', this.onResize);
    this.root.innerHTML = '';
  }

  private onResize = () => {
    this.logo.fit(this.logoWidth());
    this.root.querySelector<HTMLElement>('.ew')?.style.setProperty('--s', String(consoleScale()));
  };

  /** At most a sixth of an upright screen's height (the button to pick the files stays above the fold), a quarter of a wide one's. */
  private logoWidth = () => Math.min(this.root.clientWidth - 32, 83 * 5, ((innerHeight * (innerWidth > innerHeight ? 0.25 : 0.17)) / 40) * 83);

  render(): void {
    if (this.closed) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.cmd;
    const step = this.busy ? IMPORT_STEPS.indexOf(this.busy.step) + 1 : 0;
    const segments = IMPORT_STEPS.map((_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('');
    const status = this.busy
      ? `<p class="ew-status" role="status">${esc(this.busy.name)} — ${esc(t(`import.steps.${this.busy.step}`))}</p>`
      : this.messages.map((m) => `<p class="ew-status${m.error ? ' error' : ''}" role="status">${esc(m.text)}</p>`).join('');
    // The page "How do I get my game's file?" hides the screen rather than replacing it: the file input stays.
    this.root.innerHTML = `<div class="ew ew-import${this.dragging ? ' dragging' : ''}" style="${consoleStyle()}">
      <div class="ew-col"${this.howto ? ' hidden' : ''}>
        <div class="ew-logo"></div>
        <section class="ew-win ew-intro">
          <p class="ew-lead">${esc(t('import.what'))}</p>
          <p>${esc(t('import.need'))}</p>
          <ul class="ew-slots">${GAMES.map((g) => slotHtml(g, this.have.has(g))).join('')}</ul>
        </section>
        <section class="ew-win ew-drop">
          <button class="ew-btn primary wide" data-cmd="pick"${this.busy ? ' disabled' : ''}>${esc(t('import.pick'))}</button>
          <p class="ew-dim">${esc(t(this.dragging ? 'import.dropNow' : 'import.drop'))}</p>
          <div class="ew-progress${this.busy ? ' busy' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="${IMPORT_STEPS.length}" aria-valuenow="${step}">${segments}</div>
          ${status}
          <input type="file" class="romfile"${acceptAttr('.gba,.nds,.zip,.bin')} multiple hidden>
        </section>
        <p class="ew-note">${esc(t('import.privacy'))}</p>
        <button class="ew-link" data-cmd="howto">${esc(t('import.howto.title'))}</button>
        <button class="ew-btn wide" data-cmd="continue"${this.have.size && !this.busy ? '' : ' disabled'}>${esc(t('import.continue'))}</button>
      </div>${this.howto ? howtoHtml() : ''}</div>`;
    this.root.querySelector('.ew-logo')?.appendChild(this.logo.canvas);
    this.logo.fit(this.logoWidth());
    if (focused) this.root.querySelector<HTMLElement>(`[data-cmd="${focused}"]:not([disabled])`)?.focus();
  }

  /** Opens or closes the page "How do I get my game's file?" (the focus goes to its button, then back to the link). */
  showHowto(open: boolean): void {
    this.howto = open;
    this.hooks.howto(open);
    this.render();
    this.root.querySelector<HTMLElement>(open ? '[data-cmd="back"]' : '[data-cmd="howto"]')?.focus();
  }

  /** Imports files one after the other. */
  async importFiles(files: PickedFile[]): Promise<void> {
    if (this.busy || !files.length) return;
    this.messages = [];
    for (const { file, handle } of files) {
      this.busy = { name: file.name, step: 'reading' };
      this.render();
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const r = await importRom({ name: file.name, bytes, ...(handle ? { handle } : {}) }, this.hooks.wish(), (step) => {
          if (this.busy) this.busy.step = step;
          this.render();
        });
        this.have.add(r.game);
        this.hooks.imported(r.game);
        this.messages.push({ text: t('import.done', { game: t(`gamesShort.${r.game}`), n: r.missions }) });
        if (!r.kept) this.messages.push({ text: t('import.notKept'), error: true });
      } catch (e) {
        const msg = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.unknown');
        this.messages.push({ text: `${file.name} : ${msg}`, error: true });
      }
    }
    this.busy = null;
    this.render();
    if (this.have.size && !this.closed) this.root.querySelector<HTMLElement>('[data-cmd="continue"]')?.focus();
  }

  key(key: string): boolean {
    if (this.howto && (key === 'Escape' || key === 'Backspace')) {
      this.showHowto(false);
      return true;
    }
    return focusNav(this.root, key) || true;
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el) return;
    const cmd = el.dataset.cmd;
    if (cmd === 'pick') void pickFiles(this.root.querySelector('.romfile')).then((f) => f && this.importFiles(f));
    else if (cmd === 'howto' || cmd === 'back') this.showHowto(cmd === 'howto');
    else if (cmd === 'continue' && this.have.size) this.hooks.done();
  };

  private onChange = (e: Event) => {
    const el = e.target as HTMLInputElement;
    if (!el.classList.contains('romfile') || !el.files) return;
    void this.importFiles([...el.files].map((file) => ({ file })));
  };

  private onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (!this.dragging) {
      this.dragging = true;
      this.render();
    }
  };

  private onDragLeave = (e: DragEvent) => {
    if (e.relatedTarget && this.root.contains(e.relatedTarget as Node)) return;
    this.dragging = false;
    this.render();
  };

  private onDrop = (e: DragEvent) => {
    e.preventDefault();
    this.dragging = false;
    if (e.dataTransfer) void droppedFiles(e.dataTransfer).then((f) => (f.length ? this.importFiles(f) : this.render()));
  };
}
