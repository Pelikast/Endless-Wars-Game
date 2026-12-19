import type { DialogueCond, DialogueLine, DialogueOrderTest, DialogueWhen, MapDef, MapDialogue } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import { playsAnyDay, sayLine, sceneKey, type DialogueWindow } from './dialogue.js';
import { ARMIES, COS, UNITS } from './gba.js';
import { gbaText } from './gbatext.js';
import { tileConditions } from './thumb.js';
import type { RomLanguage } from './types.js';

/**
 * AW1 and AW2 mission dialogue, read from the map scripts (16-byte commands `u32 op, u32 ptr,
 * u32 a, u32 b`, the same engine in both games):
 * - 0x17 opens the window with picture `a`, 0x18 closes it, 0x19 prints a text (AW2: text id
 *   `a`; AW1: the string at `ptr`), 0x38 (and AW1's 0x37) change the picture;
 * - pictures: AW2 `co + 24 * mood` (COs in `COS` order, then the soldiers of Orange Star, Blue
 *   Moon, Green Earth, Yellow Comet and Black Hole; bit 15: player `a & 0x7fff`'s CO); AW1
 *   `co | mood << 16` (moods 3 and 4: surprised, worried; Nell and Andy only);
 * - 0x30 takes the window colour of player `a`, 0x31 of army `a` (Black Hole's: picture on the
 *   right, as in Dual Strike);
 * - 0x14 moves the view to tile `a & 0xffff, a >> 16`, 0x28 puts an arrow on map pixel
 *   `a & 0xffff, a >> 16` (a tile's corner; off the grid, a window of the game), 0x29 takes it away;
 * - AW2 0x43: the next `b` commands run only when player `a & 0xffff` has CO `a >> 16`;
 * - AW1 0x35 waits for the start of a turn (`a` = day << 16 | player, 1-based): the scene after it plays then;
 * - 0x1d jumps, 0x1e jumps when function `b` says so (followed only for the hard campaign's
 *   test), 0x3e jumps when story flag `a` is set (flags mark scenes seen: read as clear).
 * Text: "\r" breaks a line, 0x0F waits (a new page), 0x0E pauses, 0x80-0x83 colour words, 0x15
 * is the player's name (`gbaText`).
 */

const OP = {
  end: 0x04,
  view: 0x14,
  open: 0x17,
  close: 0x18,
  text: 0x19,
  jump: 0x1d,
  branch: 0x1e,
  arrow: 0x28,
  arrowsOff: 0x29,
  playerColour: 0x30,
  armyColour: 0x31,
  waitTurn: 0x35,
  picture1: 0x37,
  picture: 0x38,
  ifFlag: 0x3e,
  music: 0x41,
  ifCo: 0x43,
} as const;
const AW2_ROW = 24;
/** Pictures from 19 on are the soldiers of the armies (Orange Star first). */
export const SOLDIER_FIRST = 19;
const BLACK_HOLE = 5;
const MAX_STEPS = 4000;

export type GbaGame = 'aw1' | 'aw2';

/** A dialogue face key ("aw2:nell", "soldier:blueMoon") and mood from a picture number. */
export function gbaFace(game: GbaGame, a: number, players: MapDef['players']): { face: string; mood: number } | null {
  if (a & 0x8000) {
    const p = players[(a & 0x7fff) - 1];
    return p?.co ? { face: p.co, mood: Math.min(2, a >>> 16) } : null;
  }
  const co = game === 'aw2' ? (a & 0xffff) % AW2_ROW : a & 0xffff;
  const mood = game === 'aw2' ? Math.floor((a & 0xffff) / AW2_ROW) : a >>> 16;
  if (mood > 4) return null;
  if (game === 'aw2' && co >= SOLDIER_FIRST) {
    const army = ARMIES[co - SOLDIER_FIRST + 1];
    return army ? { face: `soldier:${army}`, mood } : null;
  }
  // AW1 has 11 COs (picture 11 is Sturm's again).
  if (game === 'aw1' && co > 11) return null;
  const id = COS[co === 11 && game === 'aw1' ? 10 : co];
  return id ? { face: `${game}:${id}`, mood } : null;
}

