import type { GameId } from '@awm/engine';
import { t, tOr } from './i18n/index.js';

/** Display name of a CO id ("vonBolt" -> "Von Bolt"); proper nouns, the same in every language. */
export function coName(id: string): string {
  const name = id.includes(':') ? (id.split(':')[1] ?? id) : id;
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

/** "Sami (DS)" for a "awds:sami" key. */
export function coLabel(key: string): string {
  const game = key.split(':')[0] as GameId;
  return `${coName(key)} (${t(`gamesShort.${game}`)})`;
}

export function armyName(army: string): string {
  return tOr(`armies.${army}`, army);
}

export const unitName = (type: string) => t(`units.${type}`);
export const terrainName = (terrain: string) => t(`terrains.${terrain}`);
