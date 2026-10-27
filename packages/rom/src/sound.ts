import type { NdsRom } from './nds.js';

/**
 * Dual Strike's music, read from the player's ROM and kept on the device like
 * the graphics (nothing is committed or sent). The sound archive
 * `data/sound_data.sdat` is NitroSystem's SDAT (sturmds `docs/sound.md`):
 * sequences (SSEQ) play instruments of a bank (SBNK) whose samples are in up to
 * four wave archives (SWAR). Each CO's theme is `gCoTable[co].theme`.
 */
export interface SoundKit {
  game: 'awds';
  /** `SOUND_VERSION` of the reader. */
  version: number;
  /** The whole sound archive. */
  sdat: Uint8Array;
  /** Sequence of each CO's theme, by engine CO id without the game (`andy`). */
  themes: Record<string, number>;
  /** Black Hole COs: their powers play the enemy side's themes. */
  blackHole: string[];
  /** Other music by use: `power`, `superPower`, `tagPower` (`…Enemy` for Black Hole), `victory`, `defeat`, `menu`, `editor`, `map` (a CO without a theme). */
  songs: Record<string, number>;
  /** Sound effects by use (`move:foot`, `explode:tank`, `capture`, `turn`...). */
  effects: Record<string, number>;
}

export const SOUND_VERSION = 2;

/** Dual Strike CO ids in `gCoTable` order (tools/extract/awds.py). */
const DS_COS = [null, 'nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'vonBolt', 'jugger', 'lash', 'koal', 'hawke', 'hachi', 'colin', 'jess', 'sensei', 'jake', 'rachel', 'sasha', 'javier', 'grimm', 'kindle', 'flak', 'adder'];
/** gCoTable in the US ROM's main ARM9, 0x220 bytes per CO: theme at +0x14, nation at +0x26. */
const CO_TABLE = 0x0215360c;
const CO_SIZE = 0x220;
const NATION_BLACK_HOLE = 5;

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
  capturing: 'SE_SENRYO',
  captured: 'SE_SENRYO_STUMP01',
  capturedHq: 'SE_SHUTO_SENRYO1',
  turn: 'SE_TURN',
  power: 'SE_BREAK01',
  cannon: 'SE_BLACK_CANON_SHOT1',
  minicannon: 'SE_MINI_CANON_SHOT1',
  volcano: 'SE_VOLCANISM1',
  missile: 'SE_MISSILE_SHOT1',
  structureDestroyed: 'SE_BLACK_CANNON_DESTROY',
  'weather:clear': 'SE_WEATHER_SUN',
  'weather:rain': 'SE_WEATHER_RAIN',
  'weather:snow': 'SE_WEATHER_SNOW',
  'weather:sandstorm': 'SE_WEATHER_SANDSTORM',
};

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

  private record(block: number, kind: Kind): number[] {
    if (!block) return [];
    const b = this.bytes;
    const at = block + u32(b, block + 8 + KINDS.indexOf(kind) * 4);
    const n = u32(b, at);
    return Array.from({ length: n }, (_, i) => u32(b, at + 4 + i * 4));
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

  /** A sequence: its SSEQ file, bank and volume. */
  seq(id: number): { data: Uint8Array; bank: number; volume: number } | null {
    const e = this.entry('seq', id);
    const data = e === null ? null : this.file(u32(this.bytes, e));
    return e === null || !data ? null : { data, bank: u16(this.bytes, e + 4), volume: this.bytes[e + 6]! };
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
export function readDsSound(nds: NdsRom): SoundKit | null {
  const raw = nds.file('data/sound_data.sdat');
  if (!raw) return null;
  const sdat = new Sdat(raw);
  const names = sdat.names('seq');
  const byName = new Map(names.map((n, i) => [n, i] as const));
  const arm9 = nds.arm9();
  const themes: Record<string, number> = {};
  const blackHole: string[] = [];
  DS_COS.forEach((co, i) => {
    if (!co) return;
    const at = arm9.off(CO_TABLE + i * CO_SIZE);
    const theme = arm9.u16(at + 0x14);
    if (!names[theme]?.startsWith('BGM_')) return;
    themes[co] = theme;
    if (arm9.u8(at + 0x26) === NATION_BLACK_HOLE) blackHole.push(co);
  });
  if (Object.keys(themes).length < 20) return null;
  const songs: Record<string, number> = {};
  for (const [use, name] of Object.entries(SONGS)) {
    const id = byName.get(name);
    if (id !== undefined) songs[use] = id;
  }
  const effects: Record<string, number> = {};
  for (const [use, name] of Object.entries(EFFECTS)) {
    const id = byName.get(name);
    if (id !== undefined) effects[use] = id;
  }
  return { game: 'awds', version: SOUND_VERSION, sdat: raw.slice(), themes, blackHole, songs, effects };
}
