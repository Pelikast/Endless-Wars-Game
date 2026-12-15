/**
 * Turns a mission's script plays for an army. AW1's first Field Training maps hand Blue Moon to the
 * player's controller (op 0x1F) and press its buttons from the script (op 0x11): Olaf's moves there are
 * recordings, not the computer's choices. The reader turns each recording into orders; the computer
 * plays them as written (packages/ai, `scriptedAction`), so the server's replay of a ranked game asks
 * for the same moves.
 */
export interface ScriptedTurn {
  /** The army whose turn it is (0-based). */
  player: number;
  day: number;
  orders: ScriptedOrder[];
}

/**
 * One unit's order: the unit standing on (x, y) walks `path` (tiles after its own, the cursor's steps)
 * and waits there, or with `fire` takes the first entry of its menu twice over: Fire, then the target
 * the cursor starts on.
 */
export interface ScriptedOrder {
  x: number;
  y: number;
  path: [number, number][];
  fire?: boolean;
}

const SCRIPTED_LIMITS = { turns: 32, orders: 16, path: 32 } as const;

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function readOrder(v: unknown, w: number, h: number): ScriptedOrder | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<ScriptedOrder>;
  if (!isInt(o.x, 0, w - 1) || !isInt(o.y, 0, h - 1) || !Array.isArray(o.path) || o.path.length > SCRIPTED_LIMITS.path) return null;
  const path: [number, number][] = [];
  for (const step of o.path) {
    if (!Array.isArray(step) || !isInt(step[0], 0, w - 1) || !isInt(step[1], 0, h - 1)) return null;
    path.push([step[0], step[1]]);
  }
  return { x: o.x, y: o.y, path, ...(o.fire === true ? { fire: true } : {}) };
}

/** A map file's scripted turns, every field checked (a turn with a bad order is left out); undefined when none. */
export function readScriptedTurns(v: unknown, nPlayers: number, w: number, h: number): ScriptedTurn[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const turns: ScriptedTurn[] = [];
  for (const t of v.slice(0, SCRIPTED_LIMITS.turns)) {
    if (!t || typeof t !== 'object') continue;
    const { player, day, orders } = t as Partial<ScriptedTurn>;
    if (!isInt(player, 0, nPlayers - 1) || !isInt(day, 1, 999) || !Array.isArray(orders) || orders.length > SCRIPTED_LIMITS.orders) continue;
    const read = orders.map((o) => readOrder(o, w, h));
    if (read.every((o): o is ScriptedOrder => o !== null)) turns.push({ player, day, orders: read });
  }
  return turns.length ? turns : undefined;
}
