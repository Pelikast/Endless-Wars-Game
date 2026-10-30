// Ranks Dual Strike's missions as candidates for the HD-2D prototype map (session 44): a mid-sized
// map (about 15x10 to 25x20) with sea and coasts (beaches, reefs), mountains, woods, a river or a
// bridge, roads, cities, HQ, base and port, and units of both sides, ships among them.
// Prints names, sizes and counts only (no ROM data). Usage: npx vite-node scripts/diorama/pick-map.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readRom } from '@awm/rom';
import type { TerrainId } from '@awm/engine';

const root = fileURLToPath(new URL('../../', import.meta.url));
const info = readRom(new Uint8Array(readFileSync(`${root}roms/AdvanceWars3.nds`)));
const WANTED: TerrainId[] = ['sea', 'shoal', 'reef', 'mountain', 'wood', 'river', 'bridge', 'road', 'city', 'hq', 'base', 'port'];
const SHIPS = new Set(['lander', 'cruiser', 'sub', 'battleship', 'carrier', 'blackBoat']);

const rows = info.missions.map((m) => {
  const { width: w, height: h } = m.map;
  const count = new Map<string, number>();
  for (const t of m.map.tiles) count.set(t.terrain, (count.get(t.terrain) ?? 0) + 1);
  const present = WANTED.filter((t) => (count.get(t) ?? 0) > 0);
  const owners = new Set(m.map.units.map((u) => u.owner));
  const ships = m.map.units.filter((u) => SHIPS.has(u.type)).length;
  const types = new Set(m.map.units.map((u) => u.type)).size;
  const sized = w >= 15 && w <= 25 && h >= 10 && h <= 20;
  // Each wanted terrain counts most; then both sides on the board, ships, unit variety, a size in range.
  const score = present.length * 10 + (owners.size >= 2 ? 15 : 0) + Math.min(ships, 4) * 3 + Math.min(types, 10) + (sized ? 20 : 0);
  return { id: m.id, name: m.name, size: `${w}x${h}`, score, present, missing: WANTED.filter((t) => !present.includes(t)), units: m.map.units.length, owners: owners.size, ships, types, weather: m.map.weather ?? 'clear' };
});
rows.sort((a, b) => b.score - a.score);
for (const r of rows.slice(0, Number(process.env.TOP ?? 15))) {
  console.log(`${r.score.toString().padStart(3)} ${r.id.padEnd(14)} ${r.name.padEnd(24)} ${r.size.padEnd(6)} units ${r.units} (sides ${r.owners}, ships ${r.ships}, types ${r.types}) ${r.weather} missing: ${r.missing.join(', ') || '-'}`);
}
