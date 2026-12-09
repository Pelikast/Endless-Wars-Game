import { GAME_RULES, type GameId } from '@awm/engine';
import { readAw1 } from './aw1.js';
import { readAw2 } from './aw2.js';
import { readGbaPortraits } from './gbadialogue.js';
import { readGbaMeteor } from './gbameteor.js';
import { ART_VERSION, type ArtKit } from './art.js';
import { readDsArt } from './dsart.js';
import { readDsWalk } from './dswalk.js';
import { readAw1Art, readAw2Art } from './gbaart.js';
import { readDs } from './ds.js';
import { BATTLE_VERSION, readDsBattle, type BattleKit } from './battle.js';
import { readDsSound, readGbaSound, SOUND_VERSION, type SoundKit } from './sound.js';
import { readSave as readSaveMaps, type SaveInfo } from './save.js';
import { lz77File, NdsRom } from './nds.js';
import { readDsUi, readGbaUi, UI_VERSION, type UiKit } from './ui.js';
import { findTileTable } from './gba.js';
import { GbaRom } from './bytes.js';
import { chooseLanguage } from './language.js';
import { RomError, ROM_READER_VERSION, type ReadOptions, type RomInfo, type RomLanguage, type RomMission, type SaveKit } from './types.js';

export * from './types.js';
export { chooseLanguage, isRomLanguage } from './language.js';
export * from './art.js';
export * from './sound.js';
export * from './battle.js';
export type { CaptureKit, SpriteAnimation, SpriteCell } from './dscapture.js';
export type { SpriteObject, SpriteSheet } from './dsanim.js';
export { CANNON_FACING_ANIMATION, ERUPTION_OFFSET, MISSILE_FALL, MISSILE_RISE, MUZZLE_OFFSET, ROCK_FALL, ROCK_GAP, type ShotKit } from './dsshots.js';
export { METEOR_FRAMES, METEOR_HEIGHT, METEOR_SCREEN, METEOR_SHAKE_STEPS, METEOR_SIZE, METEOR_SIZE_STEP, METEOR_START_SIZE, type MeteorKit } from './gbameteor.js';
export type { BoltKit } from './dsbolt.js';
export { WEATHER_BIRDS, WEATHER_FIELD, WEATHER_PARTICLES, type WeatherKit } from './dsweather.js';
export { DAY_BAND_SIZE, type DayKit } from './dsday.js';
export type { LabelKit } from './dslabels.js';
export { destroyEffect, type ExplosionKit, type ExplosionSet } from './dsexplode.js';
export type { PowerCo, PowerEffect, PowerKit, PowerTargets } from './dspower.js';
export * from './ui.js';
export { gbaFace, gbaText } from './gbadialogue.js';
export { renderSequence, type RenderedSong } from './sseq.js';
export { M4a, renderM4a, SparseMemory, type M4aSong } from './m4a.js';
export { GbaRom, lz77 } from './bytes.js';
export { NdsRom } from './nds.js';
export { DS_COS } from './ds.js';
export { buildDesignRecord, buildSave, saveGame, type SaveInfo } from './save.js';

/** Header text: the bytes as Latin-1, zero bytes left out. */
function ascii(b: Uint8Array, from: number, len: number): string {
  let s = '';
  for (let i = from; i < from + len; i++) s += b[i] ? String.fromCharCode(b[i]!) : '';
  return s;
}

/** GBA header: title at 0xA0 (12 bytes), game code at 0xAC; fixed byte 0x96 at 0xB2. */
const isGbaHeader = (b: Uint8Array) => b.length >= 0x100000 && b[0xb2] === 0x96;
const gbaGame = (code: string): 'aw1' | 'aw2' | null => (code.startsWith('AW2') ? 'aw2' : code.startsWith('AWR') ? 'aw1' : null);
/** Nintendo DS header: title at 0x00 (12 bytes), game code at 0x0C (Dual Strike: AWR*, YW2* in Japan). */
const isDsCode = (code: string) => code.startsWith('AWR') || code.startsWith('YW2');
/**
 * The only versions read so far: the North American cartridges (region letter E), the ones every
 * reader was written and checked against (docs/research/README.md). Other regions have other texts,
 * fonts and layouts, so they are recognised but refused rather than half read (owner's decision D4).
 */
