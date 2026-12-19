import type { DialogueLine, GuideInput, LuckLock, GuideNode, MapDef, MapDialogue, MapGuide, ScriptedOrder, ScriptedTurn } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { commandAt, COMMAND_SIZE, endsScript, readGbaDialogue, runCommand, sayText, walkScript, type Command, type GbaScriptOpts, type Walk } from './gbadialogue.js';
import { setsLuckLock } from './gbaluck.js';
import { literalAt } from './thumb.js';

/**
 * AW1's Field Training maps run the whole tutorial from their setup script, a coroutine of the
 * game's script engine (handler table 0x08281B14, docs/research/scripts-audit.md § 2). It says
 * Nell's lines, then waits for the player: either for an A press whose cursor it tests (ops 0x12,
 * 0x1C, then 0x1E on the test's answer: on a wrong tile, a correction such as "No, not there." and
 * the same wait again), or for one of the events of a table (op 0x27: unit selected 0x2C, a command
 * of the unit menu, End 0x29...), each answered by pressing A for the player (op 0x11: the command
 * goes through) or by a correction and the same table again. Olaf's turns in the first two maps are
 * recorded presses (ops 0x14 then 0x11, until 0x3C); the later maps hand his army to the computer
 * (0x1F) and wait for its turn (0x32). Op 0x39 lets the player play on alone.
 *
 * This reader walks every path of the script and builds the guidance graph (`MapGuide`), the turns
 * the script plays for Olaf (`ScriptedTurn`) and the scenes of the end of the battle (event 0x12).
 */

const OP = {
  call: 0x00,
  end: 0x04,
  stop: 0x05,
  press: 0x11,
  view: 0x14,
  text: 0x19,
  callAndWait: 0x1c,
  jump: 0x1d,
  branch: 0x1e,
  events: 0x27,
  computerTurn: 0x32,
  playOn: 0x39,
  scriptedTurn: 0x3c,
} as const;

/** Event codes the script can wait for (op 0x27), as the inputs of the guidance. */
const EVENTS: Readonly<Record<number, GuideInput>> = {
  0x0f: 'target',
  0x11: 'menu',
  0x18: 'capture',
  0x19: 'fire',
  0x1a: 'surface',
  0x1b: 'dive',
  0x1c: 'load',
  0x1d: 'drop',
  0x1e: 'dropTile',
  0x1f: 'join',
  0x20: 'supply',
  0x21: 'wait',
  0x29: 'end',
  0x2c: 'select',
};
/** The battle is over: its handler tests who won (a function we do not read) and says the end lines. */
const EVENT_GAME_OVER = 0x12;

/** GBA key bits (op 0x11's `a`). */
const KEY = { a: 0x01, right: 0x10, left: 0x20, up: 0x40, down: 0x80 } as const;
/** A press the script makes for the player waits a frame; Olaf's recorded presses wait longer. */
const ACCEPT_WAIT = 1;

const MAX_NODES = 2000;
const MAX_STEPS = 20000;

/** What a test function (ops 0x00, 0x1C) checks. */
type TestShape = { kind: 'tiles'; tiles: { x: number; y: number }[] } | { kind: 'any' } | { kind: 'idle' } | { kind: 'unknown' };

/** `ldr r0,=flag; ldrb r0,[r0]; bx lr`: reads the answer the last test left (0x08037EE4). */
const FLAG_READER = [null, 0x48, 0x00, 0x78, 0x70, 0x47];
/** `ldr r0,=answer; ldrh r0,[r0]; cmp r0,#0; bne`: the Yes / No window's answer was Yes (0x08037EFC). */
const YES_READER = [null, 0x48, 0x00, 0x88, 0x00, 0x28, null, 0xd1];
/**
 * 0x08036B18: counts the player's units still waiting for orders (status byte 1, slots 1-63 of the
 * unit table) and passes when none is left: End may go through.
 */
const NO_UNIT_WAITING = [0x30, 0xb5, 0x00, 0x23, 0x01, 0x22, 0x40, 0x25, null, 0x48, 0x04, 0x68, 0x11, 0x1c, 0x29, 0x43, 0x48, 0x00, 0x40, 0x18, 0x80, 0x00, 0x00, 0x19, 0x00, 0x78, 0x01, 0x28];

