import type { AiLevel } from '@awm/ai';
import type { BugFixes } from '@awm/engine';
import type { RankedGame } from '../online/client.js';
import type { GameSetup } from './session.js';

/**
 * How a game starts again from its beginning (Play again, Restart): the same map, COs, levels
 * and settings with a new seed, so it is a new game and not the same one replayed. A ranked game
 * on a community map asks the server for a new run on the same map, level and CO, which issues
 * the new seed, as the game began.
 */
export type Restart = { kind: 'local'; setup: GameSetup } | { kind: 'ranked'; mapId: string; level: AiLevel; co: string | null; fixBugs: BugFixes | undefined };

export function restartOf(setup: GameSetup, ranked: RankedGame | null, seed: number): Restart {
  if (ranked) return { kind: 'ranked', mapId: ranked.ticket.mapId, level: ranked.ticket.level, co: setup.cos[0] ?? null, fixBugs: ranked.ticket.fixBugs };
  return { kind: 'local', setup: { ...setup, seed } };
}
