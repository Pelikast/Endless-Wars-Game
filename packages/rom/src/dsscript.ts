import type { MapDef, MapEvent, Objective, StructureType, Weather } from '@awm/engine';
import { clearsVolcanoes, constantTailCall, isWeatherChange, noUnitTypeCheck, objectKindsCheck, tileOwnerChecks, twoArgTailCall } from './arm.js';
import type { GbaRom } from './bytes.js';
import { UNITS } from './gba.js';

/**
 * Dual Strike map scripts (map header +0x00, overlay 1; sturmds
 * `include/game/map_script.h`, `event_script.h`): seven trigger lists of
 * 8-byte records `kind, param, u16 day, u32 ptr`. Conditions come in threes
 * (first map / second map of a two-front battle / both): 0 day and player,
 * 3 unit type, 6/9 flag set/clear, 12 id, 15/18 `ptr()` returns 1/0; 21/22
 * normal/hard campaign; 23/24/25 run the script `ptr` (then set flag
 * `param` unless 0xFF); 26 ends the list. List 0 runs when a turn starts,
 * 4 a little later in the turn start, 8 when a unit is selected, 12 after
 * each action, 16 on menu ids, 20 at the end of the game (dialogue only),
 * 24 when the time limit ticks.
 *
 * Scripts are 16-byte commands `u8 op, u32 ptr, s16 a, s16 b, u32 arg`:
 * 0 call `ptr`, 4 end, 29 jump, 65/66 `a`'s team wins, 67/68 `a`'s team is
 * defeated, 90/91 set/clear the time limit (`arg` frames), most others are
 * dialogue and camera.
 */

const REC = 8;
const LISTS = 7;
export const LIST_ACTION = 3;
export const LIST_END_OF_GAME = 5;
const LIST_TIMER = 6;
export const K_DAY = 0;
export const K_TEST_TRUE = 15;
const K_NORMAL = 21;
const K_HARD = 22;
const K_RUN = 23;
const K_END = 26;
/** A day condition's `day` for any day. */
export const NO_DAY = 0xffff;
const OP_CALL = 0;
const OP_END = 4;
const OP_JUMP = 29;
const OP_SET_TIME = 90;
const WIN_OPS = new Set([65, 66]);
const LOSE_OPS = new Set([67, 68]);
const ENDS = new Set([OP_END, 2, 3, 22]);
const BRANCHES = new Set([30, 63, 64, 78]);

/** MapObjectKind (sturmds map_object.h) to engine structures. */
export const OBJECT_KIND: Record<number, StructureType> = {
  1: 'laser',
  2: 'volcano',
  3: 'blackCannon',
  4: 'minicannon',
  5: 'deathray',
  9: 'blackCrystal',
  10: 'blackObelisk',
  11: 'gboltWeakPoint',
  12: 'gboltWeakPoint',
  13: 'gboltWeakPoint',
};
const WEATHERS: Weather[] = ['clear', 'snow', 'rain', 'sandstorm'];

export interface DsScript {
  objectives: Objective[];
  events: MapEvent[];
  /** Win or loss groups whose condition is not understood. */
  unread: number;
  /** Other script actions that change the game (spawns, a volcano stopping, weather on a condition...). */
  effects: number;
  /** Real-time limit in minutes (the enemy wins when it runs out). */
  timeLimit?: number;
}

/** The images that hold the map scripts and the functions they call. */
export interface DsCode {
  at(addr: number): GbaRom | null;
}

/** One event script command (sturmds `event_script.h`). */
export interface ScriptCommand {
  op: number;
  ptr: number;
  a: number;
  b: number;
  arg: number;
}

export const COMMAND_SIZE = 16;

/** The command at address `at` of `img`, or null when it runs past the image's end. */
export function readCommand(img: GbaRom, at: number): ScriptCommand | null {
  const o = img.off(at);
  if (o + COMMAND_SIZE > img.size) return null;
  return { op: img.u8(o), ptr: img.u32(o + 4), a: img.s16(o + 8), b: img.s16(o + 10), arg: img.u32(o + 12) };
}

/** True for the ops that end a script (4, and 2, 3 and 22). */
export const endsScript = (op: number) => ENDS.has(op);

/** The address of the command run after `c` (at `at`): a jump's target, or the next command. */
export const nextCommand = (c: ScriptCommand, at: number) => (c.op === OP_JUMP ? c.ptr : at + COMMAND_SIZE);

export interface Cond {
  kind: number;
  param: number;
  day: number;
  ptr: number;
}

/** A condition's kind without its map variant (first map, second map, both: kinds come in threes). */
export const condBase = (c: Cond) => c.kind - (c.kind % 3);

interface ScriptInfo {
  win: { op: number; slot: number } | null;
  calls: number[];
  time: number;
}

