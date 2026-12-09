import type { GameId, MapDef } from '@awm/engine';
import { decodeDsTiles, DS_DEFAULT_CO } from './ds.js';
import { u16 } from './bytes.js';
import { ARMIES, decodeTiles, DEFAULT_CO, mapTileIds, UNITS } from './gba.js';
import { RomError, type MissionIssue, type RomMission, type SaveKit } from './types.js';

/**
 * Player-made maps (Design Room / Design Maps) of the games' save files.
 *
 * All three games share one save engine (AW1 0x0801ABF0, AW2 sub_0801AC58,
 * DS Save_LoadRecord): the backup chip is cut into slots, each holding one part
 * of a record with this header:
 *   +00 magic · +04 0x55/0xAA (the last byte holds the other one) · +05 version
 *   +06 byte sum of the slot (the two checksum bytes count as 0 and 0xFF) · +07 its inverse
 *   +08 u32 save counter · +0C part (bits 4-7: index, 0-3: count - 1) · +0D record id
 *   +0E u16 offset of this part in the record · +10 u32 write count per slot
 *   then u16 data length, the data, and at the end one record id per slot.
 * Writes go to free slots, so stale copies stay on the chip: the first part of
 * the newest record 0 lists which record each slot holds now.
 *
 * Design maps are records 5 + n (AW1, AW2: 3 maps) and 7 + n (DS: 4 maps,
 * DesignMap_SaveRecordToSlot). Each is one map: size, tile ids (the same ids as
 * the ROM's maps, turned into terrain by the ROM's table), name, player count,
 * army per slot, then one byte per tile for the unit on it (type in bits 0-5,
 * owner slot - 1 in bits 6-7; DesignMap_SpawnUnits, AW2 sub_0803D238).
 */

interface Format {
  game: GameId;
  magic: number;
  slotSize: number;
  slots: number;
  /** Offset of the u16 data length; data follows it. */
  length: number;
  firstRecord: number;
  maps: number;
  record: {
    /** Bytes per size field (AW1 has u16 width and height). */
    sizeBytes: 1 | 2;
    tiles: number;
    name: number;
    nameLength: number;
    playerCount: number;
    armies: number;
    units: number;
  };
}

const FORMATS: Format[] = [
  {
    game: 'aw1',
    magic: 0x73726177, // "wars", version 9
    slotSize: 0x1000,
    slots: 16,
    length: 0x50,
    firstRecord: 5,
    maps: 3,
    // 0x0803F6A4 / 0x0803F5F4: u16 width, u16 height, tiles at +4.
    record: { sizeBytes: 2, tiles: 4, name: 0x4b4, nameLength: 0x11, playerCount: 0x4c5, armies: 0x4c6, units: 0x4cd },
  },
  {
    game: 'aw2',
    magic: 0x73726132, // "2ars", version 15
    slotSize: 0x1000,
    slots: 16,
    length: 0x50,
    firstRecord: 5,
    maps: 3,
    // sub_0803D2F8 / sub_0803D238.
    record: { sizeBytes: 1, tiles: 2, name: 0x4b2, nameLength: 0x11, playerCount: 0x4c3, armies: 0x4c4, units: 0x4cb },
  },
  {
    game: 'awds',
    magic: 0x6a777364, // "dswj", version 29
    slotSize: 0x3000,
    slots: 21,
    length: 0x64,
    firstRecord: 7,
    maps: 4,
    // DesignMapRecord (sturmds include/game/design_map.h).
    record: { sizeBytes: 1, tiles: 2, name: 0x4b2, nameLength: 0x10, playerCount: 0x4c3, armies: 0x4c4, units: 0x4cb },
  },
];

const MAX_TILES = 600;

class Save {
  constructor(
    private b: Uint8Array,
    private f: Format,
  ) {}
  private u8(o: number): number {
    return this.b[o] ?? 0;
  }
  private u16(o: number): number {
    return this.u8(o) | (this.u8(o + 1) << 8);
  }
  private u32(o: number): number {
    return (this.u16(o) | (this.u16(o + 2) << 16)) >>> 0;
  }
  private at(slot: number): number {
    return slot * this.f.slotSize;
  }
  get size(): number {
    return Math.min(this.f.slots, Math.floor(this.b.length / this.f.slotSize));
  }
  /** Save_CheckBuffer: magic, end marks and checksum. The version is not checked (mods raise it). */
  valid(slot: number): boolean {
    const o = this.at(slot);
    const end = this.u8(o + this.f.slotSize - 1);
    const mark = this.u8(o + 4);
    if (this.u32(o) !== this.f.magic || !((mark === 0x55 && end === 0xaa) || (mark === 0xaa && end === 0x55))) return false;
    let sum = 0;
    for (let i = 0; i < this.f.slotSize; i++) sum += this.b[o + i]!;
    return (sum & 0xff) === this.u8(o + 6) && this.u8(o + 7) === (~sum & 0xff);
  }
  counter = (slot: number) => this.u32(this.at(slot) + 8);
  part = (slot: number) => this.u8(this.at(slot) + 0x0c);
  recordId = (slot: number) => this.u8(this.at(slot) + 0x0d);

