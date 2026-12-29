import { canSeeUnit, playerAt, tileIndex, unitById, visibleTiles, withoutMemo, type Action, type GameEvent, type GameState, type Ruleset, type Then, type Unit } from '@awm/engine';
import { diffView } from './diff.js';
import { hideFromRivals, matchView } from './view.js';
import { HIDDEN_UNIT, type MatchStep, type Seat, type StepCause } from './types.js';

/**
 * What each seat is told of a change of the battle (docs/MATCHES.md § 4.4). The acting team sees
 * its action as played and every event; another team sees what crossed its sight: the path
 * clipped to the tiles it saw, the events about units it saw (a hidden attacker hitting its unit
 * shows the damage, not the attacker) and the diff of its own view.
 */

/** One change: the states around it, the seat that acted (null: the server, for a timeout) and what happened. */
export interface MatchChange {
  before: GameState;
  after: GameState;
  /** The `seq` the change leads to. */
  seq: number;
  actor: Seat | null;
  /** As really played (`fogTrap` applied); null for an undo. */
  action: Action | null;
  events: GameEvent[];
  cause?: StepCause;
}

/** What a seat of another team saw during a change. */
interface Sight {
  team: number;
  before: GameState;
  visBefore: Uint8Array;
  visAfter: Uint8Array;
  /** Units it held in its view before or after, or saw on their way. */
  seen: Set<number>;
}

const tileSeen = (sight: Sight, s: GameState, x: number, y: number) => {
  const i = tileIndex(s, x, y);
  return sight.visBefore[i] === 1 || sight.visAfter[i] === 1;
};

/** Whether the seat saw `unit` standing on a tile (a dived unit needs one of its units next to it, `canSeeUnit`). */
const seesAt = (sight: Sight, unit: Unit, [x, y]: [number, number]) => canSeeUnit(sight.before, sight.visBefore, sight.team, { ...unit, x, y, carriedBy: null });

/** The path a move really took: the engine's `moved` event (a fog trap stops it short), else the order's. */
const realPath = (a: Extract<Action, { type: 'move' }>, events: GameEvent[]) =>
  events.find((e): e is Extract<GameEvent, { type: 'moved' }> => e.type === 'moved' && e.unit === a.unit)?.path ?? a.path;

/** Every tile a move stood on, its start first (a path leaves the start out: a unit firing where it stands has an empty one). */
const routeOf = (unit: Unit, path: [number, number][]): [number, number][] => [[unit.x, unit.y], ...path];

/** What the seat may know of what the unit did at the end of its move. */
function seenThen(sight: Sight, then: Then, endSeen: boolean): Then {
  if (!endSeen) return { type: 'wait' };
  const s = sight.before;
  switch (then.type) {
    case 'attack':
    case 'launch':
    case 'repair':
      return tileSeen(sight, s, then.x, then.y) ? then : { type: 'wait' };
    case 'unload':
      return { ...then, drops: then.drops.filter((d) => sight.seen.has(d.unit) && tileSeen(sight, s, d.x, d.y)) };
    case 'wait':
    case 'capture':
    case 'load':
    case 'join':
    case 'supply':
    case 'dive':
    case 'surface':
    case 'explode':
    case 'engulf':
      return then;
    default:
      return unknownCase(then);
  }
}

/** The order as the seat saw it (null: nothing of it). */
function seenAction(sight: Sight, a: Action, events: GameEvent[]): Action | null {
  switch (a.type) {
    case 'move': {
      const unit = unitById(sight.before, a.unit);
      if (!unit) return null;
      const route = routeOf(unit, realPath(a, events));
      if (!route.some((t) => seesAt(sight, unit, t))) return null;
      const path = route.slice(1).filter((t) => seesAt(sight, unit, t));
      return { ...a, path, then: seenThen(sight, a.then, seesAt(sight, unit, route[route.length - 1] ?? [unit.x, unit.y])) };
    }
    case 'build':
      return tileSeen(sight, sight.before, a.x, a.y) ? a : null;
    case 'power':
    case 'tagPower':
    case 'swap':
    case 'endTurn':
    case 'resign':
    case 'timeUp':
    case 'laser':
      return a;
    default:
      return unknownCase(a);
  }
}

const hits = (sight: Sight, list: { unit: number; hp: number }[]) => list.filter((h) => sight.seen.has(h.unit));

