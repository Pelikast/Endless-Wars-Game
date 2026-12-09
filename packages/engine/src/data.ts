import type { GameId } from './ids.js';
import type { GameRules } from './rules.js';
import aw1 from '../data/aw1.json' with { type: 'json' };
import aw2 from '../data/aw2.json' with { type: 'json' };
import awds from '../data/awds.json' with { type: 'json' };

/**
 * The generated files are `GameRules` written by tools/extract, but TypeScript infers plain strings
 * for their unions: this only checks that a file is the right game's rules table before trusting it.
 */
function isGameRules(v: unknown, game: GameId): v is GameRules {
  return (
    typeof v === 'object' &&
    v !== null &&
    'game' in v &&
    v.game === game &&
    ['units', 'terrains', 'moveCharts', 'cos'].every((k) => k in v && typeof (v as Record<string, unknown>)[k] === 'object')
  );
}

function readGameRules(json: unknown, game: GameId): GameRules {
  if (!isGameRules(json, game)) throw new Error(`packages/engine/data/${game}.json is not the ${game} rules table`);
  return json;
}

/** Rules data of the three games, generated from the ROMs by tools/extract. */
export const GAME_RULES: Record<GameId, GameRules> = {
  aw1: readGameRules(aw1, 'aw1'),
  aw2: readGameRules(aw2, 'aw2'),
  awds: readGameRules(awds, 'awds'),
};
