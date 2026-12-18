/**
 * What the Battles screen shows (pure: state → HTML, or the lines and buttons of a `FormWindow`): a
 * battle's facts, the New battle window, the invitation with its code, and joining with a code.
 */
import { formatCode, OnlineError, TURN_HOURS, type MatchPreview, type MatchSettings, type MatchSummary, type TurnHours } from '@awm/online';
import type { GameId, MapDef } from '@awm/engine';
import { coChoices } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { esc } from '../dom.js';
import type { FormButton, FormLine, FormSpec } from '../widgets/form.js';
import { onlineErrorText } from './text.js';
import { stepIn } from './windows.js';

/** The site's address, said in the message that carries a code (not a link: the installed app cannot open links). */
const SITE_URL = 'https://endless-wars.netlify.app';

/** Starting funds offered for a new battle. */
const MATCH_FUNDS: readonly number[] = [0, 1000, 2000, 3000, 5000, 10000];

/** A map a battle may be made on: one of the player's own (saved on this device), a demo map, a published one (`mapId`) or one of a ROM (`rom`). */
export interface BattleMap {
  label: string;
  map: MapDef;
  /** The published map's id: the server makes the battle on the map it holds. */
  mapId?: string;
  /** A map extracted from the player's ROM: it never leaves the device (a battle between devices will rebuild it from each ROM). */
  rom?: { missionId: string; game: GameId };
}

/** The maps kept on this device that a battle may be made on. */
export interface BattleMapSources {
  own: BattleMap[];
  demo: BattleMap[];
}

/** The New battle window as the player fills it. */
export interface BattleDraft {
  map: BattleMap | null;
  fog: boolean;
  funds: number;
  hours: TurnHours;
  /** The player's CO ('' = the map's own). */
  co: string;
}

/** A first draft: the map, its fog, 1000 G, 3 days a turn (the owner's default), the map's CO. */
export function newDraft(map: BattleMap | null): BattleDraft {
  return { map, fog: !!map?.map.fog, funds: 1000, hours: 72, co: '' };
}

/** The map a draft makes a battle on. */
export const draftMap = (d: BattleDraft): MapDef | null => d.map?.map ?? null;

/** The draft on another map: it takes the map's own fog, and the CO goes back to the map's. */
export const chooseMap = (d: BattleDraft, map: BattleMap): BattleDraft => ({ ...d, map, fog: !!map.map.fog, co: '' });

/** A value of the New battle window moved to its next (`dir` 1) or previous one (the map is chosen in its own window: `chooseMap`). */
export function stepDraft(d: BattleDraft, id: string, dir: 1 | -1): BattleDraft {
  if (id === 'fog') return { ...d, fog: !d.fog };
  if (id === 'funds') return { ...d, funds: stepIn(MATCH_FUNDS, d.funds, dir) };
  if (id === 'hours') {
    // Not `stepIn`: "no limit" is null, which its fallback would take for a missing value.
    const n = TURN_HOURS.length;
    const next = TURN_HOURS[(TURN_HOURS.indexOf(d.hours) + dir + n) % n];
    return next === undefined ? d : { ...d, hours: next };
  }
  const map = draftMap(d);
  if (id === 'co' && map) return { ...d, co: stepIn(['', ...coChoices(map.rules.base)], d.co, dir) };
  return d;
}

/** The settings a draft sends. */
export const draftSettings = (d: BattleDraft): MatchSettings => ({ fog: d.fog, funds: d.funds, turnHours: d.hours });

const text = (html: string): FormLine => ({ kind: 'text', html });
const para = (s: string, cls = 'ew-ptext') => text(`<p class="${cls}">${esc(s)}</p>`);
const button = (id: string, label: string, primary = false): FormButton => ({ id, label, primary });

const hoursLabel = (h: TurnHours) => t(`match.hours.${h ?? 'none'}`);
const coText = (co: string | null) => (co ? coLabel(co) : t('home.noCo'));
const fundsText = (n: number) => `${new Intl.NumberFormat().format(n)} G`;

export function newBattleSpec(d: BattleDraft, status: string): FormSpec {
  const map = draftMap(d);
  const lines: FormLine[] = [para(t('match.newHint'))];
  if (!map) lines.push(para(t('match.noMaps')));
  else
    lines.push(
      { kind: 'pick', id: 'map', label: t('match.map'), value: `${d.map?.label ?? ''} · ${t('match.armies', { n: map.players.length })}`, opens: true },
      { kind: 'pick', id: 'fog', label: t('match.fog'), value: t(d.fog ? 'match.on' : 'match.off') },
      { kind: 'pick', id: 'funds', label: t('match.funds'), value: fundsText(d.funds) },
      { kind: 'pick', id: 'hours', label: t('match.turnTime'), value: hoursLabel(d.hours) },
      { kind: 'pick', id: 'co', label: t('online.yourCo'), value: coText(d.co || null) },
    );
  // A ROM's map cannot make a battle yet: the server never holds a map extracted from a ROM.
  if (d.map?.rom) lines.push(para(t('match.romMapsSoon'), 'ew-ptext ew-dim'));
  return { title: t('match.new'), lines, buttons: map && !d.map?.rom ? [button('create', t('match.invite'), true)] : [], status };
}

