import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TerrainId } from '@awm/engine';
import { blockPixels, readRom, terrainBlocks, undrawnTerrains, type ArtKit, type RomInfo } from '../src/index.js';

// Needs the working ROMs in roms/ (ignored by git). Drawings are judged by their own pixels, against
// references taken from the same kit: nothing of the ROM is written here.
const rom = (file: string) => fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
const read = (file: string): RomInfo => readRom(new Uint8Array(readFileSync(rom(file))));

/** N, E, S, W, then NE, SE, SW, NW: the order of the masks below. */
const AROUND = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
const SIDES = [0, 1, 2, 3];
const bits = (n: number, count: number) => Array.from({ length: count }, (_, i) => !!((n >> i) & 1));

/** The block drawn at the centre of a 5x5 map of `base` with `self` there and `near` around (`AROUND` order). */
function centre(kit: ArtKit, self: TerrainId, near: (TerrainId | undefined)[], base: TerrainId = 'plain'): number {
  const grid: TerrainId[] = Array.from({ length: 25 }, () => base);
  grid[12] = self;
  near.forEach((t, i) => {
    const [dx, dy] = AROUND[i]!;
    if (t) grid[(2 + dy) * 5 + 2 + dx] = t;
  });
  return terrainBlocks(kit, 5, 5, (i) => grid[i]!)[12]!;
}

type Rgb = [number, number, number];
const colour = (px: Uint8ClampedArray, x: number, y: number): Rgb => {
  const o = (y * 16 + x) * 4;
  return [px[o]!, px[o + 1]!, px[o + 2]!];
};
const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** The middle eight pixels of a side (0 N, 1 E, 2 S, 3 W), `depth` rows in from the edge. */
function strip(px: Uint8ClampedArray, side: number, depth: number): Rgb[] {
  const out: Rgb[] = [];
  for (let i = 4; i < 12; i++) {
    for (let k = 0; k < depth; k++) {
      const [x, y] = [[i, k], [15 - k, i], [i, 15 - k], [k, i]][side]!;
      out.push(colour(px, x!, y!));
    }
  }
  return out;
}
const apart = (a: Rgb[], b: Rgb[]) => a.reduce((sum, c, i) => sum + distance(c, b[i]!), 0);

/**
 * Sides a road, river or pipe drawing runs out of: those closer to the open sides of the terrain's
 * straight pieces than to their closed ones.
 */
function openSides(kit: ArtKit, self: TerrainId, id: number): boolean[] {
  const straight = (a: number, b: number) => blockPixels(kit, centre(kit, self, AROUND.slice(0, 4).map((_, i) => (i === a || i === b ? self : 'plain'))));
  const across = straight(3, 1);
  const down = straight(0, 2);
  const px = blockPixels(kit, id);
  return SIDES.map((side) => {
    const [open, closed] = side % 2 ? [across, down] : [down, across];
    return apart(strip(px, side, 3), strip(open, side, 3)) < apart(strip(px, side, 3), strip(closed, side, 3));
  });
}

/**
 * Sides a pipe drawing runs out of: its outermost line is as full of pipe (not ground, nor the
 * shadow along a straight piece) as that of a straight piece's open end; a cap only touches it.
 */
function pipeSides(kit: ArtKit, id: number): boolean[] {
  const straight = (a: number) => blockPixels(kit, centre(kit, 'pipe', AROUND.slice(0, 4).map((_, i) => (i % 2 === a ? 'pipe' : 'plain'))));
  const ground = blockPixels(kit, centre(kit, 'plain', []));
  const grass: Rgb[] = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) grass.push(colour(ground, x, y));
  // The two closed sides of each straight piece.
  for (const side of SIDES) grass.push(...strip(straight((side + 1) % 2), side, 1));
  const filled = (px: Uint8ClampedArray, side: number) => strip(px, side, 1).filter((c) => !grass.some((g) => distance(c, g) === 0)).length;
  const px = blockPixels(kit, id);
  // An end piece joins with a line or two of its outline less than a straight one.
  return SIDES.map((side) => filled(px, side) >= filled(straight(side % 2), side) - 2);
}

/**
 * What a road or river with that connection mask should run out of: its connections, and with one
 * the opposite side too (the games draw no dead end: they run it straight on).
 */
const runsOn = (mask: boolean[]) => (mask.filter(Boolean).length === 1 ? mask.map((m, i) => m || mask[(i + 2) % 4]!) : mask);

/** Colours of the land and of the water, from the pieces with one straight coast. */
function coastColours(kit: ArtKit, self: 'sea' | 'shoal'): { land: Rgb[]; water: Rgb[] } {
  const land: Rgb[] = [...SIDES.flatMap((s) => strip(blockPixels(kit, centre(kit, 'plain', [])), s, 3))];
  const water: Rgb[] = [];
  const open = blockPixels(kit, centre(kit, 'sea', [], 'sea'));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) water.push(colour(open, x, y));
  for (const side of SIDES) {
    // A straight coast on `side`; a beach goes on along it.
    const near = AROUND.map(([dx, dy]) => {
      const toLand = [dy < 0, dx > 0, dy > 0, dx < 0][side];
      return toLand ? 'plain' : self === 'shoal' && (side % 2 ? dx === 0 : dy === 0) ? 'shoal' : 'sea';
    });
    const px = blockPixels(kit, centre(kit, self, near, 'sea'));
    land.push(...strip(px, side, 1));
    water.push(...strip(px, (side + 2) % 4, 1));
  }
  return { land, water };
}