const BLACK_HOLE_COS = new Set(['sturm', 'flak', 'lash', 'adder', 'hawke']);

/** A Black Hole speaker: the soldier, a Black Hole CO, or a CO that a Black Hole player has here. */
function isBlackHole(face: string, players: MapDef['players']): boolean {
  if (face === 'soldier:blackHole') return true;
  const p = players.find((x) => x.co === face);
  return p ? p.army === 'blackHole' : BLACK_HOLE_COS.has(face.split(':')[1] ?? '');
}

export interface Walk extends DialogueWindow {
  /** Window colour given (ops 0x30 / 0x31): its army decides the side, else the speaker's. */
  right: boolean | null;
  until: { cond: DialogueCond; end: number }[];
}

export interface GbaScriptOpts {
  game: GbaGame;
  map: Pick<MapDef, 'width' | 'height' | 'players'>;
  hard: boolean;
  /** The hard campaign's test (op 0x1e's function), when known. */
  hardTest: number | null;
  /** A text id's string, when op 0x19 prints by id (AW2; AW1 EU); without it, the string at `ptr` (AW1 US). */
  textOf?: (id: number) => string | null;
  /** The language the texts are read in (English when absent). */
  language?: RomLanguage;
  /** AW2: the state scenes' test functions (`findAw2StateTests`). */
  stateTests?: StateTests;
}

type StateTests = ReadonlyMap<number, DialogueWhen>;

/** One script command. */
export interface Command {
  op: number;
  ptr: number;
  a: number;
  b: number;
}

export const COMMAND_SIZE = 16;

/** The command at file offset `at`, or null past the end of the ROM. */
export function commandAt(rom: GbaRom, at: number): Command | null {
  return at + COMMAND_SIZE > rom.size ? null : { op: rom.u32(at), ptr: rom.u32(at + 4), a: rom.u32(at + 8), b: rom.u32(at + 12) };
}

/** True for the end op, and for a word past 0xFF: no command, the script ran off its end. */
export const endsScript = (op: number) => op === OP.end || op > 0xff;

/** One command of a script's path, and its address. */
export interface Step {
  c: Command;
  pc: number;
}

/**
 * The commands of a script (an address) along the path the game takes for that difficulty: jumps followed
 * (op 0x1e only for the hard campaign's test), each command once, up to the end op or past the ROM.
 */
export function* walkScript(rom: GbaRom, start: number, o: Pick<GbaScriptOpts, 'hard' | 'hardTest'>): Generator<Step> {
  const seen = new Set<number>();
  for (let pc = start, steps = 0; rom.isPtr(pc) && steps < MAX_STEPS && !seen.has(pc); steps++) {
    seen.add(pc);
    const c = commandAt(rom, rom.off(pc));
    if (!c || endsScript(c.op)) return;
    yield { c, pc };
    pc = c.op === OP.jump || (c.op === OP.branch && o.hard && c.b === o.hardTest) ? c.ptr : pc + COMMAND_SIZE;
  }
}

/** A scene of an AW1 setup script: the lines said after a wait for turn `at` (op 0x35: `day`, `player` 1-based), or before the first one (`at` null). */
export interface GbaScene {
  at: { day: number; player: number } | null;
  lines: DialogueLine[];
}

/**
 * The scenes of a script, along the path the game takes: a new one begins at each wait for a turn (op
 * 0x35, `a` = day << 16 | player, 1-based), which the setup scripts of AW1's campaign use to say lines on
 * a later turn than the first. The window and its pictures carry over from one scene to the next, as in the game.
 */
function readGbaScenes(rom: GbaRom, start: number, o: GbaScriptOpts): GbaScene[] {
  const scenes: GbaScene[] = [{ at: null, lines: [] }];
  const w: Walk = { face: null, mood: 0, right: null, focus: null, marks: [], until: [], song: null };
  for (const { c, pc } of walkScript(rom, start, o)) {
    w.until = w.until.filter((u) => pc < u.end);
    if (c.op === OP.waitTurn) scenes.push({ at: { day: c.a >>> 16, player: c.a & 0xffff }, lines: [] });
    else if (c.op === OP.text) {
      const line = sayText(rom, c, w, o);
      if (line) scenes[scenes.length - 1]!.lines.push(line);
    } else runCommand(c, pc, w, o);
  }
  return scenes;
}

