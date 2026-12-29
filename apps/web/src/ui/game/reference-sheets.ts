/**
 * The reference windows of a game, over the board: the damage page of a unit type (opened from the
 * info sheet) and the COs' sheets (from the game menu). Their state, their HTML and their keys.
 */
import type { CoDef, UnitTypeId } from '@awm/engine';
import { t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import { coHeadHtml, coSectionsHtml } from '../co-sheet.js';
import { esc, focusNav, setHtml } from '../dom.js';
import { damageSheetHtml } from './damage-sheet.js';
import { playerAt, type GameView } from './view.js';

export interface CoEntry {
  co: CoDef;
  owner: number;
  /** The army's other CO (Dual Strike's tag). */
  partner?: CoDef;
  /** Waiting behind the front CO. */
  back: boolean;
}

/** Every CO of the game, army by army, the front one first. */
export function coEntries(v: GameView): CoEntry[] {
  return v.ctrl.session.state.players.flatMap((p) => {
    if (!p.co) return [];
    const front: CoEntry = { co: p.co, owner: p.index, back: false, ...(p.tag ? { partner: p.tag.co } : {}) };
    return p.tag ? [front, { co: p.tag.co, owner: p.index, partner: p.co, back: true }] : [front];
  });
}

const arrowHtml = (dir: 1 | -1) =>
  `<button class="gm-cmd co-arrow" data-cmd="coStep" data-id="${dir}" aria-label="${esc(t(dir < 0 ? 'coInfo.previous' : 'coInfo.next'))}"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></button>`;

/** A window over the board with its content and its bottom row; a click beside it closes it. */
function windowHtml(label: string, cls: string, content: string, buttons: string): string {
  return `<div class="gm-screen" data-cmd="closeModal"><div class="gm-win gm-sheet ${cls}" role="dialog" aria-label="${esc(label)}">${content}<div class="gm-row">${buttons}</div></div></div>`;
}

const scrollable = (el: HTMLElement | null) => (el && el.scrollHeight > el.clientHeight + 1 ? el : null);

/**
 * The keys of a window over the board: ↑ ↓ scroll its text, ← → and L R call `step` when it has one
 * (else they move between the buttons), B / Escape close it.
 */
export function windowKey(root: HTMLElement, key: string, close: () => void, step?: (dir: 1 | -1) => void): boolean {
  if (key === 'Escape' || key === 'Backspace' || key === 'x') {
    close();
    return true;
  }
  const dir = key === 'ArrowUp' || key === 'ArrowLeft' || key === 'PageUp' ? -1 : 1;
  if (step && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'PageUp' || key === 'PageDown')) {
    step(dir);
    return true;
  }
  const body = scrollable(root.querySelector<HTMLElement>('.gm-sheetbody'));
  if (body && (key === 'ArrowUp' || key === 'ArrowDown')) {
    body.scrollTop += dir * Math.max(48, body.clientHeight / 3);
    return true;
  }
  return focusNav(root, key);
}

export class ReferenceSheets {
  private unit: { type: UnitTypeId; owner: number } | null = null;
  /** The CO shown, in `coEntries`. */
  private index = 0;
  /** Faces drawn once per window (`coPortrait` paints a canvas). */
  private faces = new Map<string, string | null>();

  constructor(
    private view: GameView,
    private portrait: (face: string) => string | null,
  ) {}

  openDamage(type: UnitTypeId, owner: number): void {
    this.unit = { type, owner };
  }

  /** The COs' window opens on the CO of the army whose turn it is. */
  openCos(): void {
    const current = this.view.ctrl.session.state.current;
    this.index = Math.max(0, coEntries(this.view).findIndex((e) => e.owner === current));
    this.faces.clear();
  }

  step(dir: number): void {
    const n = coEntries(this.view).length;
    if (n) this.index = (this.index + dir + n) % n;
  }

  private face(id: string): string | null {
    if (!this.faces.has(id)) this.faces.set(id, this.portrait(id));
    return this.faces.get(id) ?? null;
  }

  private damageHtml(): string {
    const u = this.unit;
    if (!u) return '';
    const content = damageSheetHtml(this.view.ctrl.session.rules, u.type, (type) => this.view.picture(type, u.owner));
    const buttons = `<button class="gm-cmd" data-cmd="closeModal">${esc(t('damage.back'))}</button><button class="gm-cmd primary" data-cmd="closeAll">${esc(t('info.close'))}</button>`;
    return windowHtml(t('damage.title'), 'gm-damagewin', content, buttons);
  }

  private cosHtml(): string {
    const entries = coEntries(this.view);
    const e = entries[this.index] ?? entries[0];
    if (!e) return '';
    const { rules, state } = this.view.ctrl.session;
    const army = armyName(playerAt(state, e.owner).army);
    const sub = [army, t(`gamesShort.${e.co.game}`), ...(e.back ? [t('coInfo.partner')] : [])].join(' · ');
    const head = coHeadHtml(e.co, { portrait: this.face(`${e.co.game}:${e.co.id}`), sub, color: this.view.color(e.owner) });
    const many = entries.length > 1;
    const top = `<div class="co-nav">${many ? arrowHtml(-1) : ''}${head}${many ? arrowHtml(1) : ''}</div>`;
    const count = many ? `<span class="co-count">${this.index + 1} / ${entries.length}</span>` : '';
    const buttons = `${count}<button class="gm-cmd primary" data-cmd="closeModal">${esc(t('info.close'))}</button>`;
    return windowHtml(t('coInfo.title'), 'co-window', `${top}<div class="gm-sheetbody">${coSectionsHtml(e.co, rules, e.partner)}</div>`, buttons);
  }

  /** Draws the window `kind` into `root`; a new window puts the focus on Close, a redrawn one keeps its button. */
  draw(root: HTMLElement, kind: 'damage' | 'cos'): void {
    const focused = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
    const keep = focused?.dataset.cmd === 'coStep' ? `[data-cmd="coStep"][data-id="${focused.dataset.id}"]` : '.gm-cmd.primary';
    if (setHtml(root, kind === 'cos' ? this.cosHtml() : this.damageHtml())) root.querySelector<HTMLElement>(keep)?.focus({ preventScroll: true });
  }
}
