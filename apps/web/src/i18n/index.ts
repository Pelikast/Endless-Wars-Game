import { en, type Messages } from './en.js';
import { fr } from './fr.js';
import { es } from './es.js';
import { de } from './de.js';
import { it } from './it.js';
import { pt } from './pt.js';

/**
 * Interface languages. To add one: copy en.ts to
 * <code>.ts, translate it, and register it here; the type checker lists any
 * missing key.
 */
export const LANGUAGES = {
  fr: { name: 'Français', messages: fr },
  en: { name: 'English', messages: en },
  es: { name: 'Español', messages: es },
  de: { name: 'Deutsch', messages: de },
  it: { name: 'Italiano', messages: it },
  pt: { name: 'Português', messages: pt },
} satisfies Record<string, { name: string; messages: Messages }>;
export type Lang = keyof typeof LANGUAGES;

let current: Messages = en;
let currentLang: Lang = 'en';

export function setLanguage(lang: Lang): void {
  currentLang = lang;
  current = LANGUAGES[lang].messages;
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function language(): Lang {
  return currentLang;
}

/** Best language for the browser, among the ones we have. */
export function detectLanguage(langs: readonly string[]): Lang {
  for (const l of langs) {
    const code = l.slice(0, 2).toLowerCase();
    if (code in LANGUAGES) return code as Lang;
  }
  return 'en';
}

function lookup(m: unknown, key: string): unknown {
  let v = m;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

const pluralRules = new Map<Lang, Intl.PluralRules>();

/** The plural category of `n` in the current language (`one`, `other`...). */
function pluralOf(n: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(currentLang);
  if (!rules) pluralRules.set(currentLang, (rules = new Intl.PluralRules(currentLang)));
  return rules.select(n);
}

/**
 * Translates a dotted key ("actions.wait") and fills {params}; falls back to English, then to the key.
 * `{n:one|other}` is the word for the count `n` by the language's plural rules ("{n} {n:jour|jours}"),
 * so that no text reads "jour(s)".
 */
export function t(key: string, params: Record<string, string | number> = {}): string {
  const s = lookup(current, key) ?? lookup(en, key);
  if (typeof s !== 'string') return key;
  return s
    .replace(/\{(\w+):([^|{}]*)\|([^{}]*)\}/g, (_, k: string, one: string, other: string) => (pluralOf(Number(params[k])) === 'one' ? one : other))
    .replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
}

/** Translation if the key exists, otherwise `fallback` (CO ids, unknown armies...). */
export function tOr(key: string, fallback: string): string {
  const s = t(key);
  return s === key ? fallback : s;
}
