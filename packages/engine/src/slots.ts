import type { PlayerIndex } from './ids.js';
import { playerAt, type GameState, type Unit } from './state.js';

/**
 * AW1's unit slots. The cartridge keeps each army's units in a fixed table
 * and its computer walks it in slot order: a new unit takes the first free
 * slot (FindFreeUnitSlot 0x080240C0). `GameState.units` keeps each army's
 * units in ascending slot order, so walking it walks the slots. A removed
 * unit only has its type cleared there, so its transport request stays in
 * the slot until InitUnit (0x080241B0) reuses it: `Player.gbaDeadRides`.
 */

/** Numbers an army that has no slots yet (a game saved before them) by its present order. */
function numberArmy(s: GameState, owner: PlayerIndex): void {
  let n = 0;
  for (const u of s.units) if (u.owner === owner) u.slot ??= ++n;
}

/** Puts a new unit in its army's first free slot (past the cartridge's 50 when a script needs more). */
export function addInSlot(s: GameState, u: Unit): void {
  numberArmy(s, u.owner);
  const taken = new Set(s.units.filter((o) => o.owner === u.owner).map((o) => o.slot));
  let slot = 1;
  while (taken.has(slot)) slot++;
  u.slot = slot;
  const after = s.units.findIndex((o) => o.owner === u.owner && o.slot! > slot);
  s.units.splice(after < 0 ? s.units.length : after, 0, u);
  const p = s.players[u.owner];
  if (p?.gbaDeadRides) p.gbaDeadRides = p.gbaDeadRides.filter((d) => d.slot !== slot);
}

/** Call as a unit leaves the board: its pending request stays in the slot, where it stood (a carried one: its boarding tile). */
export function keepDeadRide(s: GameState, u: Unit): void {
  if (!u.aiRide) return;
  numberArmy(s, u.owner);
  const p = playerAt(s, u.owner);
  p.gbaDeadRides = [...(p.gbaDeadRides ?? []), { id: u.id, slot: u.slot!, x: u.x, y: u.y, ride: u.aiRide }];
}

/**
 * AW1's join keeps the moving unit and erases the standing one (0x08026470).
 * The engine keeps the standing unit's id, so it takes the mover's slot and
 * the computer's memory held in the mover, and the mover leaves the board.
 */
export function joinInMoversSlot(s: GameState, mover: Unit, standing: Unit): void {
  numberArmy(s, mover.owner);
  keepDeadRide(s, standing);
  standing.slot = mover.slot!;
  delete standing.aiRide;
  delete standing.aiService;
  delete standing.aiReserved;
  if (mover.aiReserved !== undefined) standing.aiReserved = mover.aiReserved;
  if (mover.aiRide) standing.aiRide = mover.aiRide;
  if (mover.aiService) standing.aiService = mover.aiService;
  s.units = s.units.flatMap((x) => (x === standing ? [] : x === mover ? [standing] : [x]));
}
