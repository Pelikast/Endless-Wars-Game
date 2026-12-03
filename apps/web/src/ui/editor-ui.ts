import { GAME_RULES, resolveRuleset, type MapDef, type Ruleset } from '@awm/engine';
import { mapIssues, newMap, type MapIssue } from '../editor/doc.js';
import { TOOLS, type Editor } from '../editor/editor.js';
import type { SavedMap } from '../editor/store.js';
import { t } from '../i18n/index.js';
import type { PaletteArt } from '../render/palette-art.js';
import type { BoardTheme } from '../render/theme.js';
import { consoleStyle } from './console.js';
import type { PortraitSource } from './dialogue-box.js';
import { acceptAttr } from './import-screen.js';
import { focusNav, hex, setHtml } from './dom.js';
import { bannerHtml, toolsHtml, topBarHtml } from './editor/bars.js';
import { brushCommand, goalsCommand, mapCommand, type CommandContext } from './editor/commands.js';
import { fileHtml } from './editor/file-panel.js';
import { menuHtml, windowHtml, type PanelView } from './editor/frame.js';
import { goalsHtml } from './editor/goals-panel.js';
import { iconStyle } from './editor/icons.js';
import { issuesHtml, mapHtml, playersHtml } from './editor/panels.js';
import { RulesPanel } from './editor/rules-panel.js';
import { onFieldChange } from './editor/fields.js';
import { TalkPanel } from './editor/talk-panel.js';
import { confirmKey, controlSelector, type EditorView, type Handled } from './editor/view.js';

export type EditorPanel = 'menu' | 'file' | 'map' | 'players' | 'goals' | 'talk' | 'rules' | 'issues' | null;
type OpenPanel = Exclude<EditorPanel, null>;

export interface EditorUiHooks {
  /** Plays the map against the computer. */
  test(): void;
  quit(): void;
  save(): Promise<void>;
  maps(): Promise<SavedMap[]>;
  open(saved: SavedMap): void;
  remove(id: string): Promise<void>;
  /** A new map replaced the edited one (new, imported). */
  replace(map: MapDef): void;
  exportFile(): void;
  /** Shares the map online (after the same checks as Try). */
  publish(): void;
  importFile(file: File): Promise<string | null>;
  /** Map size changed: the camera refits. */
  resized(): void;
  /** Dialogue portraits from the kits read on this device. */
  portraits(): PortraitSource;
}

/** Fields being typed into: a redraw must not take their focus, and only Escape leaves them. */
const typing = (el: Element | null): boolean => el?.tagName === 'TEXTAREA' || (el instanceof HTMLInputElement && el.type !== 'checkbox');

/** Commands that ask again before acting (`<cmd>Yes` acts); dropping custom rules (`custom` `off`) too, when there are changes. */
const ASKING = new Set(['removePlayer', 'deleteMap']);

/**
 * Interface of the map editor, in the menus' console style above the board: a short top bar
 * (back, the map's name opening the ☰ menu, undo / redo, problems, Try), the bottom area (tools,
 * the palette in pictures, the brush's options) and the panels as console windows of short
 * pages. The HTML comes from `ui/editor/`; this class holds what is on screen and routes
 * clicks, keys and field changes.
 */
export class EditorUI {
  panel: EditorPanel = null;
  private els: Record<'top' | 'bar' | 'banner' | 'modal' | 'toast', HTMLElement>;
  private view: EditorView;
  private rules: RulesPanel;
  private talk: TalkPanel;
  private saved: SavedMap[] = [];
  /** The open page of each panel (`data-cmd="tab"`), kept while the editor is open. */
  private pages: Partial<Record<OpenPanel, string>> = {};
  /** The command waiting for its second press (`confirmKey`). */
  private asking: string | null = null;
  /** Message at the top of the File panel (saved, import error). */
  private status = '';
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private exactCache: { key: string; rules: Ruleset } | null = null;
  private commands: CommandContext;

