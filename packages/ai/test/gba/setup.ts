import { createGame, GAME_RULES, resolveRuleset, type GameState, type GbaAiProfile, type MapDef, type Ruleset, type UnitTypeId } from '@awm/engine';
import { newActor, newTurn, type Actor, type Turn } from '../../src/gba/context.js';
import { DEFAULT_PROFILE } from '../../src/gba/defaults.js';
import { DsRng } from '../../src/ds/random.js';
import { map } from '../maps.js';

/** A game on a text map (AW2 rules unless `extra` says otherwise), its GBA turn, and an actor for any unit. */
export interface Board {
  s: GameState;
  rules: Ruleset;
  t: Turn;
  actor: (id: number, roll?: number) => Actor;
}

export function board(rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}): Board {
  const m = map(rows, units, { rules: { base: 'aw2' }, ...extra });
  const rules = resolveRuleset(m.rules, GAME_RULES);
  const s = createGame(m, rules, 1);
  const t = newTurn(s, rules, m.rules.base === 'aw1' ? 'aw1' : 'aw2');
  return {
    s, rules, t,
    actor: (id, roll) => {
      const a = newActor(t, s.units.find((u) => u.id === id)!, 0);
      if (roll !== undefined) a.roll = roll;
      return a;
    },
  };
}

/** The default profile with some rows (and army-wide fields) changed, for an army of a test map. */
export function profileWith(rows: Partial<Record<UnitTypeId, Partial<GbaAiProfile['rows'][UnitTypeId]>>>, army: Partial<GbaAiProfile> = {}): GbaAiProfile {
  const out: GbaAiProfile = { ...structuredClone(DEFAULT_PROFILE), ...army };
  for (const [type, row] of Object.entries(rows) as [UnitTypeId, object][]) out.rows[type] = { ...out.rows[type]!, ...row };
  return out;
}

/** Luck that always draws 0, so a forecast is the plain damage formula. */
export class NoLuck extends DsRng {
  override below(): number {
    return 0;
  }
}

export const idx = (b: Board, x: number, y: number) => y * b.s.width + x;
