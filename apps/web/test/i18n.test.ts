import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../src/i18n/index.js';
import { en } from '../src/i18n/en.js';

/** Every string of a language file, by dotted key. */
function flat(m: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof m === 'string') out[prefix] = m;
  else if (m && typeof m === 'object') for (const [k, v] of Object.entries(m)) flat(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();

describe('translations', () => {
  const ref = flat(en);
  for (const [lang, { messages }] of Object.entries(LANGUAGES)) {
    it(`${lang}: same keys and {params} as English, nothing left empty`, () => {
      const m = flat(messages);
      expect(Object.keys(m).sort()).toEqual(Object.keys(ref).sort());
      for (const [k, v] of Object.entries(ref)) {
        expect(params(m[k]!), `${lang} ${k}`).toEqual(params(v));
        expect(m[k]!.trim().length > 0 || v.trim().length === 0, `${lang} ${k}`).toBe(true);
      }
    });
  }
});
