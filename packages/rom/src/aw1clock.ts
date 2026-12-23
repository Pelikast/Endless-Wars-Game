/** AW1's setup script read as a clock: the turn it has reached when each command runs, and the calls that end the mission. */
import { matchesAt, type GbaRom } from './bytes.js';
import { walkScript, type Command, type GbaScriptOpts } from './gbadialogue.js';

/** `push {lr}; movs r0,#winner; movs r1,#0x10; bl ...`: army `winner` (1-based) wins (AW1 0x08018DB9, 0x08018DC9). Whatever follows it never runs. */
const MISSION_END_FUNC = [0x00, 0xb5, null, 0x20, 0x10, 0x21];

const OP = {
  call: 0x00,
  /** A call that waits for the player's input (a test of the tutorial). */
  callAndWait: 0x1c,
  press: 0x11,
  events: 0x27,
  scriptedTurn: 0x3c,
  /** Waits for the next turn banner. */
  nextTurn: 0x32,
  /** Waits for the start of turn `a` (day << 16 | player, 1-based). */
  waitTurn: 0x35,
} as const;
/** Ops of a Field Training script's guided part: what follows one depends on what the player does (event tables, tests), not on the clock. */
const GUIDED: ReadonlySet<number> = new Set([OP.callAndWait, OP.press, OP.events, OP.scriptedTurn]);

/** The army (1-based) the command makes win, or null when it is no such call. */
export function missionWinner(rom: GbaRom, c: Command): number | null {
  if (c.op !== OP.call || !rom.isPtr(c.ptr)) return null;
  const at = rom.off(c.ptr & ~1);
  return matchesAt(rom, at, MISSION_END_FUNC) ? rom.u8(at + 2) : null;
}

/** One command, and the turn the script has waited for when it runs (`player` 1-based). */
export interface ClockStep {
  c: Command;
  day: number;
  player: number;
}

/**
 * The commands of a setup script from the first turn (day 1, player 1): `op 0x35 a` moves the clock to turn
 * `a`, `op 0x32` to the turn after the current one. Stops before Field Training's guided part, and after a
 * call that ends the mission. `players`: the armies.
 */
export function* walkAw1Clock(rom: GbaRom, setup: number, o: Pick<GbaScriptOpts, 'hard' | 'hardTest'>, players: number): Generator<ClockStep> {
  let day = 1;
  let player = 1;
  for (const { c } of walkScript(rom, setup, o)) {
    if (GUIDED.has(c.op)) return;
    if (c.op === OP.waitTurn) {
      day = c.a >>> 16;
      player = c.a & 0xffff;
    } else if (c.op === OP.nextTurn) {
      day += player >= players ? 1 : 0;
      player = player >= players ? 1 : player + 1;
    }
    yield { c, day, player };
    if (missionWinner(rom, c) !== null) return;
  }
}