/** The lines of a script (an address), along the path the game takes for that difficulty. */
export function readGbaDialogue(rom: GbaRom, start: number, o: GbaScriptOpts): DialogueLine[] {
  return readGbaScenes(rom, start, o).flatMap((scene) => scene.lines);
}

/** Op 0x19: the text (by id, or the string at `ptr`) said by the face shown, or null. */
export function sayText(rom: GbaRom, c: Command, w: Walk, o: GbaScriptOpts): DialogueLine | null {
  const raw = o.textOf ? o.textOf(c.a) : rom.isPtr(c.ptr) ? rom.cString(rom.off(c.ptr), 2000) : null;
  const text = raw && gbaText(raw, o.language);
  if (!text || !w.face) return null;
  const right = w.right ?? isBlackHole(w.face, o.map.players);
  return sayLine(w, w.face, text, right, w.until.map((u) => u.cond), o.game);
}

/** The window and view commands (pictures, colours, view, arrows, music, CO tests). */
export function runCommand(c: Command, pc: number, w: Walk, o: GbaScriptOpts): void {
  const { map } = o;
  const { a } = c;
  const onMap = (x: number, y: number) => x >= 0 && y >= 0 && x < map.width && y < map.height;
  switch (c.op) {
    case OP.open:
    case OP.picture:
    case OP.picture1: {
      const f = gbaFace(o.game, a, map.players);
      if (f) {
        w.face = f.face;
        w.mood = f.mood;
      }
      break;
    }
    case OP.close:
      w.right = null;
      break;
    case OP.playerColour:
      w.right = map.players[a - 1]?.army === 'blackHole';
      break;
    case OP.armyColour:
      w.right = a === BLACK_HOLE;
      break;
    case OP.view:
      if (onMap(a & 0xffff, a >>> 16)) w.focus = { x: a & 0xffff, y: a >>> 16 };
      break;
    case OP.arrow: {
      // Off the 16-pixel grid it points at one of the game's windows on the screen (Cleanup's
      // Cursor Intel window at 56, 80; Max's funds), not at a tile: our board has none there.
      const px = a & 0xffff;
      const py = a >>> 16;
      if (px % 16 || py % 16) break;
      if (onMap(px >> 4, py >> 4) && w.marks.length < 16) w.marks = [...w.marks, { x: px >> 4, y: py >> 4 }];
      break;
    }
    case OP.arrowsOff:
      w.marks = [];
      break;
    case OP.music:
      if (a > 0 && a < 1024) w.song = a;
      break;
    case OP.ifCo: {
      const co = COS[a >>> 16];
      const p = a & 0xffff;
      if (co && p >= 1 && p <= 4) w.until = [...w.until, { cond: { player: p - 1, cos: [`${o.game}:${co}`] }, end: pc + COMMAND_SIZE * (c.b + 1) }];
      break;
    }
  }
}

/** The function most scripts test first with op 0x1e: the hard campaign's test. */
export function hardTest(rom: GbaRom, scripts: number[]): number | null {
  const count = new Map<number, number>();
  for (const s of scripts) {
    if (!rom.isPtr(s)) continue;
    for (let at = rom.off(s), i = 0; i < 64; at += COMMAND_SIZE, i++) {
      const c = commandAt(rom, at);
      if (!c || endsScript(c.op)) break;
      if (c.op === OP.branch) {
        count.set(c.b, (count.get(c.b) ?? 0) + 1);
        break;
      }
    }
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [f, n] of count) {
    if (best === null || n > bestCount) {
      best = f;
      bestCount = n;
    }
  }
  return best;
}

const REC = 8;

/** A record of an AW2 trigger list: a test (types 0-6), or (7) what a group of tests runs. */
interface TriggerRec {
  type: number;
  arg: number;
  day: number;
  ptr: number;
}

