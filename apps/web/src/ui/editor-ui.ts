import { GAME_RULES, resolveRuleset, type MapDef, type Objective, type Ruleset, type StructureType, type UnitTypeId } from '@awm/engine';
import { addPlayer, mapIssues, mirrorMap, newMap, removePlayer, resizeMap, transformMap, type MapIssue, type MapTransform, type Symmetry } from '../editor/doc.js';
import { TOOLS, type Editor, type Tool } from '../editor/editor.js';
import type { SavedMap } from '../editor/store.js';
import { t } from '../i18n/index.js';
import type { BoardTheme } from '../render/theme.js';
import type { PortraitSource } from './dialogue-box.js';
import { acceptAttr } from './import-screen.js';
import { esc, focusNav, hex, setHtml } from './dom.js';
import { bannerHtml, toolsHtml, topBarHtml } from './editor/bars.js';
import { goalsHtml, newObjective, PICKED_OBJECTIVES, setEventField, setObjectiveField } from './editor/goals-panel.js';
import { fileHtml, issuesHtml, mapHtml, menuHtml, playersHtml, setMapField, setPlayerField, type MapField } from './editor/panels.js';
import { RulesPanel } from './editor/rules-panel.js';
import { TalkPanel } from './editor/talk-panel.js';
import { controlSelector, type EditorView, type Handled } from './editor/view.js';

export type EditorPanel = 'menu' | 'file' | 'map' | 'players' | 'goals' | 'talk' | 'rules' | 'issues' | null;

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

/**
 * Interface of the map editor, in HTML above the board: top bar (file,
 * undo, panels, test), bottom bar (tools and the current brush), and the
 * panels (map, players, objectives and events, dialogue, rules, problems).
 * The HTML comes from the functions and panel classes of `ui/editor/`; this
 * class holds what is on screen and turns clicks and field changes into edits.
 */
export class EditorUI {
  panel: EditorPanel = null;
  private els: Record<'top' | 'bar' | 'banner' | 'modal' | 'toast', HTMLElement>;
  private view: EditorView;
  private rules: RulesPanel;
  private talk: TalkPanel;
  private saved: SavedMap[] = [];
  /** Message at the top of the File panel (saved, import error). */
  private status = '';
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private exactCache: { key: string; rules: Ruleset } | null = null;

  constructor(
    private root: HTMLElement,
    private ed: Editor,
    private theme: BoardTheme,
    private hooks: EditorUiHooks,
  ) {
    root.innerHTML = `<header class="hud ed-top"></header><div class="ed-banner"></div><div class="ed-bar"></div><div class="modal"></div><div class="toast info"></div>`;
    const q = (c: string) => root.querySelector<HTMLElement>(`.${c}`)!;
    this.els = { top: q('ed-top'), bar: q('ed-bar'), banner: q('ed-banner'), modal: q('modal'), toast: q('toast') };
    this.view = { ed, color: (p) => this.color(p), exact: () => this.exact() };
    this.rules = new RulesPanel(this.view);
    this.talk = new TalkPanel(ed, () => hooks.portraits(), root);
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('input', this.onInput);
    root.addEventListener('focusin', this.onFocus);
    root.addEventListener('focusout', this.onFocus);
  }

  destroy(): void {
    this.talk.stopPreview();
    clearTimeout(this.toastTimer);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('focusin', this.onFocus);
    this.root.removeEventListener('focusout', this.onFocus);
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
    return player === null ? '#8a8f9c' : hex(this.theme.armyColor(this.ed.map.players[player]?.army ?? ''));
  }

  issues(): MapIssue[] {
    return mapIssues(this.ed.map, this.ed.rules());
  }

  render(): void {
    setHtml(this.els.top, topBarHtml(this.ed, this.issues()));
    setHtml(this.els.banner, bannerHtml(this.ed));
    this.els.banner.style.top = `${this.els.top.offsetHeight}px`;
    setHtml(this.els.bar, toolsHtml(this.view));
    this.renderModal();
  }

  // ---- Panels ----

  open(panel: EditorPanel): void {
    this.panel = panel;
    this.status = '';
    if (panel === 'file') {
      void this.hooks.maps().then((list) => {
        this.saved = list;
        if (this.panel === 'file') this.renderModal(true);
      });
    }
    this.render();
    this.els.modal.querySelector<HTMLElement>('button, input, select')?.focus();
  }

  close(): void {
    this.panel = null;
    this.render();
  }

  /** Opens the File panel with a message (saved, import error). */
  private showStatus(text: string): void {
    this.open('file');
    this.status = text;
    this.renderModal(true);
  }

  private panelHtml(panel: Exclude<EditorPanel, null>): string {
    switch (panel) {
      case 'menu':
        return menuHtml(this.view);
      case 'file':
        return fileHtml(this.ed, this.saved, this.status, acceptAttr('.json,application/json'));
      case 'map':
        return mapHtml(this.ed);
      case 'players':
        return playersHtml(this.view);
      case 'goals':
        return goalsHtml(this.view);
      case 'talk':
        return this.talk.html();
      case 'rules':
        return this.rules.html();
      case 'issues':
        return issuesHtml(this.ed, this.issues());
    }
  }

