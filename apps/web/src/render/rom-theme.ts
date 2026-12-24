import { AnimatedSprite, Container, Graphics, Sprite, Texture } from 'pixi.js';
import {
  armyPalette,
  blockPixels,
  GBA_WALK_DROP,
  spritePixels,
  tallPixels,
  terrainBlocks,
  undrawnTerrains,
  walkPixels,
  WALK_HEADINGS,
  type ArtKit,
  type GrandBoltArt,
  type WalkHeading,
} from '@awm/rom';
import type { GameState, Landscape, StructureState, TerrainId, Unit, Weather } from '@awm/engine';
import type { DrawnShadows } from './drawn-shadow.js';
import { armyIndex, buildingArt, firstDrawing, grandBoltTiles, sheetRow, sheetShadows, structureArt, withoutPlain, withoutSand } from './kit-mix.js';
import { lookShadows, mapLook, tintColour, type ThemeLook } from './map-look.js';
import { markSprite, paintLabel, paintPicture } from './marks.js';
import { rgbaCanvas } from './readback.js';
import {
  drawBadges,
  drawStructures,
  drawTerrainTile,
  neighbourOf,
  placeholderTheme,
  propertyBadge,
  terrainFogs,
  type BoardTheme,
  type Neighbour,
  type TerrainFog,
  type UnitLook,
} from './theme.js';
import { canvasPen } from './tile-pen.js';

/** Idle animation of the units: frames 0, 1, 2, 1, each shown this long. */
const FRAME_MS = 220;
const FRAME_ORDER = [0, 1, 2, 1];

/** Terrains drawn as buildings, in their owner's colours. */
const BUILDINGS = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'silo', 'siloUsed', 'comTower']);
const isBuilding = (terrain: TerrainId) => BUILDINGS.has(terrain);

function texture(pixels: Uint8ClampedArray, w = 16, h = 16): Texture {
  const t = Texture.from(rgbaCanvas(pixels, w, h));
  t.source.scaleMode = 'nearest';
  return t;
}

/** The built-in drawing of a tile's ground (16x16 RGBA) the kit has no drawing of, in the weather's tint. */
function builtInTile(terrain: TerrainId, neighbour: Neighbour, weather: Weather): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d')!;
  drawTerrainTile(canvasPen(ctx), terrain, neighbour, 0, 0, 16, (c) => tintColour(c, weather));
  return ctx.getImageData(0, 0, 16, 16).data;
}

/** A kit's drawings as textures, each made once for the theme's lifetime. */
class KitArt {
  private readonly cache = new Map<string, Texture>();
  readonly unitSize: number;
  /** Terrains the kit has no ground drawing of (AW1's pipes and silos). */
  readonly undrawn: ReadonlySet<TerrainId>;

  constructor(readonly kit: ArtKit) {
    this.unitSize = kit.unitSize ?? 16;
    this.undrawn = undrawnTerrains(kit);
  }

  texture(key: string, make: () => Uint8ClampedArray, w = 16, h = 16): Texture {
    let t = this.cache.get(key);
    if (!t) this.cache.set(key, (t = texture(make(), w, h)));
    return t;
  }

  /** Standing drawings (Dual Strike's, AW1's and AW2's buildings) on a tile and reaching into the one above. */
  tall([first, palette]: [number, number], look: ThemeLook): Texture {
    return this.texture(`h:${first}:${palette}:${look.key}`, () => tallPixels(this.kit, first, palette, 16, 32, look), 16, 32);
  }

  /** A property in its owner's colours (neutral without an army); null when the kit has no drawing of it. */
  building(terrain: TerrainId, army: string | undefined, look: ThemeLook): Texture | null {
    // AW1 and AW2 have snowy drawings.
    const b = buildingArt(this.kit, terrain, army, look.weather === 'snow');
    return b && this.tall(b, look);
  }

