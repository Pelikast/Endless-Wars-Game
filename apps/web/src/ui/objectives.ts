import type { MapDef, MapUnitPlacement, Objective } from '@awm/engine';
import { t } from '../i18n/index.js';
import { armyName, terrainName, unitName } from '../names.js';

/**
 * The mission's goals in plain words, as the side `team` sees them: its own
 * objectives ("capture the lab"), then what it must prevent ("win before day
 * 7", "keep them off this tile"), the battle satellite, then the scripted arrivals. Rout and HQ
 * capture always count and come first.
 */
export function objectiveLines(
  map: Pick<MapDef, 'objectives' | 'events' | 'players' | 'tiles' | 'width' | 'captureLimit' | 'satellite' | 'randomWeather'> & { units: MapUnitPlacement[] },
  team: number,
): string[] {
  const teamOf = (p: number) => map.players[p]?.team ?? p + 1;
  const army = (p: number) => armyName(map.players[p]?.army ?? '');
  const tileName = (x: number, y: number) => {
    const terrain = map.tiles[y * map.width + x]?.terrain;
    return t('objectives.at', { what: terrain ? terrainName(terrain) : '', x: x + 1, y: y + 1 });
  };
  const lines = [t('objectives.default')];
  if (map.captureLimit) lines.push(t('objectives.properties', { n: map.captureLimit }));
  for (const o of map.objectives ?? []) lines.push(line(o, teamOf(o.player) === team));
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
