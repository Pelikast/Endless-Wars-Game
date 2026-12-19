/**
 * What the windows of the online screen hold (pure: state → lines and
 * buttons of a `FormWindow`): searching, signing in, the player's name,
 * deleting the account, publishing a map, and a shared map's page with its
 * leaderboard.
 */
import type { AiLevel } from '@awm/ai';
import { GAMES, type GameId, type MapDef } from '@awm/engine';
import { cleanName, RATING_KEYS, type LeaderboardEntry, type MapSort, type MapSummary, type Profile, type PublishedMap, type Rating, type RatingKey } from '@awm/online';
import { coChoices, hasBugVariant } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { coLabel } from '../../names.js';
import { esc } from '../dom.js';
import type { FormButton, FormLine, FormSpec } from '../widgets/form.js';
import { formatTime } from './text.js';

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

const text = (html: string): FormLine => ({ kind: 'text', html });
const para = (s: string, cls = 'ew-ptext') => text(`<p class="${cls}">${esc(s)}</p>`);
const button = (id: string, label: string, primary = false): FormButton => ({ id, label, primary });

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

interface SignIn {
  email: string;
  codeSent: boolean;
}

export function signInSpec(s: SignIn, remote: boolean, status: string): FormSpec {
  const lines: FormLine[] = [para(t('online.signInHint'))];
  if (!remote) lines.push(para(t('online.localOnly'), 'ew-ptext ew-dim'));
  lines.push({ kind: 'field', id: 'email', type: 'email', label: t('online.email'), value: s.email, max: 254, submit: 'sendCode' });
  if (s.codeSent) lines.push(para(t('online.codeSent', { email: s.email })), { kind: 'field', id: 'code', type: 'code', label: t('online.code'), value: '', max: 12, submit: 'verify' });
  return {
    title: t('online.signIn'),
    lines,
    buttons: [button('sendCode', t('online.sendCode'), !s.codeSent), ...(s.codeSent ? [button('verify', t('online.verify'), true)] : []), button('privacy', t('privacy.title'))],
    status,
    ...(s.codeSent ? { focus: 'code' } : {}),
  };
}

export function renameSpec(me: Profile, status: string): FormSpec {
  return {
    title: t('online.rename'),
    lines: [para(t('online.newName')), { kind: 'field', id: 'name', label: t('online.name'), value: me.name, max: 24 }],
    buttons: [button('rename', t('online.rename'), true)],
    status,
  };
}

/**
 * Deleting the account: what is erased, what stays, and the player's name to
 * type before the button acts (the project has no `confirm()`: typing the name
 * is the deliberate second step).
 */
export function deleteAccountSpec(me: Profile, status: string): FormSpec {
  return {
    title: t('account.delete'),
    lines: [
      para(t('account.erased')),
      para(t('account.kept')),
      para(t('account.device'), 'ew-ptext ew-dim'),
      para(t('account.typeName', { name: me.name })),
      { kind: 'field', id: 'name', label: t('online.name'), value: '', max: 24, submit: 'deleteAccount' },
    ],
    buttons: [button('privacy', t('privacy.title')), button('deleteAccount', t('account.confirm'))],
    status,
    // The cursor starts away from the field and the deleting button: the window opens on its first lines.
    focus: 'privacy',
  };
}

/** True when the name typed to confirm the deletion is the player's (spaces and letter case aside). */
export const confirmsDeletion = (typed: string, me: Profile): boolean => cleanName(typed)?.toLowerCase() === me.name.toLowerCase();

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

/** Name (`named`; a page has it as its title), author, size, game, version and the marks of a shared map. */
export function mapFactsHtml(m: MapSummary, named = true): string {
  const facts = [t('online.by', { name: m.owner?.name ?? t('account.deletedPlayer') }), t('home.size', { w: m.width, h: m.height }), t(`games.${m.base}`), t('online.version', { n: m.version })];
  const marks = [m.custom ? t('home.customBadge') : '', ...m.tags.map((x) => `#${x}`)].filter(Boolean);
  const avg = RATING_KEYS.map((k) => {
    const v = m.averages[k];
    return `<li>${esc(t(`online.marks.${k}`))} <b>${esc(v === null ? '—' : `${v.toFixed(1)} / 5`)}</b></li>`;
  }).join('');
  return `${named ? `<p class="ew-pname">${esc(m.name)}</p>` : ''}
    <p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}${marks.map((x) => `<span class="ew-mark">${esc(x)}</span>`).join('')}</p>
    ${m.description ? `<p class="ew-ptext">${esc(m.description)}</p>` : ''}
    <ul class="ew-plist ew-marks">${avg}</ul>
    <p class="ew-pfacts"><span>${esc(t('online.ratingsCount', { n: m.ratings }))}</span><span>${esc(t('online.plays', { n: m.plays }))}</span></p>`;
}

