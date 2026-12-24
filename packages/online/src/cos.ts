/**
 * The commanding officers a game can be given, and those it starts with when its map names none: one
 * definition for the setup window of the device and for the versus maps' leaderboards.
 */
import { GAME_RULES, resolveRuleset, type GameId, type MapDef } from '@awm/engine';

/** CO keys a player can pick: every CO of every game ("aw2:andy", "awds:andy"...), base game first. */
export function coChoices(base: GameId): string[] {
  const { cos } = resolveRuleset({ base }, GAME_RULES);
  const order = (k: string) => (k.startsWith(`${base}:`) ? 0 : 1);
  return Object.keys(cos).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

/** One per army of `ARMIES`: each army's own commanding officer. */
const DEFAULT_COS = ['andy', 'olaf', 'eagle', 'kanbei', 'sturm'];

/** The COs the map gives, else the same CO in the base game, else a default per army. */
export function defaultCos(map: Pick<MapDef, 'players'>, base: GameId): (string | null)[] {
  const choices = coChoices(base);
  return map.players.map((p, i) => {
    const co = p.co;
    const own = co && (choices.includes(co) ? co : choices.find((k) => k.endsWith(`:${co.split(':')[1]}`)));
    return own ?? choices.find((k) => k.endsWith(`:${DEFAULT_COS[i % DEFAULT_COS.length]}`)) ?? null;
  });
}
