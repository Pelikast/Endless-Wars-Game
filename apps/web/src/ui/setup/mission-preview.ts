/**
 * A mission's preview on the campaign screen (pure): who fights around the minimap, the name and facts,
 * then the leaderboard's three best.
 */
import type { AiLevel } from '@awm/ai';
import type { Profile } from '@awm/online';
import type { RomMission } from '@awm/rom';
import type { SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc } from '../dom.js';
import { matchupHtml, matchupLayout, matchupSides, miniRoom, type Portrait } from '../matchup.js';
import { missionPodium, podiumHtml } from '../podium.js';
import type { Box } from '../widgets/parts.js';
import { minimapTile } from './layout.js';
import type { PodiumEntries } from './mission-podiums.js';
import { missionPreviewText } from './mission-rows.js';
import { factsHtml } from './preview.js';

/** Height of the name and the facts, one line each. */
const TEXT_ROWS = 20;
/** Height of the leaderboard's caption and its three lines. */
const BOARD_ROWS = 40;

export interface MissionPreviewLook {
  /** The preview window's box, frame included. */
  box: Box;
  /** Device pixels per logical pixel. */
  scale: number;
  armyColor(army: string): number;
  portrait: Portrait;
  /** Null for a map without a leaderboard: the map takes its room. */
  board: { level: AiLevel; fixBugs: boolean; entries: PodiumEntries; me: Profile | null } | null;
}

export function missionPreviewHtml(m: RomMission, draft: SetupDraft, look: MissionPreviewLook): string {
  const { box, board } = look;
  // Partners fight only where the rules have tag battles.
  const players = draft.map.players.map((p, i) => ({ army: p.army, team: p.team, co: draft.cos[i] ?? null, tagCo: draft.base === 'awds' ? (draft.tagCos[i] ?? null) : null }));
  const sides = matchupSides(players);
  const room = box.h - 16 - TEXT_ROWS - (board ? BOARD_ROWS : 0);
  const layout = matchupLayout(sides, { target: 36, room }, look.scale);
  const tile = minimapTile(m.map, { w: miniRoom(layout, box.w - 16), h: room - 2 });
  const text = missionPreviewText(m);
  let podium = '';
  if (board) {
    const caption = [t('missionBoard.open'), t(`aiLevels.${board.level}`), ...(board.fixBugs ? [t('setup.bugsFixed')] : [])].join(' · ');
    const entries = typeof board.entries === 'string' || !board.entries ? board.entries : missionPodium(board.entries, board.me);
    podium = `<p class="ew-dim ew-pboard">${esc(caption)}</p>${podiumHtml(entries)}`;
  }
  return `${matchupHtml(sides, layout, minimapHtml(m.map, tile), look)}<p class="ew-pname">${esc(text.name)}</p>${factsHtml(m.map, text)}${podium}`;
}
