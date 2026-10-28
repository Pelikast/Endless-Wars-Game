import { backgroundUrl, checkUrl, cursorUrl, frameUrl, UI } from '../brand/pixels.js';

/** Pixels per logical pixel for the console-style screens: 2 on phones, 3 on large screens. */
export function consoleScale(): number {
  return typeof innerWidth === 'number' && innerWidth >= 900 && innerHeight >= 700 ? 3 : 2;
}

/** CSS variables of the console-style screens: scale and the pixel images drawn in code. */
export function consoleStyle(): string {
  return [
    `--s:${consoleScale()}`,
    `--ew-frame:url(${frameUrl()})`,
    `--ew-frame-hi:url(${frameUrl(UI.plateHi)})`,
    `--ew-bg:url(${backgroundUrl()})`,
    `--ew-check:url(${checkUrl(false)})`,
    `--ew-check-on:url(${checkUrl(true)})`,
    `--ew-cursor:url(${cursorUrl()})`,
    `--ew-cursor-l:url(${cursorUrl('left')})`,
    `--ew-cursor-u:url(${cursorUrl('up')})`,
    `--ew-cursor-d:url(${cursorUrl('down')})`,
  ].join(';');
}
