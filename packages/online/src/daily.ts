/**
 * The challenge of the day: a shared map with a day (`maps.daily_on`, migration 20261227120000), open to
 * everyone at once from 4:00 in Paris that day, played by one person against the computer with the map's
 * own COs.
 */
import type { MapDef } from '@awm/engine';
import { checkPublish, isKnownCo, type Checked } from './validate.js';
import { rulesFor } from './game.js';

/** The hour a day's challenge opens at, on the clocks of `CHALLENGE_ZONE` (the database's `daily_opening`). */
const OPENING_HOUR = 4;
const CHALLENGE_ZONE = 'Europe/Paris';
const HOUR_MS = 3600_000;

const zoneClock = new Intl.DateTimeFormat('en-US', {
  timeZone: CHALLENGE_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** What the zone's clocks show at the instant `at`, written as if it were a UTC instant. */
function zoneWall(at: number): number {
  const part = Object.fromEntries(zoneClock.formatToParts(at).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second);
}

const dayOf = (wall: number): string => new Date(wall).toISOString().slice(0, 10);

/** A day written 'YYYY-MM-DD', one the calendar has. */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v);
  return !Number.isNaN(t) && dayOf(t) === v;
}

/** The day `n` days after `day`. */
export const addDays = (day: string, n: number): string => dayOf(Date.parse(day) + n * 24 * HOUR_MS);

/** The day of the challenge current at `now`: the zone's date, the one before until the opening hour. */
export const challengeDay = (now: Date): string => dayOf(zoneWall(now.getTime()) - OPENING_HOUR * HOUR_MS);

/** The instant the challenge of `day` opens. */
export function challengeOpening(day: string): Date {
  // The wall time read as UTC, then moved back by the zone's offset there: the clocks change at 1:00 UTC, before any opening.
  const wall = Date.parse(day) + OPENING_HOUR * HOUR_MS;
  return new Date(wall - (zoneWall(wall) - wall));
}

/** When the challenge after the current one opens. */
export const nextOpening = (now: Date): Date => challengeOpening(addDays(challengeDay(now), 1));

export const challengeIsOpen = (day: string, now: Date): boolean => challengeOpening(day).getTime() <= now.getTime();

/**
 * A map that can be a challenge: what a published map must pass (`checkPublish`), one person (army 1)
 * against one computer (army 2), and a CO the rules know for each (partners too, when set).
 */
export function checkChallenge(map: unknown): Checked<MapDef> {
  const checked = checkPublish(map);
  if (!checked.ok) return checked;
  const { players, rules } = checked.value;
  const [person, computer] = players;
  if (players.length !== 2 || !person || !computer || person.ai || !computer.ai) return { ok: false, reason: 'challenge.players' };
  const { cos } = rulesFor(checked.value, rules.base).rules;
  const known = players.every((p) => isKnownCo(cos, p.co) && (p.tagCo === undefined || isKnownCo(cos, p.tagCo)));
  return known ? checked : { ok: false, reason: 'challenge.co' };
}
