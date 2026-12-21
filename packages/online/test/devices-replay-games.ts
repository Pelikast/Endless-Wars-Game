import { applyAction, type Action, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import {
  deviceGameSetup,
  ownTurn,
  playPendingTurns,
  playTurnsAfter,
  startGame,
  type DeviceCheckpoint,
  type DeviceEntry,
  type DeviceRecord,
  type DeviceTurn,
  type GameSetup,
  type MatchSettings,
  type SeatPlan,
} from '../src/index.js';
import { createDevicesMatch, joinDevicesMatch, resignDevices, submitDevicesTurn, timeoutDevices } from '../src/server.js';
import { DEMO_MAPS } from './match-games.js';
import { DEVICE_MATCH, END, SETTINGS, ok, userAt } from './devices-games.js';

/** Battles between devices played end to end through the chunk builders and the server's core, for the replay tests. */

const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'];

/** The island with `armies` armies (2 to 5): green and yellow have a base, an HQ and two units each, in the island's north, Black Hole an HQ, a base and two units in the south. */
export function islandWith(armies: number, patch: Partial<MapDef> = {}): MapDef {
  const map = structuredClone(DEMO_MAPS.island!);
  const at = (x: number, y: number) => y * map.width + x;
  map.players = ARMIES.slice(0, armies).map((army) => ({ army }));
  if (armies > 2) {
    map.tiles[at(3, 1)] = { terrain: 'base', owner: 2 };
    map.tiles[at(4, 1)] = { terrain: 'hq', owner: 2 };
    map.units.push({ type: 'infantry', owner: 2, x: 5, y: 1 }, { type: 'tank', owner: 2, x: 4, y: 2 });
  }
  if (armies > 3) {
    map.tiles[at(8, 1)] = { terrain: 'hq', owner: 3 };
    map.tiles[at(8, 2)] = { terrain: 'base', owner: 3 };
    map.units.push({ type: 'infantry', owner: 3, x: 9, y: 2 }, { type: 'tank', owner: 3, x: 8, y: 3 });
  }
  if (armies > 4) {
    map.tiles[at(6, 6)] = { terrain: 'hq', owner: 4 };
    map.tiles[at(6, 5)] = { terrain: 'base', owner: 4 };
    map.units.push({ type: 'infantry', owner: 4, x: 6, y: 4 }, { type: 'tank', owner: 4, x: 7, y: 5 });
  }
  return { ...map, ...patch };
}

/** A battle in progress: what the server keeps, the game every device starts from, the log and the position the last chunk left. */
export interface Battle {
  record: DeviceRecord;
  setup: GameSetup;
  rules: Ruleset;
  log: DeviceEntry[];
  pos: DeviceCheckpoint;
}

/** What a human does with its turn: `moves` first actions of the computer's choice (always legal), then `endTurn`. */
export function humanTurn(moves: number) {
  return (state: GameState, rules: Ruleset): Action[] => {
    const probe = structuredClone(state);
    const seat = probe.current;
    const actions: Action[] = [];
    while (actions.length < moves && probe.current === seat) {
      const a = nextAiAction(probe, rules, 'normal');
      if (a.type === 'endTurn') break;
      applyAction(probe, rules, a);
      actions.push(a);
    }
    return [...actions, END];
  };
}

/** A battle on `map` with `plan`, every human seat taken (user `userAt(seat)`), no CO, started. */
export function startBattle(plan: SeatPlan, map: MapDef = islandWith(plan.length), settings: MatchSettings = SETTINGS): Battle {
  const humans = plan.flatMap((s, i) => (s.by === 'human' ? [i] : []));
  const first = humans[0]!;
  const draw = { id: DEVICE_MATCH, seed: 5, inviteHash: 'h' };
  let record = ok(createDevicesMatch(draw, userAt(first), { mapId: null, map }, plan, first, settings, 'awds', undefined, null, null));
  for (const seat of humans.slice(1)) record = ok(joinDevicesMatch(record, userAt(seat), null, null, undefined)).record;
  const setup = deviceGameSetup(record.setup, map, record.seats);
  const { rules, state } = startGame(setup);
  const progress = record.progress!;
  return { record, setup, rules, log: [], pos: { seq: 0, state, progress } };
}

/** The chunk the human whose turn it is sends: the pending turns, its own (`play` chooses its actions), then the turns after it. */
export function buildChunk(b: Battle, play: (state: GameState, rules: Ruleset) => Action[]): { turns: DeviceTurn[]; ended: { winnerTeam: number | null } | null; pos: DeviceCheckpoint } {
  const plan = b.record.setup.plan;
  const sender = b.record.progress!.current!;
  const pending = ok(playPendingTurns(b.rules, plan, b.pos));
  if (pending.complete) return { turns: pending.turns, ended: pending.ended, pos: { seq: b.pos.seq, state: pending.state, progress: pending.progress } };
  const state = structuredClone(pending.state);
  const actions = play(state, b.rules);
  for (const a of actions) applyAction(state, b.rules, a);
  const own = ownTurn(pending.state, state, sender, actions);
  const after = ok(playTurnsAfter(b.rules, plan, { state, progress: pending.progress }, own));
  return { turns: [...pending.turns, own, ...after.turns], ended: after.ended, pos: { seq: b.pos.seq, state: after.state, progress: after.progress } };
}

/** The server accepts the chunk: the battle after it, the log extended, the builder's own progress equal to the server's. */
export function sendChunk(b: Battle, play: (state: GameState, rules: Ruleset) => Action[]): Battle {
  const sender = b.record.progress!.current!;
  const chunk = buildChunk(b, play);
  const u = ok(submitDevicesTurn(b.record, userAt(sender), { op: 'turn', match: b.record.id, seq: b.record.seq, turns: chunk.turns, ended: chunk.ended }));
  return follow(b, u.record, u.entry!, chunk.pos.state);
}

/** The battle after the server wrote `entry` (and the engine's state, when the entry played turns). */
export function follow(b: Battle, record: DeviceRecord, entry: DeviceEntry, state: GameState = b.pos.state): Battle {
  return { ...b, record, log: [...b.log, entry], pos: { seq: record.seq, state, progress: record.progress! } };
}

/** The clock ran out on the human whose turn it is. */
export const timeOut = (b: Battle): Battle => {
  const u = ok(timeoutDevices(b.record));
  return follow(b, u.record, u.entry!);
};

/** The human at `seat` resigns. */
export const resignAt = (b: Battle, seat: number): Battle => {
  const u = ok(resignDevices(b.record, userAt(seat)));
  return follow(b, u.record, u.entry!);
};
