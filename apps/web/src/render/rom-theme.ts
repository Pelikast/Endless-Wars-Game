import { AnimatedSprite, Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import { ARMY_ORDER, armyPalette, battleAir, blockPixels, buildingPixels, spritePixels, tallPixels, terrainBlocks, walkPixels, WALK_HEADINGS, type ArtKit } from '@awm/rom';
import type { StructureState, TerrainId, Weather } from '@awm/engine';
import { HD_EFFECTS } from './hd/effects.js';
import { softShadow } from './hd/shadows.js';
import { hdFactor, pixelTexture, type Pixels } from './hd/textures.js';
import { UPSCALE_REACH } from '../rom/upscale.js';
import { drawBadges, drawPropertyBadge, drawStructures, placeholderTheme, terrainFogs, type BoardTheme, type TerrainFog } from './theme.js';

/** Weather palette of the kit: clear, snow, rain (sandstorms keep the clear one). */
const WEATHER: Partial<Record<Weather, number>> = { snow: 1, rain: 2 };
/** Idle animation of the units: frames 0, 1, 2, 1, each shown this long. */
const FRAME_MS = 220;
const FRAME_ORDER = [0, 1, 2, 1];

const PROPERTIES = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'silo', 'siloUsed']);

const texture = (pixels: Uint8ClampedArray | Pixels, width = 16, height = 16): Texture =>
  pixelTexture(pixels instanceof Uint8ClampedArray ? { pixels, width, height } : pixels);

/**
 * HD: the 16x16 block of map tile `i` with the edges of its neighbours' blocks around it
 * (`UPSCALE_REACH` pixels; off the map, its own edge repeated), so blocks enlarged one by one
 * still join seamlessly (a coast, a road, a mountain drawn over two tiles).
 */
function blockInContext(block: (id: number) => Uint8ClampedArray, ids: ArrayLike<number>, i: number, mapW: number, mapH: number): Pixels {
  const r = UPSCALE_REACH;
  const size = 16 + 2 * r;
  const out = new Uint8ClampedArray(size * size * 4);
  const tx = i % mapW;
  const ty = Math.floor(i / mapW);
  for (let y = -r; y < 16 + r; y++) {
    for (let x = -r; x < 16 + r; x++) {
      const dx = x < 0 ? -1 : x > 15 ? 1 : 0;
      const dy = y < 0 ? -1 : y > 15 ? 1 : 0;
      // A neighbour off the map: the pixel at the edge of the tile itself (or of the neighbour along the other axis).
      const nx = tx + dx >= 0 && tx + dx < mapW ? dx : 0;
      const ny = ty + dy >= 0 && ty + dy < mapH ? dy : 0;
      const sx = nx ? (x + 16) % 16 : Math.min(15, Math.max(0, x));
      const sy = ny ? (y + 16) % 16 : Math.min(15, Math.max(0, y));
      const src = block(ids[(ty + ny) * mapW + tx + nx]!);
      out.set(src.subarray((sy * 16 + sx) * 4, (sy * 16 + sx) * 4 + 4), ((y + r) * size + x + r) * 4);
    }
  }
  return { pixels: out, width: size, height: size, inset: r };
}

/**
 * Theme drawn with the graphics of the player's own ROM (`ArtKit`, kept on the
 * device): terrain blocks picked like the game's maps do, buildings and unit
 * sprites in each army's colours. Anything the kit does not have (Dual Strike
 * units, structures, com towers) is drawn by the built-in theme.
 */
