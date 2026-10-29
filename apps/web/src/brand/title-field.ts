import type { MapDef, MapUnitPlacement, TerrainId, UnitTypeId } from '@awm/engine';

/** What the title scene draws of a map. */
export type FieldMap = Pick<MapDef, 'width' | 'height' | 'tiles' | 'units' | 'players'>;

/** Larger than any screen upright or wide (the scene pans over it), so no sea shows round it. */
const W = 36;
const H = 32;

/** The armies' units, the front-line ones and the ones firing from behind, with how often each comes. */
const FRONT: [UnitTypeId, number][] = [['infantry', 6], ['mech', 3], ['tank', 4], ['recon', 2], ['mdTank', 2], ['antiAir', 1], ['apc', 1]];
const BACK: UnitTypeId[] = ['artillery', 'rockets', 'artillery', 'missiles'];
const FOOT = new Set<UnitTypeId>(['infantry', 'mech']);
const NEIGHBOURS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** Units of each army: the front, then the guns behind it. */
const FRONT_COUNT = 16;
const BACK_COUNT = 5;

/**
 * The map behind the title and the menus when the main ROM has no menu wallpaper (AW1, AW2): our
 * own countryside drawn with the game's graphics. Mostly plains, a river down the middle crossed
 * by two roads, woods and a few hills, towns, and two armies facing each other across the water
 * (foot soldiers, tanks and guns on ground they can stand on). Each `seed` gives another one.
 */
export function titleField(seed: number): FieldMap {
  let r = seed >>> 0 || 1;
  const rand = () => (r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const pick = (n: number) => Math.floor(rand() * n);
  const terrain: TerrainId[] = Array<TerrainId>(W * H).fill('plain');
  const owner: (number | null)[] = Array<number | null>(W * H).fill(null);
  const at = (x: number, y: number) => y * W + x;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;

  // The river: from top to bottom, now and then a tile aside (both tiles of the step stay river,
  // so it never breaks).
  const river: number[] = [];
  let rx = (W >> 1) - 2 + pick(4);
  for (let y = 0; y < H; y++) {
    terrain[at(rx, y)] = 'river';
    if (y > 1 && y < H - 2 && rand() < 0.25) {
      rx += rx < W / 2 - 2 ? 1 : rx > W / 2 + 1 ? -1 : rand() < 0.5 ? -1 : 1;
      terrain[at(rx, y)] = 'river';
    }
    river[y] = rx;
  }
  const riverAt = (y: number) => river[y] ?? W >> 1;

  // Two roads across, bridged over the river, joined on each bank by a road down.
  const roads: [number, number] = [7 + pick(4), H - 11 + pick(4)];
  for (const ry of roads) for (let x = 0; x < W; x++) terrain[at(x, ry)] = terrain[at(x, ry)] === 'river' ? 'bridge' : 'road';
  for (const cx of [5 + pick(4), W - 9 + pick(4)]) {
    for (let y = roads[0]; y <= roads[1]; y++) if (terrain[at(cx, y)] === 'plain') terrain[at(cx, y)] = 'road';
  }

  // Woods and hills in small clumps on the plains.
  const clump = (kind: TerrainId, count: number, size: number, where: () => [number, number]) => {
    for (let k = 0; k < count; k++) {
      let [x, y] = where();
      for (let n = 0; n < size; n++) {
        if (on(x, y) && terrain[at(x, y)] === 'plain') terrain[at(x, y)] = kind;
        const d = pick(4);
        x += d === 0 ? 1 : d === 1 ? -1 : 0;
        y += d === 2 ? 1 : d === 3 ? -1 : 0;
      }
    }
  };
  clump('wood', 16, 5, () => [pick(W), pick(H)]);
  // Hills keep to the sides, away from the front.
  clump('mountain', 6, 4, () => [rand() < 0.5 ? pick(7) : W - 1 - pick(7), pick(H)]);

  // Towns by the roads, each bank's to its army (a few still neutral); a base and the HQ far back.
  const side = (x: number, y: number) => (x < riverAt(y) ? 0 : 1);
  const byRoad = (x: number, y: number) => NEIGHBOURS.some(([dx, dy]) => on(x + dx, y + dy) && terrain[at(x + dx, y + dy)] === 'road');
  const build = (kind: TerrainId, x: number, y: number, army: number | null) => {
    terrain[at(x, y)] = kind;
    owner[at(x, y)] = army;
  };
  for (let placed = 0, tries = 0; placed < 14 && tries < 500; tries++) {
    const x = pick(W);
    const y = pick(H);
    if (terrain[at(x, y)] !== 'plain' || !byRoad(x, y) || Math.abs(x - riverAt(y)) < 2) continue;
    build('city', x, y, rand() < 0.25 ? null : side(x, y));
    placed++;
  }
  for (const army of [0, 1]) {
    const x = army ? W - 3 : 2;
    build('hq', x, roads[0] - 1, army);
    build('base', x, roads[1] + 1, army);
  }

  // The armies: the front a few tiles from the river, the guns farther back.
  const units: MapUnitPlacement[] = [];
  const taken = new Set<number>();
  const standable = (type: UnitTypeId, x: number, y: number) => {
    const t = terrain[at(x, y)];
    return t === 'plain' || t === 'road' || (t === 'wood' && rand() < 0.5) || (t === 'mountain' && FOOT.has(type));
  };
  const weights = FRONT.reduce((sum, [, w]) => sum + w, 0);
  const frontType = () => {
    let n = rand() * weights;
    for (const [type, w] of FRONT) if ((n -= w) < 0) return type;
    return 'infantry';
  };
  for (const army of [0, 1]) {
    const away = army ? 1 : -1;
    const place = (type: UnitTypeId, near: number, far: number) => {
      for (let tries = 0; tries < 200; tries++) {
        const y = pick(H);
        const x = riverAt(y) + away * (near + pick(far - near + 1));
        if (!on(x, y) || taken.has(at(x, y)) || !standable(type, x, y)) continue;
        taken.add(at(x, y));
        units.push({ type, owner: army, x, y });
        return;
      }
    };
    for (let k = 0; k < FRONT_COUNT; k++) place(frontType(), 2, 6);
    for (let k = 0; k < BACK_COUNT; k++) place(BACK[k % BACK.length] ?? 'artillery', 7, 11);
  }

  return {
    width: W,
    height: H,
    tiles: terrain.map((t, i) => ({ terrain: t, owner: owner[i] ?? null })),
    units,
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
  };
}