/** A shared map's page: what the screen keeps while it is open. */
export interface MapPage {
  map: PublishedMap;
  level: AiLevel;
  /** The variant of the ranked game and of the leaderboard shown (the original game's bugs fixed); only AW1 and AW2 maps have the choice. */
  fixBugs: boolean;
  co: string | null;
  /** The player's own marks, sent with "Send my marks". */
  rating: Rating;
  board: LeaderboardEntry[] | null;
}

/** The Original / Bugs fixed switch of a leaderboard (the two variants never share one). */
export const variantLine = (fixBugs: boolean) => ({ kind: 'pick' as const, id: 'variant', label: t('setup.variant'), value: t(fixBugs ? 'setup.bugsFixed' : 'setup.bugsOriginal') });

/** The CO choices for a ranked game on `m` ('' = none). */
export const rankedCos = (m: PublishedMap) => ['', ...coChoices(m.base)];

/** "★★★☆☆" for a mark of 3, "—" while not given. */
const stars = (n: number) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '—');

export const MARK_STEPS = [0, 1, 2, 3, 4, 5];

/** Pick ids of the marks (`mark-fun`...) back to their key. */
export const markOf = (id: string): RatingKey | undefined => RATING_KEYS.find((k) => id === `mark-${k}`);

function boardHtml(board: LeaderboardEntry[] | null, me: Profile | null): string {
  if (!board?.length) return `<p class="ew-ptext ew-dim">${esc(t('online.noScores'))}</p>`;
  const rows = board
    .map((e) => {
      const score = t('online.score', { days: e.days, lost: e.unitsLost, time: formatTime(e.timeMs) });
      return `<li${e.player.id === me?.id ? ' class="ew-me"' : ''}><b>${esc(`${e.rank}. ${e.player.name}`)}</b> <span class="ew-dim">${esc(score)}</span></li>`;
    })
    .join('');
  return `<ol class="ew-plist ew-board">${rows}</ol>`;
}

/**
 * The page of a shared map; `mini` is its minimap (html), drawn by the screen for the window's size.
 */
export function mapPageSpec(p: MapPage, me: Profile | null, mini: string, status: string): FormSpec {
  const m = p.map;
  const own = !!me && me.id === m.owner?.id;
  const heading = (s: string) => text(`<h3 class="ew-formhead">${esc(s)}</h3>`);
  const lines: FormLine[] = [
    text(`<div class="ew-mini ew-pagemini">${mini}</div>${mapFactsHtml(m, false)}`),
    heading(t('online.ranked')),
    para(t('online.rankedHint'), 'ew-ptext ew-dim'),
    { kind: 'pick', id: 'level', label: t('home.level'), value: t(`aiLevels.${p.level}`) },
    ...(hasBugVariant(m.base) ? [variantLine(p.fixBugs)] : []),
    { kind: 'pick', id: 'co', label: t('online.yourCo'), value: p.co ? coLabel(p.co) : t('home.noCo') },
  ];
  if (!me) lines.push(para(t('online.signInToRank'), 'ew-ptext ew-dim'));
  lines.push(heading(t('online.leaderboard', { level: t(`aiLevels.${p.level}`) })), text(boardHtml(p.board, me)));
  if (me && !own) {
    lines.push(heading(t('online.rate')));
    for (const k of RATING_KEYS) lines.push({ kind: 'pick', id: `mark-${k}`, label: t(`online.marks.${k}`), value: stars(p.rating[k] ?? 0) });
  }
  const buttons = [
    me ? button('ranked', t('online.playRanked'), true) : button('signIn', t('online.signIn'), true),
    button('free', t('online.playFree')),
    button('edit', t('online.editCopy')),
    ...(me && !own ? [button('sendRating', t('online.sendRating')), button('report', t('online.report'))] : []),
    ...(own ? [button('unpublish', t('online.unpublish'))] : []),
  ];
  return { title: m.name, lines, buttons, status, focus: me ? 'ranked' : 'signIn' };
}