/** Tests, then the record (type 7) that runs a script (`ptr`) or, without one, sets script flag `arg`. */
export interface TriggerGroup {
  conds: TriggerRec[];
  rec: TriggerRec;
}

/** The groups of trigger list `list` of an AW2 entry (+0x04), in order. */
export function triggerGroups(rom: GbaRom, events: number, list: number): TriggerGroup[] {
  const out: TriggerGroup[] = [];
  let at = rom.ptrAt(events + list * 4);
  let conds: TriggerRec[] = [];
  for (let i = 0; at !== null && i < 256 && at + REC <= rom.size && rom.u8(at) !== 8; i++, at += REC) {
    const rec = { type: rom.u8(at), arg: rom.u8(at + 1), day: rom.u16(at + 2), ptr: rom.u32(at + 4) };
    if (rec.type !== 7) conds.push(rec);
    else {
      out.push({ conds, rec });
      conds = [];
    }
  }
  return out;
}

/** The scripts the trigger lists of an AW2 entry (+0x04) run. */
export function triggerScripts(rom: GbaRom, events: number | null): number[] {
  const out: number[] = [];
  for (let list = 0; events !== null && list < 6; list++) {
    for (const g of triggerGroups(rom, events, list)) if (rom.isPtr(g.rec.ptr)) out.push(g.rec.ptr);
  }
  return out;
}
const LIST_TURN = [0, 1];
const LIST_SELECT = 2;
const LIST_ACTION = 3;
/** Menu and action events: the record's `arg` is the event code. */
const LIST_EVENT = 4;
const EVENT_BUILT = 14;
const EVENT_CAPTURE = 24;
const EVENT_END_WITH_IDLE_UNITS = 41;
/** Raised as a Black Cannon's or a Minicannon's shot starts (0x0803F0A4, from the map objects' turn 0x0803EBD0: kinds 3 and 4 only). */
const EVENT_CANNON = 0x2c;
const LIST_END_OF_GAME = 5;
const OP_WIN = 0x40;
/** Test types of the lists: the acting or selected unit's type is `arg` (1), script flag `arg` is set (2) / clear (3), function `ptr` says true (5) / false (6). */
const TEST_UNIT = 1;
const TEST_FLAG_SET = 2;
const TEST_FLAG_CLEAR = 3;
const TEST_TRUE = 5;
const TEST_FALSE = 6;

/** The state moment a test function stands for: a known state test, or tiles that one player owns (`tileConditions`). */
function stateTest(rom: GbaRom, tests: StateTests, fn: number): DialogueWhen | undefined {
  const known = tests.get(fn);
  if (known) return known;
  const tiles = tileConditions(rom, fn);
  const slot = tiles?.[0]?.slot;
  if (!tiles || slot === undefined || slot < 1 || tiles.some((t) => t.type !== 'owner' || t.slot !== slot)) return undefined;
  return { type: 'owns', tiles: tiles.map(({ x, y }) => ({ x, y })), of: slot - 1 };
}

/** The state moment of a scene's function tests (and its player and day), or null. */
function stateWhen(fns: { type: number; ptr: number }[], test: (fn: number) => DialogueWhen | undefined, at: { day?: number; player?: number }, onTurn: boolean): DialogueWhen | null {
  const yes = fns.filter((f) => f.type === TEST_TRUE).map((f) => test(f.ptr));
  const no = fns.filter((f) => f.type === TEST_FALSE).map((f) => test(f.ptr));
  if (yes.length !== 1 || !yes[0] || no.length > 1 || no.some((w) => !w)) return null;
  let w = yes[0];
  if (no.length) {
    // "Meter not empty, CO Power not usable yet": charging.
    if (!(w.type === 'meter' && w.full === undefined && no[0]!.type === 'meter' && no[0]!.full)) return null;
    w = { ...w, full: false };
  }
  // The scenes looked at only after an action (`meet`, `orders`) have no turn-start form.
  const turn = onTurn && w.type !== 'meet' && w.type !== 'orders' ? { onTurn: true } : {};
  return { ...w, ...at, ...turn } as DialogueWhen;
}

