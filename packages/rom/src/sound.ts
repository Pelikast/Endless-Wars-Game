import { DS_COS } from './ds.js';
import { CO_NATION, CO_SIZE, CO_THEME, findCoTable, NATION_BLACK_HOLE } from './dscos.js';
import type { NdsRom } from './nds.js';
import { GbaRom } from './bytes.js';
import { extractM4a, M4a, type M4aDriver, type M4aSegment, type M4aSong } from './m4a.js';

/**
 * Dual Strike's music, read from the player's ROM and kept on the device like
 * the graphics (nothing is committed or sent). The sound archive
 * `data/sound_data.sdat` is NitroSystem's SDAT (sturmds `docs/sound.md`):
 * sequences (SSEQ) play instruments of a bank (SBNK) whose samples are in up to
 * four wave archives (SWAR). Each CO's theme is `gCoTable[co].theme`.
 */
export type SoundKit = DsSoundKit | GbaSoundKit;

export interface DsSoundKit {
  game: 'awds';
  /** `SOUND_VERSION` of the reader. */
  version: number;
  /** The whole sound archive. */
  sdat: Uint8Array;
  /** Sequence of each CO's theme, by engine CO id without the game (`andy`). */
  themes: Record<string, number>;
  /** Black Hole COs: their powers play the enemy side's themes. */
  blackHole: string[];
  /** Other music by use: `power`, `superPower`, `tagPower` (`…Enemy` for Black Hole), `victory`, `defeat`, `menu`, `title`, `editor`, `map` (a CO without a theme). */
  songs: Record<string, number>;
  /** Sound effects by use (`move:foot`, `explode:tank`, `capture`, `turn`...). */
  effects: Record<string, number>;
}

/**
 * AW1 and AW2's music (MusicPlayer2000, `m4a.ts`): only the bytes the listed
 * songs read are kept, not the ROM. Same uses as `DsSoundKit`; no effects, and
 * AW1 has no power music (the CO's theme goes on).
 */
export interface GbaSoundKit {
  game: 'aw1' | 'aw2';
  version: number;
  driver: M4aDriver;
  /** Song headers by song number. */
  m4aSongs: Record<number, M4aSong>;
  segments: M4aSegment[];
  themes: Record<string, number>;
  blackHole: string[];
  songs: Record<string, number>;
  effects: Record<string, number>;
}

export const SOUND_VERSION = 9;

/**
 * CO tables (`findGbaCoTable`), one record per CO in `cos` order, of one of `sizes` bytes by build: theme
 * (u32) at +0x0C of AW1's 0x124-byte US records (0x08284980), +0x08 of its 0x120-byte European ones
 * (0x082FF0A4: the name pointer and the zero word after it became one text id), +0x04 of AW2's
 * 0x104-byte ones (US 0x085D3DD0, EU 0x086564E4).
 */
