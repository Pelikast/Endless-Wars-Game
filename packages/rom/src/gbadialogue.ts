import { STATE_MOMENTS, type DialogueCond, type DialogueLine, type DialogueOrderTest, type DialogueWhen, type MapDef, type MapDialogue } from '@awm/engine';
import { lz77Size, lz77, type GbaRom } from './bytes.js';
import type { BattleFace } from './battle.js';
import { ARMIES, COS, UNITS } from './gba.js';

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
 * - 0x1d jumps, 0x1e jumps when function `b` says so (followed only for the hard campaign's
 *   test), 0x3e jumps when story flag `a` is set (flags mark scenes seen: read as clear).
 * Text: "\r" breaks a line, 0x0F waits (a new page), 0x0E pauses, 0x80-0x83 colour words, 0x15
 * is the player's name.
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
  picture1: 0x37,
  picture: 0x38,
  ifFlag: 0x3e,
  music: 0x41,
  ifCo: 0x43,
} as const;
const AW2_ROW = 24;
const SOLDIER_FIRST = 19;
const BLACK_HOLE = 5;
const MAX_STEPS = 4000;
const PLAYER_NAME = 'Commander';
const PICTURE_SIZE = 0x480;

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

/** Text as the dialogue box takes it: "\n" and "\f" (a page per wait of the game). */
export function gbaText(raw: string): string {
  let s = '';
  for (const c of raw) {
    const x = c.charCodeAt(0);
    if (c === '\r') s += '\n';
    else if (x === 0x0f) s += '\f';
    else if (x === 0x15) s += PLAYER_NAME;
    else if (x >= 0x20 && x < 0x7f) s += c;
  }
  return s.replace(/[\f\n ]+$/, '').replace(/ +\n/g, '\n');
}

interface Walk {
  face: string | null;
  mood: number;
  /** Window colour given (ops 0x30 / 0x31): its army decides the side, else the speaker's. */
  right: boolean | null;
  focus: { x: number; y: number } | null;
  marks: { x: number; y: number }[];
  until: { cond: DialogueCond; end: number }[];
  /** Song started by op 0x41 (m4a number), given with the next line. */
  song: number | null;
}

export interface GbaScriptOpts {
  game: GbaGame;
  map: Pick<MapDef, 'width' | 'height' | 'players'>;
  hard: boolean;
  /** The hard campaign's test (op 0x1e's function), when known. */
  hardTest: number | null;
  /** AW2: a text id's string. */
  textOf?: (id: number) => string | null;
}

/** The lines of a script (an address), along the path the game takes for that difficulty. */
function readGbaDialogue(rom: GbaRom, start: number, o: GbaScriptOpts): DialogueLine[] {
  const lines: DialogueLine[] = [];
  const { map } = o;
  const onMap = (x: number, y: number) => x >= 0 && y >= 0 && x < map.width && y < map.height;
  const seen = new Set<number>();
  const w: Walk = { face: null, mood: 0, right: null, focus: null, marks: [], until: [], song: null };
  const setFace = (a: number) => {
    const f = gbaFace(o.game, a, map.players);
    if (f) {
      w.face = f.face;
      w.mood = f.mood;
    }
  };
  for (let pc = start, steps = 0; rom.isPtr(pc) && steps < MAX_STEPS && !seen.has(pc); steps++) {
    seen.add(pc);
    const at = rom.off(pc);
    if (at + 16 > rom.size) break;
    const op = rom.u32(at);
    const ptr = rom.u32(at + 4);
    const a = rom.u32(at + 8);
    const b = rom.u32(at + 12);
    if (op > 0xff) break;
    w.until = w.until.filter((u) => pc < u.end);
    let next = pc + 16;
    switch (op) {
      case OP.open:
      case OP.picture:
      case OP.picture1:
        setFace(a);
        break;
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
        if (co && p >= 1 && p <= 4) w.until = [...w.until, { cond: { player: p - 1, cos: [`${o.game}:${co}`] }, end: pc + 16 * (b + 1) }];
        break;
      }
      case OP.text: {
        const raw = o.game === 'aw2' ? (o.textOf?.(a) ?? null) : rom.isPtr(ptr) ? rom.cString(rom.off(ptr), 2000) : null;
        const text = raw && gbaText(raw);
        if (text && w.face) {
          const right = w.right ?? isBlackHole(w.face, map.players);
          const conds = w.until.map((u) => u.cond);
          lines.push({
            face: w.face,
            ...(w.mood ? { mood: w.mood } : {}),
            ...(right ? { right: true } : {}),
            text,
            ...(w.focus ? { focus: w.focus } : {}),
            ...(w.marks.length ? { marks: w.marks } : {}),
            ...(w.song !== null ? { song: w.song, songOf: o.game } : {}),
            ...(conds.length ? { if: conds } : {}),
          });
          w.focus = null;
          w.song = null;
        }
        break;
      }
      case OP.jump:
        next = ptr;
        break;
      case OP.branch:
        if (o.hard && b === o.hardTest) next = ptr;
        break;
      default:
        break;
    }
    if (op === OP.end) break;
    pc = next;
  }
  return lines;
}

