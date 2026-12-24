/**
 * One text for one content, whatever order an object's keys are in: a database's `jsonb` column hands
 * them back in its own order, and the text is also what a mission is fingerprinted by.
 */

/** JSON with every object's keys sorted (and undefined fields left out): the same text for the same content. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (v && typeof v === 'object') {
    // An object's keys are unique: two never compare equal.
    const fields = Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${fields.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
