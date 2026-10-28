/** The console screen filling the whole window at a whole number of device pixels per logical pixel. */

/** Shortest side of the logical screen: a GBA screen is 160 pixels high, a Dual Strike screen 192. */
export const SHORT_SIDE = { gba: 160, nds: 192 } as const;

/** A logical screen fitted to the window: `scale` device pixels (`unit` CSS pixels) per logical pixel. */
export type Fit = { scale: number; unit: number; w: number; h: number; left: number; top: number };

/** Space the system keeps for itself on each side (notch, home bar), in logical pixels. */
export type Insets = { top: number; right: number; bottom: number; left: number };

/**
 * The logical screen covering a `viewW` x `viewH` CSS-pixel window: the
 * largest whole number of device pixels per pixel that keeps the shorter side
 * at least `short` logical pixels, the longer side taking whatever the window
 * gives (a phone held upright gets a tall screen, as a game made for it). The
 * few device pixels left over are split around it, on whole device pixels.
 */
export function fitScreen(viewW: number, viewH: number, dpr: number, short: number): Fit {
  const pw = Math.max(1, Math.round(viewW * dpr));
  const ph = Math.max(1, Math.round(viewH * dpr));
  const scale = Math.max(1, Math.floor(Math.min(pw, ph) / short));
  const w = Math.max(1, Math.floor(pw / scale));
  const h = Math.max(1, Math.floor(ph / scale));
  return { scale, unit: scale / dpr, w, h, left: Math.floor((pw - w * scale) / 2) / dpr, top: Math.floor((ph - h * scale) / 2) / dpr };
}

/** True when the screen is held upright (portrait layouts). */
export const isTall = (fit: { w: number; h: number }) => fit.h > fit.w * 1.2;

/** The safe-area insets of the page in logical pixels, read through a probe padded with `env()`. */
function readInsets(probe: HTMLElement, unit: number): Insets {
  const s = getComputedStyle(probe);
  const px = (v: string) => Math.ceil((parseFloat(v) || 0) / unit);
  return { top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft) };
}

/**
 * Keeps a logical screen fitted to the element `root` (fixed over the whole
 * window). Phones report their size late or oddly at times (an installed app
 * on iOS starting, a turn of the phone), so every signal is watched: the
 * element's own size, window resizes, the visual viewport and the
 * orientation; `onChange` runs only when the fit or the insets really change.
 */
export class ViewportWatch {
  fit: Fit;
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private probe: HTMLElement;
  private observer: ResizeObserver | null = null;
  private key = '';

  constructor(
    private root: HTMLElement,
    private short: number,
    private onChange: () => void,
  ) {
    this.probe = document.createElement('i');
    this.probe.className = 'ew-safe';
    this.probe.setAttribute('aria-hidden', 'true');
    root.appendChild(this.probe);
    this.fit = this.measure();
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(this.check);
      this.observer.observe(root);
    }
    addEventListener('resize', this.check);
    addEventListener('orientationchange', this.check);
    visualViewport?.addEventListener('resize', this.check);
  }

  /** Measures again; calls `onChange` when something moved. Cheap enough for every animation frame. */
  check = (): void => {
    const before = this.key;
    this.measure();
    if (this.key !== before) this.onChange();
  };

  destroy(): void {
    this.observer?.disconnect();
    removeEventListener('resize', this.check);
    removeEventListener('orientationchange', this.check);
    visualViewport?.removeEventListener('resize', this.check);
    this.probe.remove();
  }

  private measure(): Fit {
    // The root covers the window; fall back on the window's size before it is laid out.
    const viewW = this.root.clientWidth || innerWidth;
    const viewH = this.root.clientHeight || innerHeight;
    this.fit = fitScreen(viewW, viewH, window.devicePixelRatio || 1, this.short);
    this.insets = readInsets(this.probe, this.fit.unit);
    const { fit, insets } = this;
    this.key = [fit.scale, fit.w, fit.h, fit.left, fit.top, insets.top, insets.right, insets.bottom, insets.left].join();
    return fit;
  }
}