const isLand = (c: Rgb, { land, water }: { land: Rgb[]; water: Rgb[] }) => Math.min(...land.map((l) => distance(c, l))) < Math.min(...water.map((w) => distance(c, w)));

/**
 * A side shows land when most of its middle pixels do: a coast along the side fills them, while
 * the end of one running into it (a cliff, a bank of a channel) only reaches a few.
 */
const landSide = (px: Uint8ClampedArray, side: number, ref: { land: Rgb[]; water: Rgb[] }) => strip(px, side, 1).filter((c) => isLand(c, ref)).length >= 6;

/** A corner of a block (NE, SE, SW, NW): 4x4 pixels. */
function cornerPixels(px: Uint8ClampedArray, corner: number): Rgb[] {
  const [x, y] = [[12, 0], [12, 12], [0, 12], [0, 0]][corner]!;
  return [0, 1, 2, 3].flatMap((i) => [0, 1, 2, 3].map((j) => colour(px, x! + i, y! + j)));
}

/** The lowest rows of the middle of a block: where the top of a mountain below shows. */
const foot = (kit: ArtKit, id: number) => {
  const px = blockPixels(kit, id);
  return [12, 13, 14, 15].flatMap((y) => Array.from({ length: 12 }, (_, x) => colour(px, x + 2, y)));
};

const KITS = [
  { name: 'AW1', file: 'AdvanceWars1.gba' },
  { name: 'AW2', file: 'AdvanceWars2.gba' },
  { name: 'Dual Strike', file: 'AdvanceWars3.nds' },
];