  /**
   * The kit's drawing of a structure, standing on the bottom of its footprint; null when it has
   * none. Dual Strike's are in the map's look, AW2's in the colours of its sheet.
   */
  structure(st: StructureState, size: number, look: ThemeLook, blackHolePlays: boolean): Sprite | null {
    const d = structureArt(this.kit, st);
    if (!d) return null;
    const [first, row, w, h] = d;
    const sheet = this.kit.structureSheet;
    const palette = sheet ? sheetRow(row, blackHolePlays) : row;
    const sp = new Sprite(this.texture(`s:${first}:${palette}:${sheet ? '' : look.key}`, () => tallPixels(this.kit, first, palette, w, h, sheet ?? look), w, h));
    const scale = size / 16;
    sp.scale.set(scale);
    sp.position.set(Math.round((st.x + st.width / 2) * size - (w / 2) * scale), (st.y + st.height) * size - h * scale);
    return sp;
  }
}

/** One of the player's kits drawing a map: its drawings, in the map's look for that kit. */
interface Drawer {
  art: KitArt;
  look: ThemeLook;
}

/** A 16-pixel-wide drawing on tile `i`, `up` tiles above it for a standing one. */
function place(layer: Container, texture: Texture, i: number, s: GameState, size: number, zIndex: number, up = 0): Sprite {
  const sp = new Sprite(texture);
  sp.scale.set(size / 16);
  sp.position.set((i % s.width) * size, (Math.floor(i / s.width) - up) * size);
  sp.zIndex = zIndex;
  return layer.addChild(sp);
}

/** The built-in drawing of tile `i`'s ground, for a terrain no ROM of the player draws. */
function builtInGround(art: KitArt, s: GameState, i: number, weather: Weather): Texture {
  const terrain = s.tiles[i]!.terrain;
  const near = neighbourOf(s, i % s.width, Math.floor(i / s.width));
  // The drawing looks at the four sides only (pipes joining).
  const sides = [near(-1, 0), near(1, 0), near(0, -1), near(0, 1)].join();
  return art.texture(`d:${terrain}:${sides}:${weather}`, () => builtInTile(terrain, near, weather));
}

/**
 * A kit's blocks for the map (all of it, or the tiles it lends to another kit's ground: those
 * without its plain), with their standing drawings (Dual Strike's mountains, woods...) row by row
 * so the lower ones cover the tops above.
 */
function layBlocks({ art, look }: Drawer, layer: Container, fog: TerrainFog, s: GameState, size: number, lent?: ReadonlySet<number>): void {
  const kit = art.kit;
  const ids = terrainBlocks(kit, s.width, s.height, (i) => s.tiles[i]!.terrain);
  const plain = kit.autotile['1'] ?? 0;
  for (let i = 0; i < ids.length; i++) {
    if (lent && !lent.has(i)) continue;
    const id = ids[i]!;
    if (!lent) place(layer, art.texture(`t:${id}:${look.key}`, () => blockPixels(kit, id, look)), i, s, size, -1);
    // Dual Strike draws a plain under its structures: nothing to lend there.
    else if (id !== plain) place(layer, art.texture(`l:${id}:${look.key}`, () => withoutPlain(blockPixels(kit, id, look), blockPixels(kit, plain, look))), i, s, size, -0.75);
    const t = kit.tall?.[id];
    if (t) fog.parts.push([place(layer, art.tall(t, look), i, s, size, Math.floor(i / s.width), 1), i]);
  }
}

/** The first other ROM that draws a terrain the chosen kit has no drawing of. */
const lenderOf = (lenders: readonly Drawer[], terrain: TerrainId) => lenders.find((d) => !d.art.undrawn.has(terrain));

/**
 * The ground of every tile (-1) and, over the plain the chosen kit draws where it has no drawing
 * (-0.75, under the board's fog: pictures, which the HD-2D board lays down too), the blocks of the
 * first other ROM that has one (its building: `layBuildings` draws it), else the built-in drawing.
 */
function layGround(own: Drawer, lenders: readonly Drawer[], layer: Container, fog: TerrainFog, s: GameState, size: number): void {
  layBlocks(own, layer, fog, s, size);
  const lent = new Map<Drawer, Set<number>>();
  for (let i = 0; i < s.tiles.length; i++) {
    const terrain = s.tiles[i]!.terrain;
    if (!own.art.undrawn.has(terrain)) continue;
    const lender = lenderOf(lenders, terrain);
    if (!lender) place(layer, builtInGround(own.art, s, i, own.look.weather), i, s, size, -0.75);
    else if (!buildingArt(lender.art.kit, terrain, undefined, false)) lent.set(lender, (lent.get(lender) ?? new Set()).add(i));
  }
  for (const [lender, tiles] of lent) layBlocks(lender, layer, fog, s, size, tiles);
}