/**
 * The tests of the after-action list's win groups (one function, maybe a player and day, then a
 * script that makes a player win: the mission's objectives). A scene tests one of them false to
 * play only while the objective is not reached (To the Rescue: lasers left), which the game's end
 * already ensures.
 */
function objectiveTests(rom: GbaRom, groups: TriggerGroup[]): Set<number> {
  const out = new Set<number>();
  for (const { conds, rec } of groups) {
    const fns = conds.filter((c) => c.type === TEST_TRUE);
    if (fns.length === 1 && fns.length + conds.filter((c) => c.type === 0).length === conds.length && rom.isPtr(rec.ptr) && winnerOf(rom, rec.ptr) !== null) out.add(fns[0]!.ptr);
  }
  return out;
}

/**
 * An after-action scene held by flag tests only (Cleanup: flags 3 to 6, set as its three
 * infantry and its APC are given orders, `orderFlags`) as one group of order tests (the highest
 * count per type), or null when a flag is not one of those.
 */
function ordersWhen(flagTests: TriggerRec[], flags: ReadonlyMap<number, DialogueOrderTest>, at: { day?: number; player?: number }): DialogueWhen | null {
  const most = new Map<DialogueOrderTest['unit'], number>();
  for (const c of flagTests) {
    const f = flags.get(c.arg);
    if (!f) return null;
    most.set(f.unit, Math.max(most.get(f.unit) ?? 0, f.count ?? 1));
  }
  const orders = [...most].map(([unit, count]) => ({ unit, ...(count > 1 ? { count } : {}) }));
  return orders.length ? { type: 'orders', orders: [orders], ...at } : null;
}

/** The player a script makes win (`0x40 n`), or null. */
function winnerOf(rom: GbaRom, script: number): number | null {
  for (let at = rom.off(script), i = 0; i < 200; at += COMMAND_SIZE, i++) {
    const c = commandAt(rom, at);
    if (!c) break;
    if (c.op === OP_WIN) return c.a;
    if (endsScript(c.op)) break;
  }
  return null;
}

/**
 * The script flags the after-action list (3) sets as units are given orders, as order tests: a
 * group testing only the acting unit's type (and maybe a flag set by that type's k-th order)
 * sets its flag on that type's first (k + 1-th) order. Cleanup counts its infantry so (flags 3,
 * 4, 5) and marks its APC's first order (flag 6).
 */
function orderFlags(rom: GbaRom, groups: TriggerGroup[]): Map<number, DialogueOrderTest> {
  const rules = groups.flatMap(({ conds, rec }) => {
    const units = conds.filter((c) => c.type === TEST_UNIT);
    const after = conds.filter((c) => c.type === TEST_FLAG_SET);
    const type = units.length === 1 ? UNITS[units[0]!.arg] : undefined;
    if (!type || rom.isPtr(rec.ptr) || after.length > 1 || after.length + 1 !== conds.length) return [];
    return [{ type, flag: rec.arg, after: after[0]?.arg ?? null }];
  });
  const flags = new Map<number, DialogueOrderTest>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rules) {
      const prior = r.after === null ? null : flags.get(r.after);
      if (flags.has(r.flag) || prior === undefined || (prior && prior.unit !== r.type)) continue;
      const count = prior ? (prior.count ?? 1) + 1 : 1;
      flags.set(r.flag, { unit: r.type, ...(count > 1 ? { count } : {}) });
      grew = true;
    }
  }
  return flags;
}

/**
 * An End scene (event 41): AW2's tutorials hold it with flag tests (Cleanup: until an infantry and
 * the APC were given orders, `orderFlags`), kept as order tests; a flag set otherwise leaves them out.
 */
function endTurnWhen(conds: TriggerRec[], flags: ReadonlyMap<number, DialogueOrderTest>): DialogueWhen {
  const tests = conds.filter((c) => c.type === TEST_FLAG_SET || c.type === TEST_FLAG_CLEAR);
  const orders = tests.flatMap((c) => {
    const f = flags.get(c.arg);
    return f ? [c.type === TEST_FLAG_CLEAR ? { ...f, fewer: true } : f] : [];
  });
  return tests.length && orders.length === tests.length ? { type: 'endTurn', orders: [orders] } : { type: 'endTurn' };
}

