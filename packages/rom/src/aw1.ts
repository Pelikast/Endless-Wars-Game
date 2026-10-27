import type { MapDef } from '@awm/engine';
import { lz77, lz77Size, type GbaRom } from './bytes.js';
import { ARMIES, COS, DEFAULT_CO, decodeTiles, findTileTable, isUnitList, readUnits } from './gba.js';
import { RomError, type MissionGroup, type MissionIssue, type RomMission } from './types.js';

/**
 * Advance Wars 1 map table (0x08287404 in the US ROM, 0x3C bytes per entry).
 * Units are not in the entry: the setup script deploys them. Details in
 * docs/research/README.md.
 */
const STRIDE = 0x3c;
const F = {
  name: 0x00,
  players: 0x04,
  category: 0x06,
  cos: 0x18,
  armies: 0x1c,
  teams: 0x20,
  map: 0x28,
  setup: 0x2c,
  intro: 0x30,
} as const;

/** Script opcodes (16-byte commands: op, pointer, two arguments). */
const OP_DEPLOY = 0x0d;
const OP_BRANCH = 0x1e;
const OP_GOTO = 0x1d;
const OP_CALL = 0x00;
/** `ldr r1,=settings; movs r0,#1; strb r0,[r1,#0xd]; bx lr`: the function that turns fog on. */
const FOG_FUNC = [0x01, 0x49, 0x01, 0x20, 0x48, 0x73, 0x70, 0x47];

function isEntry(rom: GbaRom, off: number): boolean {
  const name = rom.ptrAt(off + F.name);
  const map = rom.ptrAt(off + F.map);
  if (name === null || map === null) return false;
  const size = lz77Size(rom, map);
  if (size < 8 || size > 0x4000) return false;
  const players = rom.u16(off + F.players);
  if (players < 2 || players > 4) return false;
  for (let i = 0; i < players; i++) {
    const a = rom.u8(off + F.armies + i);
    if (a < 1 || a > 5) return false;
  }
  return true;
}

function findTable(rom: GbaRom): { start: number; count: number } | null {
  let best: { start: number; count: number } | null = null;
  for (let off = 0; off + STRIDE <= rom.size; off += 4) {
    if (!isEntry(rom, off) || (off >= STRIDE && isEntry(rom, off - STRIDE))) continue;
    let n = 1;
    while (isEntry(rom, off + n * STRIDE)) n++;
    if (!best || n > best.count) best = { start: off, count: n };
  }
  return best && best.count >= 20 ? best : null;
}

function group(category: number): MissionGroup | null {
  if (category === 0) return 'training';
  if (category === 1) return 'campaign';
  if (category === 7) return 'warRoom';
  if (category >= 2 && category <= 6) return 'versus';
  return null;
}

interface SetupScript {
  units: number | null;
  /** Unit list of the Advance Campaign branch. */
  hardUnits: number | null;
  fog: boolean;
}

function isFogFunc(rom: GbaRom, fn: number): boolean {
  const at = rom.off(fn & ~1);
  return FOG_FUNC.every((b, i) => rom.u8(at + i) === b);
}

/** Walks the setup script: first deployment, the branch's deployment, fog switch. */
function readSetup(rom: GbaRom, start: number | null): SetupScript {
  const res: SetupScript = { units: null, hardUnits: null, fog: false };
  if (start === null) return res;
  let branch: number | null = null;
  for (let off = start, i = 0; i < 64; off += 16, i++) {
    const op = rom.u32(off);
    const ptr = rom.u32(off + 4);
    if (op === OP_CALL && rom.isPtr(ptr) && isFogFunc(rom, ptr)) res.fog = true;
    else if (op === OP_BRANCH && rom.isPtr(ptr)) branch = rom.off(ptr);
    else if (op === OP_DEPLOY && rom.isPtr(ptr) && res.units === null) res.units = rom.off(ptr);
    else if (op === OP_GOTO) break;
  }
  for (let off = branch ?? 0, i = 0; branch !== null && i < 64; off += 16, i++) {
    const op = rom.u32(off);
    if (op === OP_DEPLOY && rom.isPtr(rom.u32(off + 4))) {
      res.hardUnits = rom.off(rom.u32(off + 4));
      break;
    }
    if (op === OP_GOTO) break;
  }
  return res;
}

export function readAw1(rom: GbaRom): RomMission[] {
  const table = findTable(rom);
  const tileTable = findTileTable(rom);
  if (!table || !tileTable) throw new RomError('tablesNotFound', 'AW1 map table not found');
  const missions: RomMission[] = [];
  for (let i = 0; i < table.count; i++) {
    const e = table.start + i * STRIDE;
    const g = group(rom.u16(e + F.category));
    if (!g) continue;
    const name = rom.cString(rom.ptrAt(e + F.name)!).trim() || `Map ${i}`;
    const setup = readSetup(rom, rom.ptrAt(e + F.setup));
    const raw = lz77(rom, rom.ptrAt(e + F.map)!);
    if (!raw || raw.length < 4) continue;
    const w = raw[0]! | (raw[1]! << 8);
    const h = raw[2]! | (raw[3]! << 8);
    if (w === 0 || h === 0 || w > 64 || h > 64 || raw.length < 4 + w * h * 2) continue;
    const ids = new Uint16Array(w * h);
    for (let k = 0; k < w * h; k++) ids[k] = raw[4 + k * 2]! | (raw[5 + k * 2]! << 8);

    const playerCount = rom.u16(e + F.players);
    const { tiles, structures } = decodeTiles(ids, w, tileTable, playerCount);
    const coChoice: number[] = [];
    const players: MapDef['players'] = [];
    for (let s = 0; s < playerCount; s++) {
      const army = ARMIES[rom.u8(e + F.armies + s)] ?? 'orangeStar';
      // 0 is "picked by the player" (AW1 has no Nell). AW1 COs are not extracted: AW2's stand in.
      const coId = rom.u8(e + F.cos + s);
      const co = coId > 0 ? COS[coId] : undefined;
      if (!co) coChoice.push(s);
      players.push({ army, team: rom.u8(e + F.teams + s) || s + 1, co: `aw2:${co ?? DEFAULT_CO[army]}` });
    }

    const variants: [boolean, number | null][] = [[false, setup.units]];
    if (setup.hardUnits !== null && setup.hardUnits !== setup.units) variants.push([true, setup.hardUnits]);
    for (const [hard, list] of variants) {
      const issues: MissionIssue[] = [];
      if (structures.length) issues.push({ type: 'structures', kinds: [...new Set(structures.map((s) => s.kind))] });
      if (g === 'campaign' && rom.u32(e + F.intro) !== 0) issues.push({ type: 'scripted' });
      if (g === 'campaign') issues.push({ type: 'weatherUnknown' });
      const units = list !== null && isUnitList(rom, list) ? readUnits(rom, list, playerCount, w, h) : [];
      missions.push({
        id: `aw1:${i}${hard ? ':hard' : ''}`,
        game: 'aw1',
        group: g,
        index: i,
        name,
        hard,
        map: {
          formatVersion: 1,
          name,
          width: w,
          height: h,
          tiles,
          units,
          players,
          rules: { base: 'aw1' },
          fog: setup.fog,
        },
        coChoice,
        structures,
        issues,
        playable: true,
      });
    }
  }
  return missions;
}
