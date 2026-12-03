import { describe, expect, it } from 'vitest';
import { LANGUAGES, setLanguage, t } from '../src/i18n/index.js';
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
        // A count's word takes its plural form, never "jour(s)" / "giorno/i"; the form counts a {param} of the text.
        expect(m[k]!, `${lang} ${k}`).not.toMatch(/\w\((s|e|n|en|es|i|ões)\)|\w\/(i|e|Sätze)\b/);
        for (const [, count] of m[k]!.matchAll(/\{(\w+):[^{}]*\}/g)) expect(params(m[k]!), `${lang} ${k}`).toContain(count);
      }
    });
  }

  it('speaks to the player with "tu" in French (owner\'s decision)', () => {
    const formal = Object.entries(flat(LANGUAGES.fr.messages)).filter(([, v]) => /\b(vous|votre|vos)\b|\b(?!chez\b|assez\b|nez\b)[a-zâéèêîôû]+ez\b/i.test(v));
    expect(formal).toEqual([]);
  });

  it('words a count by the language\'s plural rules', () => {
    setLanguage('fr');
    expect(t('score.par', { n: 1 })).toBe('Vitesse maximale en 1 jour ou moins');
    expect(t('score.par', { n: 0 })).toBe('Vitesse maximale en 0 jour ou moins');
    expect(t('score.par', { n: 8 })).toBe('Vitesse maximale en 8 jours ou moins');
    setLanguage('en');
    expect(t('setup.count', { n: 1 })).toBe('1 mission');
    expect(t('setup.count', { n: 0 })).toBe('0 missions');
  });
});