export interface GbaDialogues {
  dialogues: MapDialogue[];
  /** Scenes whose moment is not one we place yet (event codes, tests, flags set...). */
  unplaced: number;
}

/**
 * AW2: the briefing (entry +0x08) at the start, then the trigger lists' scenes: lists 0 and 1
 * (player and day) at the start of that turn, list 2 (unit type) when such a unit is selected,
 * list 3 (after each action) scenes of a script that makes a player win, of a state test (tiles
 * owned, two armies meeting, the meter...) or of order flags, list 4 events (unit deployed,
 * capture started, a cannon firing, End chosen with units waiting, maybe held by order tests) and
 * list 5 (the first player won / lost) at the end.
 */
export function readAw2Dialogues(rom: GbaRom, briefing: number | null, events: number | null, o: GbaScriptOpts): GbaDialogues {
  const res: GbaDialogues = { dialogues: [], unplaced: 0 };
  const players = o.map.players;
  const seen = new Set<string>();
  /** The End scenes held by order tests, by their lines: the groups of one script are one scene. */
  const held = new Map<string, DialogueOrderTest[][]>();
  const add = (when: DialogueWhen, lines: DialogueLine[], repeat = false) => {
    if (when.type === 'endTurn' && when.orders) {
      const text = JSON.stringify(lines);
      const groups = held.get(text);
      if (groups) {
        groups.push(...when.orders);
        return;
      }
      held.set(text, when.orders);
    }
    // The same scene under tests we leave out: once is enough. A state scene both at the turn
    // start and after actions: the first one.
    const key = sceneKey(when, lines);
    if (seen.has(key)) return;
    seen.add(key);
    if (lines.length) res.dialogues.push({ when, lines, ...(repeat ? { repeat: true } : {}), rom: true });
  };
  if (briefing !== null) add({ type: 'start' }, readGbaDialogue(rom, briefing, o));
  if (events === null) return res;
  const actionGroups = triggerGroups(rom, events, LIST_ACTION);
  const ctx: GroupCtx = {
    players,
    flags: orderFlags(rom, actionGroups),
    objectives: objectiveTests(rom, actionGroups),
    test: (fn) => stateTest(rom, o.stateTests ?? new Map(), fn),
  };
  for (let list = 0; list < 6; list++) {
    for (const g of triggerGroups(rom, events, list)) {
      const lines = rom.isPtr(g.rec.ptr) ? readGbaDialogue(rom, g.rec.ptr, o) : [];
      if (!lines.length) continue;
      const when = groupWhen(rom, list, g, ctx);
      if (!when) {
        res.unplaced++;
        continue;
      }
      // State scenes play once (looked at after every action).
      const anyDay = playsAnyDay(when);
      add(when, lines, anyDay && g.rec.arg === 0xff);
    }
  }
  return res;
}

/** What the scenes of an entry's trigger lists are placed with. */
interface GroupCtx {
  players: MapDef['players'];
  /** The order tests the after-action list's flags stand for (`orderFlags`). */
  flags: ReadonlyMap<number, DialogueOrderTest>;
  /** The objectives' test functions (`objectiveTests`). */
  objectives: ReadonlySet<number>;
  /** The state moment of a test function (`stateTest`). */
  test: (fn: number) => DialogueWhen | undefined;
}