  constructor(
    private root: HTMLElement,
    private ed: Editor,
    private theme: BoardTheme,
    private hooks: EditorUiHooks,
    art?: PaletteArt,
  ) {
    root.innerHTML = `<div class="ew ew-pickscreen ed-ui" style="${consoleStyle()};${iconStyle()}"><header class="ed-top"></header><div class="ed-banner"></div>
      <div class="ew-box ed-bar"></div><div class="ed-modal"></div><div class="ed-toast" role="status"></div><input type="file" class="mapfile"${acceptAttr('.json,application/json')} hidden></div>`;
    const q = (c: string) => root.querySelector<HTMLElement>(`.${c}`)!;
    this.els = { top: q('ed-top'), bar: q('ed-bar'), banner: q('ed-banner'), modal: q('ed-modal'), toast: q('ed-toast') };
    const self = this;
    this.view = {
      ed,
      art,
      color: (p) => this.color(p),
      exact: () => this.exact(),
      get asking() {
        return self.asking;
      },
    };
    this.rules = new RulesPanel(this.view);
    this.talk = new TalkPanel(ed, () => hooks.portraits(), root);
    this.commands = {
      size: (cls, current) => {
        const v = root.querySelector<HTMLInputElement>(`.${cls}`)?.value.trim() ?? '';
        return v === '' ? current : Number(v);
      },
      resized: () => hooks.resized(),
      open: (p) => this.open(p),
      close: () => this.close(),
      page: (id) => {
        if (this.panel) this.pages[this.panel] = id;
      },
    };
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('input', this.onInput);
    root.addEventListener('focusin', this.onFocus);
    root.addEventListener('focusout', this.onFocus);
    root.addEventListener('keydown', this.onFieldKey);
  }

  destroy(): void {
    this.talk.stopPreview();
    clearTimeout(this.toastTimer);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('focusin', this.onFocus);
    this.root.removeEventListener('focusout', this.onFocus);
    this.root.removeEventListener('keydown', this.onFieldKey);
    this.root.innerHTML = '';
  }

  insets(): { top: number; bottom: number } {
    return { top: this.els.top.offsetHeight + this.els.banner.offsetHeight, bottom: this.els.bar.offsetHeight };
  }

