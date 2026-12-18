import { listMaps } from '../editor/store.js';
import { t } from '../i18n/index.js';
import { DEMO_MAPS } from '../maps/index.js';
import type { BattleMapSources } from '../ui/online/battle-windows.js';

/**
 * The maps a new online battle may be made on (docs/MATCHES.md § 9, decision 2): the player's own,
 * newest first, then the demo maps under their name in the player's language (the name travels with
 * the battle). Community maps are listed by the map chooser, or arrive from their page. The server checks each (`checkMatchMap`).
 */
export async function battleMaps(): Promise<BattleMapSources> {
  const own = (await listMaps()).map((m) => ({ label: m.map.name, map: m.map }));
  const demos = Object.entries(DEMO_MAPS).map(([id, map]) => {
    const name = t(`maps.${id}`);
    return { label: name, map: { ...map, name } };
  });
  return { own, demo: demos };
}
