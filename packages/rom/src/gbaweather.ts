import { matchesAt, type GbaRom } from './bytes.js';
import { blTarget } from './thumb.js';

/**
 * AW1's random weather, switched on by a mission's setup script (op 0x00, a call): the function
 * 0x08037FA5 is a wrapper, `push {lr}; bl setMode; pop {r0}; bx r0`, of 0x080357D8, which stores 1 in the
 * weather mode of the settings struct (0x03004310 + 0x2D: 0 fair, 1 random, 2 and 3 fixed). The picker
 * 0x080353A8 then draws at each turn start while the weather is clear (engine `weather.ts`). Only the three
 * "Captain Drake!" missions call it; the versus menu sets the same byte itself (random is its default), and
 * the War Room's game preparation resets it to fair (docs/research/README.md). Found by these bytes, never by
 * a mission id.
 */

/** `push {lr}; bl ...; pop {r0}; bx r0`. */
const WRAPPER = [0x00, 0xb5, null, null, null, null, 0x01, 0xbc, 0x00, 0x47];
/** `ldr r0,=settings; adds r0,#0x2d; movs r1,#1; strb r1,[r0]; bx lr`. */
const SET_RANDOM_MODE = [null, 0x48, 0x2d, 0x30, 0x01, 0x21, 0x01, 0x70, 0x70, 0x47];

/** Whether the script call to `fn` puts the settings' weather mode on random. */
export function setsRandomWeather(rom: GbaRom, fn: number): boolean {
  if (!rom.isPtr(fn)) return false;
  const at = rom.off(fn & ~1);
  if (!matchesAt(rom, at, WRAPPER)) return false;
  const callee = blTarget(rom, at + 2);
  return callee !== null && matchesAt(rom, callee, SET_RANDOM_MODE);
}