/** End of a Thumb function: `bx lr` or `pop {..., pc}`. */
const isReturn = (op: number) => op === 0x4770 || (op & 0xff00) === 0xbd00;

/**
 * A test function: the tiles it compares the cursor with (`ldr r0,=cursor; ldr r1,[r0]; ldr r0,=xy;
 * cmp r1,r0`, xy = x | y << 16), passing always (it only sets the answer), or a known count.
 */
function testShape(rom: GbaRom, fn: number): TestShape {
  const at = rom.off(fn & ~1);
  if (matchesAt(rom, at, NO_UNIT_WAITING)) return { kind: 'idle' };
  const literals: number[] = [];
  let compares = false;
  for (let p = at; p < at + 0x60; p += 2) {
    const op = rom.u16(p);
    if (isReturn(op)) break;
    const lit = literalAt(rom, p);
    if (lit !== null) literals.push(rom.u32(lit));
    if ((op & 0xffc0) === 0x4280) compares = true;
  }
  const ram = (v: number) => v >>> 24 === 0x02 || v >>> 24 === 0x03;
  if (!literals.length || !literals.every((v) => ram(v) || (v & 0xffc0ffc0) === 0)) return { kind: 'unknown' };
  const tiles = literals.filter((v) => !ram(v)).map((v) => ({ x: v & 0xffff, y: v >>> 16 }));
  if (tiles.length && compares) return { kind: 'tiles', tiles };
  return !compares && literals.length === 1 ? { kind: 'any' } : { kind: 'unknown' };
}

/** Recorded presses of one of Olaf's turns: where the cursor starts (op 0x14) and each key. */
interface Recording {
  cursor: { x: number; y: number } | null;
  keys: { cursor: { x: number; y: number } | null; key: number }[];
}

/**
 * The orders a recording gives: A on a unit selects it, the arrows walk the cursor (the path), A picks
 * the tile, then each A takes the first entry of a menu (one: Wait; two: Fire, then its target).
 */
export function recordedOrders(rec: Recording): ScriptedOrder[] {
  const orders: ScriptedOrder[] = [];
  let cursor = rec.cursor;
  let order: (ScriptedOrder & { menu: number; picked: boolean }) | null = null;
  const finish = () => {
    if (order) orders.push({ x: order.x, y: order.y, path: order.path, ...(order.menu >= 2 ? { fire: true } : {}) });
    order = null;
  };
  for (const k of rec.keys) {
    if (k.cursor) {
      finish();
      cursor = k.cursor;
    }
    if (!cursor) continue;
    if (k.key === KEY.a) {
      if (!order) order = { x: cursor.x, y: cursor.y, path: [], menu: 0, picked: false };
      else if (!order.picked) order.picked = true;
      else order.menu++;
      continue;
    }
    if (order?.picked) finish();
    const dx = k.key === KEY.right ? 1 : k.key === KEY.left ? -1 : 0;
    const dy = k.key === KEY.down ? 1 : k.key === KEY.up ? -1 : 0;
    cursor = { x: cursor.x + dx, y: cursor.y + dy };
    if (order && (dx || dy)) order.path.push([cursor.x, cursor.y]);
  }
  finish();
  return orders;
}

export interface Aw1Guidance {
  guide: MapGuide;
  /** The luck lock the tutorial sets when its Capture event passes (Tank Ops), when it does. */
  luckLock?: LuckLock;
  scriptedTurns: ScriptedTurn[];
  /** The scenes of the end of the battle (the game-over event's handler). */
  dialogues: MapDialogue[];
  /** Scenes of the script's event tables that the guidance does not place (events with no counterpart). */
  unplaced: number;
}

/**
 * The luck lock a Capture event's handler (code 0x18) sets: it tests the cursor's tile (one tile, `testShape`), branches on
 * the answer (op 0x1E) to the flow that says the lesson's last lines and calls the lock (Tank Ops, 0x082ABD18 -> 0x082ABD88
 * -> 0x082ABEA8: "the secret capture scene"), so the lock engages when the capture starts on that tile.
 */
