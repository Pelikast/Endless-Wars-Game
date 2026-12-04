/**
 * The board's whole-map control, at the bottom right with the HD-2D camera's orb (alone in that
 * corner on the classic board): the whole map, or back to the close view. A console window
 * button with a pixel icon, drawn in code and scaled by whole device pixels.
 */
import { frameUrl, pixelCanvas, UI } from '../brand/pixels.js';
import { t } from '../i18n/index.js';
import type { Zoom } from '../render/camera.js';

/** How a board starts: close on a touch screen (a fingertip must hit a tile), the whole map with a mouse. */
export const startZoom = (): Zoom => (matchMedia('(pointer: coarse)').matches ? 'close' : 'whole');

/** Four corners pointing out round a small map: show the whole map. */
const WHOLE = [
  'bbbbb....bbbbb',
  'bbbbb....bbbbb',
  'bb..........bb',
  'bb..........bb',
  'bb..........bb',
  '.....pppp.....',
  '.....pppp.....',
  '.....pppp.....',
  '.....pppp.....',
  'bb..........bb',
  'bb..........bb',
  'bb..........bb',
  'bbbbb....bbbbb',
  'bbbbb....bbbbb',
];
/** A magnifying glass with a plus: back to the close view. */
const CLOSE = [
  '....ppp.......',
  '..pp...pp.....',
  '.p.......p....',
  '.p...b...p....',
  'p....b....p...',
  'p..bbbbb..p...',
  'p....b....p...',
  '.p...b...p....',
  '.p.......p....',
  '..pp...ppbb...',
  '....ppp...bb..',
  '...........bb.',
  '............bb',
  '..............',
];
/** The button's size in art pixels (the window frame's 9 slices, `frameUrl`), and where the 14-pixel icon sits in it. */
const SIZE = 24;
const ICON_AT = 5;

/** `rows` in a `SIZE`-pixel square at `ICON_AT`, with a 1-pixel shadow down and right (the light comes from the top left). */
function iconRows(rows: readonly string[]): string[] {
  const at = (x: number, y: number) => rows[y - ICON_AT]?.[x - ICON_AT] ?? '.';
  const pixel = (x: number, y: number) => {
    const ch = at(x, y);
    return ch !== '.' ? ch : at(x - 1, y - 1) !== '.' ? 's' : '.';
  };
  return Array.from({ length: SIZE }, (_, y) => Array.from({ length: SIZE }, (_, x) => pixel(x, y)).join(''));
}

const KEY = { b: UI.brass, p: '#f0f0e0', s: UI.ink };

/**
 * CSS pixels the corner's controls take from the screen's right edge, with a fingertip's slack (a
 * tap lands on a button a few pixels away): the orb (12 + 80, `style.css`), or the button alone
 * (12 + 48, `board.css`).
 */
export const cornerReach = (orb: boolean): number => (orb ? 100 : 68);

export class ZoomButton {
  readonly el = document.createElement('button');
  private readonly whole = pixelCanvas(iconRows(WHOLE), KEY);
  private readonly close = pixelCanvas(iconRows(CLOSE), KEY);
  /** What is shown, to touch the DOM only on a change (`update` runs every frame). */
  private readonly shown = { on: false, whole: false, orb: false, dpr: 0 };

  constructor(host: HTMLElement, press: () => void) {
    this.el.type = 'button';
    this.el.className = 'board-zoom';
    this.el.dataset.cmd = 'wholeMap';
    this.el.hidden = true;
    this.el.style.backgroundImage = `url(${frameUrl()})`;
    this.el.addEventListener('click', press);
    host.append(this.el);
  }

  /**
   * Shows the control (`on`: something to switch, nothing of the interface over the board), its
   * icon for what a press does (`whole`: the whole map is on screen, a press goes close), beside
   * the orb or in its place (`orb`).
   */
  update(on: boolean, whole: boolean, orb: boolean): void {
    const dpr = window.devicePixelRatio || 1;
    const was = this.shown;
    if (was.on === on && was.whole === whole && was.orb === orb && was.dpr === dpr) return;
    Object.assign(was, { on, whole, orb, dpr });
    this.el.hidden = !on;
    if (!on) return;
    // Whole device pixels per art pixel, about two CSS pixels: a 48-pixel button.
    const unit = Math.max(1, Math.round(2 * dpr)) / dpr;
    this.el.style.setProperty('--zoom-unit', `${unit}px`);
    this.el.classList.toggle('with-orb', orb);
    const icon = whole ? this.close : this.whole;
    if (this.el.firstChild !== icon) this.el.replaceChildren(icon);
    const label = t(whole ? 'board.closeView' : 'board.wholeMap');
    this.el.setAttribute('aria-label', label);
    this.el.title = label;
  }

  destroy(): void {
    this.el.remove();
  }
}