  /** The record each slot holds, from the newest record 0; null when the save has none. */
  slotIds(): number[] | null {
    let best = -1;
    for (let i = 0; i < this.size; i++) {
      if (!this.valid(i) || this.recordId(i) !== 0 || this.part(i) & 0xf0) continue;
      if (best < 0 || this.counter(i) > this.counter(best)) best = i;
    }
    if (best < 0) return null;
    const ids = this.at(best) + this.f.slotSize - 1 - this.f.slots;
    return [...Array(this.f.slots).keys()].map((i) => this.u8(ids + i));
  }

  /** Puts a record back together from its parts; null when the save does not hold it whole. */
  record(id: number, ids: number[] | null): Uint8Array | null {
    let slots = [...Array(this.size).keys()].filter((i) => this.valid(i) && this.recordId(i) === id && (!ids || ids[i] === id));
    if (!ids && slots.length) {
      // No record 0 to say which copy is current: take the newest single-part copy.
      const one = slots.filter((i) => (this.part(i) & 0x0f) === 0);
      slots = one.length ? [one.reduce((a, i) => (this.counter(i) > this.counter(a) ? i : a))] : [];
    }
    if (!slots.length || slots.length !== (this.part(slots[0]!) & 0x0f) + 1) return null;
    const out = new Uint8Array(0x8000);
    let len = 0;
    for (const s of slots) {
      const o = this.at(s);
      const dest = this.u16(o + 0x0e);
      const n = this.u16(o + this.f.length);
      if (dest + n > out.length || this.f.length + 2 + n > this.f.slotSize) return null;
      out.set(this.b.subarray(o + this.f.length + 2, o + this.f.length + 2 + n), dest);
      len = Math.max(len, dest + n);
    }
    return out.subarray(0, len);
  }
}

/** Which game a save file belongs to (by the magic of its first valid slot), or null. */
export function saveGame(bytes: Uint8Array): GameId | null {
  for (const f of FORMATS) {
    const s = new Save(bytes, f);
    for (let i = 0; i < s.size; i++) if (s.valid(i)) return f.game;
  }
  return null;
}

function text(r: Uint8Array, at: number, len: number): string {
  let s = '';
  for (let i = at; i < at + len && i < r.length; i++) {
    const c = r[i]!;
    if (c === 0 || c === 0xff) break;
    // Latin-1 (Dual Strike's text encoding); control bytes are dropped.
    if (c >= 0x20 && c !== 0x7f && (c < 0x80 || c >= 0xa0)) s += String.fromCharCode(c);
  }
  return s.trim();
}

/** Turns one design map record into a mission, or null when the record is empty. */
function readDesignMap(r: Uint8Array, f: Format, n: number, kit: SaveKit): RomMission | null {
  const L = f.record;
  if (r.length < L.units + 1) return null;
  const w = L.sizeBytes === 2 ? u16(r, 0) : r[0]!;
  const h = L.sizeBytes === 2 ? u16(r, 2) : r[1]!;
  const count = r[L.playerCount]!;
  if (w === 0 || h === 0 || w * h > MAX_TILES || count === 0xff || r.length < L.units + w * h) return null;
  const ids = mapTileIds(r, L.tiles, w * h);
  // Owners come out as map slots 1..4 (owner 0..3 with 4 players), renumbered below.
  const decoded = f.game === 'awds' ? decodeDsTiles(ids, w, kit.tiles, 4) : decodeTiles(ids, w, kit.tiles, 4);
  const raw: { type: NonNullable<(typeof UNITS)[number]>; slot: number; x: number; y: number }[] = [];
  for (let k = 0; k < w * h; k++) {
    const code = r[L.units + k]!;
    const type = code ? UNITS[code & 0x3f] : null;
    if (type) raw.push({ type, slot: (code >> 6) + 1, x: k % w, y: Math.floor(k / w) });
  }
  // The engine numbers players 0..n-1: keep the slots that own something, in slot order.
  const used = new Set<number>([...raw.map((u) => u.slot), ...decoded.tiles.flatMap((t) => (t.owner != null ? [t.owner + 1] : []))]);
  const slots = [...used].sort((a, b) => a - b);
  const index = (slot: number) => slots.indexOf(slot);
  const tiles = decoded.tiles.map((t) => (t.owner != null ? { ...t, owner: index(t.owner + 1) } : t));
  const units = raw.map((u) => ({ type: u.type, owner: index(u.slot), x: u.x, y: u.y }));
  const prefix = f.game === 'awds' ? 'awds' : 'aw2';
  const players: MapDef['players'] = slots.map((slot, i) => {
    const army = ARMIES[r[L.armies + slot]!] ?? ARMIES[slot] ?? 'orangeStar';
    const co = (f.game === 'awds' ? DS_DEFAULT_CO : DEFAULT_CO)[army] ?? 'andy';
    return { army, team: i + 1, co: `${prefix}:${co}` };
  });
  const issues: MissionIssue[] = [];
  const kinds = [...new Set(decoded.structures.map((s) => s.kind))];
  if (kinds.length) issues.push({ type: 'structures', kinds });
  const name = text(r, L.name, L.nameLength) || `Design Map ${n + 1}`;
  const map: MapDef = {
    formatVersion: 1,
    name,
    width: w,
    height: h,
    tiles,
    units,
    players,
    rules: { base: f.game },
    fog: false,
  };
  const playable = players.length >= 2;
  if (!playable) issues.push({ type: 'objectiveMissing' });
  return {
    id: `${f.game}:design:${n}`,
    game: f.game,
    group: 'design',
    index: n,
    name,
    hard: false,
    map,
    coChoice: players.map((_, i) => i),
    structures: decoded.structures,
    issues,
    playable,
  };
}