function captureLuckLock(rom: GbaRom, handler: number, o: GbaScriptOpts): LuckLock | undefined {
  let test: TestShape | null = null;
  for (const { c } of walkScript(rom, handler, o)) {
    if (c.op === OP.call && rom.isPtr(c.ptr)) test = testShape(rom, c.ptr);
    else if (c.op === OP.branch && rom.isPtr(c.ptr) && rom.isPtr(c.b) && matchesAt(rom, rom.off(c.b & ~1), FLAG_READER)) {
      const [tile] = test?.kind === 'tiles' && test.tiles.length === 1 ? test.tiles : [];
      if (tile) for (const step of walkScript(rom, c.ptr, o)) if (step.c.op === OP.call && setsLuckLock(rom, step.c.ptr)) return { capture: [tile.x, tile.y] };
      return undefined;
    }
  }
  return undefined;
}

type Draft = GuideNode | { type: 'link'; next: number };

/** A walk's chain of nodes: where the next node's index goes, the scene being said, the test and the presses pending. */
class Chain {
  private lines: DialogueLine[] | null = null;
  test: TestShape | null = null;
  rec: Recording = { cursor: null, keys: [] };
  /** Sets the next node of the last one. */
  link: (i: number) => void;

  constructor(
    private add: (n: Draft) => number,
    private setNext: (i: number, j: number) => void,
    head: number,
  ) {
    this.link = (i) => setNext(head, i);
  }

  emit(n: Draft): number {
    this.lines = null;
    const i = this.add(n);
    this.link(i);
    this.link = (j) => this.setNext(i, j);
    return i;
  }

  /** A line: said with the lines before it since the last other node. */
  say(line: DialogueLine): void {
    if (!this.lines) {
      const say: Extract<GuideNode, { type: 'say' }> = { type: 'say', lines: [], next: -1 };
      this.emit(say);
      this.lines = say.lines;
    }
    this.lines.push(line);
  }

  /** A recorded press of Olaf's turn. */
  press(key: number): void {
    this.rec.keys.push({ cursor: this.rec.cursor, key });
    this.rec.cursor = null;
  }
}

/** Builds the graph: one walk per label (jump or branch target, event handler), each label one node. */
class GuideBuilder {
  readonly nodes: Draft[] = [];
  readonly labels = new Map<number, number>();
  /** Enemy nodes and the recorded orders that play there (none: the computer plays). */
  readonly enemies = new Map<number, ScriptedOrder[]>();
  readonly dialogues: MapDialogue[] = [];
  luckLock: LuckLock | undefined;
  unplaced = 0;
  private steps = 0;

  constructor(
    private rom: GbaRom,
    private o: GbaScriptOpts,
  ) {}

  private add(n: Draft): number {
    if (this.nodes.length >= MAX_NODES) throw new RangeError('guide too long');
    return this.nodes.push(n) - 1;
  }

  /** The node the flow from `pc` starts with (a label: walked once, later flows link to it). */
  flow(pc: number, w: Walk): number {
    const known = this.labels.get(pc);
    if (known !== undefined) return known;
    const head = this.add({ type: 'link', next: -1 });
    this.labels.set(pc, head);
    this.walk(pc, { ...w, marks: [...w.marks], until: [] }, head);
    return head;
  }

  /** Walks from `pc`, chaining the nodes it makes after `head` (a link whose `next` it sets). */
  private walk(start: number, w: Walk, head: number): void {
    const { rom } = this;
    const chain = new Chain((n) => this.add(n), (i, j) => this.setNext(i, j), head);
    for (let pc = start; rom.isPtr(pc); pc += COMMAND_SIZE) {
      if (++this.steps > MAX_STEPS) throw new RangeError('guide too long');
      const c = commandAt(rom, rom.off(pc));
      if (!c || c.op > 0xff || c.op === OP.end || c.op === OP.playOn || c.op === OP.stop) {
        chain.emit({ type: 'end' });
        return;
      }
      if (!this.command(c, pc, w, chain)) return;
    }
    chain.emit({ type: 'end' });
  }