  toast(text: string): void {
    const el = this.els.toast;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  /** The exact rules (no custom changes) of the map's base and unit choices: the "original value" column. */
  private exact(): Ruleset {
    const choice = { ...this.ed.map.rules, custom: undefined };
    const key = JSON.stringify(choice);
    if (this.exactCache?.key !== key) this.exactCache = { key, rules: resolveRuleset(choice, GAME_RULES) };
    return this.exactCache.rules;
  }

  private color(player: number | null): string {
    return player === null ? '#8890b8' : hex(this.theme.armyColor(this.ed.map.players[player]?.army ?? ''));
  }

  issues(): MapIssue[] {
    return mapIssues(this.ed.map, this.ed.rules());
  }

  render(): void {
    const issues = this.issues();
    setHtml(this.els.top, topBarHtml(this.ed, issues));
    setHtml(this.els.banner, bannerHtml(this.ed));
    this.els.banner.style.top = `${this.els.top.offsetHeight}px`;
    this.renderBar();
    this.renderModal(false, issues);
  }

  /** Draws the bottom area, keeping the palette where it was scrolled to and the chosen picture in view. */
  private renderBar(): void {
    const row = () => this.els.bar.querySelector<HTMLElement>('.ed-pics');
    const before = { tool: this.els.bar.dataset.tool, left: row()?.scrollLeft ?? 0 };
    if (!setHtml(this.els.bar, toolsHtml(this.view))) return;
    const pics = row();
    if (!pics) return;
    this.els.bar.dataset.tool = this.ed.tool;
    pics.scrollLeft = before.tool === this.ed.tool ? before.left : 0;
    const on = pics.querySelector<HTMLElement>('.on');
    if (!on) return;
    const box = pics.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (r.left < box.left) pics.scrollLeft -= box.left - r.left;
    else if (r.right > box.right) pics.scrollLeft += r.right - box.right;
  }

  // ---- Panels ----

  /** Opens a panel (on `page` when given; else the page it was left on). */
  open(panel: EditorPanel, page?: string): void {
    this.panel = panel;
    this.status = '';
    this.asking = null;
    if (panel && page) this.pages[panel] = page;
    if (panel === 'file') {
      void this.hooks.maps().then((list) => {
        this.saved = list;
        if (this.panel === 'file') this.renderModal(true);
      });
    }
    this.render();
    // The close button first: a text field focused here would keep Escape and open the phone's keyboard.
    this.els.modal.querySelector<HTMLElement>('button')?.focus();
  }

  close(): void {
    this.panel = null;
    this.asking = null;
    this.render();
  }

  /** Opens the File panel with a message (saved, import error). */
  private showStatus(text: string): void {
    this.open('file');
    this.status = text;
    this.renderModal(true);
  }

  private panelView(panel: OpenPanel, issues: MapIssue[]): PanelView {
    const page = this.pages[panel];
    switch (panel) {
      case 'menu':
        return menuHtml(this.ed, issues);
      case 'file':
        return fileHtml(this.ed, this.saved, this.status, this.asking, page);
      case 'map':
        return mapHtml(this.ed, page);
      case 'players':
        return playersHtml(this.view, page);
      case 'goals':
        return goalsHtml(this.view, page);
      case 'talk':
        return { body: this.talk.html() };
      case 'rules':
        return this.rules.html(page);
      case 'issues':
        return { body: issuesHtml(this.ed, issues) };
    }
  }

  /**
   * Draws the open panel; when its HTML changed, keeps the scroll position and the focused
   * control: a button or select of the panel (a select changed with the arrow keys stays
   * focused), or the panel's button matching a focused bar button. Not a text field: its
   * change comes when the focus is already leaving it (Tab, click elsewhere).
   */
  private renderModal(force = false, issues = this.issues()): void {
    const modal = this.els.modal;
    if (!this.panel) {
      setHtml(modal, '');
      return;
    }
    const title = this.panel === 'menu' ? t('editor.title') : t(`editor.panels.${this.panel}`);
    const html = `<div class="ed-scrim" data-cmd="closeModal"></div>${windowHtml(title, this.panelView(this.panel, issues))}`;
    const scroll = modal.querySelector('.ed-winbody')?.scrollTop ?? 0;
    const active = document.activeElement as HTMLElement | null;
    const focusKey = !active?.dataset || typing(active) ? null : modal.contains(active) ? controlSelector(active) : active.dataset.cmd ? controlSelector(active, ['cmd', 'id']) : null;
    if (force) (modal as HTMLElement & { _html?: string })._html = undefined;
    if (!setHtml(modal, html)) {
      this.talk.fillTexts(modal, false);
      return;
    }
    const body = modal.querySelector('.ed-winbody');
    this.talk.fillTexts(modal, true);
    if (body) body.scrollTop = scroll;
    if (focusKey) {
      try {
        modal.querySelector<HTMLElement>(focusKey)?.focus();
      } catch {
        // Not a valid selector after all: keep the default focus.
      }
    }
  }

  /** Keys while a panel is open (arrows move between controls, Escape closes); digits pick tools on the board. */
  key(key: string): boolean {
    if (this.talk.previewOn) return this.talk.previewKey(key);
    if (this.panel) {
      const el = document.activeElement;
      // Typing in a field: only Escape leaves it.
      if (typing(el) && key !== 'Escape') return true;
      focusNav(this.els.modal, key, () => this.close());
      return true;
    }
    const tool = TOOLS[Number(key) - 1];
    if (tool) {
      this.ed.setTool(tool);
      return true;
    }
    if (key === 'Delete' && this.ed.tool === 'select') {
      this.ed.clearSelection();
      return true;
    }
    if (key === 'f') {
      this.ed.fill = !this.ed.fill;
      this.ed.touch();
      return true;
    }
    return false;
  }

  /**
   * Escape in a field of an open panel closes the panel: the page's keyboard handler leaves
   * the keys of text fields and selects alone, so they would otherwise keep the panel open.
   */
  private onFieldKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key !== 'Escape' || !this.panel || this.talk.previewOn || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    e.preventDefault();
    el.blur();
    this.close();
  };