/** The moment of a trigger group's scene, or null when it is not one we place. */
function groupWhen(rom: GbaRom, list: number, g: TriggerGroup, ctx: GroupCtx): DialogueWhen | null {
  const { players, flags } = ctx;
  // A flag still clear: the scene not shown yet (each plays once anyway). An objective not reached
  // yet: the game still going.
  const tests = g.conds.filter((c) => c.type !== TEST_FLAG_CLEAR && !(c.type === 0 && !c.arg && !c.day) && !(c.type === TEST_FALSE && ctx.objectives.has(c.ptr)));
  const days = tests.filter((c) => c.type === 0);
  const units = tests.filter((c) => c.type === TEST_UNIT);
  const day = days[0];
  const at = day?.day ? { day: day.day } : {};
  const who = day && day.arg >= 1 && day.arg <= players.length ? { player: day.arg - 1 } : {};
  const fns = tests.filter((c) => c.type === TEST_TRUE || c.type === TEST_FALSE);
  if (list === LIST_ACTION) {
    const win = winnerOf(rom, g.rec.ptr);
    if (win !== null) return win >= 1 && win <= players.length ? { type: 'end', winner: win - 1 } : null;
  }
  if ((LIST_TURN.includes(list) || list === LIST_ACTION) && fns.length && days.length <= 1 && days.length + fns.length === tests.length) {
    return stateWhen(fns, ctx.test, { ...at, ...who }, list !== LIST_ACTION);
  }
  if (LIST_TURN.includes(list) && days.length === 1 && tests.length === 1) return { type: 'turn', ...at, ...who };
  if (list === LIST_SELECT && units.length === 1 && days.length + units.length === tests.length && days.length <= 1) {
    const unit = UNITS[units[0]!.arg];
    return unit ? { type: 'select', unit, ...at, ...who } : null;
  }
  if (list === LIST_ACTION) {
    const flagTests = tests.filter((c) => c.type === TEST_FLAG_SET);
    return days.length <= 1 && flagTests.length && days.length + flagTests.length === tests.length ? ordersWhen(flagTests, flags, { ...at, ...who }) : null;
  }
  if (list === LIST_EVENT) {
    // Flag tests (2, 3) say how far a tutorial got: End's become order tests, the others are left out.
    const ev = tests.filter((c) => c.type === 4);
    const rest = tests.filter((c) => c.type !== 4 && c.type !== TEST_FLAG_SET && c.type !== TEST_UNIT);
    const code = ev.length === 1 && !rest.length ? ev[0]!.arg : -1;
    if (code === EVENT_CAPTURE && !units.length) return { type: 'capture' };
    if (code === EVENT_CANNON && !units.length) return { type: 'cannon' };
    if (code === EVENT_END_WITH_IDLE_UNITS && !units.length) return endTurnWhen(g.conds, flags);
    if (code !== EVENT_BUILT || units.length > 1) return null;
    const unit = units.length ? UNITS[units[0]!.arg] : undefined;
    return !units.length || unit ? { type: 'build', ...(unit ? { unit } : {}) } : null;
  }
  if (list === LIST_END_OF_GAME && tests.length === 1 && (tests[0]!.type === TEST_TRUE || tests[0]!.type === TEST_FALSE)) {
    // The end-of-game test: the first player's team won (5) or not (6).
    const team = (p: number) => players[p]?.team ?? p + 1;
    const other = players.findIndex((_, p) => team(p) !== team(0));
    return tests[0]!.type === TEST_TRUE ? { type: 'end', winner: 0 } : other >= 0 ? { type: 'end', winner: other } : null;
  }
  return null;
}

/**
 * AW1: the setup script's scenes (the briefing before the first turn, then those after a wait for a turn: day 1
 * player 2's, day 2's...), the end script's after a victory. Scenes of one moment are one.
 */
export function readAw1Dialogues(rom: GbaRom, setup: number | null, end: number | null, o: GbaScriptOpts): GbaDialogues {
  const res: GbaDialogues = { dialogues: [], unplaced: 0 };
  const players = o.map.players.length;
  const add = (when: DialogueWhen, lines: DialogueLine[]) => {
    const same = res.dialogues.find((d) => JSON.stringify(d.when) === JSON.stringify(when));
    if (same) same.lines.push(...lines);
    else if (lines.length) res.dialogues.push({ when, lines, rom: true });
  };
  let when: DialogueWhen = { type: 'start' };
  for (const { at, lines } of setup === null ? [] : readGbaScenes(rom, setup, o)) {
    // A wait that names no turn of this map (no such player) leaves its lines with the scene before.
    if (at && at.day >= 1 && at.player >= 1 && at.player <= players) when = { type: 'turn', day: at.day, player: at.player - 1 };
    add(when, lines);
  }
  add({ type: 'end', winner: 0 }, end === null ? [] : readGbaDialogue(rom, end, o));
  return res;
}