  /** One command of a walk; false when the walk ends there (a jump, an event table). */
  private command(c: Command, pc: number, w: Walk, chain: Chain): boolean {
    const { rom } = this;
    switch (c.op) {
      case OP.text: {
        const line = sayText(rom, c, w, this.o);
        if (line) chain.say(line);
        break;
      }
      case OP.call:
      case OP.callAndWait: {
        const shape = rom.isPtr(c.ptr) ? testShape(rom, c.ptr) : null;
        if (!shape || shape.kind === 'unknown') break;
        if (c.op === OP.callAndWait) chain.emit({ type: 'input', next: -1 });
        chain.test = shape;
        break;
      }
      case OP.branch:
        return this.branch(c, w, chain);
      case OP.jump:
        if (rom.isPtr(c.ptr)) chain.link(this.flow(c.ptr, w));
        else chain.emit({ type: 'end' });
        return false;
      case OP.press:
        // Other presses of a frame (Special Intel's cursor demonstrations) show nothing here.
        if (c.b > ACCEPT_WAIT) chain.press(c.a);
        else if (c.a === KEY.a) chain.emit({ type: 'accept', next: -1 });
        break;
      case OP.view:
        chain.rec.cursor = { x: c.a & 0xffff, y: c.a >>> 16 };
        runCommand(c, pc, w, this.o);
        break;
      case OP.scriptedTurn:
      case OP.computerTurn: {
        const node = chain.emit({ type: 'enemy', next: -1 });
        this.enemies.set(node, c.op === OP.scriptedTurn ? recordedOrders(chain.rec) : []);
        chain.rec = { cursor: null, keys: [] };
        break;
      }
      case OP.events:
        chain.link(this.events(c, w));
        return false;
      default:
        runCommand(c, pc, w, this.o);
    }
    return true;
  }

  /** Op 0x1E: on the last test's answer (a test node), or the Yes / No window's (the guidance answers Yes, its first choice). */
  private branch(c: Command, w: Walk, chain: Chain): boolean {
    const { rom } = this;
    if (!rom.isPtr(c.b) || !rom.isPtr(c.ptr)) return true;
    const reader = rom.off(c.b & ~1);
    if (matchesAt(rom, reader, YES_READER)) {
      chain.link(this.flow(c.ptr, w));
      return false;
    }
    if (!chain.test || !matchesAt(rom, reader, FLAG_READER)) return true;
    const node = chain.emit(testNode(chain.test, this.flow(c.ptr, w)));
    chain.link = (j) => this.setWrong(node, j);
    chain.test = null;
    return true;
  }

  /** Op 0x27: a node waiting for the events of its table (the table's address is its label). */
  private events(c: Command, w: Walk): number {
    const { rom } = this;
    const known = this.labels.get(c.ptr);
    if (known !== undefined) return known;
    const on: Extract<GuideNode, { type: 'on' }> = { type: 'on', events: [] };
    const node = this.add(on);
    this.labels.set(c.ptr, node);
    for (let at = rom.isPtr(c.ptr) ? rom.off(c.ptr) : rom.size, i = 0; at + 8 <= rom.size && rom.u8(at) !== 0xff && i < 32; at += 8, i++) {
      const code = rom.u8(at);
      const handler = rom.u32(at + 4);
      const input = EVENTS[code];
      if (input && rom.isPtr(handler)) {
        on.events.push({ input, next: this.flow(handler, w) });
        if (input === 'capture') this.luckLock ??= captureLuckLock(rom, handler, this.o);
      }
      else if (code === EVENT_GAME_OVER && rom.isPtr(handler)) this.gameOver(handler);
      // A lesson with no counterpart here (Special Intel's map menu, L button, Yield...): a scene left out.
      else if (rom.isPtr(handler) && readGbaDialogue(rom, handler, this.o).length) this.unplaced++;
    }
    return node;
  }

  /** The game-over handler: lines on the branch its win test takes (the player won), and after it (lost). */
  private gameOver(handler: number): void {
    const { rom } = this;
    for (let pc = handler, i = 0; i < 16; pc += COMMAND_SIZE, i++) {
      const c = commandAt(rom, rom.off(pc));
      if (!c || endsScript(c.op)) return;
      if (c.op !== OP.branch || !rom.isPtr(c.ptr)) continue;
      const enemy = this.o.map.players.findIndex((p, k) => k > 0 && (p.team ?? k + 1) !== (this.o.map.players[0]?.team ?? 1));
      for (const [winner, from] of [
        [0, c.ptr],
        [enemy, pc + COMMAND_SIZE],
      ] as const) {
        const lines = winner >= 0 ? readGbaDialogue(rom, from, this.o) : [];
        if (lines.length) this.dialogues.push({ when: { type: 'end', winner }, lines, rom: true });
      }
      return;
    }
  }

  setNext(i: number, j: number): void {
    const n = this.nodes[i];
    if (n && 'next' in n) n.next = j;
  }

