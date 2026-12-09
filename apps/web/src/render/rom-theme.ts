import { AnimatedSprite, Container, Graphics, Sprite, Texture } from 'pixi.js';
import {
  ARMY_ORDER,
  armyPalette,
  blockPixels,
  buildingPixels,
  spritePixels,
  tallPixels,
  terrainBlocks,
  undrawnTerrains,
  walkPixels,
  WALK_HEADINGS,
  type ArtKit,
  type WalkHeading,
} from '@awm/rom';
import type { GameState, StructureState, TerrainId, Unit, Weather } from '@awm/engine';
import { lookShadows, mapLook, tintColour, type ThemeLook } from './map-look.js';
import { markSprite, paintLabel, paintPicture } from './marks.js';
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

const PROPERTIES = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'silo', 'siloUsed']);

function texture(pixels: Uint8ClampedArray, w = 16, h = 16): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0);
  const t = Texture.from(canvas);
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

const armyIndex = (army: string | undefined) => (army ? ARMY_ORDER.indexOf(army) : -1);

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

  /** Standing drawings (Dual Strike's, AW1's buildings) on a tile and reaching into the one above. */
  tall([first, palette]: [number, number], look: ThemeLook): Texture {
    return this.texture(`h:${first}:${palette}:${look.key}`, () => tallPixels(this.kit, first, palette, 16, 32, look), 16, 32);
  }

  /** A property in its owner's colours (neutral without an army); null when the kit has no drawing of it. */
  building(terrain: TerrainId, army: string | undefined, look: ThemeLook): Texture | null {
    const kit = this.kit;
    const a = armyIndex(army);
    if (kit.tallBuildings) {
      const all = kit.tallBuildings;
      const b = terrain === 'hq' ? all[`hq:${army ?? 'orangeStar'}`] : ((a < 0 ? all[`${terrain}:neutral`] : undefined) ?? all[terrain]);
      // AW1 has snowy drawings.
      const snow = look.weather === 'snow' && kit.tallSnow ? kit.tallSnow : 0;
      return b ? this.tall([b[0] + snow, b[1] + (terrain === 'silo' || terrain === 'siloUsed' ? 0 : a + 1)], look) : null;
    }
    const first = terrain === 'hq' ? (kit.buildings[`hq:${army}`] ?? kit.buildings['hq:orangeStar']) : kit.buildings[terrain];
    if (first === undefined) return null;
    return this.texture(`b:${terrain}:${a}`, () => buildingPixels(kit, first, armyPalette(kit, terrain === 'silo' || terrain === 'siloUsed' ? -1 : a)));
  }

  /** Dual Strike's drawing of a structure, standing on the bottom of its footprint. */
  structure(structures: NonNullable<ArtKit['structures']>, st: StructureState, size: number, look: ThemeLook): Sprite | null {
    const d = st.destroyed ? (st.width > 1 ? structures.destroyed : undefined) : (structures[`${st.type}:${st.facing}`] ?? structures[st.type]);
    if (!d) return null;
    const [first, palette, w, h] = d;
    const sp = new Sprite(this.texture(`s:${first}:${palette}:${look.key}`, () => tallPixels(this.kit, first, palette, w, h, look), w, h));
    const scale = size / 16;
    sp.scale.set(scale);
    sp.position.set(Math.round((st.x + st.width / 2) * size - (w / 2) * scale), (st.y + st.height) * size - h * scale);
    return sp;
  }
}

/** The ground of every tile, its standing drawings row by row (Dual Strike), and the built-in drawing of what the kit lacks. */
function layGround(art: KitArt, layer: Container, fog: TerrainFog, s: GameState, size: number, look: ThemeLook): void {
  const kit = art.kit;
  const scale = size / 16;
  const ids = terrainBlocks(kit, s.width, s.height, (i) => s.tiles[i]!.terrain);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const sp = new Sprite(art.texture(`t:${id}:${look.key}`, () => blockPixels(kit, id, look)));
    sp.scale.set(scale);
    sp.position.set((i % s.width) * size, Math.floor(i / s.width) * size);
    sp.zIndex = -1;
    layer.addChild(sp);
  }
  // Over the plain the kit draws instead, under the board's fog: pictures, which the HD-2D board lays down too.
  for (let i = 0; i < s.tiles.length; i++) {
    const terrain = s.tiles[i]!.terrain;
    if (!art.undrawn.has(terrain)) continue;
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    const near = neighbourOf(s, x, y);
    // The drawing looks at the four sides only (pipes joining).
    const sides = [near(-1, 0), near(1, 0), near(0, -1), near(0, 1)].join();
    const sp = new Sprite(art.texture(`d:${terrain}:${sides}:${look.weather}`, () => builtInTile(terrain, near, look.weather)));
    sp.scale.set(scale);
    sp.position.set(x * size, y * size);
    sp.zIndex = -0.75;
    layer.addChild(sp);
  }
  // Mountains, woods... (Dual Strike), row by row so the lower ones cover the tops above.
  if (!kit.tall) return;
  for (let i = 0; i < ids.length; i++) {
    const t = kit.tall[ids[i]!];
    if (!t) continue;
    const sp = new Sprite(art.tall(t, look));
    sp.scale.set(scale);
    sp.position.set((i % s.width) * size, (Math.floor(i / s.width) - 1) * size);
    sp.zIndex = Math.floor(i / s.width);
    layer.addChild(sp);
    fog.parts.push([sp, i]);
  }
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

