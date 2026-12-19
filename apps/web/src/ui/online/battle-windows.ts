/**
 * What the Battles screen shows (pure: state → HTML, or the lines and buttons of a `FormWindow`): a
 * battle's facts, the New battle window, the invitation with its code, and joining with a code.
 */
import { formatCode, OnlineError, TURN_HOURS, type MatchPreview, type SeatPlan, type MatchSettings, type MatchSummary, type TurnHours } from '@awm/online';
import type { GameId, MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';
import { coChoices } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { esc } from '../dom.js';
import type { Question } from '../widgets/choice.js';
import type { FormButton, FormLine, FormSpec } from '../widgets/form.js';
import type { JoinCheck } from './join-check.js';
import { defaultSeats, isDevicesBattle, issueLines, seatsIssue, seatsSummary, type SeatsDraft } from './seats-window.js';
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
  /** Who plays each army, and on which team. */
  seats: SeatsDraft;
}

/** A first draft: the map, its fog, 1000 G, 3 days a turn (the owner's default), the map's CO. */
export function newDraft(map: BattleMap | null): BattleDraft {
  return { map, fog: !!map?.map.fog, funds: 1000, hours: 72, co: '', seats: defaultSeats(map?.map ?? null) };
}

/** The map a draft makes a battle on. */
export const draftMap = (d: BattleDraft): MapDef | null => d.map?.map ?? null;

/** The draft on another map: it takes the map's own fog, teams and armies, and the CO goes back to the map's. */
export const chooseMap = (d: BattleDraft, map: BattleMap): BattleDraft => ({ ...d, map, fog: !!map.map.fog, co: '', seats: defaultSeats(map.map) });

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
      { kind: 'pick', id: 'seats', label: t('match.seats.label'), value: seatsSummary(d.seats), opens: true },
      { kind: 'pick', id: 'fog', label: t('match.fog'), value: t(d.fog ? 'match.on' : 'match.off') },
      { kind: 'pick', id: 'funds', label: t('match.funds'), value: fundsText(d.funds) },
      { kind: 'pick', id: 'hours', label: t('match.turnTime'), value: hoursLabel(d.hours) },
      { kind: 'pick', id: 'co', label: t('online.yourCo'), value: coText(d.co || null) },
    );
  if (map) lines.push(...issueLines(d.seats));
  if (map && isDevicesBattle(d.seats, !!d.map?.rom)) lines.push(para(t('match.limits'), 'ew-ptext ew-dim'));
  return { title: t('match.new'), lines, buttons: map && !seatsIssue(d.seats) ? [button('create', t('match.invite'), true)] : [], status };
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
  /** What this device owns of the battle's map, checked once the battle is found (a ROM map needs the same mission). */
  check?: JoinCheck;
}

/** A battle's map name: a ROM battle keeps none on the server, so the game's is shown (`name`: the mission's, when this device has it). */
export const battleName = (mapName: string, base: GameId, name?: string): string => mapName || name || t('match.gameMap', { game: t(`games.${base}`) });

/** A listed battle's name: a ROM battle's mission is named from this device's ROM (`missionNames`: mission id → name), the game's when it is not there or the server did not say. */
export const matchTitle = (m: Pick<MatchSummary, 'mapName' | 'base' | 'mission'>, missionNames: ReadonlyMap<string, string>): string =>
  battleName(m.mapName, m.base, m.mission === undefined ? undefined : missionNames.get(m.mission));

/**
 * The mission names for the listed battles: `known` as it is while every listed ROM mission is in it, else read again
 * from the device's ROMs (slow, so only then). A name is a nicety: a ROM that cannot be read leaves the game's name.
 */
export async function namedMissions(battles: readonly MatchSummary[], known: ReadonlyMap<string, string>, missions: () => Promise<RomMission[]>): Promise<ReadonlyMap<string, string>> {
  if (!battles.some((m) => m.mission !== undefined && !known.has(m.mission))) return known;
  const list = await missions().catch((): RomMission[] => []);
  return new Map(list.map((m) => [m.id, m.name]));
}

/** A device battle's plan as an invitation shows it: who plays each army and its team (army names when this device knows the map). */
function planHtml(plan: SeatPlan, armies: readonly string[] | undefined): string {
  const rows = plan.map((s, i) => {
    const army = armies?.[i];
    const who = t(s.by === 'computer' ? 'match.seats.who.computer' : 'match.seats.who.human');
    return `<li>${esc(army ? armyName(army) : t('match.seats.armyN', { n: i + 1 }))} <b>${esc(who)}</b> · ${esc(t('match.seats.teamN', { n: s.team + 1 }))}</li>`;
  });
  return `<ul class="ew-plist">${rows.join('')}</ul>`;
}

