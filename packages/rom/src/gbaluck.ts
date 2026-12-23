import type { LuckLock } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { walkAw1Clock } from './aw1clock.js';
import type { GbaScriptOpts } from './gbadialogue.js';

/**
 * The luck lock of AW1's missions (engine `luck.ts`), read from their scripts. The game turns it on with a
 * script call (op 0x00) to a 4-instruction function that stores 1 in byte 6 of the settings struct
 * (0x03004310 + 6: 0x08018C41, its clear 0x08018C35). The moment comes from where the call falls in the
 * script, not from a table of missions (docs/research/scripts-audit.md § 2). AW2's scripts have the same
 * call (0x0801987C, byte 0x03003FC6), but its flag changes no battle between units (the only reader,
 * 0x08024D46, also wants a strike argument that the unit battle 0x08024F20 never passes; emulator,
 * 22/12/2026), so no AW2 mission is given a lock.
 */

/** `ldr r1,=settings; movs r0,#on; strb r0,[r1,#6]; bx lr`. */
const FLAG_FUNC = (on: boolean) => [0x01, 0x49, on ? 0x01 : 0x00, 0x20, 0x88, 0x71, 0x70, 0x47];
const OP_CALL = 0x00;

/** Whether the script call to `fn` sets the lock. */
export function setsLuckLock(rom: GbaRom, fn: number): boolean {
  return rom.isPtr(fn) && matchesAt(rom, rom.off(fn & ~1), FLAG_FUNC(true));
}

/**
 * AW1: when a setup script sets the lock, following the script's clock (`walkAw1Clock`). A time limit's script
 * ends the mission before it reaches the call; Field Training's guided part is not read (its lock depends on
 * what the player does), only the calls the script makes before it. `players`: the armies.
 */
export function readAw1LuckLock(rom: GbaRom, setup: number | null, o: Pick<GbaScriptOpts, 'hard' | 'hardTest'>, players: number): LuckLock | undefined {
  if (setup === null) return undefined;
  for (const { c, day, player } of walkAw1Clock(rom, setup, o, players)) {
    if (c.op === OP_CALL && setsLuckLock(rom, c.ptr)) return day >= 1 && player >= 1 && player <= players ? { day, player: player - 1 } : undefined;
  }
  return undefined;
}
