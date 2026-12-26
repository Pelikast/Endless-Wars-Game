/** AW1: the CO each campaign mission starts with, from the campaign's CO screen (the map table leaves the player's empty). */
import { matchesAt, type GbaRom } from './bytes.js';
import { COS } from './gba.js';
import { literalAt } from './thumb.js';

/**
 * The CO screen's helper (US 0x0804DA24; the European build has it elsewhere): `ldr r3,=maps; ldr r1,=offers;
 * ldr r0,=progress; adds r0,#0x20; ldrb r2,[r0]` (the campaign step), the step's entry of the offers, then
 * `adds r2,#first`: the step's map. These are the bytes between the literal loads and `first`.
 */
const HELPER_BODY = [0x20, 0x30, 0x02, 0x78, 0x90, 0x00, 0x40, 0x18, 0xc0, 0x78, 0xc1, 0x06, 0x49, 0x0f];
/** The three literal loads before `HELPER_BODY`, then `first` and its `adds r2`. */
const HELPER = [null, 0x4b, null, 0x49, null, 0x48, ...HELPER_BODY, null, 0x32];
const FIRST_AT = 6 + HELPER_BODY.length;

/**
 * A map entry's +0x10 names the map played instead, by the CO chosen. Max Strikes! (US 0x0802286C):
 * `if (settings CO == co) settings map += add`.
 */
const IF_CO = [null, 0x49, 0x08, 0x1c, 0x3e, 0x30, 0x00, 0x78, null, 0x28, 0x02, 0xd1, 0x88, 0x78, null, 0x30, 0x88, 0x70, 0x70, 0x47];
/** Captain Drake! to Battle Mystery! (US 0x080228C0): `settings map += table[settings CO]`. */
const BY_CO = [null, 0x48, null, 0x49, 0x02, 0x1c, 0x3e, 0x32, 0x12, 0x78, 0x51, 0x18, 0x82, 0x78, 0x09, 0x78, 0x51, 0x18, 0x81, 0x70, 0x70, 0x47];
const VERSION_FIELD = 0x10;

/** Bytes per campaign step in the offers: three COs (0xFF: none), then the screen's flags. */
const OFFER_STRIDE = 4;
const NO_CO = 0xff;
/** A bound for a modified ROM; the campaign has 34 steps. */
const MAX_STEPS = 64;

function findScreen(rom: GbaRom): { offers: number; firstMap: number } | null {
  for (const i of rom.findAll(HELPER_BODY)) {
    const at = i - 6;
    if (at < 0 || !matchesAt(rom, at, HELPER)) continue;
    const literal = literalAt(rom, at + 2);
    const offers = literal === null ? null : rom.ptrAt(literal);
    if (offers !== null) return { offers, firstMap: rom.u8(at + FIRST_AT) };
  }
  return null;
}

/** The COs a step offers, the screen's cursor starting on the first; null past the last step. */
function offeredAt(rom: GbaRom, off: number): number[] | null {
  const bytes = [0, 1, 2].map((i) => rom.u8(off + i));
  const cos = bytes.filter((co) => co !== NO_CO);
  const last = COS.indexOf('sturm');
  return cos.length && cos[0] === bytes[0] && cos.every((co) => co >= 1 && co <= last) ? cos : null;
}

/** How many maps further the map entry at `entry` sends the player who chose `co`; 0 without such a function. */
function versionShift(rom: GbaRom, entry: number, co: number): number {
  const fn = rom.ptrAt(entry + VERSION_FIELD);
  if (fn === null) return 0;
  const at = fn & ~1;
  if (matchesAt(rom, at, IF_CO)) return rom.u8(at + 8) === co ? rom.u8(at + 14) : 0;
  if (!matchesAt(rom, at, BY_CO)) return 0;
  const literal = literalAt(rom, at + 2);
  const table = literal === null ? null : rom.ptrAt(literal);
  return table === null ? 0 : rom.u8(table + co);
}

/**
 * The CO of each campaign map, by the game's map index (`entryOf` gives a map's entry): the one the screen's
 * cursor starts on, or, for a map only reached by choosing another CO (the versions of a mission), that CO.
 * Empty for a ROM whose code is not recognised.
 */
export function readAw1CampaignCos(rom: GbaRom, entryOf: (map: number) => number): Map<number, string> {
  const res = new Map<number, string>();
  const screen = findScreen(rom);
  for (let step = 0; screen && step < MAX_STEPS; step++) {
    const offered = offeredAt(rom, screen.offers + step * OFFER_STRIDE);
    if (!offered) break;
    const map = screen.firstMap + step;
    // A map an earlier step already sends to is a version of that mission, never a step of its own.
    if (res.has(map)) continue;
    for (const co of offered) {
      const played = map + versionShift(rom, entryOf(map), co);
      if (!res.has(played)) res.set(played, `aw1:${COS[co]}`);
    }
  }
  return res;
}