for (const { name, file } of KITS) {
  describe.skipIf(!existsSync(rom(file)))(`${name}: neighbourhoods the game's maps may never show`, () => {
    const kit = existsSync(rom(file)) ? read(file).art! : (undefined as never);

    it.each(['road', 'river'] as const)('%s: runs out of the sides it joins, whatever the combination', (self) => {
      for (let n = 0; n < 16; n++) {
        const mask = bits(n, 4);
        const open = openSides(kit, self, centre(kit, self, mask.map((m) => (m ? self : 'plain'))));
        const label = `${self} ${mask.map(Number).join('')}`;
        // Alone, the games draw a straight piece either way (their lone road runs north to south).
        if (n) expect(open, label).toEqual(runsOn(mask));
        else expect([open[0] === open[2], open[1] === open[3], open[0] !== open[1]], label).toEqual([true, true, true]);
      }
    });

    it('pipe: runs out of the sides where pipes are, and is capped elsewhere', () => {
      // AW1 has no pipes: the client borrows another game's.
      if (undrawnTerrains(kit).has('pipe')) return;
      // Alone, a pipe is capped all round: a composed stub no side of the straight pieces matches.
      for (let n = 1; n < 16; n++) {
        const mask = bits(n, 4);
        const id = centre(kit, 'pipe', mask.map((m) => (m ? 'pipe' : 'plain')));
        expect(pipeSides(kit, id), `pipe ${mask.map(Number).join('')}`).toEqual(mask);
      }
    });

    it('bridge: runs along the road it carries', () => {
      // Over a river, the roads to each side.
      const bridge = (mask: boolean[]) => centre(kit, 'bridge', mask.map((m) => (m ? 'road' : 'river')), 'river');
      const across = blockPixels(kit, bridge([false, true, false, true]));
      const down = blockPixels(kit, bridge([true, false, true, false]));
      const whole = (px: Uint8ClampedArray) => SIDES.flatMap((s) => strip(px, s, 3));
      for (let n = 0; n < 16; n++) {
        const mask = bits(n, 4);
        const vertical = Number(mask[0]) + Number(mask[2]) > Number(mask[1]) + Number(mask[3]);
        const px = whole(blockPixels(kit, bridge(mask)));
        expect(apart(px, whole(down)) < apart(px, whole(across)), `bridge ${mask.map(Number).join('')}`).toBe(vertical);
      }
    });

    it('sea: a coast to each side with land, and inner corners where only the diagonal has some', () => {
      const ref = coastColours(kit, 'sea');
      const sea = (near: (TerrainId | undefined)[]) => blockPixels(kit, centre(kit, 'sea', near, 'sea'));
      const open = sea([]);
      // The inner corners as the games draw each alone.
      const inner = SIDES.map((c) => sea(AROUND.map((_, i) => (i === 4 + c ? 'plain' : 'sea'))));
      for (let n = 0; n < 256; n++) {
        const [sides, corners] = [bits(n, 4), bits(n >> 4, 4)];
        // A diagonal beside a land side changes nothing: one combination of it is enough.
        if (corners.some((c, i) => c && (sides[i] || sides[(i + 1) % 4]))) continue;
        const near = [...sides, ...corners].map((land) => (land ? 'plain' : 'sea'));
        const px = sea(near);
        const label = `sea sides ${sides.map(Number).join('')} corners ${corners.map(Number).join('')}`;
        expect(SIDES.map((s) => landSide(px, s, ref)), label).toEqual(sides);
        // Corners NE, SE and NW, where no coast runs into them; the south-western one is only a shade
        // of the water, too faint to tell.
        [0, 1, 3].filter((c) => !sides[c] && !sides[(c + 1) % 4]).forEach((c) => {
          const mine = cornerPixels(px, c);
          expect(apart(mine, cornerPixels(inner[c]!, c)) < apart(mine, cornerPixels(open, c)), `${label}, corner ${c}`).toBe(corners[c]);
        });
      }
    });

    it('river: a tile out in the sea shows no bank there, whichever way the river comes', () => {
      const ref = coastColours(kit, 'sea');
      for (const side of SIDES) {
        // The river comes from `side`, between two fields; the sea is all around the rest.
        const near = AROUND.map(([dx, dy], i): TerrainId => {
          const towards = [dy < 0, dx > 0, dy > 0, dx < 0][side];
          return i === side ? 'river' : towards ? 'plain' : 'sea';
        });
        const px = blockPixels(kit, centre(kit, 'river', near, 'sea'));
        const away = SIDES.filter((c) => near[4 + c] === 'sea');
        const bank = away.reduce((sum, c) => sum + cornerPixels(px, c).filter((p) => isLand(p, ref)).length, 0);
        // AW1's own mouth from the north ends in three pixels of its eastern bank.
        expect(bank, `river from side ${side}`).toBeLessThanOrEqual(3);
      }
    });

    it('shoal: sand towards the land, water towards the sea', () => {
      const ref = coastColours(kit, 'shoal');
      for (let n = 0; n < 81; n++) {
        const near = SIDES.map((i) => (['plain', 'sea', 'shoal'] as const)[Math.floor(n / 3 ** i) % 3]!);
        const id = centre(kit, 'shoal', near, 'sea');
        const px = blockPixels(kit, id);
        near.forEach((t, side) => {
          // Towards another shoal the beach goes on: either may show.
          // A beach runs round into its neighbours: a land end is at least half sand, a water end keeps some water.
          const sand = strip(px, side, 1).filter((c) => isLand(c, ref)).length;
          if (t === 'plain') expect(sand, `shoal ${near.join()} side ${side}`).toBeGreaterThanOrEqual(4);
          if (t === 'sea') expect(sand, `shoal ${near.join()} side ${side}`).toBeLessThanOrEqual(6);
        });
      }
    });

    it('shows the top of a mountain exactly on the tile above one', () => {
      const others: TerrainId[] = ['plain', 'wood', 'road', 'city', 'sea', 'river'];
      for (const self of ['plain', 'mountain'] as const) {
        for (let n = 0; n < 6 ** 3; n++) {
          // West, north and east vary; north of a mountain stays open ground, which can show its top.
          const [w, north, e] = [0, 1, 2].map((i) => others[Math.floor(n / 6 ** i) % 6]!);
          const near = (south: TerrainId): (TerrainId | undefined)[] => [self === 'plain' ? north : 'plain', e, south, w];
          const below = centre(kit, self, near('mountain'));
          const none = centre(kit, self, near('plain'));
          const label = `${self} with ${[w, north, e].join()} around`;
          if (kit.tall) {
            // Dual Strike stands its mountains on their tile, reaching into the one above.
            expect([!!kit.tall[below], !!kit.tall[none]], label).toEqual([self === 'mountain', self === 'mountain']);
          } else expect(foot(kit, below), label).not.toEqual(foot(kit, none));
        }
      }
    });

    it('stands a drawing on every mountain, whatever surrounds it', () => {
      if (!kit.tall) return;
      for (let n = 0; n < 256; n++) {
        const near = bits(n, 8).map((m) => (m ? 'mountain' : 'sea'));
        expect(kit.tall[centre(kit, 'mountain', near)], `mountain ${n}`).toBeDefined();
      }
    });
  });
}

describe("the games' own maps", () => {
  const files = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds', 'AdvanceWars1-EU.gba', 'AdvanceWars2-EU.gba', 'AdvanceWars3-EU.nds'];
  for (const file of files) {
    // Skipped rather than left out: a suite with no test at all is a failure where there is no ROM.
    it.skipIf(!existsSync(rom(file)))(`${file}: drawn as without the shapes, with no composed block`, () => {
      const { art, missions } = read(file);
      const { shapes, ...plain } = art!;
      expect(shapes).toBeDefined();
      for (const { id, map } of missions) {
        const terrainAt = (i: number) => map.tiles[i]!.terrain;
        const ids = terrainBlocks(art!, map.width, map.height, terrainAt);
        expect(ids, id).toEqual(terrainBlocks(plain, map.width, map.height, terrainAt));
        expect(Math.max(...ids), id).toBeLessThan(0x400);
      }
    });
  }
});