/** The event as the seat may know it (null: nothing of it). */
function seenEvent(sight: Sight, e: GameEvent): GameEvent | null {
  const { seen, before: s } = sight;
  switch (e.type) {
    case 'moved': {
      const unit = unitById(s, e.unit);
      if (!unit || !routeOf(unit, e.path).some((t) => seesAt(sight, unit, t))) return null;
      return { ...e, path: e.path.filter((t) => seesAt(sight, unit, t)) };
    }
    case 'battle': {
      const attacker = seen.has(e.attacker);
      const defender = seen.has(e.defender);
      if (!attacker && !defender) return null;
      return {
        ...e,
        attacker: attacker ? e.attacker : HIDDEN_UNIT,
        attackerHp: attacker ? e.attackerHp : HIDDEN_UNIT,
        defender: defender ? e.defender : HIDDEN_UNIT,
        defenderHp: defender ? e.defenderHp : HIDDEN_UNIT,
      };
    }
    case 'destroyed':
    case 'built':
      return seen.has(e.unit) ? e : null;
    case 'captured':
    case 'capturing':
      return tileSeen(sight, s, e.x, e.y) ? e : null;
    case 'deployed':
      return { ...e, units: e.units.filter((u) => seen.has(u)) };
    case 'strike':
    case 'laser':
    case 'structureFired':
      return { ...e, hits: hits(sight, e.hits) };
    case 'structureHealed':
      return { ...e, units: e.units.filter((u) => seen.has(u)) };
    case 'structureHit':
      return seen.has(e.attacker) ? e : { ...e, attacker: HIDDEN_UNIT };
    case 'power':
    case 'swapped':
    case 'turn':
    case 'defeated':
    case 'gameOver':
    case 'objective':
    case 'satellite':
    case 'structureDestroyed':
      return e;
    default:
      return unknownCase(e);
  }
}

/** A new kind of action or event must be decided here before a seat is told of it. */
function unknownCase(v: never): never {
  throw new Error(`a battle step cannot redact ${JSON.stringify(v)}`);
}

/**
 * The unit a move showed crossing the seat's sight when neither of its views holds it, standing
 * where the seat first saw it (its start may be hidden).
 */
function glimpseOf(sight: Sight, a: Action, events: GameEvent[], viewIds: Set<number>): Unit[] {
  if (a.type !== 'move' || viewIds.has(a.unit)) return [];
  const unit = unitById(sight.before, a.unit);
  const first = unit && routeOf(unit, realPath(a, events)).find((t) => seesAt(sight, unit, t));
  if (!unit || !first) return [];
  const shown = { ...structuredClone(unit), x: first[0], y: first[1], cargo: [] };
  return [playerAt(sight.before, unit.owner).team === sight.team ? shown : hideFromRivals(shown)];
}

/** One step per seat of the battle (allies of the actor get its full action and events). */
export function stepsFor(change: MatchChange, rules: Ruleset): MatchStep[] {
  const { before, after, seq, actor, action, events, cause } = change;
  const actorTeam = actor === null ? null : playerAt(before, actor).team;
  return before.players.map((p): MatchStep => {
    const seat = p.index;
    const was = matchView(before, rules, seat, seq - 1);
    const now = matchView(after, rules, seat, seq);
    const base = { seq, seat, diff: diffView(was, now), ...(cause ? { cause } : {}) };
    // The computer's memory (engine gbaai.ts) is not an order: no seat is told of it.
    const order = action && withoutMemo(action);
    if (p.team === actorTeam || !before.fog) return { ...base, action: order, events };
    const viewIds = new Set([...was.state.units, ...now.state.units].map((u) => u.id));
    const sight: Sight = { team: p.team, before, visBefore: visibleTiles(before, rules, p.team), visAfter: visibleTiles(after, rules, p.team), seen: viewIds };
    const seenOrder = order && seenAction(sight, order, events);
    if (seenOrder?.type === 'move') sight.seen = new Set([...viewIds, seenOrder.unit]);
    const glimpse = order && seenOrder ? glimpseOf(sight, order, events, viewIds) : [];
    const shown = events.map((e) => seenEvent(sight, e)).filter((e): e is GameEvent => e !== null);
    return { ...base, action: seenOrder ?? null, events: shown, ...(glimpse.length ? { glimpse } : {}) };
  });
}
