import { consoleScale } from './console.js';

/** The wipe still playing, cut when another starts (one transition at a time). */
let current: { el: HTMLElement; timer: number } | null = null;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The transition between two screens: a curtain of 8-pixel bands (logical
 * pixels) over the new screen, each closing by steps from top to bottom,
 * 200 ms in all. It never takes input (keys and touches reach the new screen
 * at once) and is skipped with `prefers-reduced-motion`.
 */
export function wipe(): void {
  if (typeof document === 'undefined' || reducedMotion()) return;
  if (current) {
    clearTimeout(current.timer);
    current.el.remove();
  }
  const band = 8 * consoleScale();
  const n = Math.ceil(innerHeight / band);
  const el = document.createElement('div');
  el.className = 'ew-wipe';
  el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--b', `${band}px`);
  for (let i = 0; i < n; i++) {
    const strip = document.createElement('i');
    strip.style.animationDelay = `${Math.round((i / n) * 60)}ms`;
    el.appendChild(strip);
  }
  document.body.appendChild(el);
  const timer = window.setTimeout(() => {
    el.remove();
    if (current?.el === el) current = null;
  }, 260);
  current = { el, timer };
}
