import { GAME_RULES, resolveRuleset, type GameId, type Ruleset } from '@awm/engine';
import { AI_REVISION } from '@awm/ai';
import { rulesFor } from '../../game.js';
import type { Checked } from '../../validate.js';
import { newSeat, seatsOf, type MatchDraw } from '../lobby.js';
import { checkKnownCos } from '../maps.js';
import type { MatchNotice, MatchPreview, MatchSettings, Seat } from '../types.js';
import { sameFingerprint } from './fingerprint.js';
import { checkPlanCos } from './plan.js';
import { startProgress } from './walk.js';
import type { DeviceRecord, DeviceRecordSource, DeviceSetup, DeviceUpdate, MapFingerprint, SeatPlan } from './types.js';

/**
 * A battle between devices before it starts (docs/MATCHES.md § 13.3): made by its creator in the
 * human seat they chose, filled through the invitation, started when the last human seat is taken
 * (computer seats are never free). Pure: the server draws the id, the seed and the invitation code.
 */

/** The COs a battle's rules know: its map's (a shared map) or the base game's (a ROM's map, which the server does not hold). */
function cosOf(source: DeviceRecordSource, base: GameId): Ruleset['cos'] {
  return ('map' in source ? rulesFor(source.map, base).rules : resolveRuleset({ base }, GAME_RULES)).cos;
}

/** The army of every seat: a shared map's own, else the ones the ROM's device sent. */
function armiesOf(source: DeviceRecordSource, sent: readonly string[] | undefined): string[] | null {
  if ('map' in source) return source.map.players.map((p) => p.army);
  return sent?.length ? [...sent] : null;
}

/**
 * A new battle between devices, its creator in human seat `seat`. Reasons: `armies` (a ROM's
 * device sent none), `plan` (not one seat per army), `seat` (not a human seat), `base` (a ROM map
 * plays by its own game), `co` (a CO the rules do not know, the creator's or a computer seat's).
 */
export function createDevicesMatch(
  draw: MatchDraw,
  user: string,
  source: DeviceRecordSource,
  plan: SeatPlan,
  seat: Seat,
  settings: MatchSettings,
  base: GameId,
  sentArmies: readonly string[] | undefined,
  co: string | null,
  tagCo: string | null,
): Checked<DeviceRecord> {
  const armies = armiesOf(source, sentArmies);
  if (!armies) return { ok: false, reason: 'armies' };
  if (plan.length !== armies.length) return { ok: false, reason: 'plan' };
  if (plan[seat]?.by !== 'human') return { ok: false, reason: 'seat' };
  if ('rom' in source && source.rom.game !== base) return { ok: false, reason: 'base' };
  const cos = cosOf(source, base);
  if (checkKnownCos(cos, co, tagCo) || checkPlanCos(plan, cos)) return { ok: false, reason: 'co' };
  const setup: DeviceSetup = { source, plan, settings, base, armies, seed: draw.seed, aiRevision: AI_REVISION };
  return {
    ok: true,
    value: {
      id: draw.id,
      mapId: 'map' in source ? source.mapId : null,
      setup,
      seats: plan.map((_, i) => (i === seat ? newSeat(user, co, tagCo) : null)),
      inviteHash: draw.inviteHash,
      seq: 0,
      progress: null,
      last: null,
    },
  };
}

/** What an invitation shows of an open battle between devices: as a server-refereed one's, plus its kind, the ROM map's fingerprint and the plan. */
export function devicesPreview(r: DeviceRecord, creator: string | null): MatchPreview {
  const { source, plan, base } = r.setup;
  return {
    mapName: 'map' in source ? source.map.name : '',
    base,
    creator,
    taken: r.seats.filter((s) => s !== null).length,
    seats: plan.filter((s) => s.by === 'human').length,
    kind: 'devices',
    ...('rom' in source ? { fingerprint: source.rom } : {}),
    plan,
  };
}

/** The first human seat still free, in seat order. */
const freeSeat = (r: DeviceRecord): number => r.setup.plan.findIndex((s, i) => s.by === 'human' && r.seats[i] === null);

/** Why a player cannot take a seat of the battle now: it `started` (or every human seat is taken), or they are `joined` already. */
export function devicesJoinRefusal(r: DeviceRecord, user: string, opts: { multiSeat?: boolean } = {}): 'started' | 'joined' | null {
  if (r.progress || freeSeat(r) < 0) return 'started';
  return !opts.multiSeat && seatsOf(r, user).length ? 'joined' : null;
}

/**
 * A player takes the first free human seat. Reasons: `started` (or every human seat is taken),
 * `joined` when they hold one already (unless `multiSeat`), `fingerprint` (a ROM map: missing or
 * not the battle's: their device must own the same map), `co`. The battle starts when the last
 * human seat is taken, and the human whose chunk comes first gets told.
 */
export function joinDevicesMatch(
  r: DeviceRecord,
  user: string,
  co: string | null,
  tagCo: string | null,
  fingerprint: MapFingerprint | null | undefined,
  opts: { multiSeat?: boolean } = {},
): Checked<DeviceUpdate> {
  const refused = devicesJoinRefusal(r, user, opts);
  if (refused) return { ok: false, reason: refused };
  const free = freeSeat(r);
  const { source, base, plan } = r.setup;
  if ('rom' in source && !(fingerprint && sameFingerprint(fingerprint, source.rom))) return { ok: false, reason: 'fingerprint' };
  if (checkKnownCos(cosOf(source, base), co, tagCo)) return { ok: false, reason: 'co' };
  const seats = r.seats.map((s, i) => (i === free ? newSeat(user, co, tagCo) : s));
  const notify: MatchNotice[] = seats.flatMap((s, seat) => (s && s.user !== user ? [{ seat, kind: 'joined' as const }] : []));
  const record: DeviceRecord = { ...r, seats };
  if (seats.some((s, i) => s === null && plan[i]?.by === 'human')) return { ok: true, value: { record, entry: null, notify, reply: null } };
  const progress = startProgress(plan);
  if (progress.current !== null && seats[progress.current]?.user !== user) notify.push({ seat: progress.current, kind: 'turn' });
  return { ok: true, value: { record: { ...record, progress }, entry: null, notify, reply: null } };
}
