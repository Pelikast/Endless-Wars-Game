/**
 * Sizes `canvas` (a game screen of w x h pixels) at the largest whole scale that fits `el`,
 * counted in device pixels; returns the scale, unchanged sizes when it is `current`.
 */
export function fitScreen(el: HTMLElement, canvas: HTMLCanvasElement, w: number, h: number, current: number): number {
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.max(1, Math.floor(Math.min((el.clientWidth * dpr) / w, (el.clientHeight * dpr) / h)));
  if (scale === current) return scale;
  canvas.style.width = `${(w * scale) / dpr}px`;
  canvas.style.height = `${(h * scale) / dpr}px`;
  return scale;
}
