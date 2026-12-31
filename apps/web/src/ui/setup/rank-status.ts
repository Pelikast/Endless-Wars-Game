/**
 * What the setup window says of the mission's leaderboard (pure): whether the game as set up counts for it
 * (`missionRunLevel` alone decides), in a few words above the buttons, and whether it can be sent at once.
 */
import { missionRunLevel, type MissionContent } from '@awm/online';
import { unrankedChanges, type UnrankedChange } from '../../game/setup-changes.js';
import { gameSetup, type SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import type { MissionRunState } from '../../online/mission-runs.js';
import { matchRuleLabel } from './match-rules.js';

export interface RankStatus {
  ranked: boolean;
  /** The short line above the buttons. */
  text: string;
  /** What keeps the game off the leaderboard; empty when it counts. */
  changes: readonly UnrankedChange[];
}

/** What becomes of a game started now that cannot be sent at once (signed out, offline), or null when it can. */
export function stateNote(state: MissionRunState): string | null {
  return state === 'ready' ? null : t(state === 'offline' ? 'missionBoard.offline' : 'missionBoard.signIn');
}

function causeText(d: SetupDraft, change: UnrankedChange): string {
  switch (change.kind) {
    case 'who':
    case 'co':
    case 'tag':
    case 'freeCo':
      return t(`ranking.cause.${change.kind}`, { army: armyName(d.map.players[change.player]?.army ?? '') });
    case 'rule':
      return t('ranking.cause.rule', { rule: matchRuleLabel(change.rule) });
    case 'levels':
    case 'boardLevel':
    case 'luckLock':
      return t(`ranking.cause.${change.kind}`);
  }
}

export function rankStatus(d: SetupDraft, content: MissionContent, state: MissionRunState): RankStatus {
  if (missionRunLevel(gameSetup(d, 0), content)) {
    return { ranked: true, text: t(`ranking.${state === 'ready' ? 'ranked' : state}`), changes: [] };
  }
  const changes = unrankedChanges(d, content);
  const [first] = changes;
  const text = !first ? t('ranking.unranked') : changes.length === 1 ? t('ranking.because', { cause: causeText(d, first) }) : t('ranking.several', { n: changes.length });
  return { ranked: false, text, changes };
}
