import type { DialogueLine } from '@awm/engine';
import { ARMY_ORDER, DS_COS, type ArtKit, type BattleFace } from '@awm/rom';
import { t } from '../i18n/index.js';
import { armyName, coName } from '../names.js';
import { tilePicture } from '../render/battle-scene.js';
import { dialoguePages, unbrokenPage } from '../game/dialogues.js';
import { gameStyle } from './game/scale.js';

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

/** Where the dialogue window finds a face's portrait. */
export type PortraitSource = (face: string) => BattleFace | null;

/**
 * Portraits from the kits read on this device: the face's own game first (AW1 and AW2 keep
 * theirs in their `ArtKit`, Dual Strike in its battle kit), then any other game that has that CO.
 */
export function portraitSource(arts: ArtKit[], ds: (BattleFace | null)[] | null): PortraitSource {
  return (face) => {
    const [game, id = ''] = face.split(':');
    const key = game === 'soldier' ? face : id.replace(/2$/, '');
    const gba = (g: string) => arts.find((k) => k.game === g)?.portraits?.[key] ?? null;
    const fromDs = () => {
      const pic = facePicture(face);
      return pic !== null ? (ds?.[pic] ?? null) : null;
    };
    const [first, second] = game === 'aw1' ? ['aw1', 'aw2'] : ['aw2', 'aw1'];
    if (game === 'awds') return fromDs() ?? gba(first) ?? gba(second);
    return gba(first) ?? fromDs() ?? gba(second);
  };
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
  /** The page being typed, as the box shows it (`laidOut`). */
  private current = '';
  private shown = 0;
  private line: DialogueLine | null = null;

  constructor(
    private portraits: PortraitSource,
    private hooks: { next(): void; skip(): void },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'dialogue';
    // The console style of the game's windows (`ui/game/game.css`).
    this.el.setAttribute('style', gameStyle());
    this.el.innerHTML = `<div class="dialogue-box" role="dialog"><div class="dialogue-face"></div><div class="dialogue-body"><div class="dialogue-name"></div><div class="dialogue-text"></div></div><button class="gm-cmd dialogue-skip" type="button"></button></div>`;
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
    this.el.classList.toggle('right', !!line.right);
    this.name.textContent = speakerName(line.face);
    this.face.replaceChildren();
    const p = this.portraits(line.face);
    const mood = p && (p.moods[line.mood ?? 0] ?? p.moods[0]);
    if (p && mood) this.face.appendChild(tilePicture(mood, 6, 6, p.palette, !!line.right));
    else this.face.textContent = speakerName(line.face).slice(0, 1);
    this.open(0);
  }

  /** Starts typing page `index` of the line. */
  private open(index: number): void {
    this.page = index;
    this.current = this.laidOut(this.pages[index] ?? '');
    this.shown = 0;
    this.draw();
  }

  /**
   * The page with the game's line breaks when its lines fit the box (measured with the page's own
   * text, before anything is typed), else without them: the box wraps it.
   */
  private laidOut(page: string): string {
    if (!page.includes('\n')) return page;
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    probe.textContent = page;
    this.text.replaceChildren(probe);
    const fits = probe.offsetWidth <= this.text.clientWidth;
    probe.remove();
    return fits ? page : unbrokenPage(page);
  }

  /** Shows the page at once, or goes on to the next page or line. */
  advance(): void {
    if (this.shown < this.current.length) {
      this.shown = this.current.length;
      this.draw();
    } else if (this.page + 1 < this.pages.length) this.open(this.page + 1);
    else this.hooks.next();
  }

  /** Keys while the window shows: all of them are its own. */
  key(key: string): boolean {
    if (key === 'Escape' || key === 'Backspace' || key === 'x') this.hooks.skip();
    else if (key === 'Enter' || key === ' ') this.advance();
    return true;
  }

  update(dt: number): void {
    if (!this.line || this.shown >= this.current.length) return;
    this.shown = Math.min(this.current.length, this.shown + (dt / 1000) * TYPE_SPEED);
    this.draw();
  }

  private draw(): void {
    const n = Math.floor(this.shown);
    this.text.textContent = this.current.slice(0, n);
    this.el.classList.toggle('more', n >= this.current.length);
  }
}
