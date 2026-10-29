/**
 * Keeps the page itself from scrolling. Everything sits in a fixed box over the whole window, yet
 * iOS still scrolls the document now and then (a focused button, a turn of the phone in the
 * installed app); its taps then land away from what is drawn, so any such scroll is undone.
 */
export function pinPage(): void {
  const reset = () => {
    if (scrollX || scrollY) scrollTo(0, 0);
    for (const el of [document.documentElement, document.body]) {
      if (el.scrollTop || el.scrollLeft) el.scrollTo(0, 0);
    }
  };
  for (const type of ['scroll', 'resize', 'orientationchange']) addEventListener(type, reset, { passive: true });
  visualViewport?.addEventListener('resize', reset);
  visualViewport?.addEventListener('scroll', reset);
}