export function readScript(code: DsCode, start: number): ScriptInfo {
  const info: ScriptInfo = { win: null, calls: [], time: 0 };
  const seen = new Set<number>();
  // Both ways of each conditional jump (30, 63, 64, 78) are followed.
  const todo = [start];
  while (todo.length && seen.size < 400) {
    let at = todo.pop()!;
    for (;;) {
      const img = code.at(at);
      if (!img || seen.has(at)) break;
      seen.add(at);
      const c = readCommand(img, at);
      if (!c) break;
      if (WIN_OPS.has(c.op) || LOSE_OPS.has(c.op)) info.win ??= { op: c.op, slot: c.a };
      if (c.op === OP_CALL && c.ptr) info.calls.push(c.ptr);
      if (c.op === OP_SET_TIME) info.time = c.arg;
      if (BRANCHES.has(c.op)) todo.push(c.ptr);
      if (ENDS.has(c.op)) break;
      at = nextCommand(c, at);
    }
  }
  return info;
}

export interface ScriptOpts {
  second: boolean;
  hard: boolean;
  players: MapDef['players'];
}

export interface ScriptGroup {
  list: number;
  /** The conditions, without the normal / hard campaign ones. */
  tests: Cond[];
  /** Runs in the normal campaign only (tutorials and hints). */
  normalOnly: boolean;
  /** The run record: `ptr` is the script, `param` the flag that marks it done (0xFF none). */
  rec: Cond;
}

/** The trigger groups that run on this map and in this mode, list by list. */
export function* scriptGroups(code: DsCode, script: number, opts: ScriptOpts): Generator<ScriptGroup> {
  const img = code.at(script);
  if (!img) return;
  const variant = opts.second ? 1 : 0;
  for (let list = 0; list < LISTS; list++) {
    const head = img.off(script) + list * 4;
    let at = img.u32(head);
    let conds: Cond[] = [];
    for (let i = 0; i < 256; i++, at += REC) {
      const li = code.at(at);
      if (!li) break;
      const o = li.off(at);
      if (o + REC > li.size) break;
      const kind = li.u8(o);
      if (kind === K_END) break;
      const rec = { kind, param: li.u8(o + 1), day: li.u16(o + 2), ptr: li.u32(o + 4) };
      if (kind < K_RUN || kind > K_RUN + 2) {
        conds.push(rec);
        continue;
      }
      const group = conds;
      conds = [];
      // Only the groups that run on this map and in this mode. The day counter is the whole
      // battle's: a two-front battle's second map, played alone, keeps the first map's.
      if (group.some((c) => (c.kind === K_NORMAL && opts.hard) || (c.kind === K_HARD && !opts.hard))) continue;
      const tests = group.filter((c) => c.kind !== K_NORMAL && c.kind !== K_HARD);
      const dayOnly = tests.length === 1 && tests[0]!.kind === K_DAY;
      const runs = kind - K_RUN;
      if (!(opts.second && dayOnly)) {
        if (runs !== 2 && runs !== variant) continue;
        if (tests.some((c) => c.kind % 3 !== 2 && c.kind % 3 !== variant)) continue;
      }
      yield { list, tests, normalOnly: group.some((c) => c.kind === K_NORMAL), rec };
    }
  }
}

/** The player a script's win/loss op makes win: its own slot, or the first slot of another team. */
export function scriptWinner(players: MapDef['players'], w: { op: number; slot: number }): number | null {
  const team = (slot: number) => players[slot]?.team ?? slot + 1;
  const s = w.slot - 1;
  if (s < 0 || s >= players.length) return null;
  if (WIN_OPS.has(w.op)) return s;
  const other = players.findIndex((_, i) => team(i) !== team(s));
  return other >= 0 ? other : null;
}