export function romTheme(kit: ArtKit): BoardTheme {
  const cache = new Map<string, Texture>();
  const tex = (key: string, make: () => Uint8ClampedArray | Pixels, w = 16, h = 16) => {
    let t = cache.get(key);
    if (!t) cache.set(key, (t = texture(make(), w, h)));
    return t;
  };
  const unitSize = kit.unitSize ?? 16;
  /** Dual Strike drawings standing on a tile and reaching into the one above. */
  const tall = ([first, palette]: [number, number]) => tex(`h:${first}:${palette}`, () => tallPixels(kit, first, palette), 16, 32);
  const armyIndex = (army: string | undefined) => (army ? ARMY_ORDER.indexOf(army) : -1);
  /** HD: soft shadows under units and buildings. */
  const shadows = hdFactor() > 0 && HD_EFFECTS.shadows;

  const building = (terrain: TerrainId, army: string | undefined, weather: number): Texture | null => {
    const a = armyIndex(army);
    if (kit.tallBuildings) {
      const all = kit.tallBuildings;
      const b = terrain === 'hq' ? all[`hq:${army ?? 'orangeStar'}`] : ((a < 0 ? all[`${terrain}:neutral`] : undefined) ?? all[terrain]);
      // AW1 has snowy drawings.
      const snow = weather === 1 && kit.tallSnow ? kit.tallSnow : 0;
      return b ? tall([b[0] + snow, b[1] + (terrain === 'silo' || terrain === 'siloUsed' ? 0 : a + 1)]) : null;
    }
    const first = terrain === 'hq' ? (kit.buildings[`hq:${army}`] ?? kit.buildings['hq:orangeStar']) : kit.buildings[terrain];
    if (first === undefined) return null;
    return tex(`b:${terrain}:${a}`, () => buildingPixels(kit, first, armyPalette(kit, terrain === 'silo' || terrain === 'siloUsed' ? -1 : a)));
  };

  /** Dual Strike's drawing of a structure, standing on the bottom of its footprint. */
  const structures = kit.structures;
  const structureArt =
    structures &&
    ((st: StructureState, size: number): Sprite | null => {
      const all = structures;
      const d = st.destroyed ? (st.width > 1 ? all.destroyed : undefined) : (all[`${st.type}:${st.facing}`] ?? all[st.type]);
      if (!d) return null;
      const [first, palette, w, h] = d;
      const sp = new Sprite(tex(`s:${first}:${palette}`, () => tallPixels(kit, first, palette, w, h), w, h));
      const scale = size / 16;
      sp.scale.set(scale);
      sp.position.set(Math.round((st.x + st.width / 2) * size - (w / 2) * scale), (st.y + st.height) * size - h * scale);
      return sp;
    });

  const theme: BoardTheme = {
    armyColor: placeholderTheme.armyColor,
    // Dual Strike units have twice the tiles' resolution: tiles at a multiple of 32 keep both sharp.
    // HD pictures are filtered: any tile size.
    ...(hdFactor() ? {} : { pixelSize: unitSize }),

    terrain(s, armies, size) {
      const layer = new Container();
      // Ground (-1), the board's fog over it (-0.5), standing drawings row by row, then badges and structures.
      layer.sortableChildren = true;
      const fog: TerrainFog = { ground: new Graphics(), parts: [] };
      fog.ground.zIndex = -0.5;
      layer.addChild(fog.ground);
      terrainFogs.set(layer, fog);
      const scale = size / 16;
      const weather = WEATHER[s.weather] ?? 0;
      const ids = terrainBlocks(kit, s.width, s.height, (i) => s.tiles[i]!.terrain);
      // HD: each block is enlarged with its neighbours' edges (one texture per neighbourhood met).
      const pixels = new Map<number, Uint8ClampedArray>();
      const block = (id: number) => pixels.get(id) ?? pixels.set(id, blockPixels(kit, id, weather)).get(id)!;
      const near = (i: number) => {
        const [x, y] = [i % s.width, Math.floor(i / s.width)];
        return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => (x + dx >= 0 && x + dx < s.width && y + dy >= 0 && y + dy < s.height ? ids[i + dy * s.width + dx] : -1))).join(',');
      };
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]!;
        const sp = new Sprite(
          hdFactor()
            ? tex(`t:${weather}:${near(i)}`, () => blockInContext(block, ids, i, s.width, s.height))
            : tex(`t:${id}:${weather}`, () => blockPixels(kit, id, weather)),
        );
        sp.scale.set(scale);
        sp.position.set((i % s.width) * size, Math.floor(i / s.width) * size);
        sp.zIndex = -1;
        layer.addChild(sp);
      }
      // Mountains, woods... (Dual Strike), row by row so the lower ones cover the tops above.
      if (kit.tall) {
        for (let i = 0; i < ids.length; i++) {
          const t = kit.tall[ids[i]!];
          if (!t) continue;
          const sp = new Sprite(tall(t));
          sp.scale.set(scale);
          sp.position.set((i % s.width) * size, (Math.floor(i / s.width) - 1) * size);
          sp.zIndex = Math.floor(i / s.width);
          layer.addChild(sp);
          fog.parts.push([sp, i]);
        }
      }
      for (let i = 0; i < s.tiles.length; i++) {
        const tile = s.tiles[i]!;
        const comTower = tile.terrain === 'comTower';
        if (!PROPERTIES.has(tile.terrain) && !comTower) continue;
        const army = tile.owner !== null ? armies[tile.owner] : undefined;
        // A com tower without its own drawing (GBA kits) is a city with a mark.
        const towerArt = !!kit.tallBuildings?.comTower;
        const t = building(comTower && !towerArt ? 'city' : tile.terrain, army, weather);
        if (!t) {
          // No drawing in this ROM's kit (AW1 has no labs or silos): the built-in badge.
          const badge = layer.addChild(new Container());
          badge.zIndex = s.height + 1;
          fog.parts.push([badge, i]);
          drawPropertyBadge(badge, badge.addChild(new Graphics()), tile.terrain, army ? theme.armyColor(army) : null, (i % s.width) * size, Math.floor(i / s.width) * size, size);
          continue;
        }
        const sp = new Sprite(t);
        sp.scale.set(scale);
        sp.position.set((i % s.width) * size, (Math.floor(i / s.width) - (t.height > 16 ? 1 : 0)) * size);
        // Standing drawings mix with the mountains row by row; flat ones lie on the ground.
        const standing = t.height > 16;
        sp.zIndex = standing ? Math.floor(i / s.width) : -1;
        // Added just before its building at the same depth: under it, over the ground and what stands behind.
        if (shadows) {
          const shadow = layer.addChild(softShadow(size, 0.95));
          shadow.position.x += (i % s.width) * size;
          shadow.position.y += Math.floor(i / s.width) * size;
          shadow.zIndex = sp.zIndex;
        }
        layer.addChild(sp);
        if (standing) fog.parts.push([sp, i]);
        if (comTower && towerArt) continue;
        // Dual Strike's com tower has no GBA drawing: a city with a mark.
        if (comTower) {
          const mark = new Text({ text: 'T', style: { fontFamily: 'system-ui, sans-serif', fontWeight: '700', fontSize: Math.max(7, Math.round(7 * scale)), fill: 0xffffff, stroke: { color: 0x000000, width: Math.max(2, Math.round(scale * 1.5)) } } });
          mark.anchor.set(0.5);
          mark.position.set(Math.round(sp.x + 8 * scale), Math.round(sp.y + 9 * scale));
          mark.zIndex = sp.zIndex;
          layer.addChild(mark);
          if (standing) fog.parts.push([mark, i]);
        }
      }
      const structures = layer.addChild(drawStructures(s, armies, size, theme.armyColor, structureArt && ((st) => structureArt(st, size))));
      structures.zIndex = s.height + 1;
      return layer;
    },

    unit(unit, look, size) {
      const row = kit.units[unit.type];
      const a = armyIndex(look.army);
      if (!row || a < 0) return placeholderTheme.unit(unit, look, size);
      const c = new Container();
      const n = row[a]!;
      const frame = (f: number, dim: boolean) =>
        tex(`u:${n}:${a}:${f}:${dim}`, () => spritePixels(kit, n + kit.frames[f]!, armyPalette(kit, a, dim)), unitSize, unitSize);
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
      if (shadows) c.addChild(softShadow(size, undefined, battleAir(unit.type) ? 1 : 0));
      c.addChild(sp);
      if (look.dived) c.alpha = 0.55;
      drawBadges(c, look, size);
      return c;
    },

    walker(unit, look, heading, size) {
      const walk = kit.walk;
      const a = armyIndex(look.army);
      const first = walk?.units[unit.type]?.[a];
      const cycle = walk?.cycles[unit.type]?.[WALK_HEADINGS.indexOf(heading)];
      if (!walk || first === undefined || !cycle) return null;
      const pal = armyPalette(kit, a);
      const anim = new AnimatedSprite(
        cycle.map(([f, mirrored, ticks]) => ({
          texture: tex(`w:${first + f}:${a}:${mirrored}`, () => walkPixels(walk, first + f, pal, mirrored), walk.size, walk.size),
          time: (ticks * 1000) / 60,
        })),
      );
      const scale = size / unitSize;
      anim.scale.set(scale);
      // Centred on the tile and standing on its bottom, as UnitShowTask_PlaceSprite puts it.
      anim.position.set(Math.round((size - walk.size * scale) / 2), Math.round(size - walk.size * scale));
      anim.play();
      const c = new Container();
      if (shadows) c.addChild(softShadow(size, undefined, battleAir(unit.type) ? 1 : 0));
      c.addChild(anim);
      if (look.dived) c.alpha = 0.55;
      return c;
    },
  };
  return theme;
}