  // ---- Clicks ----

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || (el as HTMLButtonElement).disabled) return;
    const cmd = el.dataset.cmd ?? '';
    const id = el.dataset.id ?? '';
    if (this.ask(cmd, id)) return;
    const done =
      (cmd.startsWith('talk') ? this.talk.click(cmd, id, el) : null) ??
      this.panelClick(cmd, id, el) ??
      brushCommand(this.ed, cmd, id) ??
      this.fileClick(cmd, id) ??
      mapCommand(this.ed, cmd, id, this.commands) ??
      goalsCommand(this.ed, cmd, id, el, this.commands) ??
      this.rules.click(cmd, id);
    if (done === 'touch') this.ed.touch();
  };

  /**
   * The two-step confirmation: the first press of a command that asks shows its question in
   * its place (true: nothing else to do); any other press forgets the question.
   */
  private ask(cmd: string, id: string): boolean {
    const key = confirmKey(cmd, id);
    const asks = key === 'custom:off' ? Object.keys(this.ed.map.rules.custom ?? {}).length > 0 : ASKING.has(cmd);
    const before = this.asking;
    this.asking = asks ? key : null;
    if (this.asking !== before) this.renderModal();
    return asks || cmd === 'askNo';
  }

  /** Panels and their pages, undo / redo, Try. */
  private panelClick(cmd: string, id: string, el: HTMLElement): Handled {
    switch (cmd) {
      case 'panel':
        this.open(id as EditorPanel, el.dataset.page);
        return 'done';
      case 'tab':
        if (this.panel) this.pages[this.panel] = id;
        this.renderModal();
        this.els.modal.querySelector<HTMLElement>('[data-cmd="tab"].on')?.focus();
        return 'done';
      case 'closeModal':
        this.close();
        return 'done';
      case 'undo':
        this.ed.undo();
        return 'touch';
      case 'redo':
        this.ed.redo();
        return 'touch';
      case 'test':
        this.close();
        this.hooks.test();
        return 'done';
    }
    return null;
  }

  /** File actions (☰ menu, File panel): save, export, import, publish, quit, new map, my maps. */
  private fileClick(cmd: string, id: string): Handled {
    switch (cmd) {
      case 'save':
        void this.hooks.save().then(() => this.toast(t('editor.saved')));
        return 'done';
      case 'export':
        this.hooks.exportFile();
        return 'done';
      case 'publish':
        this.close();
        this.hooks.publish();
        return 'done';
      case 'import':
        this.root.querySelector<HTMLInputElement>('.mapfile')?.click();
        return 'done';
      case 'quit':
        this.hooks.quit();
        return 'done';
      case 'newMap': {
        const w = this.commands.size('newW', this.ed.map.width);
        const h = this.commands.size('newH', this.ed.map.height);
        this.hooks.replace(newMap(w, h));
        this.close();
        return 'done';
      }
      case 'openMap': {
        const s = this.saved.find((x) => x.id === id);
        if (s) this.hooks.open(s);
        this.close();
        return 'done';
      }
      case 'deleteMapYes':
        void this.hooks.remove(id).then(() => this.open('file'));
        return 'done';
    }
    return null;
  }

  // ---- Fields ----

  private onChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el instanceof HTMLInputElement && el.classList.contains('mapfile')) {
      const file = el.files?.[0];
      el.value = '';
      if (file) void this.hooks.importFile(file).then((err) => (err ? this.showStatus(err) : this.close()));
      return;
    }
    if (onFieldChange(this.ed, el, this.talk, this.rules)) this.ed.touch();
  };

  /** Typing a dialogue line. */
  private onInput = (e: Event) => {
    const el = e.target as HTMLTextAreaElement;
    if (el.tagName === 'TEXTAREA' && el.dataset.tl) this.talk.input(el);
  };

  private onFocus = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'TEXTAREA' && el.dataset.tl) this.talk.focus(e.type === 'focusin');
  };
}
