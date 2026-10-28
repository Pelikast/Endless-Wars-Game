import { PROPERTY_TERRAINS, type MapDef } from '@awm/engine';
import { ARMY_COLORS, TERRAIN_COLORS } from './theme.js';

/**
 * Small picture of a map for lists (my maps, demo maps, online map page):
 * one block of pixels per tile in the built-in theme's colours, owned
 * properties in their army's colour, units as a dot. Plain 2D canvas, cached
 * per map object.
 */
const cache = new WeakMap<MapDef, Map<number, string>>();

const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** About 120 pixels on the long side, at least 2 per tile; `tile` asks for that many pixels per tile. */
function mapThumbnail(map: MapDef, tile?: number): string {
  const px = tile ?? Math.max(2, Math.floor(120 / Math.max(map.width, map.height, 1)));
  const sizes = cache.get(map) ?? new Map<number, string>();
  cache.set(map, sizes);
  const hit = sizes.get(px);
  if (hit !== undefined) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = map.width * px;
  canvas.height = map.height * px;
  const g = canvas.getContext('2d');
  if (!g) return '';
  const armyColor = (owner: number | null | undefined) => ARMY_COLORS[map.players[owner ?? -1]?.army ?? ''] ?? 0x999999;
  map.tiles.forEach((tile, i) => {
    const x = (i % map.width) * px;
    const y = Math.floor(i / map.width) * px;
    const owned = tile.owner !== undefined && tile.owner !== null && PROPERTY_TERRAINS.has(tile.terrain);
    g.fillStyle = css(owned ? armyColor(tile.owner) : TERRAIN_COLORS[tile.terrain] ?? 0xff00ff);
    g.fillRect(x, y, px, px);
  });
  const dot = Math.max(1, Math.round(px * 0.6));
  const off = Math.floor((px - dot) / 2);
  for (const u of map.units) {
    g.fillStyle = '#111';
    g.fillRect(u.x * px + off - 1, u.y * px + off - 1, dot + 2, dot + 2);
    g.fillStyle = css(armyColor(u.owner));
    g.fillRect(u.x * px + off, u.y * px + off, dot, dot);
  }
  const url = canvas.toDataURL('image/png');
  sizes.set(px, url);
  return url;
}

/** `<img>` markup for a card. */
export function thumbnailHtml(map: MapDef): string {
  const url = mapThumbnail(map);
  return url ? `<img class="thumb" src="${url}" alt="" width="${map.width}" height="${map.height}">` : '';
}

/** The map at `tile` logical pixels per tile, one image pixel per logical pixel (console screens). */
export function minimapHtml(map: MapDef, tile: number): string {
  const url = mapThumbnail(map, tile);
  const size = (n: number) => `calc(var(--k) * ${n * tile})`;
  return url ? `<img class="ew-minimap" src="${url}" alt="" style="width:${size(map.width)};height:${size(map.height)}">` : '';
}