/** A battle's map, game, creator and seats, as an invitation shows them before it is taken. */
export function previewHtml(p: MatchPreview, check?: JoinCheck): string {
  // Computer armies are never free: only the people's seats are counted.
  const seats = p.plan ? p.plan.filter((s) => s.by === 'human').length : p.seats;
  const facts = [t(`games.${p.base}`), t('match.createdBy', { name: p.creator ?? t('account.deletedPlayer') }), t('match.seatsTaken', { taken: p.taken, n: seats })];
  const plan = p.plan ? planHtml(p.plan, check?.mission?.map.players.map((a) => a.army)) : '';
  return `<p class="ew-pname">${esc(battleName(p.mapName, p.base, check?.mission?.name))}</p><p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>${plan}`;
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
  const head = text(previewHtml(preview, d.check));
  // This device cannot play the battle: say why, and offer no Join.
  if (d.check?.blocked) return { title, lines: [head, para(t(d.check.blocked))], buttons: [], status };
  const limits = preview.kind === 'devices' ? [para(t('match.limits'), 'ew-ptext ew-dim')] : [];
  return {
    title,
    lines: [head, ...limits, para(t('match.joinPickHint')), { kind: 'pick', id: 'co', label: t('online.yourCo'), value: coText(d.co || null) }],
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
export function battleFactsHtml(m: MatchSummary, missionNames: ReadonlyMap<string, string>, now = Date.now(), named = true): string {
  const rules = [t(m.settings.fog ? 'match.fogOn' : 'match.fogOff'), fundsText(m.settings.funds), hoursLabel(m.settings.turnHours)];
  const seats = m.seats
    .map((s) => {
      // A computer army has no player; else a seat without a name is free while the battle waits for players, or its player deleted their account.
      const name = s.computer ? t('match.seats.who.computer') : s.name === null ? t(m.status === 'open' ? 'match.freeSeat' : 'account.deletedPlayer') : s.you ? t('match.you', { name: s.name }) : s.name;
      return `<li>${esc(armyName(s.army))} <b>${esc(name)}</b>${s.co ? ` · ${esc(coLabel(s.co))}` : ''}</li>`;
    })
    .join('');
  // `deadline` is absent from the summaries of a server deployed before it was added.
  const left = m.deadline ? [timeLeftText(m.deadline, now)] : [];
  const facts = [t(`games.${m.base}`), ...(m.status === 'open' ? [] : [t('match.day', { n: m.day })]), ...left];
  return `${named ? `<p class="ew-pname">${esc(matchTitle(m, missionNames))}</p>` : ''}
    <p class="ew-pfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
    <p class="ew-pfacts">${rules.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
    <ul class="ew-plist">${seats}</ul>
    <p class="ew-ptext ew-status">${esc(battleLine(m))}</p>`;
}

/** What a player does with a battle that has not started: its creator cancels it for everyone, a player who joined leaves it. */
export const withdrawalOf = (m: Pick<MatchSummary, 'youCreated'>): 'cancel' | 'leave' => (m.youCreated ? 'cancel' : 'leave');

/**
 * A battle that waits for its players, opened from the list: its facts, the invitation's code when this
 * device holds it (with Share and Copy), and Cancel battle for its creator or Leave battle for a player
 * who joined (`withdrawalOf`; each is confirmed first, `withdrawQuestion`).
 */
export function waitingSpec(m: MatchSummary, code: string | null, canShare: boolean, missionNames: ReadonlyMap<string, string>, status: string): FormSpec {
  const op = withdrawalOf(m);
  const invite = code ? [para(t('match.inviteHint')), text(`<p class="ew-invitecode">${esc(formatCode(code))}</p>`)] : [para(t('match.waitingHint'))];
  const share = code ? [...(canShare ? [button('share', t('match.share'), true)] : []), button('copy', t('match.copy'), !canShare)] : [];
  return {
    title: code ? t('match.inviteTitle') : matchTitle(m, missionNames),
    lines: [...invite, text(battleFactsHtml(m, missionNames, Date.now(), !!code))],
    buttons: [...share, button(op, t(op === 'cancel' ? 'match.cancelBattle' : 'match.leaveBattle'))],
    status,
    focus: code ? (canShare ? 'share' : 'copy') : op,
  };
}

/** Whether a refusal says the battle is gone from the player's list already (cancelled, or their seat given back): a cancel or a leave retried after a lost answer. */
export const alreadyGone = (e: unknown): boolean => e instanceof OnlineError && e.code === 'invalid' && (e.reason === 'cancelled' || e.reason === 'notParticipant');

/** The question asked before a battle is cancelled or left: the battle goes for everyone, or the seat goes. */
export function withdrawQuestion(op: 'cancel' | 'leave'): Question {
  const label = t(op === 'cancel' ? 'match.cancelBattle' : 'match.leaveBattle');
  return { title: label, text: t(`match.${op}Ask`), choices: [{ id: 'no', label: t(`match.${op}No`) }, { id: 'yes', label: t(`match.${op}Yes`), primary: true }], focus: 'no' };
}

/** A finished battle: its facts, See the board (the game screen on its last view) and Rematch (the same map and rules, a new link). */
export function endedSpec(m: MatchSummary, missionNames: ReadonlyMap<string, string>, status: string): FormSpec {
  return {
    title: matchTitle(m, missionNames),
    lines: [text(battleFactsHtml(m, missionNames, Date.now(), false)), para(t('match.rematchHint'))],
    buttons: [button('rematch', t('match.rematch'), true), button('watch', t('match.watch'))],
    status,
    focus: 'rematch',
  };
}
