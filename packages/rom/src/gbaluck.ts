import type { LuckLock } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { triggerGroups, walkScript, type GbaScriptOpts, type TriggerGroup } from './gbadialogue.js';

/**
 * The luck lock of the original missions (engine `luck.ts`), read from their scripts. Both games turn it
 * on with a script call (op 0x00) to a 4-instruction function that stores 1 in byte 6 of the settings
 * struct (AW1 0x03004310 + 6: 0x08018C41, its clear 0x08018C35; AW2 0x03003FC0 + 6: 0x0801987C, its clear
 * 0x08019870, which no script calls). The moment comes from where the call falls in the script, not from
 * a table of missions (docs/research/scripts-audit.md § 2).
 */

/** `ldr r1,=settings; movs r0,#on; strb r0,[r1,#6]; bx lr`. */
const FLAG_FUNC = (on: boolean) => [0x01, 0x49, on ? 0x01 : 0x00, 0x20, 0x88, 0x71, 0x70, 0x47];
/** `push {lr}; movs r0,#winner; movs r1,#0x10; bl ...`: ends the mission (AW1 0x08018DB9, 0x08018DC9). Whatever follows it never runs. */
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
/** Ops of a Field Training script's guided part: the lock found past one of them depends on what the player does (event tables, tests), not on the clock. */
const GUIDED: ReadonlySet<number> = new Set([OP.callAndWait, OP.press, OP.events, OP.scriptedTurn]);

/** Whether the script call to `fn` sets the lock. */
export function setsLuckLock(rom: GbaRom, fn: number): boolean {
  return rom.isPtr(fn) && matchesAt(rom, rom.off(fn & ~1), FLAG_FUNC(true));
}

const endsMission = (rom: GbaRom, fn: number) => rom.isPtr(fn) && matchesAt(rom, rom.off(fn & ~1), MISSION_END_FUNC);

/**
 * AW1: when a setup script sets the lock, following the script's clock from the first turn (day 1, player 1):
 * `op 0x35 a` moves it to turn `a`, `op 0x32` to the turn after the current one. A time limit's script ends
 * the mission (`endsMission`) before it reaches the call; Field Training's guided part is not read (its lock
 * depends on what the player does), only the calls the script makes before it. `players`: the armies.
 */
export function readAw1LuckLock(rom: GbaRom, setup: number | null, o: Pick<GbaScriptOpts, 'hard' | 'hardTest'>, players: number): LuckLock | undefined {
  if (setup === null) return undefined;
  let day = 1;
  let player = 1;
  for (const { c } of walkScript(rom, setup, o)) {
    if (GUIDED.has(c.op)) return undefined;
    if (c.op === OP.waitTurn) {
      day = c.a >>> 16;
      player = c.a & 0xffff;
    } else if (c.op === OP.nextTurn) {
      day += player >= players ? 1 : 0;
      player = player >= players ? 1 : player + 1;
    } else if (c.op === OP.call && endsMission(rom, c.ptr)) return undefined;
    else if (c.op === OP.call && setsLuckLock(rom, c.ptr)) return day >= 1 && player >= 1 && player <= players ? { day, player: player - 1 } : undefined;
  }
  return undefined;
}

/** AW2's turn-start lists: the scripts that run as a player's turn begins. */
const TURN_LISTS = [0, 1];

/** The turn a trigger group runs on: its one test, "player `arg` (1-based, 0: any) and day (0: any)", read as the first such turn. */
function groupTurn(g: TriggerGroup): { day: number; player: number } | null {
  const tests = g.conds.filter((c) => !(c.type === 0 && !c.arg && !c.day));
  const [turn] = tests;
  return tests.length === 1 && turn?.type === 0 ? { day: turn.day || 1, player: Math.max(1, turn.arg) - 1 } : null;
}

/**
 * AW2: the lock the turn-start scripts of an entry (`events`, +0x04) set. The 14 missions that set it do so
 * in the day-1 opening scene of player 1; no script clears it afterwards.
 */
export function readAw2LuckLock(rom: GbaRom, events: number | null, o: Pick<GbaScriptOpts, 'hard' | 'hardTest'>): LuckLock | undefined {
  if (events === null) return undefined;
  for (const list of TURN_LISTS) {
    for (const g of triggerGroups(rom, events, list)) {
      const turn = groupTurn(g);
      if (!turn || !rom.isPtr(g.rec.ptr)) continue;
      for (const { c } of walkScript(rom, g.rec.ptr, o)) if (c.op === OP.call && setsLuckLock(rom, c.ptr)) return turn;
    }
  }
  return undefined;
}
