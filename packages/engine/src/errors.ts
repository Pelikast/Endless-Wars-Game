/**
 * An action the rules refuse (not your turn, unit already acted, path blocked...).
 * It can be thrown after the state was partly changed (a move refused for its
 * follow-up has already walked the unit), so callers play actions on a copy or
 * roll back: see `playAction` in packages/online and the web client's session.
 */
export class ActionError extends Error {}

export function fail(msg: string): never {
  throw new ActionError(msg);
}
