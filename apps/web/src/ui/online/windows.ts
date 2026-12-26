/**
 * What the windows of the online screen hold (pure: state → lines and
 * buttons of a `FormWindow`): searching, publishing a map, and the facts of
 * a shared map (its page: `map-page.ts`).
 */
import { GAMES, type GameId, type MapDef } from '@awm/engine';
import { RATING_KEYS, type MapSort, type MapSummary } from '@awm/online';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { formButton as button, paraLine as para, textLine as text, type FormSpec } from '../widgets/form.js';

export const SORTS: readonly MapSort[] = ['top', 'new', 'plays'];

/** The next (`dir` 1) or previous (-1) value of `list` after `v`, wrapping. */
export function stepIn<T>(list: readonly T[], v: T, dir: 1 | -1): T {
  const i = list.indexOf(v);
  return list[(i + dir + list.length) % list.length] ?? v;
}

export interface Query {
  text: string;
  sort: MapSort;
  /** '' for every game. */
  base: GameId | '';
}

export const BASES: readonly (GameId | '')[] = ['', ...GAMES];

const baseLabel = (base: GameId | '') => (base ? t(`games.${base}`) : t('online.anyGame'));

export function searchSpec(q: Query): FormSpec {
  return {
    title: t('online.search'),
    lines: [
      { kind: 'field', id: 'q', type: 'search', label: t('online.search'), value: q.text, max: 80, placeholder: t('online.searchHint') },
      { kind: 'pick', id: 'sort', label: t('online.sortBy'), value: t(`online.sort.${q.sort}`) },
      { kind: 'pick', id: 'base', label: t('home.baseGame'), value: baseLabel(q.base) },
    ],
    buttons: [button('search', t('online.search'), true)],
  };
}

export interface Publishing {
  map: MapDef;
  /** The map's id on this device. */
  localId: string;
  /** Its published id: publishing again makes a new version. */
  id?: string;
  description: string;
  tags: string;
}

export function publishSpec(p: Publishing, remote: boolean, status: string): FormSpec {
  const label = p.id ? t('online.publishVersion') : t('online.publish');
  return {
    title: label,
    lines: [
      text(`<p class="ew-pname">${esc(p.map.name || t('editor.untitled'))}</p><p class="ew-pfacts"><span>${esc(t('home.size', { w: p.map.width, h: p.map.height }))}</span><span>${esc(t(`games.${p.map.rules.base}`))}</span></p>`),
      { kind: 'field', id: 'description', label: t('online.description'), value: p.description, max: 500, lines: 3 },
      { kind: 'field', id: 'tags', label: t('online.tags'), value: p.tags, max: 120, placeholder: t('online.tagsHint'), submit: 'publish' },
      para(remote ? t('online.publishHint') : t('online.localOnly'), 'ew-ptext ew-dim'),
    ],
    buttons: [button('publish', label, true)],
    status,
  };
}

const authorText = (m: MapSummary) => t('online.by', { name: m.owner?.name ?? t('account.deletedPlayer') });
const marksText = (m: MapSummary) => [m.custom ? t('home.customBadge') : '', ...m.tags.map((x) => `#${x}`)].filter(Boolean);
const countsHtml = (m: MapSummary) => [t('online.ratingsCount', { n: m.ratings }), t('online.plays', { n: m.plays })].map((c) => `<span>${esc(c)}</span>`).join('');
const average = (v: number | null) => (v === null ? '—' : v.toFixed(1));

/** A shared map's page: author, size, game, version, marks and the whole description (its name is the window's title). */
export function mapFactsHtml(m: MapSummary): string {
  const facts = [authorText(m), t('home.size', { w: m.width, h: m.height }), t(`games.${m.base}`), t('online.version', { n: m.version })];
  const avg = RATING_KEYS.map((k) => {
    const v = m.averages[k];
    return `<li>${esc(t(`online.marks.${k}`))} <b>${esc(v === null ? '—' : `${average(v)} / 5`)}</b></li>`;
  }).join('');
  return `<p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}${marksText(m).map((x) => `<span class="ew-mark">${esc(x)}</span>`).join('')}</p>
    ${m.description ? `<p class="ew-ptext">${esc(m.description)}</p>` : ''}
    <ul class="ew-plist ew-marks">${avg}</ul>
    <p class="ew-pfacts">${countsHtml(m)}</p>`;
}

/**
 * The same facts above a list, in a block of fixed height (menus.css): one line each for the name and author,
 * the facts, the four marks and the counts, two for the tags and description (the page has the whole text).
 * `note` (the screen's status) takes the description's place, so that nothing is pushed out of the window.
 */
export function mapSummaryHtml(m: MapSummary, note = ''): string {
  const facts = [t('home.size', { w: m.width, h: m.height }), t(`games.${m.base}`), t('online.version', { n: m.version })];
  const tags = marksText(m).map((x) => `<span class="ew-mark">${esc(x)}</span> `).join('');
  const avg = RATING_KEYS.map((k) => {
    const full = `${t(`online.marks.${k}`)} ${average(m.averages[k])}`;
    return `<li title="${esc(full)}" aria-label="${esc(full)}">${esc(t(`online.marksShort.${k}`))} <b>${esc(average(m.averages[k]))}</b></li>`;
  }).join('');
  return `<div class="ew-summary">
    <p class="ew-sumhead"><span class="ew-pname">${esc(m.name)}</span><span class="ew-dim">${esc(authorText(m))}</span></p>
    <p class="ew-sumline ew-dim">${esc(facts.join(' · '))}</p>
    ${note ? `<p class="ew-sumtext ew-status" role="status">${esc(note)}</p>` : `<p class="ew-sumtext">${tags}${esc(m.description)}</p>`}
    <ul class="ew-summarks ew-dim">${avg}</ul>
    <p class="ew-sumline ew-sumcounts ew-dim">${countsHtml(m)}</p>
  </div>`;
}

/** The Original / Bugs fixed switch of a leaderboard (the two variants never share one). */
export const variantLine = (fixBugs: boolean) => ({ kind: 'pick' as const, id: 'variant', label: t('setup.variant'), value: t(fixBugs ? 'setup.bugsFixed' : 'setup.bugsOriginal') });
