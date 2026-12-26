import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fetchChanges } from '../src/app/updates.js';
import { changelogFile, NOTES } from '../src/changelog/index.js';
import { compareVersions, newerThan, readReleases, type Release } from '../src/changelog/read.js';
import { LANGUAGES, setLanguage } from '../src/i18n/index.js';
import { releaseDate, releaseHtml } from '../src/ui/changelog-html.js';
import { changesQuestion } from '../src/ui/changes-window.js';
import { CreditsScreen } from '../src/ui/credits.js';
import { bannerHtml } from '../src/ui/menu-banner.js';
import type { ListRow } from '../src/ui/widgets/list.js';

// The windows' pixel frames are drawn on a canvas: no DOM here.
vi.mock('../src/ui/console.js', () => ({ consoleStyle: () => '' }));

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const file = changelogFile();

describe('changelog source', () => {
  it('has the same versions and line counts in every language, no line empty', () => {
    expect(Object.keys(NOTES).sort()).toEqual(Object.keys(LANGUAGES).sort());
    const shape = (lang: keyof typeof NOTES) => Object.entries(NOTES[lang]).map(([v, lines]) => `${v}:${lines.length}`);
    for (const lang of Object.keys(NOTES) as (keyof typeof NOTES)[]) {
      expect(shape(lang), lang).toEqual(shape('en'));
      for (const lines of Object.values(NOTES[lang])) for (const line of lines) expect(line.trim(), lang).not.toBe('');
    }
  });

  it('is dated in order, newest first, and ends at the version of the package', () => {
    const { releases } = file;
    expect(releases[0]?.version).toBe(version);
    expect(releases.at(-1)?.version).toBe('0.1.0');
    releases.forEach((r, i) => {
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(r.date).toISOString().slice(0, 10)).toBe(r.date);
      const after = releases[i + 1];
      if (!after) return;
      expect(compareVersions(r.version, after.version), r.version).toBeGreaterThan(0);
      expect(r.date >= after.date, r.version).toBe(true);
    });
  });
});

describe('reading a changelog', () => {
  it('compares versions as numbers', () => {
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', '0.1.12')).toBeGreaterThan(0);
    expect(compareVersions('0.4.0', '0.4.0')).toBe(0);
  });

  it('keeps what is newer than the running version', () => {
    const releases = readReleases(file, 'fr');
    expect(newerThan(releases, '0.3.6').map((r) => r.version).slice(-2)).toEqual(['0.4.0', '0.3.7']);
    expect(newerThan(releases, '0.1.9').at(-1)?.version).toBe('0.1.10');
    expect(newerThan(releases, version)).toEqual([]);
    expect(newerThan(releases, 'dev')).toEqual([]);
  });

  it('checks a foreign file field by field', () => {
    for (const bad of [null, 3, 'x', [], {}, { releases: {} }]) expect(readReleases(bad, 'en')).toEqual([]);
    const data = {
      extra: true,
      releases: [
        null,
        { version: 'next', notes: { en: ['a'] } },
        { version: '9.0.0', date: 'soon', notes: { en: ['kept', 4, ''] }, tag: 'x' },
        { version: '9.1.0', date: '2027-01-02', notes: { fr: ['oui'], en: ['yes'] } },
        { version: '9.2.0', notes: { fr: 'oui' } },
      ],
    };
    expect(readReleases(data, 'fr')).toEqual([
      { version: '9.1.0', date: '2027-01-02', lines: ['oui'] },
      { version: '9.0.0', date: '', lines: ['kept'] },
    ]);
  });

  it('asks for the file, and lists nothing when it cannot be read', async () => {
    const http = (body: string, ok = true) => (async () => ({ ok, json: async () => JSON.parse(body) as unknown })) as unknown as typeof fetch;
    expect((await fetchChanges('0.3.7', 'en', http(JSON.stringify(file)))).at(-1)?.version).toBe('0.4.0');
    expect(await fetchChanges('0.3.7', 'en', http('<html>'))).toEqual([]);
    expect(await fetchChanges('0.3.7', 'en', http(JSON.stringify(file), false))).toEqual([]);
    expect(await fetchChanges('0.3.7', 'en', () => Promise.reject(new Error('offline')))).toEqual([]);
  });
});

describe('changelog shown', () => {
  const release: Release = { version: '9.0.0', date: '2026-12-24', lines: ['<img src=x> & co'] };

  it('writes the date in the language and escapes every line', () => {
    expect(releaseDate('2026-12-24', 'fr')).toBe('24/12/2026');
    expect(releaseDate('', 'fr')).toBe('');
    const html = releaseHtml(release, 'en');
    expect(html).toContain('9.0.0 · 12/24/2026');
    expect(html).not.toContain('<img');
  });

  it('offers Close and Reload over the menu, with the changes or a line saying there are none', () => {
    setLanguage('en');
    const q = changesQuestion([release], 'en');
    expect(q.choices.map((c) => c.id)).toEqual(['close', 'reload']);
    expect(q.body).not.toContain('<img');
    expect(changesQuestion([], 'en').body).toContain('No list of changes');
    const banner = bannerHtml('update', false);
    expect([...banner.matchAll(/data-cmd="(\w+)"/g)].map((m) => m[1])).toEqual(['changes', 'reload']);
  });

  it('lists the versions in the Credits, newest first, their lines in the preview', () => {
    setLanguage('en');
    interface Tabbed {
      tab: string;
      rows(): ListRow[];
      preview(i: number): string;
    }
    const screen: Tabbed = Object.assign(Object.create(CreditsScreen.prototype) as Tabbed, { tab: 'news' });
    const rows = screen.rows();
    expect(rows).toHaveLength(file.releases.length);
    expect(rows[0]?.html).toContain(version);
    const past = rows.findIndex((r) => r.html.includes('0.4.0'));
    expect(rows[past]?.html).toContain('12/24/2026');
    expect(screen.preview(past)).toContain('your account in Options');
  });
});