  /**
   * Draws the open panel; when its HTML changed, keeps the scroll position and the focused
   * control: a button or select of the panel (a select changed with the arrow keys stays
   * focused), or the panel's button matching a focused bar button. Not a text field: its
   * change comes when the focus is already leaving it (Tab, click elsewhere).
   */
  private renderModal(force = false): void {
    const modal = this.els.modal;
    if (!this.panel) {
      setHtml(modal, '');
      return;
    }
    const html = `<div class="screen" data-cmd="closeModal"><div class="box sheet ed-sheet">${this.panelHtml(this.panel)}<button data-cmd="closeModal">${esc(t('rules.close'))}</button></div></div>`;
    const scroll = modal.querySelector('.ed-sheet')?.scrollTop ?? 0;
    const active = document.activeElement as HTMLElement | null;
    const typing = active?.tagName === 'TEXTAREA' || (active instanceof HTMLInputElement && active.type !== 'checkbox');
    const focusKey = !active?.dataset || typing ? null : modal.contains(active) ? controlSelector(active) : active.dataset.cmd ? controlSelector(active, ['cmd', 'id']) : null;
    if (force) (modal as HTMLElement & { _html?: string })._html = undefined;
    if (!setHtml(modal, html)) {
      this.talk.fillTexts(modal, false);
      return;
    }
    const sheet = modal.querySelector('.ed-sheet');
    this.talk.fillTexts(modal, true);
    if (sheet) sheet.scrollTop = scroll;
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
      const el = document.activeElement as HTMLElement | null;
      // Typing in a field: only Escape leaves it.
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && key !== 'Escape') return true;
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

