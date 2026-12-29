/**
 * The preview of something to play that has a leaderboard (pure): who fights around the minimap, the name
 * and facts, then the three best. A mission of the campaigns and a previous challenge of the day.
 */
import type { MapDef } from '@awm/engine';
import { minimapHtml } from '../render/thumbnail.js';
import { esc } from './dom.js';
import { matchupHtml, matchupLayout, miniRoom, type Portrait, type Sides } from './matchup.js';
import { podiumHtml, type PodiumRow } from './podium.js';
import { minimapTile } from './setup/layout.js';
import type { Box } from './widgets/parts.js';

/** Height of the name and the facts, one line each. */
const TEXT_ROWS = 20;
/** Height of the leaderboard's caption and its three lines. */
const BOARD_ROWS = 40;

export interface PreviewLook {
  /** The preview window's box, frame included. */
  box: Box;
  /** Device pixels per logical pixel. */
  scale: number;
  armyColor(army: string): number;
  portrait: Portrait;
}

export interface MatchupPreview {
  /** Who plays and where; null while the map is read. */
  fight: { sides: Sides; map: MapDef } | null;
  /** The name's line and the facts' line (html). */
  name: string;
  facts: string;
  /** Null without a leaderboard: the map takes its room. */
  board: { caption: string; rows: readonly PodiumRow[] | string | null } | null;
  /** The row keeps all the room it may take, so that what is under it does not move when the map arrives. */
  holdRow?: boolean;
}

export function matchupPreviewHtml(p: MatchupPreview, look: PreviewLook): string {
  const { box } = look;
  const room = box.h - 16 - TEXT_ROWS - (p.board ? BOARD_ROWS : 0);
  let row = '';
  if (p.fight) {
    const { sides, map } = p.fight;
    const layout = matchupLayout(sides, { target: 36, room }, look.scale);
    const tile = minimapTile(map, { w: miniRoom(layout, box.w - 16), h: room - 2 });
    row = matchupHtml(sides, layout, minimapHtml(map, tile), look);
  }
  if (p.holdRow) row = `<div class="ew-mslot" style="--room:${room}">${row}</div>`;
  const podium = p.board ? `<p class="ew-dim ew-pboard">${esc(p.board.caption)}</p>${podiumHtml(p.board.rows)}` : '';
  return `${row}${p.name}${p.facts}${podium}`;
}