/** The Grand Bolt on a map: the kit that draws it, and the first tile of the drawing of each map tile it lies on. */
interface LaidBolt {
  art: KitArt;
  bolt: GrandBoltArt;
  tiles: Map<number, number>;
}

/** The map's Grand Bolt, drawn by the first of the player's ROMs that has it; null without either. */
function grandBoltOn(drawers: readonly Drawer[], s: GameState): LaidBolt | null {
  const art = drawers.find((d) => d.art.kit.grandBolt)?.art;
  const bolt = art?.kit.grandBolt;
  const tiles = bolt && grandBoltTiles(bolt, s);
  return art && bolt && tiles?.size ? { art, bolt, tiles } : null;
}

/**
 * The Grand Bolt, part of the ground as Dual Strike draws it (under the fog), in its own tiles and
 * colours whatever the map's look; `onItsSand`: on the desert the game paints around it, else
 * without that sand.
 */
function layGrandBolt({ art, bolt, tiles }: LaidBolt, layer: Container, s: GameState, size: number, onItsSand: boolean): void {
  const look = { tiles: bolt.tiles, palette: bolt.palette };
  const pixels = (first: number) => tallPixels(art.kit, first, 0, 16, 16, look);
  for (const [i, first] of tiles) place(layer, art.texture(`gb:${first}:${onItsSand}`, () => (onItsSand ? pixels(first) : withoutSand(pixels(first)))), i, s, size, -0.7);
}

/**
 * A com tower without its own drawing (GBA kits): a city with a T. Painted into a standing city
 * (the HD-2D board stands it up with it); its own picture over a flat one.
 */
function towerLetter(city: Texture, x: number, y: number, size: number): Sprite {
  const scale = size / 16;
  const h = (city.height / 16) * size;
  const top = city.height > 16 ? -size : 0;
  return markSprite(`tower:${city.height > 16 ? city.uid : 'flat'}:${size}`, x, y, { left: 0, top, right: size, bottom: top + h }, (ctx) => {
    if (city.height > 16) paintPicture(ctx, city, 0, top, size, h);
    paintLabel(ctx, 'T', Math.round(8 * scale), Math.round(top + 9 * scale), 7 * scale, 0xffffff, 0x000000);
  });
}

/**
 * Properties and com towers in their owner's colours: the chosen kit's drawing, else the first
 * other ROM's that has one (AW2's labs and silos on AW1 graphics, Dual Strike's com tower on
 * both), else the built-in drawings.
 */
function layBuildings(own: Drawer, lenders: readonly Drawer[], layer: Container, fog: TerrainFog, s: GameState, armies: string[], size: number): void {
  for (let i = 0; i < s.tiles.length; i++) {
    const tile = s.tiles[i]!;
    if (!isBuilding(tile.terrain)) continue;
    const army = tile.owner !== null ? armies[tile.owner] : undefined;
    const [x, y] = [(i % s.width) * size, Math.floor(i / s.width) * size];
    const undrawn = own.art.undrawn.has(tile.terrain);
    // Borrowed only where the chosen kit has nothing of its own: not over the ground it draws a silo with (Dual Strike), but for the com tower GBA kits draw as a city (the same terrain code).
    const borrows = undrawn || tile.terrain === 'comTower';
    const drawn = own.art.building(tile.terrain, army, own.look) ?? (borrows ? firstDrawing(lenders, (d) => d.art.building(tile.terrain, army, d.look))?.[1] : undefined);
    // A com tower no ROM of the player draws (GBA kits alone): the chosen kit's city with a T.
    const lettered = !drawn && tile.terrain === 'comTower';
    const t = drawn ?? (lettered ? own.art.building('city', army, own.look) : null);
    if (!t) {
      // No building in any kit (AW1 alone has no labs or silos): the built-in badge, over everything, but on another ROM's ground (Dual Strike's silos).
      const badge = undrawn && lenderOf(lenders, tile.terrain) ? null : propertyBadge(tile.terrain, army ? placeholderTheme.armyColor(army) : null, x, y, size);
      if (!badge) continue;
      badge.zIndex = s.height + 1;
      layer.addChild(badge);
      fog.parts.push([badge, i]);
      continue;
    }
    // Standing drawings mix with the mountains row by row; flat ones lie on the ground.
    const standing = t.height > 16;
    let sp: Sprite;
    if (lettered && standing) {
      sp = layer.addChild(towerLetter(t, x, y, size));
      sp.zIndex = Math.floor(i / s.width);
    } else sp = place(layer, t, i, s, size, standing ? Math.floor(i / s.width) : -1, standing ? 1 : 0);
    if (standing) fog.parts.push([sp, i]);
    if (lettered && !standing) {
      const letter = layer.addChild(towerLetter(t, x, y, size));
      letter.zIndex = s.height + 1;
      fog.parts.push([letter, i]);
    }
  }
}

