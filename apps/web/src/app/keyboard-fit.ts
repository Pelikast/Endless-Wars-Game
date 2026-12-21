import { keepInView } from '../ui/widgets/list.js';

/**
 * How much of the layout viewport the on-screen keyboard covers at the bottom (CSS pixels). iOS
 * leaves the layout viewport whole and only shrinks the visual one; where the layout viewport
 * shrinks with the keyboard (most Android browsers) this is 0 and nothing needs doing.
 */
export function keyboardInset(layoutH: number, visualH: number, visualTop: number): number {
  return Math.max(0, Math.round(layoutH - visualH - visualTop));
}

/** Fields that open the keyboard. */
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea';

/**
 * Publishes the keyboard's height as `--ew-kb` on the page, so a panel can stop above it (the
 * editor's windows, held at the window's size, would otherwise leave the field being typed in
 * under the keyboard, most of all on a phone held sideways), and scrolls the focused field into
 * view inside its own scrolling box once the room has changed.
 */
export function fitKeyboard(): void {
  const vv = visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const reveal = () => {
    const field = document.activeElement;
    const box = field instanceof HTMLElement && field.matches(TYPED) ? field.closest<HTMLElement>('.ed-winbody') : null;
    if (box && field instanceof HTMLElement) keepInView(box, field, field.getBoundingClientRect().height);
  };
  const update = () => {
    root.style.setProperty('--ew-kb', `${keyboardInset(innerHeight, vv.height, vv.offsetTop)}px`);
    reveal();
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  // The keyboard rises just after the focus: the resize event above then reveals the field again.
  document.addEventListener('focusin', reveal);
}