  // ---- Clicks ----

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || (el as HTMLButtonElement).disabled) return;
    const cmd = el.dataset.cmd ?? '';
    // The backdrop closes the panel, not clicks inside the sheet.
    if (cmd === 'closeModal' && el.classList.contains('screen') && e.target !== el) return;
    const id = el.dataset.id ?? '';
    const done =
      (cmd.startsWith('talk') ? this.talk.click(cmd, id, el) : null) ??
      this.panelClick(cmd, id) ??
      this.brushClick(cmd, id) ??
      this.fileClick(cmd, id) ??
      this.mapClick(cmd, id) ??
      this.goalsClick(cmd, id, el) ??
      this.rules.click(cmd, id);
    if (done === 'touch') this.ed.touch();
  };

  /** Panels, undo / redo, Try. */
  private panelClick(cmd: string, id: string): Handled {
    switch (cmd) {
      case 'panel':
        this.open(id as EditorPanel);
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

  /** Tools, brushes and the selection's commands (bottom bar). */
  private brushClick(cmd: string, id: string): Handled {
    const ed = this.ed;
    const owner = id === '' ? null : Number(id);
    switch (cmd) {
      case 'tool':
        ed.setTool(id as Tool);
        return 'touch';
      case 'terrain':
        ed.terrain = id as typeof ed.terrain;
        if (ed.terrain === 'hq' && ed.owner === null) ed.owner = 0;
        return 'touch';
      case 'owner':
        ed.owner = owner;
        return 'touch';
      case 'fill':
        ed.fill = !ed.fill;
        return 'touch';
      case 'touchPaint':
        ed.touchPaint = !ed.touchPaint;
        return 'touch';
      case 'copy':
        ed.copy();
        return 'done';
      case 'cut':
        ed.cut();
        return 'done';
      case 'paste':
        if (ed.pasting) ed.cancel();
        else ed.startPaste();
        return 'done';
      case 'clearArea':
        ed.clearSelection();
        return 'done';
      case 'unitType':
        ed.unitType = id as UnitTypeId;
        return 'touch';
      case 'unitOwner':
        ed.unitOwner = Number(id);
        return 'touch';
      case 'structure':
        ed.structure = id as StructureType;
        return 'touch';
      case 'structureOwner':
        ed.structureOwner = owner;
        return 'touch';
      case 'facing':
        ed.facing = id as typeof ed.facing;
        return 'touch';
      case 'unload':
        ed.unload(Number(id));
        return 'done';
      case 'aiTarget':
        ed.startAiTargetPick();
        return 'done';
    }
    return null;
  }

  /** File panel: save, export, import, publish, quit, new map, my maps. */
  private fileClick(cmd: string, id: string): Handled {
    switch (cmd) {
      case 'save':
        void this.hooks.save().then(() => this.showStatus(t('editor.saved')));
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
        const w = this.sizeField('newW', this.ed.map.width);
        const h = this.sizeField('newH', this.ed.map.height);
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
      case 'deleteMap':
        if (!confirm(t('editor.confirmDelete'))) return 'done';
        void this.hooks.remove(id).then(() => this.open('file'));
        return 'done';
    }
    return null;
  }

  /** A width or height typed in a panel; an empty field keeps `current` (instead of the smallest size). */
  private sizeField(cls: string, current: number): number {
    const v = this.root.querySelector<HTMLInputElement>(`.${cls}`)?.value.trim() ?? '';
    return v === '' ? current : Number(v);
  }

  /** Map and Players panels. */
  private mapClick(cmd: string, id: string): Handled {
    const ed = this.ed;
    switch (cmd) {
      case 'resize': {
        const w = this.sizeField('resW', ed.map.width);
        const h = this.sizeField('resH', ed.map.height);
        if (ed.edit((m) => (w !== m.width || h !== m.height ? resizeMap(m, w, h) : false))) this.hooks.resized();
        return 'touch';
      }
      case 'transform':
        ed.edit((m) => transformMap(m, id as MapTransform));
        if (id === 'rotateCW') this.hooks.resized();
        return 'touch';
      case 'mirror':
        ed.edit((m) => mirrorMap(m, id as Symmetry));
        return 'touch';
      case 'fog':
        ed.edit((m) => {
          m.fog = !m.fog;
        });
        return 'touch';
      case 'landscape':
        ed.edit((m) => {
          if (id === 'normal') delete m.landscape;
          else m.landscape = id as typeof m.landscape;
        });
        return 'touch';
      case 'weather':
        ed.edit((m) => {
          if (id === 'clear') delete m.weather;
          else m.weather = id as typeof m.weather;
        });
        return 'touch';
      case 'addPlayer':
        ed.edit(addPlayer);
        return 'touch';
      case 'removePlayer':
        if (!confirm(t('editor.confirmRemovePlayer'))) return 'done';
        // Objectives and events may be dropped or renumbered: leave picking and the event layer.
        if (ed.edit((m) => removePlayer(m, Number(id)))) {
          ed.pick = null;
          ed.layer = null;
        }
        return 'touch';
    }
    return null;
  }

  /** Goals panel (objectives, events) and the banner's Done buttons. */
  private goalsClick(cmd: string, id: string, el: HTMLElement): Handled {
    const ed = this.ed;
    const num = Number(id);
    switch (cmd) {
      case 'who': {
        const p = Number(el.dataset.player);
        ed.edit((m) => {
          const player = m.players[p];
          if (!player) return false;
          player.ai = id.startsWith('computer');
        });
        return 'touch';
      }
      case 'addObjective': {
        const type = id as Objective['type'];
        ed.edit((m) => {
          (m.objectives ??= []).push(newObjective(ed, type));
        });
        if (PICKED_OBJECTIVES.includes(type)) {
          ed.pick = { kind: 'objective', index: (ed.map.objectives?.length ?? 0) - 1 };
          this.close();
          return 'done';
        }
        return 'touch';
      }
      case 'removeObjective':
        ed.removeObjective(num);
        return 'touch';
      case 'pick':
        ed.pick = { kind: 'objective', index: num };
        this.close();
        return 'done';
      case 'endPick': {
        // Back to the goals panel after picking an objective's tiles; a unit's target needs no panel.
        const objective = ed.pick?.kind === 'objective';
        ed.pick = null;
        if (!objective) return 'touch';
        this.open('goals');
        return 'done';
      }
      case 'addEvent':
        ed.edit((m) => {
          (m.events ??= []).push({ day: 2, player: 0, kind: 'reinforcements' });
        });
        return 'touch';
      case 'removeEvent':
        ed.edit((m) => {
          if (!m.events?.[num]) return false;
          m.events.splice(num, 1);
          if (!m.events.length) delete m.events;
        });
        ed.layer = null;
        return 'touch';
      case 'layer':
        ed.layer = num;
        ed.setTool('unit');
        this.close();
        ed.touch();
        return 'done';
      case 'endLayer':
        ed.layer = null;
        this.open('goals');
        return 'done';
    }
    return null;
  }

  // ---- Fields ----

  private onChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const ed = this.ed;
    const d = el.dataset;
    if (el instanceof HTMLInputElement && el.classList.contains('mapfile')) {
      const file = el.files?.[0];
      if (file) void this.hooks.importFile(file).then((err) => (err ? this.showStatus(err) : this.close()));
      return;
    }
    const value = el.value;
    if (d.set === 'unitHp') ed.unitHp = Number(value);
    else if (d.set === 'unitOrder') ed.setUnitOrder(value === '' ? null : Number(value));
    else if (d.map) {
      const field = d.map as MapField;
      ed.edit((m) => setMapField(m, field, value));
    } else if (d.player !== undefined && d.pf) {
      const i = Number(d.player);
      const field = d.pf;
      ed.edit((m) => setPlayerField(m, i, field, value));
    } else if (d.obj !== undefined && d.of) {
      const i = Number(d.obj);
      const field = d.of;
      ed.edit((m) => setObjectiveField(m, i, field, value));
    } else if (d.ev !== undefined && d.ef) {
      const i = Number(d.ev);
      const field = d.ef;
      ed.edit((m) => setEventField(m, i, field, value));
    } else if (!this.talk.change(d, value, (el as HTMLInputElement).checked) && !this.rules.change(d, value)) return;
    ed.touch();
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