export interface SaveInfo {
  game: GameId;
  missions: RomMission[];
}

/**
 * Reads the player-made maps of a save file (.sav of AW1, AW2 or Dual Strike).
 * Needs the kit of that game's ROM (`RomInfo.kit`, kept from when the ROM was
 * loaded): the save stores tile ids and the ROM's table turns them into terrain.
 * Throws RomError 'notSave' for other files and 'needRom' without the kit.
 */
export function readSave(bytes: Uint8Array, kits: SaveKit[]): SaveInfo {
  const game = saveGame(bytes);
  const f = FORMATS.find((x) => x.game === game);
  if (!game || !f) throw new RomError('notSave', 'Not an Advance Wars save file');
  const kit = kits.find((k) => k.game === game);
  if (!kit) throw new RomError('needRom', `Load the ${game} ROM first`);
  const save = new Save(bytes, f);
  const ids = save.slotIds();
  const missions: RomMission[] = [];
  for (let n = 0; n < f.maps; n++) {
    const r = save.record(f.firstRecord + n, ids);
    const m = r && readDesignMap(r, f, n, kit);
    if (m) missions.push(m);
  }
  return { game, missions };
}

function formatOf(game: GameId): Format {
  const f = FORMATS.find((x) => x.game === game);
  if (!f) throw new Error(`no save format for ${game}`);
  return f;
}

/** Test helper and documentation of the layout: builds a save holding the given design map records. */
export function buildSave(game: GameId, records: { n: number; data: Uint8Array }[]): Uint8Array {
  const f = formatOf(game);
  const out = new Uint8Array(f.slotSize * f.slots).fill(0xff);
  const ids = new Array<number>(f.slots).fill(0xff);
  const put = (slot: number, id: number, data: Uint8Array, counter: number) => {
    const o = slot * f.slotSize;
    out.fill(0, o, o + f.slotSize);
    const v = new DataView(out.buffer, o, f.slotSize);
    v.setUint32(0, f.magic, true);
    out[o + 4] = 0x55;
    out[o + f.slotSize - 1] = 0xaa;
    v.setUint32(8, counter, true);
    out[o + 0x0d] = id;
    v.setUint16(f.length, data.length, true);
    out.set(data, o + f.length + 2);
    ids[slot] = id;
  };
  records.forEach((r, i) => put(i + 1, f.firstRecord + r.n, r.data, i + 2));
  put(0, 0, new Uint8Array(16), 1);
  for (let s = 0; s < f.slots; s++) {
    const o = s * f.slotSize;
    if (out[o] === 0xff) continue;
    out.set(ids, o + f.slotSize - 1 - f.slots);
    out[o + 6] = 0;
    out[o + 7] = 0xff;
    let sum = 0;
    for (let i = 0; i < f.slotSize; i++) sum += out[o + i]!;
    out[o + 6] = sum & 0xff;
    out[o + 7] = ~sum & 0xff;
  }
  return out;
}

/** Test helper: one design map record in the game's layout. */
export function buildDesignRecord(
  game: GameId,
  map: { width: number; height: number; tileIds: ArrayLike<number>; name: string; armies?: number[]; units?: { x: number; y: number; type: number; slot: number }[] },
): Uint8Array {
  const L = formatOf(game).record;
  const r = new Uint8Array(L.units + MAX_TILES + 1);
  if (L.sizeBytes === 2) {
    r[0] = map.width;
    r[2] = map.height;
  } else {
    r[0] = map.width;
    r[1] = map.height;
  }
  for (let k = 0; k < map.width * map.height; k++) {
    r[L.tiles + k * 2] = map.tileIds[k]! & 0xff;
    r[L.tiles + k * 2 + 1] = map.tileIds[k]! >> 8;
  }
  for (let i = 0; i < map.name.length && i < L.nameLength - 1; i++) r[L.name + i] = map.name.charCodeAt(i);
  r[L.playerCount] = 2;
  (map.armies ?? [0, 1, 2, 3, 4]).forEach((a, i) => (r[L.armies + i] = a));
  for (const u of map.units ?? []) r[L.units + u.y * map.width + u.x] = u.type | ((u.slot - 1) << 6);
  return r;
}
