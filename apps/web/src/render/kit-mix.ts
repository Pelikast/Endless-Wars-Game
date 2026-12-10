import type { StructureState, TerrainId } from '@awm/engine';
import { ARMY_ORDER, rgb555, type ArtKit } from '@awm/rom';

/**
 * What a ROM's kit draws of the things another may lack, so that a theme mixes the player's
 * ROMs: the chosen graphics first, and only what they have no drawing of from the others (Dual
 * Strike's crystals and com towers on GBA graphics, AW2's pipes, labs and lasers on the others'),
 * each as its own game draws it. Pure choices; `rom-theme.ts` makes the pictures.
 */

export const armyIndex = (army: string | undefined): number => (army ? ARMY_ORDER.indexOf(army) : -1);

/**
 * A kit's drawing of a property: standing ([first tile, palette row] of a 16x32 drawing), or flat
 * (its first block, in the colours of the army of that index: none below 0).
 */
export type BuildingArt = { tall: [number, number] } | { flat: number; army: number };

/** A property in its owner's colours (neutral without an army), snowy where the kit has such drawings (AW1); null when the kit has none. */
export function buildingArt(kit: ArtKit, terrain: TerrainId, army: string | undefined, snowy: boolean): BuildingArt | null {
  const a = armyIndex(army);
  // Silos belong to nobody: always in the neutral colours.
  const ownerless = terrain === 'silo' || terrain === 'siloUsed';
  if (kit.tallBuildings) {
    const all = kit.tallBuildings;
    const b = terrain === 'hq' ? all[`hq:${army ?? 'orangeStar'}`] : ((a < 0 ? all[`${terrain}:neutral`] : undefined) ?? all[terrain]);
    const snow = snowy && kit.tallSnow ? kit.tallSnow : 0;
    return b ? { tall: [b[0] + snow, b[1] + (ownerless ? 0 : a + 1)] } : null;
  }
  const first = terrain === 'hq' ? (kit.buildings[`hq:${army}`] ?? kit.buildings['hq:orangeStar']) : kit.buildings[terrain];
  return first === undefined ? null : { flat: first, army: ownerless ? -1 : a };
}

/** A kit's drawing of a structure ([first tile, palette, width, height]): the one of its facing, the rubble of a big one once destroyed; null when the kit has none. */
export function structureArt(kit: ArtKit, st: Pick<StructureState, 'type' | 'facing' | 'destroyed' | 'width'>): [number, number, number, number] | null {
  const all = kit.structures;
  if (!all) return null;
  return (st.destroyed ? (st.width > 1 ? all.destroyed : undefined) : (all[`${st.type}:${st.facing}`] ?? all[st.type])) ?? null;
}

/**
 * The palette row of an AW2 structure drawing (`ArtKit.structureSheet`): Black Hole's colours, or
 * the next row when Black Hole does not play (sub_08027198 finds no such player, and the game
 * falls on its palette 13).
 */
export const sheetRow = (row: number, blackHolePlays: boolean): number => (row === 0 && !blackHolePlays ? 1 : row);

/** The colours AW2's structure sprites paint their shadow with on the plain: colour 11 of both of those rows. */
export const sheetShadows = (kit: ArtKit): [number, number, number][] => (kit.structureSheet ? [11, 27].map((c) => rgb555(kit.structureSheet?.palette[c] ?? 0)) : []);

/** The first of `kits` (the chosen one, then the player's other ROMs) with a drawing, and that drawing; null when none has one. */
export function firstDrawing<K, D>(kits: readonly K[], drawing: (kit: K) => D | null): [K, D] | null {
  for (const kit of kits) {
    const d = drawing(kit);
    if (d) return [kit, d];
  }
  return null;
}

/**
 * A lent 16x16 block (RGBA) without its game's plain: the pixels it shares with `plain`, that
 * game's plain block, turn transparent, so the chosen graphics' own plain shows around a pipe.
 */
export function withoutPlain(block: Uint8ClampedArray, plain: Uint8ClampedArray): Uint8ClampedArray {
  const out = block.slice();
  for (let p = 0; p < out.length; p += 4) {
    if (out[p] === plain[p] && out[p + 1] === plain[p + 1] && out[p + 2] === plain[p + 2]) out[p + 3] = 0;
  }
  return out;
}
