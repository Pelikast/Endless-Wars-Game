import { GAMES, type GameId } from '@awm/engine';
import { RomError } from '@awm/rom';
import { t } from '../i18n/index.js';
import { LogoView } from '../brand/logo-view.js';
import { importRom, IMPORT_STEPS, type ImportStep } from '../rom/import.js';
import { esc, focusNav } from './dom.js';
import { consoleScale, consoleStyle } from './console.js';

interface ImportHooks {
  /** Kits were saved for a game (graphics, music, battle screen may have changed). */
  imported(game: GameId): void;
  /** The player goes on to the game. */
  done(): void;
}

/** A file to import, with its handle when the browser gave one (File System Access). */
interface PickedFile {
  file: File;
  handle?: FileSystemFileHandle;
}

type ShowOpenFilePicker = (o: object) => Promise<FileSystemFileHandle[]>;

/** Opens the system file picker; with File System Access, handles come along (the file's place is remembered). */
async function pickFiles(input: HTMLInputElement | null, multiple = true): Promise<PickedFile[] | null> {
  const picker = (window as unknown as { showOpenFilePicker?: ShowOpenFilePicker }).showOpenFilePicker;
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

/**
 * First screen when no game is on this device: the player imports their own
 * copies (file picker, drag and drop, zip), each recognised by its header, with
 * the progress of the extraction and a slot per game ticked once imported.
 */
export class ImportScreen {
  private logo: LogoView;
  private have: Set<GameId>;
  private busy: { name: string; step: ImportStep } | null = null;
  private messages: { text: string; error?: boolean }[] = [];
  private dragging = false;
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

  /** At most about a quarter of the screen's height (landscape phones). */
  private logoWidth = () => Math.min(this.root.clientWidth - 32, 83 * 6, ((innerHeight * 0.28) / 40) * 83);

  render(): void {
    if (this.closed) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.cmd;
    const step = this.busy ? IMPORT_STEPS.indexOf(this.busy.step) + 1 : 0;
    const segments = IMPORT_STEPS.map((_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('');
    const slots = GAMES.map((g) => {
      const on = this.have.has(g);
      return `<li class="ew-win ew-slot${on ? ' on' : ''}">
        <span class="ew-check" role="img" aria-label="${esc(t(on ? 'import.imported' : 'import.missing'))}"></span>
        <b>${esc(t(`gamesShort.${g}`))}</b><span class="ew-dim">${PLATFORM[g].toUpperCase()} · .${PLATFORM[g]}</span>
        <p>${esc(t(`import.brings.${g}`))}</p></li>`;
    }).join('');
    const status = this.busy
      ? `<p class="ew-status" role="status">${esc(this.busy.name)} — ${esc(t(`import.steps.${this.busy.step}`))}</p>`
      : this.messages.map((m) => `<p class="ew-status${m.error ? ' error' : ''}" role="status">${esc(m.text)}</p>`).join('');
    const ios = isIos() && !isStandalone() ? `<p class="ew-note">${esc(t('import.ios'))}</p>` : '';
    this.root.innerHTML = `<div class="ew ew-import${this.dragging ? ' dragging' : ''}" style="${consoleStyle()}">
      <div class="ew-col">
        <div class="ew-logo"></div>
        <section class="ew-win ew-intro"><p>${esc(t('import.intro'))}</p><p>${esc(t('import.intro2'))}</p></section>
        <section class="ew-win ew-drop">
          <button class="ew-btn primary" data-cmd="pick"${this.busy ? ' disabled' : ''}>${esc(t('import.pick'))}</button>
          <p class="ew-dim">${esc(t(this.dragging ? 'import.dropNow' : 'import.drop'))}</p>
          <div class="ew-progress${this.busy ? ' busy' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="${IMPORT_STEPS.length}" aria-valuenow="${step}">${segments}</div>
          ${status}
          <input type="file" class="romfile"${acceptAttr('.gba,.nds,.zip,.bin')} multiple hidden>
        </section>
        <ul class="ew-slots">${slots}</ul>
        <button class="ew-btn wide" data-cmd="continue"${this.have.size && !this.busy ? '' : ' disabled'}>${esc(t('import.continue'))}</button>
        <p class="ew-note">${esc(t('import.privacy'))}</p>${ios}
      </div></div>`;
    this.root.querySelector('.ew-logo')?.appendChild(this.logo.canvas);
    this.logo.fit(this.logoWidth());
    if (focused) this.root.querySelector<HTMLElement>(`[data-cmd="${focused}"]:not([disabled])`)?.focus();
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
        const r = await importRom({ name: file.name, bytes, ...(handle ? { handle } : {}) }, (step) => {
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
    return focusNav(this.root, key) || true;
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el) return;
    if (el.dataset.cmd === 'pick') void pickFiles(this.root.querySelector('.romfile')).then((f) => f && this.importFiles(f));
    else if (el.dataset.cmd === 'continue' && this.have.size) this.hooks.done();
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