/**
 * The whole terrain layer: ground (-1), what other ROMs and the built-in drawings add to it
 * (-0.75), the Grand Bolt (-0.7), the board's fog over them (-0.5), standing drawings row by row,
 * then badges and structures (each drawn by the first kit that has it: AW2's laser on Dual Strike
 * graphics, Dual Strike's crystal on AW2's).
 */
function terrainLayer(own: Drawer, lenders: readonly Drawer[], s: GameState, armies: string[], size: number, landscape: Landscape | undefined): Container {
  const layer = new Container();
  layer.sortableChildren = true;
  const fog: TerrainFog = { ground: new Graphics(), parts: [] };
  fog.ground.zIndex = -0.5;
  layer.addChild(fog.ground);
  terrainFogs.set(layer, fog);
  const drawers = [own, ...lenders];
  const bolt = grandBoltOn(drawers, s);
  // The Bolt is flat ground: the kits lay a plain under it, with no shadow on the tiles beside it.
  const ground: GameState = bolt ? { ...s, tiles: s.tiles.map((t, i) => (bolt.tiles.has(i) ? { ...t, terrain: 'plain' } : t)) } : s;
  layGround(own, lenders, layer, fog, ground, size);
  if (bolt) layGrandBolt(bolt, layer, s, size, own.art.kit.game === 'awds' && landscape === 'desert');
  layBuildings(own, lenders, layer, fog, s, armies, size);
  const blackHolePlays = armies.includes('blackHole');
  const drawn = layer.addChild(
    drawStructures(s, armies, size, placeholderTheme.armyColor, (st) =>
      // The ground shows the Bolt's weak points: nothing stands on them but their hit points.
      st.type === 'gboltWeakPoint' && bolt ? new Container() : (firstDrawing(drawers, (d) => d.art.structure(st, size, d.look, blackHolePlays))?.[1] ?? null),
    ),
  );
  drawn.zIndex = s.height + 1;
  return layer;
}

/** A unit standing in its army's colours, idling in step with every other one (greyed and still once it has acted). */
function unitSprite(art: KitArt, row: number[], a: number, look: UnitLook, size: number): Container {
  const { kit, unitSize } = art;
  const c = new Container();
  const n = row[a]!;
  const frame = (f: number, dim: boolean) =>
    art.texture(`u:${n}:${a}:${f}:${dim}`, () => spritePixels(kit, n + kit.frames[f]!, armyPalette(kit, a, dim)), unitSize, unitSize);
  let sp: Sprite;
  if (look.done) sp = new Sprite(frame(0, true));
  else {
    const anim = new AnimatedSprite(FRAME_ORDER.map((f) => frame(f, false)));
    anim.animationSpeed = 1000 / 60 / FRAME_MS;
    // Every unit moves in step, whenever it was drawn.
    anim.gotoAndPlay(Math.floor(performance.now() / FRAME_MS) % FRAME_ORDER.length);
    sp = anim;
  }
  sp.scale.set(size / unitSize);
  if (look.faceRight) {
    sp.scale.x = -sp.scale.x;
    sp.x = size;
  }
  c.addChild(sp);
  if (look.dived) c.alpha = 0.55;
  drawBadges(c, look, size);
  return c;
}

