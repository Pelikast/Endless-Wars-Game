import { GAME_RULES } from '@awm/engine';
import { readAw1 } from './aw1.js';
import { readAw2 } from './aw2.js';
import { readGbaPortraits } from './gbadialogue.js';
import { readAw1Art, readAw2Art, readDsArt, type ArtKit } from './art.js';
import { readDs } from './ds.js';
import { readDsBattle, type BattleKit } from './battle.js';
import { readDsSound, readGbaSound, type SoundKit } from './sound.js';
import { readSave as readSaveMaps, type SaveInfo } from './save.js';
import { lz77File, NdsRom } from './nds.js';
import { findTileTable } from './gba.js';
import { GbaRom } from './bytes.js';
import { RomError, ROM_READER_VERSION, type RomInfo, type RomMission, type SaveKit } from './types.js';

export * from './types.js';
export * from './art.js';
export * from './sound.js';
export * from './battle.js';
export { gbaFace, gbaText } from './gbadialogue.js';
export { renderSequence, type RenderedSong } from './sseq.js';
export { M4a, renderM4a, SparseMemory, type M4aSong } from './m4a.js';
export { GbaRom, lz77 } from './bytes.js';
export { NdsRom } from './nds.js';
export { DS_COS } from './ds.js';
export { buildDesignRecord, buildSave, saveGame, type SaveInfo } from './save.js';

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
    const tiles = findTileTable(rom);
    const game = code.startsWith('AW2') ? 'aw2' : code.startsWith('AWR') ? 'aw1' : null;
    if (game) {
      const maps: [Uint16Array, number, number][] = [];
      const onMap = (ids: Uint16Array, w: number, h: number) => void maps.push([ids, w, h]);
      const missions = (game === 'aw2' ? readAw2(rom, onMap) : readAw1(rom, onMap)).map(checkPlayable);
      let art: ArtKit | null = null;
      try {
        art = !tiles ? null : game === 'aw2' ? readAw2Art(rom, tiles, maps) : readAw1Art(rom, tiles, maps);
        const portraits = art && readGbaPortraits(rom, game);
        if (art && portraits) art.portraits = portraits;
      } catch {
        // Graphics are optional: the game falls back to the built-in theme.
      }
      let sound: SoundKit | null = null;
      try {
        const scenes = missions.flatMap((m) => (m.map.dialogues ?? []).flatMap((d) => d.lines));
        sound = readGbaSound(bytes, game, [...new Set(scenes.flatMap((l) => (l.songOf === game && l.song !== undefined ? [l.song] : [])))]);
      } catch {
        // Music is optional too.
      }
      return { game, title, code, missions, ...(tiles ? { kit: { game, tiles } } : {}), ...(art ? { art } : {}), ...(sound ? { sound } : {}) };
    }
    throw new RomError('unknown', `Unknown GBA game ${title} (${code})`);
  }
  // Nintendo DS header: title at 0x00 (12 bytes), game code at 0x0C.
  if (bytes.length >= 0x200) {
    const title = ascii(bytes, 0, 12);
    const code = ascii(bytes, 0x0c, 4);
    if (code.startsWith('AWR') || code.startsWith('YW2')) {
      const nds = new NdsRom(bytes);
      const maps: [Uint16Array, number, number][] = [];
      const missions = readDs(nds, (ids, w, h) => void maps.push([ids, w, h])).map(checkPlayable);
      const codes = nds.file('bmap/003');
      const tiles = codes && lz77File(codes);
      let art: ArtKit | null = null;
      try {
        art = tiles ? readDsArt(nds, tiles, maps) : null;
      } catch {
        // Graphics are optional: the game falls back to the built-in theme.
      }
      let sound: SoundKit | null = null;
      try {
        sound = readDsSound(nds);
      } catch {
        // Music is optional too.
      }
      let battle: BattleKit | null = null;
      try {
        battle = readDsBattle(nds);
      } catch {
        // The battle screen is optional: without it the map shows the damage only.
      }
      return {
        game: 'awds',
        title,
        code,
        missions,
        ...(tiles ? { kit: { game: 'awds', tiles } } : {}),
        ...(art ? { art } : {}),
        ...(sound ? { sound } : {}),
        ...(battle ? { battle } : {}),
      };
    }
  }
  throw new RomError('unknown', 'Not an Advance Wars ROM');
}

/**
 * Reads the player-made maps (Design Room) of an AW1, AW2 or Dual Strike save
 * file, on the given bytes only. `kits` come from earlier `readRom` calls
 * (`RomInfo.kit`): the save stores tile ids that the ROM's table turns into
 * terrain. Throws RomError 'notSave' or 'needRom'.
 */
export function readSave(bytes: Uint8Array, kits: SaveKit[]): SaveInfo {
  const info = readSaveMaps(bytes, kits);
  return { ...info, missions: info.missions.map(checkPlayable) };
}
