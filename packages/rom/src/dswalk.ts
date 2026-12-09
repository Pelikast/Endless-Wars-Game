import type { UnitTypeId } from '@awm/engine';
import { ARMY_ORDER, WALK_HEADINGS, type UnitWalk, type WalkStep } from './art.js';
import type { GbaRom } from './bytes.js';
import { textureImages } from './dsart.js';
import { UNITS } from './gba.js';
import { dsModules } from './dsmodules.js';
import type { NdsRom } from './nds.js';

/**
 * Dual Strike's walking drawings (sturmds UnitShowTask_Spawn, UnitShowTask_RunScript,
 * SpriteAnim_SetAnimation): `gUnitShowEntries` in the data overlay (US 0, EU 5) holds, per unit type, two sets of
 * /mu files, each five tile files (one per army style) and one animation file; the second set is
 * the 3D map's, 64x64 linear textures at twice the map's resolution like the units' /bmap drawings.
 * The animation file has one looping animation per direction: left, right, down, up.
 */

/** Entries of `gUnitShowEntries`: one per Dual Strike unit type, 0 unused. */
const ENTRIES = 26;
const ENTRY_SIZE = 0x38;
/** Words of an entry: 5 tile files and an animation file for the 2D screen, then the same for the 3D one. */
const MAIN_TILES = 6;
const MAIN_ANIMATION = 11;

/** A /mu file name: three hex digits. */
function fileName(ov: GbaRom, ptr: number): string | null {
  const at = ptr - ov.base;
  if (at < 0 || at + 4 > ov.size) return null;
  const name = ov.cString(at, 4);
  return /^[0-9a-f]{3}$/.test(name) ? name : null;
}

/** Offset of `gUnitShowEntries`: 26 entries whose 12 first words all name /mu files. */
function findEntries(ov: GbaRom): number {
  for (let at = 0; at + ENTRIES * ENTRY_SIZE <= ov.size; at += 4) {
    let ok = true;
    for (let e = 0; e < ENTRIES && ok; e++) for (let w = 0; w < 12 && ok; w++) ok = fileName(ov, ov.u32(at + e * ENTRY_SIZE + w * 4)) !== null;
    if (ok) return at;
  }
  return -1;
}

/**
 * Cycles of an animation file (SPRITE_ANIM_HALFWORD_FILE: halfword 0 = cell table offset,
 * halfword 1 = animation table offset; a step is (duration, cell set), duration 0 = command, 0xFF
 * loops). Each cell set must be one square OBJ cell; its tile number / tiles per frame is the frame.
 */
function readCycles(file: Uint8Array, size: number): WalkStep[][] | null {
  const h = (byte: number) => (byte + 1 < file.length ? file[byte]! | (file[byte + 1]! << 8) : -1);
  const cells = h(0);
  const anims = h(2);
  const perFrame = (size / 8) ** 2;
  const cycles: WalkStep[][] = [];
  for (let a = 0; a < WALK_HEADINGS.length; a++) {
    let at = anims + h(anims + a * 2);
    const steps: WalkStep[] = [];
    for (let guard = 0; guard < 32; guard++, at += 4) {
      const ticks = h(at);
      const value = h(at + 2);
      if (ticks < 0 || value < 0) return null;
      // Commands: 0xFF loops, 0 holds the last frame; the others leave the cycle as it is.
      if (ticks === 0) {
        if (value === 0xff || value === 0) break;
        continue;
      }
      const set = cells + h(cells + value * 2);
      const attr1 = h(set + 4);
      // One cell, square (shape 0), as wide as the frame (OBJ size 8 << n).
      if (h(set) !== 1 || h(set + 2) >> 14 !== 0 || 8 << (attr1 >> 14) !== size) return null;
      // The cell's source tile number follows its OAM attributes (SpriteAnim_UploadTiles).
      steps.push([Math.floor(h(set + 8) / perFrame), !!(attr1 & 0x1000), ticks]);
    }
    if (!steps.length) return null;
    cycles.push(steps);
  }
  return cycles;
}

/** Reads the walking drawings of the 3D map, or null when the table or its files are missing. */
export function readDsWalk(nds: NdsRom): UnitWalk | null {
  const ov = dsModules(nds)?.data;
  const at = ov ? findEntries(ov) : -1;
  if (!ov || at < 0) return null;
  const size = 64;
  const frameBytes = (size * size) / 2;
  const parts: Uint8Array[] = [];
  /** First frame and frame count of each tile file already taken. */
  const files = new Map<string, [number, number]>();
  let frames = 0;
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  const cycles: Partial<Record<UnitTypeId, WalkStep[][]>> = {};
  for (let type = 1; type < ENTRIES; type++) {
    const id = UNITS[type];
    const e = at + type * ENTRY_SIZE;
    const animName = fileName(ov, ov.u32(e + MAIN_ANIMATION * 4));
    const anim = animName && nds.file(`mu/${animName}`);
    const cycle = anim && readCycles(anim, size);
    if (!id || !cycle) continue;
    const needed = Math.max(...cycle.flat().map(([f]) => f)) + 1;
    const firsts: number[] = [];
    for (let a = 0; a < ARMY_ORDER.length; a++) {
      const name = fileName(ov, ov.u32(e + (MAIN_TILES + a) * 4));
      const px = name && nds.file(`mu/${name}`);
      if (!name || !px || px.length < frameBytes) break;
      let file = files.get(name);
      if (!file) {
        const n = Math.floor(px.length / frameBytes);
        file = [frames, n];
        files.set(name, file);
        parts.push(textureImages(px.subarray(0, n * frameBytes), size, size));
        frames += n;
      }
      if (file[1] < needed) break;
      firsts.push(file[0]);
    }
    if (firsts.length !== ARMY_ORDER.length) continue;
    units[id] = firsts;
    cycles[id] = cycle;
  }
  if (!frames) return null;
  const tiles = new Uint8Array(frames * frameBytes);
  let o = 0;
  for (const p of parts) {
    tiles.set(p, o);
    o += p.length;
  }
  return { size, tiles, units, cycles };
}
