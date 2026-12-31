/** Where the parts of the pick screens go, for any screen size (logical pixels). */
import type { Box } from '../widgets/parts.js';
import { ROW } from '../widgets/list.js';
import { isTall, type Insets } from '../viewport.js';

interface PickLayout {
  /** Back button and tabs, along the top. */
  top: Box;
  list: Box;
  preview: Box;
  /** A screen's own box above the list (`headHeight`), when it has one. */
  head: Box | null;
  /** The setup window, covering the list and the preview. */
  sheet: Box;
  /** Height of the hints plate at the bottom, safe area included. */
  plate: number;
  tall: boolean;
}

/** Gap between the windows and the screen's edges. */
const M = 4;
/** The list's share where the preview beside it holds a podium, whose one-line figures need the room. */
export const PODIUM_LIST_SHARE = 0.45;
/** The narrowest list beside a preview, and beside one with a podium (whole tiles). */
const MIN_LIST = 120;
const MIN_PODIUM_LIST = 104;
/** A list window: its frame (8 on each side) and its title row, then whole rows. */
const listHeight = (room: number) => 2 * 8 + ROW + Math.max(1, Math.floor((room - 2 * 8 - ROW) / ROW)) * ROW;
const down8 = (n: number) => Math.floor(n / 8) * 8;

/**
 * Wide: the list on the left, the preview of the chosen entry on the right.
 * Upright: the preview at the top, the list under it taking the rest.
 * `listShare`: the part of the width the list takes when wide (`PODIUM_LIST_SHARE` also lets it go narrower); `previewMax`:
 * the preview's height upright at most (a few lines of help leave the room
 * to the list). The
 * list window holds whole rows; everything keeps clear of the notch and the
 * home bar.
 * `headHeight`: a box of that height over the list upright (under the
 * preview), across the whole width over both when wide.
 */
export function pickLayout(fit: { w: number; h: number }, insets: Insets, listShare = 0.54, previewMax = 144, headHeight = 0): PickLayout {
  const plate = 13 + insets.bottom;
  const left = insets.left + M;
  const width = fit.w - insets.right - M - left;
  const top: Box = { x: left, y: insets.top + M, w: width, h: ROW };
  const y = top.y + top.h + 2;
  const room = fit.h - plate - 2 - y;
  const tall = isTall(fit);
  const headRoom = headHeight ? headHeight + 2 : 0;
  let list: Box;
  let preview: Box;
  let head: Box | null = null;
  if (tall) {
    const ph = down8(Math.min(previewMax, room * 0.42));
    preview = { x: left, y, w: width, h: ph };
    if (headHeight) head = { x: left, y: y + ph + 2, w: width, h: headHeight };
    list = { x: left, y: y + ph + 2 + headRoom, w: width, h: listHeight(room - ph - 2 - headRoom) };
  } else {
    const lw = down8(Math.max(listShare <= PODIUM_LIST_SHARE ? MIN_PODIUM_LIST : MIN_LIST, width * listShare));
    if (headHeight) head = { x: left, y, w: width, h: headHeight };
    list = { x: left, y: y + headRoom, w: lw, h: listHeight(room - headRoom) };
    preview = { x: left + lw + 2, y: list.y, w: width - lw - 2, h: list.h };
  }
  const sheet: Box = { x: left, y, w: width, h: down8(room) };
  return { top, list, preview, head, sheet, plate, tall };
}

/** Logical pixels per map tile for the preview's minimap: the largest that fits `box` (1 to 6). */
export function minimapTile(map: { width: number; height: number }, box: { w: number; h: number }, max = 6): number {
  const t = Math.floor(Math.min(box.w / Math.max(1, map.width), box.h / Math.max(1, map.height)));
  return Math.max(1, Math.min(max, t));
}