  private setWrong(i: number, j: number): void {
    const n = this.nodes[i];
    if (n?.type === 'test') n.wrong = j;
  }
}

function testNode(shape: TestShape, ok: number): Extract<GuideNode, { type: 'test' }> {
  if (shape.kind === 'tiles') return { type: 'test', tiles: shape.tiles, ok, wrong: -1 };
  if (shape.kind === 'idle') return { type: 'test', idle: true, ok, wrong: -1 };
  return { type: 'test', ok, wrong: -1 };
}

/** The graph without its links (each points at its target), renumbered from the start node. */
function resolve(drafts: Draft[], start: number): { nodes: GuideNode[]; index: Map<number, number> } {
  const target = (i: number): number => {
    for (let k = 0, j = i; k < drafts.length; k++) {
      const n = drafts[j];
      if (n?.type !== 'link') return j;
      j = n.next;
    }
    return -1;
  };
  const index = new Map<number, number>();
  const order: number[] = [];
  const visit = (i: number): number => {
    const t = target(i);
    if (t < 0) return -1;
    let k = index.get(t);
    if (k === undefined) {
      k = order.push(t) - 1;
      index.set(t, k);
    }
    return k;
  };
  visit(start);
  const nodes: GuideNode[] = [];
  // A link to nowhere (the script ran off its end) becomes an end node.
  const next = (i: number) => {
    const v = visit(i);
    return v < 0 ? order.push(-1) - 1 : v;
  };
  for (let k = 0; k < order.length; k++) {
    const at = order[k]!;
    const n = drafts[at];
    if (at < 0 || !n || n.type === 'link') nodes.push({ type: 'end' });
    else if (n.type === 'test') nodes.push({ ...n, ok: next(n.ok), wrong: next(n.wrong) });
    else if (n.type === 'on') nodes.push({ type: 'on', events: n.events.map((e) => ({ input: e.input, next: next(e.next) })) });
    else if ('next' in n) nodes.push({ ...n, next: next(n.next) });
    else nodes.push(n);
  }
  return { nodes, index };
}

/** Fewest enemy turns on a path from the start to each node: an enemy node met after k of them plays on day k + 1. */
function enemyDays(nodes: GuideNode[]): number[] {
  const days = nodes.map(() => Infinity);
  const queue: number[] = [0];
  days[0] = 0;
  while (queue.length) {
    const i = queue.shift()!;
    const n = nodes[i]!;
    const d = days[i]! + (n.type === 'enemy' ? 1 : 0);
    const next = n.type === 'test' ? [n.ok, n.wrong] : n.type === 'on' ? n.events.map((e) => e.next) : 'next' in n ? [n.next] : [];
    for (const j of next) {
      if (d < days[j]!) {
        days[j] = d;
        if (n.type === 'enemy') queue.push(j);
        else queue.unshift(j);
      }
    }
  }
  return days;
}

/** The guidance of a Field Training map's setup script, or null when it has none. */
export function readAw1Guidance(rom: GbaRom, setup: number, o: GbaScriptOpts, map: Pick<MapDef, 'players'>): Aw1Guidance | null {
  const b = new GuideBuilder(rom, o);
  const w: Walk = { face: null, mood: 0, right: null, focus: null, marks: [], until: [], song: null };
  let start: number;
  try {
    start = b.flow(setup, w);
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
  const { nodes, index } = resolve(b.nodes, start);
  if (!nodes.some((n) => n.type !== 'say' && n.type !== 'end')) return null;
  const days = enemyDays(nodes);
  const team = (k: number) => map.players[k]?.team ?? k + 1;
  const enemy = map.players.findIndex((_, k) => team(k) !== team(0));
  const scriptedTurns: ScriptedTurn[] = [];
  for (const [draft, orders] of b.enemies) {
    const k = index.get(draft);
    const day = k === undefined ? Infinity : days[k]! + 1;
    if (orders.length && enemy > 0 && Number.isFinite(day)) scriptedTurns.push({ player: enemy, day, orders });
  }
  scriptedTurns.sort((x, y) => x.day - y.day);
  return { guide: { nodes }, scriptedTurns, dialogues: b.dialogues, unplaced: b.unplaced, ...(b.luckLock ? { luckLock: b.luckLock } : {}) };
}
