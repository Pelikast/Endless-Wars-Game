import type { MapDef, MapUnitPlacement, Objective, UnitTypeId } from '@awm/engine';
import { t } from '../i18n/index.js';
import { armyName, terrainName, unitName } from '../names.js';

/** What counts on every map: routing the enemy or taking their HQ, the HQ alone where the rout is off. */
export const baseGoal = (map: Pick<MapDef, 'noRout'>): string => t(map.noRout ? 'objectives.hqOnly' : 'objectives.default');

/** True when the map says more than the usual goals: its objectives, arrivals and rules are then worth listing unasked. */
export const hasOwnGoals = (map: Pick<MapDef, 'objectives' | 'events' | 'captureLimit' | 'dayLimit' | 'randomWeather' | 'noRout'>): boolean =>
  !!(map.objectives?.length || map.events?.length || map.captureLimit || map.dayLimit || map.randomWeather || map.noRout);

/** "Mech ×2, Infantry ×1": the types in the order they first appear. */
function countedUnits(types: UnitTypeId[]): string {
  const counts = new Map<UnitTypeId, number>();
  for (const type of types) counts.set(type, (counts.get(type) ?? 0) + 1);
  return [...counts].map(([type, n]) => `${unitName(type)} ×${n}`).join(', ');
}

/**
 * The mission's goals in plain words, as the side `team` sees them: its own
 * objectives ("capture the lab"), then what it must prevent ("win before day
 * 7", "keep them off this tile"), the battle satellite, then the scripted arrivals. HQ capture and,
 * unless the map switches it off, rout always count and come first.
 */
export function objectiveLines(
  map: Pick<MapDef, 'objectives' | 'events' | 'players' | 'tiles' | 'width' | 'captureLimit' | 'dayLimit' | 'satellite' | 'randomWeather' | 'noRout'> & { units: MapUnitPlacement[] },
  team: number,
): string[] {
  const teamOf = (p: number) => map.players[p]?.team ?? p + 1;
  const army = (p: number) => armyName(map.players[p]?.army ?? '');
  const tileName = (x: number, y: number) => {
    const terrain = map.tiles[y * map.width + x]?.terrain;
    return t('objectives.at', { what: terrain ? terrainName(terrain) : '', x: x + 1, y: y + 1 });
  };
  const lines = [baseGoal(map)];
  if (map.captureLimit) lines.push(t('objectives.properties', { n: map.captureLimit }));
  for (const o of map.objectives ?? []) lines.push(line(o, teamOf(o.player) === team));
  if (map.dayLimit) lines.push(t('objectives.dayLimit', { n: map.dayLimit }));
  const sat = map.satellite;
  if (sat) lines.push(t(teamOf(sat.owner) === team ? 'objectives.ownSatellite' : 'objectives.satellite', { army: army(sat.owner), hp: sat.hp, n: Math.round(sat.charge / 60) }));
  const factory = new Set((map.events ?? []).filter((e) => e.kind === 'factory').map((e) => e.player ?? 0));
  for (const p of factory) lines.push(t('objectives.factory', { army: army(p) }));
  if ((map.events ?? []).some((e) => e.kind !== 'factory' && e.units?.length)) lines.push(t('objectives.reinforcements'));
  if ((map.events ?? []).some((e) => e.weather)) lines.push(t('objectives.weather'));
  if (map.randomWeather) lines.push(t('objectives.randomWeather'));
  return lines;

  function line(o: Objective, mine: boolean): string {
    const who = army(o.player);
    switch (o.type) {
      case 'destroyStructures': {
        const what = o.kind ? t(`structures.${o.kind}`) : t('objectives.structures');
        if (!mine) return t('objectives.protectStructures', { what, army: who });
        return o.count ? t('objectives.destroyCount', { n: o.count, what }) : t('objectives.destroyAll', { what });
      }
      case 'destroySeams':
        return t(mine ? 'objectives.seams' : 'objectives.protectSeams', { army: who });
      case 'capture': {
        const where = o.tiles.map(({ x, y }) => tileName(x, y)).join(', ');
        return t(mine ? 'objectives.capture' : 'objectives.protectTiles', { where, army: who });
      }
      case 'reach':
        return t(mine ? 'objectives.reach' : 'objectives.block', { where: tileName(o.x, o.y), army: who });
      case 'day': {
        const turn = army(o.turn ?? o.player);
        return t(mine ? 'objectives.holdOut' : 'objectives.winBefore', { day: o.day, army: turn });
      }
      case 'protectUnit': {
        const u = map.units[o.unit];
        const what = u ? `${unitName(u.type)} (${u.x + 1}, ${u.y + 1})` : '';
        return t(mine ? 'objectives.protectUnit' : 'objectives.killUnit', { what, army: who });
      }
      case 'protectGroup':
        return t(mine ? 'objectives.protectGroup' : 'objectives.killGroup', { what: countedUnits(o.units.flatMap((i) => map.units[i]?.type ?? [])), army: who });
      case 'eliminateType': {
        const what = unitName(o.unit);
        if (mine) return t('objectives.eliminateType', { what, army: army(o.target) });
        return teamOf(o.target) === team ? t('objectives.keepType', { what }) : t('objectives.eliminateType', { what, army: army(o.target) });
      }
      case 'timeLimit': {
        const n = Math.round(o.seconds / 60);
        return teamOf(o.timed) === team ? t('objectives.beatClock', { n, army: who }) : t('objectives.holdClock', { n, army: army(o.timed) });
      }
    }
  }
}