/** A unit walking towards `heading` with the kit's walking frames; null when the kit has none for it. */
function walkerSprite(art: KitArt, unit: Unit, look: UnitLook, heading: WalkHeading, size: number): Container | null {
  const walk = art.kit.walk;
  const a = armyIndex(look.army);
  const first = walk?.units[unit.type]?.[a];
  const cycle = walk?.cycles[unit.type]?.[WALK_HEADINGS.indexOf(heading)];
  if (!walk || first === undefined || !cycle) return null;
  const pal = walk.palettes?.subarray(a * 16, (a + 1) * 16) ?? armyPalette(art.kit, a);
  const anim = new AnimatedSprite(
    cycle.map(([f, mirrored, ticks]) => ({
      texture: art.texture(`w:${first + f}:${a}:${mirrored}`, () => walkPixels(walk, first + f, pal, mirrored), walk.size, walk.size),
      time: (ticks * 1000) / 60,
    })),
  );
  const scale = size / art.unitSize;
  anim.scale.set(scale);
  // Centred on the tile and standing on its bottom, as UnitShowTask_PlaceSprite puts it; AW1's and
  // AW2's cells are placed from the middle of the resting drawing, and reach a little below it.
  const drop = art.kit.game === 'awds' ? 0 : GBA_WALK_DROP;
  anim.position.set(Math.round((size - walk.size * scale) / 2), Math.round(size - (walk.size - drop) * scale));
  anim.play();
  const c = new Container();
  c.addChild(anim);
  if (look.dived) c.alpha = 0.55;
  return c;
}

/**
 * Theme drawn with the graphics of the player's own ROM (`ArtKit`, kept on the
 * device): terrain blocks picked like the game's maps do, buildings and unit
 * sprites in each army's colours, in the map's look (`mapLook`: its weather, its
 * landscape). What the kit has no drawing of comes from `lenders`, the player's
 * other ROMs in order, each drawing it as its own game does (`kit-mix.ts`: Dual
 * Strike's units, crystals, com tower and Grand Bolt on GBA graphics, AW2's pipes, labs,
 * silos and structures on AW1's); the built-in drawings only show what no ROM has.
 */
export function romTheme(kit: ArtKit, lenders: readonly ArtKit[] = []): BoardTheme {
  const own = new KitArt(kit);
  const others = lenders.map((k) => new KitArt(k));
  const arts = [own, ...others];
  // Dual Strike's mountains, woods, buildings and structures paint their shadow on the plain in colour 3, the same in all the rows of a look's palette.
  const shadows = (art: KitArt): DrawnShadows => (art.kit.tall ? lookShadows(art.kit) : []);
  // AW2's structure sprites paint theirs too.
  const standingShadows = arts.flatMap((art) => [...shadows(art), ...sheetShadows(art.kit)]);
  const artOf = (unit: Unit) => arts.find((art) => art.kit.units[unit.type]);
  const drawer = (art: KitArt, s: GameState, landscape: Landscape | undefined): Drawer => ({ art, look: mapLook(art.kit, s.weather, landscape) });
  return {
    armyColor: placeholderTheme.armyColor,
    // Dual Strike units have twice the tiles' resolution: tiles at a multiple of 32 keep both sharp.
    pixelSize: own.unitSize,
    ...(kit.tall ? { drawnShadows: shadows(own) } : {}),
    ...(standingShadows.length ? { standingShadows } : {}),
    terrain: (s, armies, size, landscape) =>
      terrainLayer(
        drawer(own, s, landscape),
        others.map((art) => drawer(art, s, landscape)),
        s,
        armies,
        size,
        landscape,
      ),
    unit(unit, look, size) {
      const art = artOf(unit);
      const a = armyIndex(look.army);
      const row = art?.kit.units[unit.type];
      if (!art || !row || a < 0) return placeholderTheme.unit(unit, look, size);
      return unitSprite(art, row, a, look, size);
    },
    walker(unit, look, heading, size) {
      const art = artOf(unit);
      return art ? walkerSprite(art, unit, look, heading, size) : null;
    },
    walks: (unit) => !!artOf(unit)?.kit.walk?.units[unit.type],
    holdsHeading(unit) {
      const art = artOf(unit);
      return !!art && art.kit.game !== 'awds' && !!art.kit.walk?.units[unit.type];
    },
  };
}