const GBA_COS = {
  aw1: { sizes: [0x124, 0x120], cos: ['nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'sturm', 'sturm2'], blackHole: ['sturm', 'sturm2'] },
  aw2: {
    sizes: [0x104],
    cos: ['nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'sturm', 'flak', 'lash', 'adder', 'hawke', 'hachi', 'colin', 'jess', 'sensei'],
    // 0x08044BA0: CO ids 10 to 14 play the Black Hole power music.
    blackHole: ['sturm', 'flak', 'lash', 'adder', 'hawke'],
  },
} as const;

/**
 * Other music by use. AW2 powers: 0x08043DAC picks 420 / 419 (CO Power, ally /
 * Black Hole) and 410 / 409 (Super CO Power). Results (205, 30 s, the
 * "Count Up" screen) and defeat (218, 6 s, no loop) match Dual Strike's
 * BGM_RESULT1 and BGM_DEFEAT1 in length; the menu songs are the ones played
 * from the most places (to be checked by ear).
 */
const GBA_SONGS = {
  aw1: { victory: 205, defeat: 218, menu: 206, title: 216 },
  aw2: { title: 216, power: 420, powerEnemy: 419, superPower: 410, superPowerEnemy: 409, victory: 205, defeat: 218, menu: 400 },
} as const;

/**
 * Address of the CO table's first theme: the one run of `count` themes `size` bytes apart that are all
 * songs of the m4a table played on one music player (runs of sound effect numbers mix players), each a
 * different one but for one (AW1's second Sturm plays the first one's). Null when no run or several
 * match.
 */
function findGbaCoTable(m4a: M4a, size: number, count: number): number | null {
  const rom = new GbaRom(m4a.rom);
  const isSong = (off: number) => rom.u32(off) < m4a.count && m4a.song(rom.u32(off)) !== null;
  let found: number | null = null;
  for (let off = 0; off + (count - 1) * size + 4 <= rom.size; off += 4) {
    const ids = new Set<number>();
    let n = 0;
    for (; n < count && isSong(off + n * size); n++) ids.add(rom.u32(off + n * size));
    if (n < count || ids.size < count - 1 || new Set([...ids].map((id) => m4a.player(id))).size > 1) continue;
    if (found !== null) return null;
    found = rom.base + off;
  }
  return found;
}

/** Reads AW1 or AW2's music (CO themes, powers, results, and `extra`: the mission scenes' songs), or null. */
export function readGbaSound(rom: Uint8Array, game: 'aw1' | 'aw2', extra: number[] = []): GbaSoundKit | null {
  const m4a = new M4a(rom);
  const t = GBA_COS[game];
  let size = 0;
  let table: number | null = null;
  for (let i = 0; i < t.sizes.length && table === null; i++) {
    size = t.sizes[i]!;
    table = findGbaCoTable(m4a, size, t.cos.length);
  }
  if (table === null) return null;
  const themes: Record<string, number> = {};
  t.cos.forEach((co, i) => {
    const id = m4a.u32(table + i * size);
    if (m4a.song(id)) themes[co] = id;
  });
  if (Object.keys(themes).length < t.cos.length - 1) return null;
  const songs: Record<string, number> = { ...GBA_SONGS[game] };
  songs.editor = songs.menu!;
  songs.map = songs.menu!;
  if (songs.superPower) {
    songs.tagPower = songs.superPower;
    songs.tagPowerEnemy = songs.superPowerEnemy!;
  }
  const ids = [...new Set([...Object.values(themes), ...Object.values(songs), ...extra])].filter((id) => m4a.song(id));
  const { songs: m4aSongs, segments } = extractM4a(m4a, ids);
  const driver = { mixRate: m4a.mixRate, channels: m4a.channels, masterVolume: m4a.masterVolume, reverb: m4a.reverb };
  return { game, version: SOUND_VERSION, driver, m4aSongs, segments, themes, blackHole: [...t.blackHole], songs, effects: {} };
}


/** Sequence names (SYMB) of the music the client plays besides the CO themes. */
const SONGS: Record<string, string> = {
  power: 'BGM_BREAK_ALLY1',
  powerEnemy: 'BGM_BREAK_ENEMY1',
  superPower: 'BGM_SPECIAL_BREAK_ALLY1',
  superPowerEnemy: 'BGM_SPECIAL_BREAK_ENEMY1',
  tagPower: 'BGM_TAG_BREAK_ALLY1',
  tagPowerEnemy: 'BGM_TAG_BREAK_ENEMY1',
  victory: 'BGM_RESULT1',
  defeat: 'BGM_DEFEAT1',
  menu: 'BGM_MODE_SELECT2',
  title: 'BGM_PRESS_START1',
  editor: 'BGM_MAP_EDIT1',
  map: 'BGM_GMAP1',
};

/** Sequence names of the map sound effects the client plays. */
const EFFECTS: Record<string, string> = {
  'move:foot': 'SE_MAN_MOVE01_1',
  'move:tires': 'SE_CAR_MOVE01_1',
  'move:treads': 'SE_TANK_MOVE01_1',
  'move:plane': 'SE_JET_MOVE01_1',
  'move:copter': 'SE_HELI_MOVE01_1',
  'move:ship': 'SE_SEA_MOVE01',
  'move:sub': 'SE_SENSUI_MOVE01',
  'move:oozium': 'SE_SLIME_MOVE_1',
  'move:pipe': 'SE_MOVE_PIPE',
  'explode:foot': 'SE_EXPLOSION_CAR',
  'explode:vehicle': 'SE_EXPLOSION_TANK',
  'explode:plane': 'SE_EXPLOSION_PLANE',
  'explode:copter': 'SE_EXPLOSION_HELI',
  'explode:ship': 'SE_EXPLOSION_SHIP',
  'explode:oozium': 'SE_SLIME_EXPLOSION',
  attack: 'SE_EXPLOSE01',
  // The capture over the map (sturmds CaptureShake_Start, func_020ebfec, Capture_PlayCompleteSound).
  'capture:jump': 'SE_SENRYO_JUMP01',
  'capture:count': 'SE_SENRYO_STUMP01',
  captured: 'SE_SENRYO',
  capturedHq: 'SE_SHUTO_SENRYO1',
  'capture:ally': 'SE_VOICE_OCCUPATION_ALLY',
  'capture:enemy': 'SE_VOICE_OCCUPATION_ENEMY',
  turn: 'SE_TURN',
  // The end of the day's service count (ServiceCostPopup_CountDown).
  'money:stop': 'SE_MONEY_CNT_STOP01',
  power: 'SE_BREAK01',
  // The shots on the map (CannonShotTask_PlayMuzzleFlash and _PlayImpact play 170 and 169 for both cannons).
  cannon: 'SE_BLACK_CANON_SHOT1',
  'cannon:hit': 'SE_BLACK_CANON_HIT1',
  minicannon: 'SE_MINI_CANON_SHOT1',
  volcano: 'SE_VOLCANISM1',
  'volcano:rock': 'SE_VOLCANIC_ROCK_HIT1',
  // Von Bolt's Ex Machina (gExMachinaBoltScript plays 0xE4 as the bolt gathers, 0xE5 as it strikes).
  'bolt:charge': 'SE_S_BREAK_HAGEVOLT3',
  bolt: 'SE_S_BREAK_HAGEVOLT1',
  missile: 'SE_MISSILE_SHOT1',
  'missile:hit': 'SE_MISSILE_HIT1',
  structureDestroyed: 'SE_BLACK_CANNON_DESTROY',
  'weather:clear': 'SE_WEATHER_SUN',
  'weather:rain': 'SE_WEATHER_RAIN',
  'weather:snow': 'SE_WEATHER_SNOW',
  'weather:sandstorm': 'SE_WEATHER_SANDSTORM',
  // Interface (sequence archive SEQARC_SE_STATIC).
  'ui:cursor': 'SE_CURSOR02',
  'ui:menuCursor': 'SE_CURSOR01',
  'ui:targetCursor': 'SE_KANSETSU_CURSOL01',
  'ui:confirm': 'SE_KETTEI01',
  'ui:open': 'SE_WINDOW_OPEN01',
  'ui:close': 'SE_WINDOW_CLOSE01',
  'ui:error': 'SE_CAUTION01',
};

/** Sequence ids at and above this are archived sequences (`arcSeqId`). */
const ARC_SEQ = 0x100000;
/** The id `Sdat.seq` takes for sequence `index` of archive `arc`. */
export const arcSeqId = (arc: number, index: number) => ARC_SEQ + (arc << 10) + index;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Record kinds of the SYMB and INFO blocks, in order. */
const KINDS = ['seq', 'seqarc', 'bank', 'wavearc', 'player', 'group', 'player2', 'strm'] as const;
type Kind = (typeof KINDS)[number];

/** Read access to an SDAT sound archive: entries by id, their files, their names. */
export class Sdat {
  private readonly symb: number;
  private readonly info: number;
  private readonly fat: number;

  constructor(readonly bytes: Uint8Array) {
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'SDAT') throw new Error('not an SDAT');
    this.symb = u32(bytes, 0x10);
    this.info = u32(bytes, 0x18);
    this.fat = u32(bytes, 0x20);
  }

  /**
   * The count at `at` of a list of `stride`-byte items that follows it, capped to the items the
   * archive holds (a damaged count would otherwise run for billions of steps).
   */
  private count(at: number, stride: number): number {
    return Math.min(u32(this.bytes, at), Math.max(0, Math.floor((this.bytes.length - at - 4) / stride)));
  }

  private record(block: number, kind: Kind): number[] {
    if (!block) return [];
    const b = this.bytes;
    const at = block + u32(b, block + 8 + KINDS.indexOf(kind) * 4);
    return Array.from({ length: this.count(at, 4) }, (_, i) => u32(b, at + 4 + i * 4));
  }

  /** Entry names of a kind (null where the archive has none). */
  names(kind: Kind): (string | null)[] {
    const b = this.bytes;
    return this.record(this.symb, kind).map((o) => {
      if (!o) return null;
      let s = '';
      for (let p = this.symb + o; b[p]; p++) s += String.fromCharCode(b[p]!);
      return s;
    });
  }

  private entry(kind: Kind, id: number): number | null {
    const o = this.record(this.info, kind)[id];
    return o ? this.info + o : null;
  }

  /** Bytes of file `fileId`. */
  file(fileId: number): Uint8Array | null {
    const b = this.bytes;
    const e = this.fat + 12 + fileId * 16;
    if (fileId >= u32(b, this.fat + 8)) return null;
    const off = u32(b, e);
    return b.subarray(off, off + u32(b, e + 4));
  }

  /**
   * A sequence: its SSEQ file, bank, volume and where its commands start.
   * Ids from `arcSeqId` are sequences of a sequence archive (SSAR).
   */
  seq(id: number): { data: Uint8Array; bank: number; volume: number; start: number } | null {
    if (id >= ARC_SEQ) return this.arcSeq((id - ARC_SEQ) >> 10, (id - ARC_SEQ) & 0x3ff);
    const e = this.entry('seq', id);
    const data = e === null ? null : this.file(u32(this.bytes, e));
    return e === null || !data ? null : { data, bank: u16(this.bytes, e + 4), volume: this.bytes[e + 6]!, start: u32(data, 0x18) };
  }

  /** Sequence `index` of archive `arc`: SSAR records of 12 bytes (offset from the data, bank, volume...) after the count at 0x1C. */
  private arcSeq(arc: number, index: number): { data: Uint8Array; bank: number; volume: number; start: number } | null {
    const e = this.entry('seqarc', arc);
    const data = e === null ? null : this.file(u32(this.bytes, e));
    if (!data || index >= u32(data, 0x1c)) return null;
    const r = 0x20 + index * 12;
    const base = u32(data, 0x18);
    // The SSAR's commands, like an SSEQ's, are addressed from `base`.
    return { data, bank: u16(data, r + 4), volume: data[r + 6]!, start: base + u32(data, r) };
  }

  /** Names of the sequences of each archive (SYMB: name and sub-record per archive). */
  arcNames(): Map<string, number> {
    const b = this.bytes;
    const out = new Map<string, number>();
    if (!this.symb) return out;
    const at = this.symb + u32(b, this.symb + 8 + 4);
    const str = (o: number) => {
      let s = '';
      for (let p = this.symb + o; b[p]; p++) s += String.fromCharCode(b[p]!);
      return s;
    };
    for (let i = 0, n = this.count(at, 8); i < n; i++) {
      const sub = u32(b, at + 8 + i * 8);
      if (!sub) continue;
      for (let j = 0, m = this.count(this.symb + sub, 4); j < m; j++) {
        const o = u32(b, this.symb + sub + 4 + j * 4);
        if (o) out.set(str(o), arcSeqId(i, j));
      }
    }
    return out;
  }

  /** A bank: its SBNK file and its four wave archive slots (null: unused). */
  bank(id: number): { data: Uint8Array; waveArcs: (number | null)[] } | null {
    const e = this.entry('bank', id);
    const data = e === null ? null : this.file(u32(this.bytes, e));
    if (e === null || !data) return null;
    return { data, waveArcs: [0, 1, 2, 3].map((k) => (u16(this.bytes, e + 4 + k * 2) === 0xffff ? null : u16(this.bytes, e + 4 + k * 2))) };
  }

  /** A wave archive's SWAR file. */
  waveArc(id: number): Uint8Array | null {
    const e = this.entry('wavearc', id);
    return e === null ? null : this.file(u32(this.bytes, e) & 0xffffff);
  }
}

/** Reads the sound archive and the CO themes of a Dual Strike ROM, or null. */
export function readDsSound(nds: NdsRom): DsSoundKit | null {
  const raw = nds.file('data/sound_data.sdat');
  if (!raw) return null;
  const sdat = new Sdat(raw);
  const names = sdat.names('seq');
  const byName = new Map(names.map((n, i) => [n, i] as const));
  const arm9 = nds.arm9();
  const table = findCoTable(nds);
  const themes: Record<string, number> = {};
  const blackHole: string[] = [];
  DS_COS.forEach((co, i) => {
    if (!co || table === null) return;
    const at = table + i * CO_SIZE;
    const theme = arm9.u16(at + CO_THEME);
    if (!names[theme]?.startsWith('BGM_')) return;
    themes[co] = theme;
    if (arm9.u8(at + CO_NATION) === NATION_BLACK_HOLE) blackHole.push(co);
  });
  if (Object.keys(themes).length < 20) return null;
  const songs: Record<string, number> = {};
  for (const [use, name] of Object.entries(SONGS)) {
    const id = byName.get(name);
    if (id !== undefined) songs[use] = id;
  }
  const effects: Record<string, number> = {};
  const archived = sdat.arcNames();
  for (const [use, name] of Object.entries(EFFECTS)) {
    const id = byName.get(name) ?? archived.get(name);
    if (id !== undefined) effects[use] = id;
  }
  return { game: 'awds', version: SOUND_VERSION, sdat: raw.slice(), themes, blackHole, songs, effects };
}
