/**
 * The Armies window of a new battle (docs/MATCHES.md § 13.1): who plays each army of the map (the host,
 * another player or the computer), on which team, and the computer's CO. Pure: the draft and its rules,
 * then the lines of a `FormWindow` (the screen only routes the picks).
 */
import { MAX_TEAM, MIN_ARMIES, teamsOf, type PlannedSeat, type SeatPlan } from '@awm/online';
import type { MapDef } from '@awm/engine';
import { coChoices } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { esc, hex } from '../dom.js';
import type { FormLine, FormSpec } from '../widgets/form.js';
import { stepIn } from './windows.js';

/** One army as the host sets it: its player, its team (0 to 3) and, for the computer, its CO ('' = the map's own). */
export interface SeatDraft {
  by: 'human' | 'computer';
  team: number;
  co: string;
}

/** Every army of the map, and which one the host plays. */
export interface SeatsDraft {
  you: number;
  seats: SeatDraft[];
}

/** What breaks a rule of the plan: a battle needs two people and two teams. */
export type SeatsIssue = 'humans' | 'teams';

/** Who may play an army, in the order ← → cycle through. */
type Who = 'you' | 'human' | 'computer';
const WHO: readonly Who[] = ['you', 'human', 'computer'];

/**
 * Every army a person, the host in the first, on the map's own teams. An army the map meant for the
 * computer (`ai`) starts as the computer's, while two people remain.
 */
export function defaultSeats(map: MapDef | null): SeatsDraft {
  const teams = map ? teamsOf(map) : [];
  const seats = (map?.players ?? []).map((p, i): SeatDraft => ({ by: p.ai && i > 0 ? 'computer' : 'human', team: Math.min(MAX_TEAM, teams[i] ?? i), co: '' }));
  const humans = seats.filter((s) => s.by === 'human').length;
  return { you: 0, seats: humans >= MIN_ARMIES ? seats : seats.map((s) => ({ ...s, by: 'human' })) };
}

const whoOf = (d: SeatsDraft, i: number): Who => (i === d.you ? 'you' : (d.seats[i]?.by ?? 'human'));

const humanCount = (d: SeatsDraft) => d.seats.filter((s) => s.by === 'human').length;
const computerCount = (d: SeatsDraft) => d.seats.length - humanCount(d);

/** The rule the plan breaks, if any: at least two people (the host and another) and two teams. */
export function seatsIssue(d: SeatsDraft): SeatsIssue | null {
  if (humanCount(d) < MIN_ARMIES) return 'humans';
  return new Set(d.seats.map((s) => s.team)).size < 2 ? 'teams' : null;
}

/** Whether the battle is played between devices: a ROM's map, or any army the computer plays. */
export const isDevicesBattle = (d: SeatsDraft, rom: boolean): boolean => rom || computerCount(d) > 0;

/** The teams the host changed from the map's own (absent when none: the server keeps the map's). */
export function changedTeams(d: SeatsDraft, map: MapDef): number[] | undefined {
  const teams = d.seats.map((s) => s.team);
  const own = teamsOf(map);
  return teams.some((team, i) => team !== Math.min(MAX_TEAM, own[i] ?? i)) ? teams : undefined;
}

/** The plan a battle between devices is made with: the computer's CO '' becomes the map's own when its game has it, else none. */
export function planOf(d: SeatsDraft, map: MapDef): SeatPlan {
  const known = coChoices(map.rules.base);
  return d.seats.map((s, i): PlannedSeat => {
    if (s.by === 'human') return { by: 'human', team: s.team };
    const own = map.players[i]?.co ?? null;
    return { by: 'computer', team: s.team, co: s.co || (own && known.includes(own) ? own : null) };
  });
}

/** A pick of the window moved on: `who:i`, `team:i` or `co:i` (the host's own army stays the host's: another army takes it). */
export function stepSeats(d: SeatsDraft, id: string, dir: 1 | -1, map: MapDef): SeatsDraft {
  const [field, at] = id.split(':');
  const i = Number(at);
  const seat = d.seats[i];
  if (!seat) return d;
  const put = (s: SeatDraft): SeatDraft[] => d.seats.map((x, k) => (k === i ? s : x));
  if (field === 'team') return { ...d, seats: put({ ...seat, team: (seat.team + dir + MAX_TEAM + 1) % (MAX_TEAM + 1) }) };
  if (field === 'co' && seat.by === 'computer') return { ...d, seats: put({ ...seat, co: stepIn(['', ...coChoices(map.rules.base)], seat.co, dir) }) };
  if (field !== 'who' || i === d.you) return d;
  const who = stepIn(WHO, whoOf(d, i), dir);
  // The host plays exactly one army: taking another one gives the first back to a person.
  if (who === 'you') return { you: i, seats: d.seats.map((x, k) => (k === i ? { ...x, by: 'human' } : x)) };
  return { ...d, seats: put({ ...seat, by: who }) };
}

/** The line of the New battle window: how many people and computers play, and on how many teams. */
export function seatsSummary(d: SeatsDraft): string {
  const parts = [t('match.seats.humans', { n: humanCount(d) })];
  if (computerCount(d)) parts.push(t('match.seats.computers', { n: computerCount(d) }));
  return parts.join(' · ');
}

const whoText = (who: Who) => t(`match.seats.who.${who}`);
const issueText = (issue: SeatsIssue) => t(`match.seats.issue.${issue}`);

/** The rule a draft breaks, said as a dimmed line (nothing when the plan is fine). */
export const issueLines = (d: SeatsDraft): FormLine[] => {
  const issue = seatsIssue(d);
  return issue ? [{ kind: 'text', html: `<p class="ew-ptext ew-status">${esc(issueText(issue))}</p>` }] : [];
};

/** The Armies window: one block per army, its player, team and (computer) CO; Done goes back to the New battle window. */
export function seatsSpec(d: SeatsDraft, map: MapDef, armyColor: (army: string) => number, status: string): FormSpec {
  const lines: FormLine[] = [{ kind: 'text', html: `<p class="ew-ptext">${esc(t('match.seats.hint'))}</p>` }, ...issueLines(d)];
  d.seats.forEach((s, i) => {
    const army = map.players[i]?.army ?? '';
    lines.push({ kind: 'text', html: `<p class="ew-pname"><span class="ew-army" style="--army:${hex(armyColor(army))}">${esc(armyName(army))}</span></p>` });
    lines.push({ kind: 'pick', id: `who:${i}`, label: t('match.seats.player'), value: whoText(whoOf(d, i)) });
    lines.push({ kind: 'pick', id: `team:${i}`, label: t('match.seats.team'), value: t('match.seats.teamN', { n: s.team + 1 }) });
    if (s.by === 'computer') lines.push({ kind: 'pick', id: `co:${i}`, label: t('match.seats.co'), value: s.co ? coLabel(s.co) : t('match.seats.mapCo') });
  });
  const first = d.seats.findIndex((_, i) => i !== d.you);
  return { title: t('match.seats.title'), lines, buttons: [{ id: 'seatsDone', label: t('match.seats.done'), primary: true }], status, ...(first >= 0 ? { focus: `who:${first}` } : {}) };
}