export function readDsScript(code: DsCode, script: number, opts: ScriptOpts): DsScript {
  const res: DsScript = { objectives: [], events: [], unread: 0, effects: 0 };
  const img = code.at(script);
  if (!img) return res;
  const valid = (slot: number) => slot >= 0 && slot < opts.players.length;
  const winnerOf = (w: { op: number; slot: number }) => scriptWinner(opts.players, w);
  let timeLimit = 0;

  for (const { list, tests, normalOnly, rec } of scriptGroups(code, script, opts)) {
    if (list === LIST_END_OF_GAME) continue;
    const s = readScript(code, rec.ptr);
    if (s.time) timeLimit = s.time;
    // A player defeated by a call (Muck Amok!: LinkPlayerDefeatTask_Create) after a tile test.
    if (!s.win && list === LIST_ACTION && s.calls.length === 1) {
      const c = code.at(s.calls[0]!);
      const d = c && twoArgTailCall(c, s.calls[0]!);
      if (d && valid(d.a - 1)) s.win = { op: 67, slot: d.a };
    }

    if (s.win) {
      const player = winnerOf(s.win);
      // The timer list: the time ran out.
      if (list === LIST_TIMER) continue;
      const obj = player === null ? null : objectiveFor(code, tests, player, opts.players.length);
      if (!obj) res.unread++;
      else if (!res.objectives.some((o) => JSON.stringify(o) === JSON.stringify(obj))) res.objectives.push(obj);
      continue;
    }
    // Weather changed on a given day (Weather_Change through a small wrapper), or once some tiles are held.
    const weather = s.calls.map((c) => weatherCall(code, c));
    const day = tests.length === 1 && condBase(tests[0]!) === K_DAY ? tests[0]! : null;
    const held = list === LIST_ACTION ? heldTiles(code, tests, opts.players.length) : null;
    for (const w of weather) {
      if (w === null) continue;
      if (day && day.day !== NO_DAY && day.param > 0) {
        res.events.push({ day: day.day, player: day.param - 1, weather: w });
      } else if (held) res.events.push({ day: 1, held, weather: w });
      else res.effects++;
    }
    // The volcanoes go quiet once some tiles are held (Ring of Fire). The game stops the other
    // front's volcano; a front played alone stops its own (docs/research/README.md).
    const quiets = s.calls.map((c) => held !== null && clearsVolcanoesAt(code, c));
    if (quiets.some(Boolean) && held) res.events.push({ day: 1, held, stopVolcanoes: true });
    // Calls into the overlay (the scripts' own image) change the game in other ways (spawns...);
    // dialogue helpers live in the main ARM9, and normal-only groups are tutorials and hints.
    if (!normalOnly && s.calls.some((c, k) => weather[k] === null && !quiets[k] && img.isPtr(c))) res.effects++;
  }
  if (timeLimit) res.timeLimit = Math.round(timeLimit / 60 / 60);
  return res;
}

function clearsVolcanoesAt(code: DsCode, fn: number): boolean {
  const img = code.at(fn);
  return img !== null && clearsVolcanoes(img, fn, (a) => code.at(a));
}

/**
 * The tiles a group's only test checks the owner of, all against the same
 * player (`TILE_OWNER(x, y) == p`): the condition of a held event.
 */
function heldTiles(code: DsCode, tests: Cond[], players: number): NonNullable<MapEvent['held']> | null {
  if (tests.length !== 1 || condBase(tests[0]!) !== K_TEST_TRUE) return null;
  const fn = tests[0]!.ptr;
  const img = code.at(fn);
  const tiles = img && tileOwnerChecks(img, fn);
  const owner = tiles?.[0]?.owner;
  if (!tiles || owner === undefined || owner < 1 || owner > players || tiles.some((t) => t.owner !== owner)) return null;
  return { player: owner - 1, tiles: tiles.map(({ x, y }) => ({ x, y })) };
}

function weatherCall(code: DsCode, fn: number): Weather | null {
  const img = code.at(fn);
  const call = img && constantTailCall(img, fn);
  if (!call) return null;
  const target = code.at(call.target);
  return target && isWeatherChange(target, call.target) ? WEATHERS[call.arg] ?? null : null;
}

/** The objective a win group's conditions stand for, when they are ones we know. */
function objectiveFor(code: DsCode, tests: Cond[], player: number, players: number): Objective | null {
  const days = tests.filter((c) => condBase(c) === K_DAY);
  const fns = tests.filter((c) => condBase(c) === K_TEST_TRUE);
  if (tests.length === 1 && days.length === 1 && days[0]!.day !== NO_DAY) {
    const turn = days[0]!.param - 1;
    return { type: 'day', player, day: days[0]!.day, ...(turn >= 0 && turn !== player ? { turn } : {}) };
  }
  // A test, maybe with "any day, player p".
  if (fns.length !== 1 || tests.some((c) => condBase(c) !== K_TEST_TRUE && (condBase(c) !== K_DAY || c.day !== NO_DAY))) return null;
  const fn = fns[0]!.ptr;
  const img = code.at(fn);
  if (!img) return null;
  const kinds = objectKindsCheck(img, fn);
  if (kinds) {
    const types = [...new Set(kinds.map((k) => OBJECT_KIND[k]))];
    return types.length === 1 && types[0] ? { type: 'destroyStructures', player, kind: types[0] } : null;
  }
  const none = noUnitTypeCheck(img, fn);
  if (none) {
    const unit = UNITS[none.type];
    return unit && none.player >= 1 && none.player <= players ? { type: 'eliminateType', player, target: none.player - 1, unit } : null;
  }
  const tiles = tileOwnerChecks(img, fn);
  // Owning (or taking from the enemy) these tiles: the engine's capture by the winner's team.
  if (tiles) return { type: 'capture', player, tiles: tiles.map(({ x, y }) => ({ x, y })) };
  return null;
}