/** The function most scripts test first with op 0x1e: the hard campaign's test. */
export function hardTest(rom: GbaRom, scripts: number[]): number | null {
  const count = new Map<number, number>();
  for (const s of scripts) {
    for (let at = rom.off(s), i = 0; rom.isPtr(s) && i < 64 && at + 16 <= rom.size; at += 16, i++) {
      const op = rom.u32(at);
      if (op === OP.end || op > 0xff) break;
      if (op === OP.branch) {
        count.set(rom.u32(at + 12), (count.get(rom.u32(at + 12)) ?? 0) + 1);
        break;
      }
    }
  }
  let best: number | null = null;
  for (const [f, n] of count) if (best === null || n > count.get(best)!) best = f;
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
interface TriggerGroup {
  conds: TriggerRec[];
  rec: TriggerRec;
}

/** The groups of trigger list `list` of an AW2 entry (+0x04), in order. */
function triggerGroups(rom: GbaRom, events: number, list: number): TriggerGroup[] {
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
const LIST_END_OF_GAME = 5;
const OP_WIN = 0x40;
/** Test types of the lists: the acting or selected unit's type is `arg` (1), script flag `arg` is set (2) / clear (3), function `ptr` says true (5) / false (6). */
const TEST_UNIT = 1;
const TEST_FLAG_SET = 2;
const TEST_FLAG_CLEAR = 3;
const TEST_TRUE = 5;
const TEST_FALSE = 6;

/**
 * AW2 (US) test functions of the state scenes: all the turn's player's units out of fuel
 * (0x08045924: none with fuel left), one of them hurt (0x080459E4: shown HP under 10; 0x08045A78:
 * two Battle Copters or more, one hurt), player 1's CO Power usable (0x08074598 → 0x0804423C:
 * meter at the CO Power's cost), player 1's meter not empty (0x080745A8), player 1's CO Power on
 * (0x08045B18: power state 1).
 */
const AW2_STATE_TESTS: Record<number, DialogueWhen> = {
  0x08045925: { type: 'fuel' },
  0x080459e5: { type: 'hurt' },
  0x08045a79: { type: 'hurt', unit: 'bCopter' },
  0x08074599: { type: 'meter', full: true, of: 0 },
  0x080745a9: { type: 'meter', of: 0 },
  0x08045b19: { type: 'power', of: 0 },
};

/** The state moment of a scene's function tests (and its player and day), or null. */
function stateWhen(fns: { type: number; ptr: number }[], at: { day?: number; player?: number }, onTurn: boolean): DialogueWhen | null {
  const yes = fns.filter((f) => f.type === TEST_TRUE).map((f) => AW2_STATE_TESTS[f.ptr]);
  const no = fns.filter((f) => f.type === TEST_FALSE).map((f) => AW2_STATE_TESTS[f.ptr]);
  if (yes.length !== 1 || !yes[0] || no.length > 1 || no.some((w) => !w)) return null;
  let w = yes[0];
  if (no.length) {
    // "Meter not empty, CO Power not usable yet": charging.
    if (!(w.type === 'meter' && w.full === undefined && no[0]!.type === 'meter' && no[0]!.full)) return null;
    w = { ...w, full: false };
  }
  return { ...w, ...at, ...(onTurn ? { onTurn: true } : {}) } as DialogueWhen;
}

/** The player a script makes win (`0x40 n`), or null. */
function winnerOf(rom: GbaRom, script: number): number | null {
  for (let at = rom.off(script), i = 0; i < 200 && at + 16 <= rom.size; at += 16, i++) {
    const op = rom.u32(at);
    if (op === OP_WIN) return rom.u32(at + 8);
    if (op === OP.end || op > 0xff) break;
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
 * list 3 scenes of a script that makes a player win, list 4 events (unit deployed, capture
 * started, End chosen with units waiting, maybe held by order tests) and list 5 (the first
 * player won / lost) at the end.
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
    const key = STATE_MOMENTS.includes(when.type) ? JSON.stringify([when.type, lines.map((l) => l.text)]) : JSON.stringify([when, lines]);
    if (seen.has(key)) return;
    seen.add(key);
    if (lines.length) res.dialogues.push({ when, lines, ...(repeat ? { repeat: true } : {}), rom: true });
  };
  if (briefing !== null) add({ type: 'start' }, readGbaDialogue(rom, briefing, o));
  if (events === null) return res;
  const flags = orderFlags(rom, triggerGroups(rom, events, LIST_ACTION));
  for (let list = 0; list < 6; list++) {
    for (const g of triggerGroups(rom, events, list)) {
      const lines = rom.isPtr(g.rec.ptr) ? readGbaDialogue(rom, g.rec.ptr, o) : [];
      if (!lines.length) continue;
      const when = groupWhen(rom, list, g, players, flags);
      if (!when) {
        res.unplaced++;
        continue;
      }
      // State scenes play once (looked at after every action).
      const anyDay = when.type !== 'end' && when.type !== 'start' && !STATE_MOMENTS.includes(when.type) && when.day === undefined;
      add(when, lines, anyDay && g.rec.arg === 0xff);
    }
  }
  return res;
}

/** The moment of a trigger group's scene, or null when it is not one we place. */
function groupWhen(rom: GbaRom, list: number, g: TriggerGroup, players: MapDef['players'], flags: ReadonlyMap<number, DialogueOrderTest>): DialogueWhen | null {
  // A flag still clear: the scene not shown yet (each plays once anyway).
  const tests = g.conds.filter((c) => c.type !== TEST_FLAG_CLEAR && !(c.type === 0 && !c.arg && !c.day));
  const days = tests.filter((c) => c.type === 0);
  const units = tests.filter((c) => c.type === TEST_UNIT);
  const day = days[0];
  const at = day?.day ? { day: day.day } : {};
  const who = day && day.arg >= 1 && day.arg <= players.length ? { player: day.arg - 1 } : {};
  const fns = tests.filter((c) => c.type === TEST_TRUE || c.type === TEST_FALSE);
  if ((LIST_TURN.includes(list) || list === LIST_ACTION) && fns.length && days.length <= 1 && days.length + fns.length === tests.length) {
    return stateWhen(fns, { ...at, ...who }, list !== LIST_ACTION);
  }
  if (LIST_TURN.includes(list) && days.length === 1 && tests.length === 1) return { type: 'turn', ...at, ...who };
  if (list === LIST_SELECT && units.length === 1 && days.length + units.length === tests.length && days.length <= 1) {
    const unit = UNITS[units[0]!.arg];
    return unit ? { type: 'select', unit, ...at, ...who } : null;
  }
  if (list === LIST_ACTION) {
    const win = winnerOf(rom, g.rec.ptr);
    return win !== null && win >= 1 && win <= players.length ? { type: 'end', winner: win - 1 } : null;
  }
  if (list === LIST_EVENT) {
    // Flag tests (2, 3) say how far a tutorial got: End's become order tests, the others are left out.
    const ev = tests.filter((c) => c.type === 4);
    const rest = tests.filter((c) => c.type !== 4 && c.type !== TEST_FLAG_SET && c.type !== TEST_UNIT);
    const code = ev.length === 1 && !rest.length ? ev[0]!.arg : -1;
    if (code === EVENT_CAPTURE && !units.length) return { type: 'capture' };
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

/** AW1: the setup script's scenes before the first turn, the end script's after a victory. */
export function readAw1Dialogues(rom: GbaRom, setup: number | null, end: number | null, o: GbaScriptOpts): GbaDialogues {
  const res: GbaDialogues = { dialogues: [], unplaced: 0 };
  for (const [when, s] of [
    [{ type: 'start' }, setup],
    [{ type: 'end', winner: 0 }, end],
  ] as const) {
    const lines = s === null ? [] : readGbaDialogue(rom, s, o);
    if (lines.length) res.dialogues.push({ when, lines, rom: true });
  }
  return res;
}

function picture(rom: GbaRom, ptr: number): Uint8Array | null {
  if (!rom.isPtr(ptr) || lz77Size(rom, rom.off(ptr)) !== PICTURE_SIZE) return null;
  return lz77(rom, rom.off(ptr));
}

function palette(rom: GbaRom, at: number): Uint16Array {
  const p = new Uint16Array(16);
  for (let i = 0; i < 16; i++) p[i] = rom.u16(at + i * 2);
  return p;
}

/**
 * The dialogue pictures (48x48, 4-bit 8x8 tiles in rows of 6, by mood), keyed like the faces'
 * ids without the game ("nell", "soldier:blueMoon").
 * - AW2: 24 rows of 0x44 bytes (0x084A0090; `sub_08043E3C`): word 2 = the palettes, words 3-5 =
 *   the pictures by mood.
 * - AW1: 5 pictures by CO (0x08285748, `sub_0801BE90`; missing moods are 0), palettes 32 bytes
 *   apart, their address in the literal pool just after the table's.
 */
export function readGbaPortraits(rom: GbaRom, game: GbaGame): Record<string, BattleFace> | undefined {
  const pic = (at: number) => picture(rom, rom.u32(at)) !== null;
  const out: Record<string, BattleFace> = {};
  if (game === 'aw2') {
    const rows = 24;
    for (let at = 0; at + rows * 0x44 <= rom.size; at += 4) {
      let ok = true;
      for (let r = 0; r < rows && ok; r++) ok = pic(at + r * 0x44 + 12) && pic(at + r * 0x44 + 16) && pic(at + r * 0x44 + 20) && rom.isPtr(rom.u32(at + r * 0x44 + 8));
      if (!ok) continue;
      for (let r = 0; r < rows; r++) {
        const row = at + r * 0x44;
        const key = r >= SOLDIER_FIRST ? `soldier:${ARMIES[r - SOLDIER_FIRST + 1]}` : COS[r];
        if (!key) continue;
        out[key] = { moods: [12, 16, 20].map((w) => picture(rom, rom.u32(row + w))!), palette: palette(rom, rom.off(rom.u32(row + 8))) };
      }
      return out;
    }
    return undefined;
  }
  const cos = 11;
  for (let at = 0; at + cos * 20 <= rom.size; at += 4) {
    let ok = true;
    for (let c = 0; c < cos && ok; c++) ok = pic(at + c * 20) && pic(at + c * 20 + 4) && pic(at + c * 20 + 8);
    if (!ok) continue;
    const addr = rom.base + at;
    const lit = rom.find([addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, addr >>> 24]);
    let pals: number | null = null;
    for (let l = lit; l >= 0 && l < lit + 0x20 && pals === null; l += 4) {
      const v = rom.u32(l);
      if (l > lit && rom.isPtr(v) && v !== addr) pals = rom.off(v);
    }
    if (lit < 0 || pals === null) return undefined;
    for (let c = 0; c < cos; c++) {
      const moods: Uint8Array[] = [];
      for (let m = 0; m < 5; m++) {
        const p = picture(rom, rom.u32(at + (c * 5 + m) * 4));
        if (p) moods.push(p);
        else break;
      }
      out[COS[c]!] = { moods, palette: palette(rom, pals + c * 32) };
    }
    return out;
  }
  return undefined;
}
