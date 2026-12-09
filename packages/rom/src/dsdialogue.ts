import { STATE_MOMENTS, type DialogueCond, type DialogueLine, type DialogueWhen, type MapDef, type MapDialogue } from '@awm/engine';
import { codeSignature } from './armsig.js';
import { DS_COS } from './ds.js';
import { COMMAND_SIZE, condBase, endsScript, K_DAY, K_TEST_TRUE, LIST_ACTION, LIST_END_OF_GAME, NO_DAY, nextCommand, readCommand, readScript, scriptGroups, scriptWinner, type Cond, type DsCode, type ScriptCommand, type ScriptOpts } from './dsscript.js';
import { ARMIES, UNITS } from './gba.js';

/**
 * Dual Strike mission dialogue, read from the map scripts (sturmds `event_script.h`). Commands
 * `u8 op, u32 ptr, s16 a, s16 b, u32 arg`:
 * - 23 opens the window with picture `a` (CO id in bits 0-6, mood in bits 8-9; soldiers from 28;
 *   bit 15: player `a & 0x7fff`'s front CO, mood `b` counted from 1), 57/58 change it, 25 prints
 *   text `arg`, 24 closes the window;
 * - 49 takes the window colour of player `a` (5: the current one), 50 of army `a`: Black Hole's
 *   puts the picture on the right in the campaign (`EVENT_PICTURE_ON_RIGHT`);
 * - 20 / 81 move the view to tile (a, b), 21 by (a, b); 41 puts an arrow on map pixel (a, b), 42
 *   takes them away; 71 starts song `arg`;
 * - 77 skips the next `arg` commands unless player `a >> 1` (5: current) has CO `b` in slot
 *   `a & 1`; 78 jumps when player `arg` has COs `a` and `b`; 63 / 64 jump on a game flag set /
 *   clear (flags mark scenes seen: read as clear); 30 jumps on a test (not followed).
 */

const OP = {
  view: 20,
  viewBy: 21,
  open: 23,
  text: 25,
  arrow: 41,
  arrowsOff: 42,
  playerColour: 49,
  armyColour: 50,
  picture: 57,
  setPicture: 58,
  ifFlagClear: 64,
  song: 71,
  unlessCo: 77,
  ifCos: 78,
  scroll: 81,
} as const;
const LIST_TURN = [0, 1];
const LIST_SELECT = 2;
/** Menu and action events (same codes as AW2): the test's `param` is the event code. */
const LIST_EVENT = 4;
const K_UNIT = 3;
const K_EVENT = 12;
const EVENT_BUILT = 14;
const EVENT_CAPTURE = 24;
const EVENT_END_WITH_IDLE_UNITS = 41;
const K_FLAG_CLEAR = 9;
const K_TEST_FALSE = 18;
/**
 * Test functions of the state scenes, by code signature (`codeSignature`; scripts overlay, US
 * 0x02350708, 0x02351174 and 0x02351268, the same code relinked in the European build): all the
 * turn's player's units out of fuel, one of their Stealths (unit 12) at half its fuel or less
 * (the selected unit for the third).
 */
const DS_STATE_TESTS: Record<number, DialogueWhen> = {
  0x044ef1f3: { type: 'fuel' },
  0x8f8bd3b3: { type: 'fuel', unit: 'stealth', half: true },
  0xe7b619a8: { type: 'fuel', unit: 'stealth', half: true },
};
const NO_FLAG = 0xff;
const CURRENT = 5;
const SOLDIER_FIRST = 28;
const BLACK_HOLE = 5;
const MAX_STEPS = 6000;

/** The portrait an event picture number stands for: "awds:<co>" or "soldier:<army>". */
function dsFace(picture: number): string | null {
  const id = picture & 0x7f;
  if (id >= SOLDIER_FIRST) {
    const army = ARMIES[id - SOLDIER_FIRST + 1];
    return army ? `soldier:${army}` : null;
  }
  const co = DS_COS[id];
  return co ? `awds:${co}` : null;
}

/** What the dialogue window shows as the script runs, and the conditions on the path taken. */
interface Walk {
  face: string | null;
  mood: number;
  right: boolean;
  focus: { x: number; y: number } | null;
  marks: { x: number; y: number }[];
  song: number | null;
  conds: DialogueCond[];
  /** Conditions of op 77 with the address they stop at. */
  until: { cond: DialogueCond; end: number }[];
}

const opt = (player: number | undefined) => (player === undefined ? {} : { player });
/** A script's player number as a player index (5: the current player, none). */
const player = (n: number) => (n === CURRENT ? undefined : n - 1);

/**
 * Reads the lines of one script, both ways of each CO test followed (each line with its
 * conditions). The walks share one step budget. `textOf` gives a text id's string with "\n" and "\f".
 */
class DialogueReader {
  readonly lines: DialogueLine[] = [];
  private steps = 0;

  constructor(
    private readonly code: DsCode,
    private readonly map: Pick<MapDef, 'width' | 'height' | 'players'>,
    private readonly textOf: (id: number) => string | null,
  ) {}

