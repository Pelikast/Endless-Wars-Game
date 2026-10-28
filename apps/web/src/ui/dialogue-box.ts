import type { DialogueLine } from '@awm/engine';
import { ARMY_ORDER, DS_COS, type BattleFace } from '@awm/rom';
import { t } from '../i18n/index.js';
import { armyName, coName } from '../names.js';
import { tilePicture } from '../render/battle-scene.js';
import { dialoguePages } from '../game/dialogues.js';

/** Characters typed per second. */
const TYPE_SPEED = 45;
const SOLDIER_FIRST = 28;

/** The Dual Strike event picture number of a line's face ("awds:rachel", "soldier:blackHole"). */
export function facePicture(face: string): number | null {
  const [kind, id] = face.split(':') as [string, string | undefined];
  if (kind === 'soldier') {
    const a = ARMY_ORDER.indexOf(id ?? '');
    return a >= 0 ? SOLDIER_FIRST + a : null;
  }
  const co = (DS_COS as readonly (string | null)[]).indexOf((id ?? '').replace(/2$/, ''));
  return co > 0 ? co : null;
}

export function speakerName(face: string): string {
  const [kind, id] = face.split(':');
  return kind === 'soldier' ? t('dialogue.soldier', { army: armyName(id ?? '') }) : coName(face);
}

/**
 * The dialogue window over the board: the speaker's portrait (with its mood), their name and the
 * text typed out. A tap, click, A / Enter shows the whole page, then the next; "Skip" or B /
 * Escape ends the scene.
 */
export class DialogueBox {
  readonly el: HTMLDivElement;
  private face: HTMLDivElement;
  private name: HTMLDivElement;
  private text: HTMLDivElement;
  private pages: string[] = [];
  private page = 0;
  private shown = 0;
  private line: DialogueLine | null = null;

  constructor(
    private portraits: (BattleFace | null)[] | null,
    private hooks: { next(): void; skip(): void },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'dialogue';
    this.el.innerHTML = `<div class="dialogue-box"><div class="dialogue-face"></div><div class="dialogue-body"><div class="dialogue-name"></div><div class="dialogue-text"></div></div><button class="dialogue-skip" type="button"></button></div>`;
    this.face = this.el.querySelector('.dialogue-face')!;
    this.name = this.el.querySelector('.dialogue-name')!;
    this.text = this.el.querySelector('.dialogue-text')!;
    const skip = this.el.querySelector<HTMLButtonElement>('.dialogue-skip')!;
    skip.textContent = t('dialogue.skip');
    skip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.hooks.skip();
    });
    this.el.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.advance();
    });
  }

  show(line: DialogueLine): void {
    this.line = line;
    this.pages = dialoguePages(line.text);
    this.page = 0;
    this.shown = 0;
    this.el.classList.toggle('right', !!line.right);
    this.name.textContent = speakerName(line.face);
    this.face.replaceChildren();
    const pic = facePicture(line.face);
    const p = pic !== null ? this.portraits?.[pic] : null;
    if (p) {
      const c = tilePicture(p.moods[line.mood ?? 0] ?? p.moods[0]!, 6, 6, p.palette, !!line.right);
      this.face.appendChild(c);
    } else this.face.textContent = speakerName(line.face).slice(0, 1);
    this.draw();
  }

  /** Shows the page at once, or goes on to the next page or line. */
  advance(): void {
    const page = this.pages[this.page] ?? '';
    if (this.shown < page.length) this.shown = page.length;
    else if (this.page + 1 < this.pages.length) {
      this.page++;
      this.shown = 0;
    } else {
      this.hooks.next();
      return;
    }
    this.draw();
  }

  /** Keys while the window shows: all of them are its own. */
  key(key: string): boolean {
    if (key === 'Escape' || key === 'Backspace' || key === 'x') this.hooks.skip();
    else if (key === 'Enter' || key === ' ') this.advance();
    return true;
  }

  update(dt: number): void {
    const page = this.pages[this.page] ?? '';
    if (!this.line || this.shown >= page.length) return;
    this.shown = Math.min(page.length, this.shown + (dt / 1000) * TYPE_SPEED);
    this.draw();
  }

  private draw(): void {
    const page = this.pages[this.page] ?? '';
    const n = Math.floor(this.shown);
    this.text.textContent = page.slice(0, n);
    this.el.classList.toggle('more', n >= page.length);
  }
}
