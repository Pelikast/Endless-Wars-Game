import { GAME_RULES } from '@awm/engine';
import { readAw1 } from './aw1.js';
import { readAw2 } from './aw2.js';
import { readDs } from './ds.js';
import { NdsRom } from './nds.js';
import { GbaRom } from './bytes.js';
import { RomError, ROM_READER_VERSION, type RomInfo, type RomMission } from './types.js';

export * from './types.js';
export { GbaRom, lz77 } from './bytes.js';
export { NdsRom } from './nds.js';

function ascii(b: Uint8Array, from: number, len: number): string {
  let s = '';
  for (let i = from; i < from + len; i++) s += b[i] ? String.fromCharCode(b[i]!) : '';
  return s;
}

/**
 * Flags missions the engine cannot finish: an enemy team with no unit, HQ, lab or structure to destroy,
 * and nothing to build from (DS Risky Vale: the enemies start with bases only, build, and are routed
 * when their last unit falls).
 */
export function checkPlayable(m: RomMission): RomMission {
  const { map } = m;
  const myTeam = map.players[0]?.team ?? 1;
  const stuck = map.players.some(
    (p, i) =>
      (p.team ?? i + 1) !== myTeam &&
      !map.units.some((u) => u.owner === i) &&
      !map.events?.some((e) => e.units?.some((u) => u.owner === i)) &&
      !map.tiles.some((t) => t.owner === i && ['hq', 'lab', 'base', 'airport', 'port'].includes(t.terrain)) &&
      !map.structures?.some((st) => st.owner === i && (GAME_RULES[map.rules.base].structures?.[st.type]?.hp ?? 0) > 0),
  );
  if (stuck) {
    m.playable = false;
    m.issues.push({ type: 'objectiveMissing' });
  }
  m.reader = ROM_READER_VERSION;
  return m;
}

/**
 * Recognises a ROM by its header and extracts its missions as engine maps.
 * Runs entirely on the given bytes (nothing is sent anywhere). Tables are found
 * by their content and followed through their pointers, so hacks that move
 * maps or tables still load. Throws RomError when the ROM is not one of ours.
 */
export function readRom(bytes: Uint8Array): RomInfo {
  // GBA header: title at 0xA0 (12 bytes), game code at 0xAC; fixed byte 0x96 at 0xB2.
  if (bytes.length >= 0x100000 && bytes[0xb2] === 0x96) {
    const title = ascii(bytes, 0xa0, 12);
    const code = ascii(bytes, 0xac, 4);
    const rom = new GbaRom(bytes);
    if (code.startsWith('AW2')) return { game: 'aw2', title, code, missions: readAw2(rom).map(checkPlayable) };
    if (code.startsWith('AWR')) return { game: 'aw1', title, code, missions: readAw1(rom).map(checkPlayable) };
    throw new RomError('unknown', `Unknown GBA game ${title} (${code})`);
  }
  // Nintendo DS header: title at 0x00 (12 bytes), game code at 0x0C.
  if (bytes.length >= 0x200) {
    const title = ascii(bytes, 0, 12);
    const code = ascii(bytes, 0x0c, 4);
    if (code.startsWith('AWR') || code.startsWith('YW2')) {
      const missions = readDs(new NdsRom(bytes)).map(checkPlayable);
      return { game: 'awds', title, code, missions };
    }
  }
  throw new RomError('unknown', 'Not an Advance Wars ROM');
}