  /** Runs the script from `start` until it ends, loops back or leaves the code. */
  walk(start: number, w: Walk): void {
    const seen = new Set<number>();
    for (let pc = start; ; ) {
      if (++this.steps > MAX_STEPS) return;
      const img = this.code.at(pc);
      if (!img || seen.has(pc)) return;
      seen.add(pc);
      const c = readCommand(img, pc);
      if (!c) return;
      w.until = w.until.filter((u) => pc < u.end);
      // A flag test: flags mark scenes seen, read as clear.
      if (c.op === OP.ifFlagClear) {
        pc = c.ptr;
        continue;
      }
      this.run(c, pc, w);
      if (endsScript(c.op)) return;
      pc = nextCommand(c, pc);
    }
  }

  private run(c: ScriptCommand, pc: number, w: Walk): void {
    const { a, b } = c;
    switch (c.op) {
      case OP.open:
      case OP.picture:
      case OP.setPicture:
        this.picture(a, b, w);
        break;
      case OP.playerColour: {
        // The current player: in the campaign, the player's side (slot 1) unless it is Black Hole.
        const p = this.map.players[a === CURRENT ? 0 : a - 1];
        w.right = p?.army === 'blackHole';
        break;
      }
      case OP.armyColour:
        w.right = a === BLACK_HOLE;
        break;
      case OP.view:
      case OP.scroll:
        if (this.onMap(a, b)) w.focus = { x: a, y: b };
        break;
      case OP.viewBy:
        if (w.focus && this.onMap(w.focus.x + a, w.focus.y + b)) w.focus = { x: w.focus.x + a, y: w.focus.y + b };
        break;
      case OP.arrow:
        if (this.onMap(a >> 4, b >> 4) && w.marks.length < 16) w.marks = [...w.marks, { x: a >> 4, y: b >> 4 }];
        break;
      case OP.arrowsOff:
        w.marks = [];
        break;
      case OP.song:
        w.song = c.arg;
        break;
      case OP.text:
        this.print(c.arg, w);
        break;
      case OP.unlessCo: {
        const co = DS_COS[b & 0x7f];
        if (co) w.until = [...w.until, { cond: { ...opt(player(a >> 1)), cos: [`awds:${co}`], ...(a & 1 ? { tag: true } : {}) }, end: pc + COMMAND_SIZE * (c.arg + 1) }];
        break;
      }
      case OP.ifCos: {
        const x = DS_COS[a & 0x7f];
        const y = DS_COS[b & 0x7f];
        if (!x || !y) break;
        const cond: DialogueCond = { ...opt(player(c.arg)), cos: [`awds:${x}`, `awds:${y}`] };
        this.walk(c.ptr, { ...w, conds: [...w.conds, cond] });
        w.conds = [...w.conds, { ...cond, not: true }];
        break;
      }
    }
  }

  /** The picture of ops 23, 57 and 58: an event picture number, or (bit 15) a player's front CO. */
  private picture(a: number, b: number, w: Walk): void {
    if (a === -1) return;
    if (a & 0x8000) {
      const p = this.map.players[(a & 0x7fff) === CURRENT ? 0 : (a & 0x7fff) - 1];
      w.face = p?.co ?? null;
      w.mood = Math.max(0, b - 1);
    } else {
      w.face = dsFace(a);
      w.mood = (a >> 8) & 3;
    }
  }

  /** A line of text `id`, said by the face shown (the view and song it brings are then spent). */
  private print(id: number, w: Walk): void {
    const text = this.textOf(id);
    if (!text || !w.face) return;
    const conds = [...w.conds, ...w.until.map((u) => u.cond)];
    this.lines.push({
      face: w.face,
      ...(w.mood ? { mood: w.mood } : {}),
      ...(w.right ? { right: true } : {}),
      text,
      ...(w.focus ? { focus: w.focus } : {}),
      ...(w.marks.length ? { marks: w.marks } : {}),
      ...(w.song !== null ? { song: w.song } : {}),
      ...(conds.length ? { if: conds } : {}),
    });
    w.focus = null;
    w.song = null;
  }

  private onMap(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.map.width && y < this.map.height;
  }
}

/** The lines of the script at `start` (see `DialogueReader`). */
function readDialogueScript(code: DsCode, start: number, map: Pick<MapDef, 'width' | 'height' | 'players'>, textOf: (id: number) => string | null): DialogueLine[] {
  const reader = new DialogueReader(code, map, textOf);
  reader.walk(start, { face: null, mood: 0, right: false, focus: null, marks: [], song: null, conds: [], until: [] });
  return reader.lines;
}


