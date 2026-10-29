import type { GameId, MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';

/** What the title scene draws of a map. */
export type FieldMap = Pick<MapDef, 'width' | 'height' | 'tiles' | 'units' | 'players'>;

/**
 * A map behind the title and the menus: one of the main ROM's own campaign
 * missions (the normal campaign's when it has one, else any of the game's
 * missions), picked with `rand` so another one shows at each start. Null
 * when the game has no mission on this device.
 */
export function pickTitleMap(missions: readonly RomMission[], game: GameId, rand: () => number): FieldMap | null {
  const own = missions.filter((m) => m.game === game);
  const campaign = own.filter((m) => m.group === 'campaign' && !m.hard);
  const pool = campaign.length ? campaign : own;
  return pool[Math.floor(rand() * pool.length)]?.map ?? null;
}
