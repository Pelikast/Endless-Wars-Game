import type { GameState, TileState, Unit } from '@awm/engine';
import { sortedKeys } from './view.js';
import type { MatchView, StateFields, ViewDiff } from './types.js';

/**
 * View diffs (docs/MATCHES.md § 8b, lot 0's decision): a step carries the change of the seat's
 * view rather than the whole view (≈ 0.4 KB instead of ≈ 95 KB on the largest maps), and
 * `match_views` keeps one head view per seat. Applying a battle's diffs in order gives the same
 * bytes as the head view (property test in test/match-diff.test.ts).
 */

const json = (v: unknown) => JSON.stringify(v);
const BULK_KEYS: ReadonlySet<string> = new Set(['units', 'tiles', 'players']);

/** The top-level fields of a state other than its units, tiles and players. */
function fieldsOf(s: GameState): Partial<StateFields> {
  return Object.fromEntries(Object.entries(s).filter(([k]) => !BULK_KEYS.has(k)));
}

function diffUnits(a: Unit[], b: Unit[], out: ViewDiff): void {
  const was = new Map(a.map((u) => [u.id, json(u)]));
  const ids = new Set(b.map((u) => u.id));
  const changed = b.filter((u) => was.get(u.id) !== json(u));
  const gone = a.filter((u) => !ids.has(u.id)).map((u) => u.id);
  if (changed.length) out.units = changed;
  if (gone.length) out.gone = gone;
  // Applying keeps the old order and appends the new units; a unit back from the fog keeps its
  // place in the real order, so the full order is sent then.
  const expected = [...a.filter((u) => ids.has(u.id)).map((u) => u.id), ...b.filter((u) => !was.has(u.id)).map((u) => u.id)];
  const order = b.map((u) => u.id);
  if (json(expected) !== json(order)) out.order = order;
}

/** What changed from one view of a seat to its next one. */
export function diffView(a: MatchView, b: MatchView): ViewDiff {
  const out: ViewDiff = { seq: b.seq };
  diffUnits(a.state.units, b.state.units, out);
  const tiles: [number, TileState][] = [];
  b.state.tiles.forEach((t, i) => {
    if (json(a.state.tiles[i]) !== json(t)) tiles.push([i, t]);
  });
  if (tiles.length) out.tiles = tiles;
  const players = b.state.players.filter((p, i) => json(a.state.players[i]) !== json(p));
  if (players.length) out.players = players;
  const before = fieldsOf(a.state);
  const after = fieldsOf(b.state);
  const fields = Object.fromEntries(Object.entries(after).filter(([k, v]) => json(before[k as keyof StateFields]) !== json(v)));
  if (Object.keys(fields).length) out.fields = fields;
  const dropped = (Object.keys(before) as (keyof StateFields)[]).filter((k) => !(k in after));
  if (dropped.length) out.dropped = dropped;
  if (json(a.counts) !== json(b.counts)) out.counts = b.counts;
  if (b.ended && !a.ended) out.ended = b.ended;
  return out;
}

function applyUnits(old: Unit[], d: ViewDiff): Unit[] {
  const gone = new Set(d.gone ?? []);
  const byId = new Map(old.filter((u) => !gone.has(u.id)).map((u) => [u.id, u]));
  const fresh = (d.units ?? []).filter((u) => !byId.has(u.id));
  for (const u of d.units ?? []) byId.set(u.id, u);
  const order = d.order ?? [...old.filter((u) => !gone.has(u.id)).map((u) => u.id), ...fresh.map((u) => u.id)];
  return order.map((id) => byId.get(id)).filter((u): u is Unit => u !== undefined);
}

/**
 * The seat's next view: `view` with the diff applied, or null when the diff does not follow it
 * (a step was missed: the client reloads the head view). `view` is left untouched.
 */
export function applyViewDiff(view: MatchView, diff: ViewDiff): MatchView | null {
  if (diff.seq !== view.seq + 1) return null;
  const d = structuredClone(diff);
  const s = structuredClone(view.state);
  s.units = applyUnits(s.units, d);
  for (const [i, t] of d.tiles ?? []) s.tiles[i] = t;
  for (const p of d.players ?? []) s.players[p.index] = p;
  Object.assign(s, d.fields);
  const dropped = new Set<string>(d.dropped ?? []);
  const state = Object.fromEntries(Object.entries(s).filter(([k]) => !dropped.has(k))) as GameState;
  return { seq: d.seq, seat: view.seat, state: sortedKeys(state), counts: d.counts ?? view.counts, ended: d.ended ?? view.ended, ...(view.map ? { map: view.map } : {}) };
}
