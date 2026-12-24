/**
 * A value as it comes back from a PostgreSQL `jsonb` column: the same content, every object's keys
 * reordered by length, then by code units (the server keeps a run's actions and checkpoint this way).
 */
export function asJsonb<T>(v: T): T {
  const reorder = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(reorder);
    if (!x || typeof x !== 'object') return x;
    const entries = Object.entries(x).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1));
    return Object.fromEntries(entries.map(([k, value]) => [k, reorder(value)]));
  };
  return reorder(JSON.parse(JSON.stringify(v))) as T;
}
