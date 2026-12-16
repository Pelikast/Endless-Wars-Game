import { AI_PROFILE_SET_COUNT, type MapDef } from '@awm/engine';

/** What a field of the editor's forms does to the map: the text typed is read, bounded, and an empty box removes the setting. */

/** A number field's value: null when empty, NaN when not a number. */
export const intOrNull = (v: string): number | null => (v.trim() === '' ? null : Math.round(Number(v)));

/** Map fields edited by number or text inputs (`data-map`). */
export type MapField = 'name' | 'startingFunds' | 'fundsPerProperty' | 'dayLimit' | 'captureLimit' | 'aiProfileSet';

/** Sets a map field from its input: empty (or no limit, for the victory limits) removes it. */
export function setMapField(m: MapDef, field: MapField, value: string): void {
  if (field === 'name') {
    m.name = value.slice(0, 60);
    return;
  }
  const v = intOrNull(value);
  const max = field === 'aiProfileSet' ? AI_PROFILE_SET_COUNT - 1 : 999990;
  if (v === null || Number.isNaN(v) || (v <= 0 && (field === 'dayLimit' || field === 'captureLimit'))) delete m[field];
  else m[field] = Math.max(0, Math.min(max, v));
}

/** Sets a player field from its input (`data-pf`); false when the player or field is unknown. */
export function setPlayerField(m: MapDef, index: number, field: string, value: string): boolean {
  const p = m.players[index];
  if (!p) return false;
  if (field === 'army') p.army = value;
  else if (field === 'team') p.team = Number(value);
  else if (field === 'co' || field === 'tagCo') {
    if (value) p[field] = value;
    else delete p[field];
  } else if (field === 'funds') {
    const v = intOrNull(value);
    if (v === null || Number.isNaN(v)) delete p.funds;
    else p.funds = Math.max(0, Math.min(999990, v));
  } else return false;
  return true;
}

/** Sets an objective field from its input (`data-of`); false when nothing changed. */
export function setObjectiveField(m: MapDef, index: number, field: string, value: string): boolean {
  const o = m.objectives?.[index] as Record<string, unknown> | undefined;
  if (!o) return false;
  const v = intOrNull(value);
  if (field === 'kind' || field === 'unit') {
    if (value) o[field] = value;
    else delete o[field];
  } else if (field === 'count' && (v === null || v <= 0)) delete o.count;
  // A time limit is typed in minutes and kept in seconds, within the map file's bounds.
  else if (field === 'minutes') o.seconds = Math.max(1, Math.min(999, v === null || Number.isNaN(v) ? 30 : v)) * 60;
  else if (v !== null && !Number.isNaN(v)) o[field] = Math.max(field === 'day' ? 2 : 0, v);
  return true;
}

/** Sets an event field from its input (`data-ef`); false when the event is unknown. */
export function setEventField(m: MapDef, index: number, field: string, value: string): boolean {
  const ev = m.events?.[index];
  if (!ev) return false;
  const v = intOrNull(value);
  // Days as the input allows (a day past 999 would drop the event from the map file).
  if (field === 'day') ev.day = v === null || Number.isNaN(v) ? 1 : Math.max(1, Math.min(99, v));
  else if (field === 'player') {
    ev.player = Number(value);
    for (const f of ev.funds ?? []) f.player = ev.player;
  } else if (field === 'every') {
    if (!v || v <= 0) delete ev.every;
    else ev.every = v;
  } else if (field === 'weather') {
    if (value) ev.weather = value as typeof ev.weather;
    else delete ev.weather;
  } else if (field === 'funds') {
    if (!v || v <= 0) delete ev.funds;
    else ev.funds = [{ player: ev.player ?? 0, amount: Math.min(999990, v) }];
  }
  return true;
}