/** When a group's scene plays, if it is a moment we know. */
function momentOf(list: number, tests: Cond[], winner: number | null, players: MapDef['players'], stateTest: (fn: number) => DialogueWhen | undefined): DialogueWhen | null {
  if (winner !== null) return { type: 'end', winner };
  // A flag still clear: the scene (or one sharing its flag) not shown yet; scenes play once anyway.
  tests = tests.filter((c) => condBase(c) !== K_FLAG_CLEAR);
  if (list === LIST_END_OF_GAME) {
    // The end-of-game test: the first player's team won (15) or not (18).
    if (tests.length !== 1) return null;
    const k = condBase(tests[0]!);
    if (k === K_TEST_TRUE) return { type: 'end', winner: 0 };
    if (k !== K_TEST_FALSE) return null;
    const team = (i: number) => players[i]?.team ?? i + 1;
    const other = players.findIndex((_, i) => team(i) !== team(0));
    return other >= 0 ? { type: 'end', winner: other } : null;
  }
  // A state test (with the turn's player and day): looked at as the game goes.
  const fns = tests.filter((c) => condBase(c) === K_TEST_TRUE || condBase(c) === K_TEST_FALSE);
  const state = fns.length === 1 && condBase(fns[0]!) === K_TEST_TRUE ? stateTest(fns[0]!.ptr) : undefined;
  if ((LIST_TURN.includes(list) || list === LIST_ACTION) && state) {
    const days = tests.filter((c) => condBase(c) === K_DAY);
    if (days.length + 1 !== tests.length || days.length > 1) return null;
    const d = days[0];
    const at = d && d.day !== NO_DAY ? { day: d.day } : {};
    const who = d && d.param > 0 && d.param <= players.length ? { player: d.param - 1 } : {};
    return { ...state, ...at, ...who, ...(list !== LIST_ACTION ? { onTurn: true } : {}) } as DialogueWhen;
  }
  const events = tests.filter((c) => condBase(c) === K_EVENT);
  // Events also test functions (true or false) we do not read: the event is what matters.
  if (list === LIST_EVENT) tests = tests.filter((c) => condBase(c) !== K_EVENT && condBase(c) !== K_TEST_TRUE && condBase(c) !== K_TEST_FALSE);
  const days = tests.filter((c) => condBase(c) === K_DAY);
  const units = tests.filter((c) => condBase(c) === K_UNIT);
  if (days.length + units.length !== tests.length || days.length > 1 || units.length > 1) return null;
  const day = days[0];
  const at = day && day.day !== NO_DAY ? { day: day.day } : {};
  const who = day && day.param > 0 && day.param <= players.length ? { player: day.param - 1 } : {};
  // Day 0: before the first turn.
  if (list === LIST_EVENT) {
    const code = events.length === 1 ? events[0]!.param : -1;
    if (code === EVENT_CAPTURE && !units.length) return { type: 'capture', ...at, ...who };
    if (code === EVENT_END_WITH_IDLE_UNITS && !units.length) return { type: 'endTurn', ...at, ...who };
    if (code !== EVENT_BUILT) return null;
    const unit = units.length ? UNITS[units[0]!.param] : undefined;
    return !units.length || unit ? { type: 'build', ...(unit ? { unit } : {}), ...at, ...who } : null;
  }
  if (LIST_TURN.includes(list) && !units.length && day?.day === 0) return { type: 'start' };
  if (LIST_TURN.includes(list) && !units.length && day) return { type: 'turn', ...at, ...who };
  if (list === LIST_SELECT && units.length) {
    const unit = UNITS[units[0]!.param];
    return unit ? { type: 'select', unit, ...at, ...who } : null;
  }
  return null;
}

export interface DsDialogues {
  dialogues: MapDialogue[];
  /** Scenes whose moment is not one we place yet (tests, menus, flags...). */
  unplaced: number;
}

export function readDsDialogues(
  code: DsCode,
  script: number,
  opts: ScriptOpts,
  map: Pick<MapDef, 'width' | 'height' | 'players'>,
  textOf: (id: number) => string | null,
): DsDialogues {
  const res: DsDialogues = { dialogues: [], unplaced: 0 };
  const seen = new Set<string>();
  const stateTest = (fn: number) => {
    const img = code.at(fn);
    const signature = img && codeSignature(img, fn);
    return signature === null ? undefined : DS_STATE_TESTS[signature];
  };
  for (const { list, tests, rec } of scriptGroups(code, script, opts)) {
    if (!rec.ptr) continue;
    const lines = readDialogueScript(code, rec.ptr, map, textOf);
    if (!lines.length) continue;
    const s = list === LIST_ACTION ? readScript(code, rec.ptr) : null;
    const winner = s?.win ? scriptWinner(opts.players, s.win) : null;
    const when = momentOf(list, tests, winner, opts.players, stateTest);
    if (!when) {
      res.unplaced++;
      continue;
    }
    // The same scene under two tests we do not tell apart: once is enough (a state scene both at
    // the turn start and after actions: the first one).
    const key = STATE_MOMENTS.includes(when.type) ? JSON.stringify([when.type, lines.map((l) => l.text)]) : JSON.stringify([when, lines]);
    if (seen.has(key)) continue;
    seen.add(key);
    const anyDay = when.type !== 'start' && when.type !== 'end' && !STATE_MOMENTS.includes(when.type) && when.day === undefined;
    res.dialogues.push({ when, lines, ...(anyDay && rec.param === NO_FLAG ? { repeat: true } : {}), rom: true });
  }
  return res;
}