const TESTED_CODES: Record<GameId, string> = { aw1: 'AWRE', aw2: 'AW2E', awds: 'AWRE' };
const isTested = (game: GameId, code: string) => TESTED_CODES[game] === code;

/** Refuses a version of one of our games that the readers were never checked against. */
function checkTested(game: GameId, code: string): void {
  if (!isTested(game, code)) throw new RomError('unsupported', `Untested version ${code}: only the North American ${TESTED_CODES[game]} is read`);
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

/** One of our games, recognised by its header only (nothing extracted). */
export interface RomId {
  game: GameId;
  title: string;
  code: string;
  platform: 'gba' | 'nds';
  /** False for another region than the North American one: readRom refuses it. */
  supported: boolean;
}

/** Recognises a ROM by its header, without reading anything else; null when it is not one of ours. */
export function identifyRom(bytes: Uint8Array): RomId | null {
  if (isGbaHeader(bytes)) {
    const code = ascii(bytes, 0xac, 4);
    const game = gbaGame(code);
    return game && { game, title: ascii(bytes, 0xa0, 12), code, platform: 'gba', supported: isTested(game, code) };
  }
  if (bytes.length >= 0x200) {
    const code = ascii(bytes, 0x0c, 4);
    if (isDsCode(code)) return { game: 'awds', title: ascii(bytes, 0, 12), code, platform: 'nds', supported: isTested('awds', code) };
  }
  return null;
}

/**
 * The versions of every reader, in one string: what was extracted from a ROM
 * with another value is out of date (the client reads the ROM again).
 */
export const EXTRACT_VERSION = `r${ROM_READER_VERSION}.a${ART_VERSION}.s${SOUND_VERSION}.b${BATTLE_VERSION}.u${UI_VERSION}`;

/** Stages of `readRom`, reported as they start (to show the progress). */
export type RomStep = 'missions' | 'art' | 'sound' | 'battle';

/**
 * Languages the texts of a ROM come in. The North American versions, the only ones read so far,
 * hold English only; a European reader lists what its game holds here (and reads the texts in
 * the language `readRom` chose among them).
 */
function languagesOf(_game: GameId, _code: string): RomLanguage[] {
  return ['en'];
}

/** Languages of a ROM and the one to read it in, for the language the caller asked for. */
function languageChoice(game: GameId, code: string, requested: RomLanguage | undefined): Pick<RomInfo, 'languages' | 'language'> {
  const languages = languagesOf(game, code);
  return { languages, language: chooseLanguage(languages, requested) };
}

/** GBA cartridge (Advance Wars, Advance Wars 2): `game` is already recognised and checked. */
function readGbaRom(bytes: Uint8Array, game: 'aw1' | 'aw2', title: string, code: string, onStep: (step: RomStep) => void, options: ReadOptions): RomInfo {
  const rom = new GbaRom(bytes);
  const tiles = findTileTable(rom);
  const maps: [Uint16Array, number, number][] = [];
  const onMap = (ids: Uint16Array, w: number, h: number) => void maps.push([ids, w, h]);
  onStep('missions');
  const missions = (game === 'aw2' ? readAw2(rom, tiles, onMap) : readAw1(rom, tiles, onMap)).map(checkPlayable);
  let art: ArtKit | null = null;
  onStep('art');
  try {
    art = !tiles ? null : game === 'aw2' ? readAw2Art(rom, tiles, maps) : readAw1Art(rom, tiles, maps);
    const portraits = art && readGbaPortraits(rom, game);
    if (art && portraits) art.portraits = portraits;
    const meteor = art && readGbaMeteor(rom);
    if (art && meteor) art.meteor = meteor;
  } catch {
    // Graphics are optional: the game falls back to the built-in theme.
  }
  let sound: SoundKit | null = null;
  onStep('sound');
  try {
    const scenes = missions.flatMap((m) => (m.map.dialogues ?? []).flatMap((d) => d.lines));
    sound = readGbaSound(bytes, game, [...new Set(scenes.flatMap((l) => (l.songOf === game && l.song !== undefined ? [l.song] : [])))]);
  } catch {
    // Music is optional too.
  }
  const ui = readGbaUi(game);
  return { game, title, code, ...languageChoice(game, code, options.language), missions, ...(tiles ? { kit: { game, tiles } } : {}), ...(art ? { art } : {}), ...(sound ? { sound } : {}), ui };
}

/** Dual Strike cartridge: already recognised and checked. */
function readNdsRom(bytes: Uint8Array, title: string, code: string, onStep: (step: RomStep) => void, options: ReadOptions): RomInfo {
  const nds = new NdsRom(bytes);
  const codes = nds.file('bmap/003');
  const tiles = codes && lz77File(codes);
  const maps: [Uint16Array, number, number][] = [];
  onStep('missions');
  const missions = readDs(nds, tiles, (ids, w, h) => void maps.push([ids, w, h])).map(checkPlayable);
  let art: ArtKit | null = null;
  onStep('art');
  try {
    art = tiles ? readDsArt(nds, tiles, maps) : null;
    const walk = art && readDsWalk(nds);
    if (art && walk) art.walk = walk;
  } catch {
    // Graphics are optional: the game falls back to the built-in theme.
  }
  let sound: SoundKit | null = null;
  onStep('sound');
  try {
    sound = readDsSound(nds);
  } catch {
    // Music is optional too.
  }
  let battle: BattleKit | null = null;
  onStep('battle');
  try {
    battle = readDsBattle(nds);
  } catch {
    // The battle screen is optional: without it the map shows the damage only.
  }
  let ui: UiKit;
  try {
    ui = readDsUi(nds);
  } catch {
    // The title screen composes its own scene without the wallpaper.
    ui = { game: 'awds', version: UI_VERSION };
  }
  return {
    game: 'awds',
    title,
    code,
    ...languageChoice('awds', code, options.language),
    missions,
    ...(tiles ? { kit: { game: 'awds', tiles } } : {}),
    ...(art ? { art } : {}),
    ...(sound ? { sound } : {}),
    ...(battle ? { battle } : {}),
    ui,
  };
}

/**
 * Recognises a ROM by its header and extracts its missions as engine maps.
 * Runs entirely on the given bytes (nothing is sent anywhere). Tables are found
 * by their content and followed through their pointers, so hacks that move
 * maps or tables still load. The texts are read in `options.language` when the ROM holds it
 * (`RomInfo.languages` says what it holds, `language` what was read). Throws RomError when the ROM
 * is not one of ours ('unknown') or not the North American version ('unsupported').
 */
export function readRom(bytes: Uint8Array, onStep: (step: RomStep) => void = () => {}, options: ReadOptions = {}): RomInfo {
  if (isGbaHeader(bytes)) {
    const title = ascii(bytes, 0xa0, 12);
    const code = ascii(bytes, 0xac, 4);
    const game = gbaGame(code);
    if (!game) throw new RomError('unknown', `Unknown GBA game ${title} (${code})`);
    checkTested(game, code);
    return readGbaRom(bytes, game, title, code, onStep, options);
  }
  if (bytes.length >= 0x200) {
    const title = ascii(bytes, 0, 12);
    const code = ascii(bytes, 0x0c, 4);
    if (isDsCode(code)) {
      checkTested('awds', code);
      return readNdsRom(bytes, title, code, onStep, options);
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
