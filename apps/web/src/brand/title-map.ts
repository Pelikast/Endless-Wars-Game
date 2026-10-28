import type { MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';

/**
 * The map shown behind the title when the main ROM has no menu wallpaper we
 * read: among the game's first campaign missions, the one with the most units
 * on it (a busy front looks alive), big enough to fill the screen.
 */
export function titleMap(missions: RomMission[], game: string): MapDef | null {
  const fit = missions.filter((m) => m.game === game && !m.hard && m.map.width >= 15 && m.map.height >= 10);
  const campaign = fit.filter((m) => m.group === 'campaign');
  const pool = (campaign.length ? campaign : fit).sort((a, b) => a.index - b.index).slice(0, 8);
  let best: MapDef | null = null;
  for (const m of pool) if (!best || m.map.units.length > best.units.length) best = m.map;
  return best;
}
