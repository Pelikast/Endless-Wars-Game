/**
 * A mission's preview on the campaign screen (pure): who fights around the minimap, the name and facts,
 * then the leaderboard's three best.
 */
import type { AiLevel } from '@awm/ai';
import type { MissionLeaderboardEntry, Profile } from '@awm/online';
import type { RomMission } from '@awm/rom';
import type { SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { matchupSides } from '../matchup.js';
import { matchupPreviewHtml, type PreviewLook } from '../matchup-preview.js';
import { missionPodium } from '../podium.js';
import { missionPreviewText } from './mission-rows.js';
import { factsHtml } from './preview.js';

/** The entries, null while they are awaited, or why they did not come. */
export type PodiumEntries = readonly MissionLeaderboardEntry[] | string | null;

export interface MissionPreviewLook extends PreviewLook {
  /** Null for a map without a leaderboard: the map takes its room. */
  board: { level: AiLevel; fixBugs: boolean; entries: PodiumEntries; me: Profile | null } | null;
}

export function missionPreviewHtml(m: RomMission, draft: SetupDraft, look: MissionPreviewLook): string {
  const { board } = look;
  // Partners fight only where the rules have tag battles.
  const players = draft.map.players.map((p, i) => ({ army: p.army, team: p.team, co: draft.cos[i] ?? null, tagCo: draft.base === 'awds' ? (draft.tagCos[i] ?? null) : null }));
  const text = missionPreviewText(m);
  let podium = null;
  if (board) {
    const caption = [t('missionBoard.open'), t(`aiLevels.${board.level}`), ...(board.fixBugs ? [t('setup.bugsFixed')] : [])].join(' · ');
    const rows = typeof board.entries === 'string' || !board.entries ? board.entries : missionPodium(board.entries, board.me);
    podium = { caption, rows };
  }
  const name = `<p class="ew-pname">${esc(text.name)}</p>`;
  return matchupPreviewHtml({ fight: { sides: matchupSides(players), map: m.map }, name, facts: factsHtml(m.map, text), board: podium }, look);
}