/** The invitation: the code in large type (a text to select by hand), Share where the device has it, Copy. */
export function inviteSpec(code: string, canShare: boolean, status: string): FormSpec {
  return {
    title: t('match.inviteTitle'),
    lines: [para(t('match.inviteHint')), text(`<p class="ew-invitecode">${esc(formatCode(code))}</p>`)],
    buttons: [...(canShare ? [button('share', t('match.share'), true)] : []), button('copy', t('match.copy'), !canShare)],
    status,
    focus: canShare ? 'share' : 'copy',
  };
}

/** The message Share sends: the code, and where to use it. */
export const shareText = (code: string): string => t('match.shareText', { code: formatCode(code), site: SITE_URL });

/** The Join window as the player fills it: the code typed, the battle it opens once looked up, the CO chosen ('' = the map's own). */
export interface JoinDraft {
  code: string;
  preview: MatchPreview | null;
  co: string;
}

/** A battle's map, game, creator and seats, as an invitation shows them before it is taken. */
export function previewHtml(p: MatchPreview): string {
  const facts = [t(`games.${p.base}`), t('match.createdBy', { name: p.creator ?? t('account.deletedPlayer') }), t('match.seatsTaken', { taken: p.taken, n: p.seats })];
  return `<p class="ew-pname">${esc(p.mapName)}</p><p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>`;
}

/** Joining: the code to type, then (once the battle is found) its facts and the CO to choose from its game. */
export function joinSpec(d: JoinDraft, status: string): FormSpec {
  const title = t('match.joinTitle');
  const { preview } = d;
  if (!preview)
    return {
      title,
      lines: [para(t('match.joinHint')), { kind: 'field', id: 'code', label: t('match.code'), value: d.code, max: 32, type: 'invite', placeholder: 'ABCD-EFGH', submit: 'lookup' }],
      buttons: [button('lookup', t('match.lookup'), true)],
      status,
    };
  return {
    title,
    lines: [text(previewHtml(preview)), para(t('match.joinPickHint')), { kind: 'pick', id: 'co', label: t('online.yourCo'), value: coText(d.co || null) }],
    buttons: [button('join', t('match.join'), true)],
    status,
    focus: 'join',
  };
}

/** The COs a joiner may pick in a battle's game ('' = the map's own). */
export const joinCos = (game: GameId): string[] => ['', ...coChoices(game)];

/** Why a lookup or a join failed: a code nobody holds says so, the rest as any online refusal. */
export const joinErrorText = (e: unknown): string => (e instanceof OnlineError && e.code === 'notFound' ? t('match.codeUnknown') : onlineErrorText(e));

/** One line of the list: the map, then what the player is waiting for. */
export function battleLine(m: MatchSummary): string {
  return m.ended ? outcomeText(m) : m.status === 'open' ? t('match.open') : m.yourTurn ? t('match.yourTurn') : t('match.turnOf', { name: seatName(m, m.current) });
}

function seatName(m: MatchSummary, seat: number | null): string {
  const s = m.seats.find((x) => x.seat === seat);
  return s?.name ?? (s ? armyName(s.army) : '');
}

/** How a battle ended, as the list knows it (the summary names no team: the game screen shows Victory or Defeat). */
const outcomeText = (m: MatchSummary) => t(m.ended?.winnerTeam === null ? 'match.draw' : 'match.ended');

const HOUR_MS = 3_600_000;

/** What is left of a turn's time: hours under two days, else whole days. */
function timeLeftText(deadline: string, now: number): string {
  const hours = Math.max(0, Math.ceil((Date.parse(deadline) - now) / HOUR_MS));
  return hours >= 48 ? t('match.daysLeft', { n: Math.floor(hours / 24) }) : t('match.hoursLeft', { n: hours });
}

/**
 * A battle's facts in the preview: map, game, rules, day, the turn's time left, and every seat with its
 * player and CO. `named` false: without the map's name (a window whose title it is).
 */
export function battleFactsHtml(m: MatchSummary, now = Date.now(), named = true): string {
  const rules = [t(m.settings.fog ? 'match.fogOn' : 'match.fogOff'), fundsText(m.settings.funds), hoursLabel(m.settings.turnHours)];
  const seats = m.seats
    .map((s) => {
      // A seat without a name is free while the battle waits for players, else its player deleted their account.
      const name = s.name === null ? t(m.status === 'open' ? 'match.freeSeat' : 'account.deletedPlayer') : s.you ? t('match.you', { name: s.name }) : s.name;
      return `<li>${esc(armyName(s.army))} <b>${esc(name)}</b>${s.co ? ` · ${esc(coLabel(s.co))}` : ''}</li>`;
    })
    .join('');
  // `deadline` is absent from the summaries of a server deployed before it was added.
  const left = m.deadline ? [timeLeftText(m.deadline, now)] : [];
  const facts = [t(`games.${m.base}`), ...(m.status === 'open' ? [] : [t('match.day', { n: m.day })]), ...left];
  return `${named ? `<p class="ew-pname">${esc(m.mapName)}</p>` : ''}
    <p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
    <p class="ew-pfacts">${rules.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
    <ul class="ew-plist">${seats}</ul>
    <p class="ew-ptext ew-status">${esc(battleLine(m))}</p>`;
}

/** A finished battle: its facts, See the board (the game screen on its last view) and Rematch (the same map and rules, a new link). */
export function endedSpec(m: MatchSummary, status: string): FormSpec {
  return {
    title: m.mapName,
    lines: [text(battleFactsHtml(m, Date.now(), false)), para(t('match.rematchHint'))],
    buttons: [button('rematch', t('match.rematch'), true), button('watch', t('match.watch'))],
    status,
    focus: 'rematch',
  };
}
