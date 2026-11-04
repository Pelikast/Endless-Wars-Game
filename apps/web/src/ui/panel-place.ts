import type { ScreenRect } from '../render/camera.js';

/**
 * Where the panel of a menu or a target's forecast may stand, in order of preference: the middle
 * of the right side, then the left one, then the corners (`style.css`, `.panel[data-place]`; a
 * phone has a sheet at the bottom or the top).
 */
export const PANEL_PLACES = ['right', 'left', 'topRight', 'topLeft', 'bottomRight', 'bottomLeft'] as const;
export type PanelPlace = (typeof PANEL_PLACES)[number];

function overlap(a: ScreenRect, b: ScreenRect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The place for the panel: where it is (`current`) while it hides none of `keep`, else the first
 * place that hides none of them, else the one that hides the least of them. Staying put keeps the
 * panel from jumping while the view moves under it.
 */
export function pickPanelPlace(places: readonly { place: PanelPlace; rect: ScreenRect }[], keep: readonly ScreenRect[], current: PanelPlace | null): PanelPlace {
  const hidden = (rect: ScreenRect) => keep.reduce((sum, k) => sum + overlap(rect, k), 0);
  const now = places.find((p) => p.place === current);
  if (now && hidden(now.rect) === 0) return now.place;
  let best: PanelPlace = places[0]?.place ?? 'right';
  let least = Infinity;
  for (const p of places) {
    const h = hidden(p.rect);
    if (h < least) {
      least = h;
      best = p.place;
    }
  }
  return best;
}
