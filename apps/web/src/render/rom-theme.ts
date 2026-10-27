import { AnimatedSprite, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { ARMY_ORDER, armyPalette, blockPixels, buildingPixels, spritePixels, terrainBlocks, type ArtKit } from '@awm/rom';
import type { TerrainId, Weather } from '@awm/engine';
import { drawBadges, drawPropertyBadge, drawStructures, placeholderTheme, type BoardTheme } from './theme.js';

/** Weather palette of the kit: clear, snow, rain (sandstorms keep the clear one). */
const WEATHER: Partial<Record<Weather, number>> = { snow: 1, rain: 2 };
/** Idle animation of the units: frames 0, 1, 2, 1, each shown this long. */
const FRAME_MS = 220;
const FRAME_ORDER = [0, 1, 2, 1];

const PROPERTIES = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'silo', 'siloUsed']);

function texture(pixels: Uint8ClampedArray): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), 16, 16), 0, 0);
  const t = Texture.from(canvas);
  t.source.scaleMode = 'nearest';
  return t;
}

/**
 * Theme drawn with the graphics of the player's own ROM (`ArtKit`, kept on the
 * device): terrain blocks picked like the game's maps do, buildings and unit
 * sprites in each army's colours. Anything the kit does not have (Dual Strike
 * units, structures, com towers) is drawn by the built-in theme.
 */
export function romTheme(kit: ArtKit): BoardTheme {
  const cache = new Map<string, Texture>();
  const tex = (key: string, make: () => Uint8ClampedArray) => {
    let t = cache.get(key);
    if (!t) cache.set(key, (t = texture(make())));
    return t;
  };
  const armyIndex = (army: string | undefined) => (army ? ARMY_ORDER.indexOf(army) : -1);

  const building = (terrain: TerrainId, army: string | undefined): Texture | null => {
    const a = armyIndex(army);
    const first = terrain === 'hq' ? (kit.buildings[`hq:${army}`] ?? kit.buildings['hq:orangeStar']) : kit.buildings[terrain];
    if (first === undefined) return null;
    return tex(`b:${terrain}:${a}`, () => buildingPixels(kit, first, armyPalette(kit, terrain === 'silo' || terrain === 'siloUsed' ? -1 : a)));
  };

  const theme: BoardTheme = {
    armyColor: placeholderTheme.armyColor,
    pixelSize: 16,

    terrain(s, armies, size) {
      const layer = new Container();
      const scale = size / 16;
      const weather = WEATHER[s.weather] ?? 0;
      const ids = terrainBlocks(kit, s.width, s.height, (i) => s.tiles[i]!.terrain);
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]!;
        const sp = new Sprite(tex(`t:${id}:${weather}`, () => blockPixels(kit, id, weather)));
        sp.scale.set(scale);
        sp.position.set((i % s.width) * size, Math.floor(i / s.width) * size);
        layer.addChild(sp);
      }
      let badges: Graphics | null = null;
      for (let i = 0; i < s.tiles.length; i++) {
        const tile = s.tiles[i]!;
        const comTower = tile.terrain === 'comTower';
        if (!PROPERTIES.has(tile.terrain) && !comTower) continue;
        const army = tile.owner !== null ? armies[tile.owner] : undefined;
        const t = building(comTower ? 'city' : tile.terrain, army);
        if (!t) {
          // No drawing in this ROM's kit (AW1 buildings): the built-in badge.
          if (!badges) layer.addChild((badges = new Graphics()));
          drawPropertyBadge(layer, badges, tile.terrain, army ? theme.armyColor(army) : null, (i % s.width) * size, Math.floor(i / s.width) * size, size);
          continue;
        }
        const sp = new Sprite(t);
        sp.scale.set(scale);
        sp.position.set((i % s.width) * size, Math.floor(i / s.width) * size);
        layer.addChild(sp);
        // Dual Strike's com tower has no GBA drawing: a city with a mark.
        if (comTower) {
          const mark = new Text({ text: 'T', style: { fontFamily: 'system-ui, sans-serif', fontWeight: '700', fontSize: Math.max(7, Math.round(7 * scale)), fill: 0xffffff, stroke: { color: 0x000000, width: Math.max(2, Math.round(scale * 1.5)) } } });
          mark.anchor.set(0.5);
          mark.position.set(Math.round(sp.x + 8 * scale), Math.round(sp.y + 9 * scale));
          layer.addChild(mark);
        }
      }
      layer.addChild(drawStructures(s, armies, size, theme.armyColor));
      return layer;
    },

    unit(unit, look, size) {
      const row = kit.units[unit.type];
      const a = armyIndex(look.army);
      if (!row || a < 0) return placeholderTheme.unit(unit, look, size);
      const c = new Container();
      const n = row[a]!;
      const frame = (f: number, dim: boolean) =>
        tex(`u:${n}:${a}:${f}:${dim}`, () => spritePixels(kit, n + kit.frames[f]!, armyPalette(kit, a, dim)));
      let sp: Sprite;
      if (look.done) sp = new Sprite(frame(0, true));
      else {
        const anim = new AnimatedSprite(FRAME_ORDER.map((f) => frame(f, false)));
        anim.animationSpeed = 1000 / 60 / FRAME_MS;
        // Every unit moves in step, whenever it was drawn.
        anim.gotoAndPlay(Math.floor(performance.now() / FRAME_MS) % FRAME_ORDER.length);
        sp = anim;
      }
      sp.scale.set(size / 16);
      c.addChild(sp);
      if (look.dived) c.alpha = 0.55;
      drawBadges(c, look, size);
      return c;
    },
  };
  return theme;
}
