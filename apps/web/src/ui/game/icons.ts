/** Small pixel icons of the game's plates (hit points, fuel, ammunition, defence, capture), drawn in code. */
import { pixelUrl, UI } from '../../brand/pixels.js';
import { esc } from '../dom.js';

const HEART = ['.kk.kk.', 'khrkrrk', 'krrrrrk', 'krrrrdk', '.krrdk.', '..kdk..', '...k...'];
const DROP = ['...k...', '..khk..', '.khbbk.', 'khbbbbk', 'kbbbbdk', '.kbbdk.', '..kkk..'];
const SHELL = ['..kk...', '.khsk..', '.khsk..', '.khsk..', 'kkkkkk.', '.kbdk..', '.kkkk..'];
const STAR = ['...k...', '..khk..', 'kkkhbkk', 'khbbbdk', '.kbbbk.', '.kbkdk.', '.kk.kk.'];
const FLAG = ['kkkkk..', 'khbbbk.', 'khbbbbk', 'khbbbk.', 'kkkkk..', 'k......', 'k......'];

const RED = { h: '#f8b0a0', r: '#f85840', d: '#a82820' };
const BRASS = { h: '#f8f0a0', b: UI.brass, d: UI.brassLo };

/** CSS variables holding the icons, set on the game's interface (`.gm-ico.<name>` shows one). */
export function gameIconStyle(): string {
  const icons: Record<string, string> = {
    hp: pixelUrl(HEART, { k: UI.ink, ...RED }),
    fuel: pixelUrl(DROP, { k: UI.ink, ...BRASS }),
    ammo: pixelUrl(SHELL, { k: UI.ink, h: '#f0f0e0', s: UI.steelHi, b: UI.brass, d: UI.brassLo }),
    star: pixelUrl(STAR, { k: UI.ink, ...BRASS }),
    nostar: pixelUrl(STAR, { k: UI.ink, h: UI.steel, b: UI.steelLo, d: UI.steelLo }),
    flag: pixelUrl(FLAG, { k: UI.ink, ...BRASS }),
  };
  return Object.entries(icons)
    .map(([name, url]) => `--gm-${name}:url(${url})`)
    .join(';');
}

/** One icon, hidden from screen readers (the text beside it says the same). */
export const iconHtml = (name: 'hp' | 'fuel' | 'ammo' | 'star' | 'nostar' | 'flag') => `<i class="gm-ico ${name}" aria-hidden="true"></i>`;

/** A number with its icon, named for screen readers. */
export const statHtml = (icon: 'hp' | 'fuel' | 'ammo' | 'flag', label: string, value: number | string) =>
  `<span class="gm-stat" aria-label="${esc(`${label} ${value}`)}">${iconHtml(icon)}${esc(String(value))}</span>`;