/** Properties and com towers: the kit's drawings in their owner's colours, else the built-in badge. */
function layBuildings(art: KitArt, layer: Container, fog: TerrainFog, s: GameState, armies: string[], size: number, look: ThemeLook): void {
  const scale = size / 16;
  const towerArt = !!art.kit.tallBuildings?.comTower;
  for (let i = 0; i < s.tiles.length; i++) {
    const tile = s.tiles[i]!;
    const comTower = tile.terrain === 'comTower';
    if (!PROPERTIES.has(tile.terrain) && !comTower) continue;
    const army = tile.owner !== null ? armies[tile.owner] : undefined;
    const [x, y] = [(i % s.width) * size, Math.floor(i / s.width) * size];
    const t = art.building(comTower && !towerArt ? 'city' : tile.terrain, army, look);
    if (!t) {
      // No drawing in this ROM's kit (AW1 has no labs or silos): the built-in badge, over everything.
      const badge = propertyBadge(tile.terrain, army ? placeholderTheme.armyColor(army) : null, x, y, size);
      if (!badge) continue;
      badge.zIndex = s.height + 1;
      layer.addChild(badge);
      fog.parts.push([badge, i]);
      continue;
    }
    // Standing drawings mix with the mountains row by row; flat ones lie on the ground.
    const standing = t.height > 16;
    const lettered = comTower && !towerArt;
    let sp: Sprite;
    if (lettered && standing) sp = towerLetter(t, x, y, size);
    else {
      sp = new Sprite(t);
      sp.scale.set(scale);
      sp.position.set(x, y - (standing ? size : 0));
    }
    sp.zIndex = standing ? Math.floor(i / s.width) : -1;
    layer.addChild(sp);
    if (standing) fog.parts.push([sp, i]);
    if (lettered && !standing) {
      const letter = layer.addChild(towerLetter(t, x, y, size));
      letter.zIndex = s.height + 1;
      fog.parts.push([letter, i]);
    }
  }
}

/** The whole terrain layer: ground (-1), built-in drawings (-0.75), the board's fog over them (-0.5), standing drawings row by row, then badges and structures. */
function terrainLayer(art: KitArt, s: GameState, armies: string[], size: number, look: ThemeLook): Container {
  const layer = new Container();
  layer.sortableChildren = true;
  const fog: TerrainFog = { ground: new Graphics(), parts: [] };
  fog.ground.zIndex = -0.5;
  layer.addChild(fog.ground);
  terrainFogs.set(layer, fog);
  layGround(art, layer, fog, s, size, look);
  layBuildings(art, layer, fog, s, armies, size, look);
  const structures = art.kit.structures;
  const drawn = layer.addChild(drawStructures(s, armies, size, placeholderTheme.armyColor, structures && ((st) => art.structure(structures, st, size, look))));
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
  const pal = armyPalette(art.kit, a);
  const anim = new AnimatedSprite(
    cycle.map(([f, mirrored, ticks]) => ({
      texture: art.texture(`w:${first + f}:${a}:${mirrored}`, () => walkPixels(walk, first + f, pal, mirrored), walk.size, walk.size),
      time: (ticks * 1000) / 60,
    })),
  );
  const scale = size / art.unitSize;
  anim.scale.set(scale);
  // Centred on the tile and standing on its bottom, as UnitShowTask_PlaceSprite puts it.
  anim.position.set(Math.round((size - walk.size * scale) / 2), Math.round(size - walk.size * scale));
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
 * landscape). The units the kit does not have (Dual Strike's, for a GBA kit) come
 * from `fallback` (the player's other ROMs, then the built-in theme); the terrains
 * it has no drawing of (AW1's pipes and silos), structures and com towers from the
 * built-in drawings.
 */
export function romTheme(kit: ArtKit, fallback: BoardTheme = placeholderTheme): BoardTheme {
  const art = new KitArt(kit);
  return {
    armyColor: placeholderTheme.armyColor,
    // Dual Strike units have twice the tiles' resolution: tiles at a multiple of 32 keep both sharp.
    pixelSize: art.unitSize,
    // Dual Strike's mountains, woods and buildings paint their shadow on the plain in colour 3, the same in all the rows of a look's palette.
    ...(kit.tall ? { drawnShadows: lookShadows(kit) } : {}),
    terrain: (s, armies, size, landscape) => terrainLayer(art, s, armies, size, mapLook(kit, s.weather, landscape)),
    unit(unit, look, size) {
      const row = kit.units[unit.type];
      if (!row) return fallback.unit(unit, look, size);
      const a = armyIndex(look.army);
      if (a < 0) return placeholderTheme.unit(unit, look, size);
      return unitSprite(art, row, a, look, size);
    },
    walker(unit, look, heading, size) {
      if (!kit.units[unit.type]) return fallback.walker?.(unit, look, heading, size) ?? null;
      return walkerSprite(art, unit, look, heading, size);
    },
  };
}
