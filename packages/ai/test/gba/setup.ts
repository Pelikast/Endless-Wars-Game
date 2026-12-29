import { applyAction, createGame, GAME_RULES, resolveRuleset, unitById, type GameState, type GbaAiProfile, type MapCargo, type MapDef, type Ruleset, type BugFixes, type UnitTypeId } from '@awm/engine';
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

export type Game = 'aw1' | 'aw2';
/** A text-map board under a game's rules; `units` as `board` takes them, or whole placements in `extra`. */
export const on = (base: Game, rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}) => board(rows, units, { rules: { base }, ...extra });
export const place = (type: UnitTypeId, owner: number, x: number, y: number, aiMode?: number, cargo?: MapCargo[]) => ({
  type, owner, x, y, ...(aiMode !== undefined ? { aiMode } : {}), ...(cargo ? { cargo } : {}),
});
export const unit = (b: Board, id: number) => b.s.units.find((u) => u.id === id)!;
/** An actor taken after the board was changed by hand. */
export const fresh = (b: Board, id: number, roll = 99): Actor => {
  const a = newActor(newTurn(b.s, b.rules, b.t.game), unit(b, id), 0);
  a.roll = roll;
  return a;
};

const rows = ['. . . . . . . . . . . . . .', '. . . . . . . . . . . . . .'];
const wooded = [rows[0]!, '. . . . . . . . . F . . . .'];

/** `drivenAway`: what differs between its cases. */
interface Scenario {
  base: 'aw1' | 'aw2';
  /** The computer's unit that decides, at (0,1). */
  actor: UnitTypeId;
  cargo: 'infantry' | 'mech';
  fixBugs?: BugFixes | false;
  fog?: boolean;
  /** One more computer Infantry, the only one near enough to see anything far off in fog. */
  scout?: [number, number];
}

/** The phantom soldier's board: the enemy soldier boards the APC at (9,1) from (8,1), the APC drives to (13,1), and the computer's turn starts. */
export function drivenAway({ base, actor, cargo, fixBugs, fog, scout }: Scenario): { b: Board; a: Actor } {
  const units: [UnitTypeId, number, number, number][] = [[actor, 0, 0, 1], [cargo, 1, 8, 1], ['apc', 1, 9, 1]];
  if (scout) units.push(['infantry', 0, ...scout]);
  // In fog the boarding tile is a wood: on open ground the computer would see it without any scout.
  const b = board(fog ? wooded : rows, units, { rules: { base }, fog: fog ?? false });
  if (fixBugs) b.s.fixBugs = fixBugs;
  applyAction(b.s, b.rules, { type: 'endTurn' });
  applyAction(b.s, b.rules, { type: 'move', unit: 2, path: [[9, 1]], then: { type: 'load' } });
  applyAction(b.s, b.rules, { type: 'move', unit: 3, path: [[10, 1], [11, 1], [12, 1], [13, 1]], then: { type: 'wait' } });
  applyAction(b.s, b.rules, { type: 'endTurn' });
  const a = newActor(newTurn(b.s, b.rules, base), unitById(b.s, 1)!, 0);
  a.roll = 99;
  return { b, a };
}
