import { createGame, GAME_RULES, resolveRuleset, type GameState, type MapDef, type Ruleset, type UnitTypeId } from '@awm/engine';
import { newActor, newTurn, type Actor, type Turn } from '../../src/ds/context.js';
import { buildThreat } from '../../src/ds/threat.js';
import { map } from '../maps.js';

/** A game on a text map, its Dual Strike turn, and an actor for any unit (threat maps built). */
export interface Board {
  s: GameState;
  rules: Ruleset;
  t: Turn;
  actor: (id: number) => Actor;
}

export function board(rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}): Board {
  const m = map(rows, units, extra);
  const rules = resolveRuleset(m.rules, GAME_RULES);
  const s = createGame(m, rules, 1);
  const t = newTurn(s, rules);
  return {
    s, rules, t,
    actor: (id) => {
      const a = newActor(t, s.units.find((u) => u.id === id)!);
      buildThreat(a);
      return a;
    },
  };
}

export const idx = (b: Board, x: number, y: number) => y * b.s.width + x;
