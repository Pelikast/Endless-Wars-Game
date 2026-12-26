import { pathTo, tileIndex, unitById, type GameState, type Unit } from '@awm/engine';
import type { Moves, Tile } from '@awm/ai';

/** The states of the player's side of a turn (`Controller.mode`): what is selected, which menu is open, the move waiting for its order. */

/** `unload`: the menu back after a drop, for the units still aboard. */
type MenuKind = 'actions' | 'unload' | 'build' | 'main';

export interface MenuItem {
  id: string;
  enabled: boolean;
  /** The carried unit the entry drops. */
  cargo?: number;
  /** Price, for the build menu. */
  cost?: number;
  /** Message key of the entry's help line (what Undo and Restart do, why Undo is not offered). */
  note?: string;
}

export interface Menu {
  kind: MenuKind;
  items: MenuItem[];
  index: number;
  /** Factory tile, for the build menu. */
  at?: Tile;
}

/** A move chosen but not played yet: the engine gets it with its follow-up action. */
export interface Pending {
  unit: number;
  x: number;
  y: number;
  path: Tile[];
  drops: { unit: number; x: number; y: number }[];
}

type TargetPurpose = 'attack' | 'drop' | 'repair' | 'launch';

export type Mode =
  | { kind: 'turnStart' }
  /** The computer plays this turn: inputs only move the camera. */
  | { kind: 'ai' }
  /** A battle's order is with its server (`MatchSession`): inputs wait for its answer. */
  | { kind: 'pending' }
  /** A battle's other seats play: their steps are presented as they come, inputs only move the camera. */
  | { kind: 'remote' }
  | { kind: 'idle' }
  /** A unit of the player to move, with its move range (blue): the games' A on it. */
  | ({ kind: 'selected'; unit: number } & Moves)
  /** Anyone else's unit and its move range, only looked at: the games show it on A too. */
  | ({ kind: 'inspect'; unit: number } & Moves)
  /** A unit's fire range (red) while the press that asked for it is held: the games' B (`fireRange`). */
  | { kind: 'range'; unit: number; fire: Set<number> }
  /** A structure's next shot (red) or heal (green) zone, like a unit's range. */
  | { kind: 'structure'; id: number; fire: Set<number>; heal: Set<number> }
  | { kind: 'menu'; menu: Menu; pending?: Pending }
  | { kind: 'target'; purpose: TargetPurpose; tiles: Tile[]; pending: Pending; cargo?: number }
  | { kind: 'gameOver' };

/** The move a menu or a target pick is about, if any. */
export const pendingOf = (mode: Mode): Pending | undefined => (mode.kind === 'menu' || mode.kind === 'target' ? mode.pending : undefined);

/** Someone else plays (the computer, a battle's other seats) or the server has the order: the inputs only move the camera. */
export const isWatching = (mode: Mode): boolean => mode.kind === 'ai' || mode.kind === 'pending' || mode.kind === 'remote';

/** Nothing is chosen, only looked at: the modes from which the game menu, a power or the next unit can be called. */
export const isBrowsing = (mode: Mode): boolean => mode.kind === 'idle' || mode.kind === 'inspect' || mode.kind === 'range' || mode.kind === 'structure';

/** The unit being moved, where it stands for now (shown there before the move is played) and the way there. */
export function ghostOf(s: GameState, mode: Mode): { unit: Unit; x: number; y: number; path: Tile[] } | null {
  const p = pendingOf(mode);
  const unit = p && unitById(s, p.unit);
  return p && unit ? { unit, x: p.x, y: p.y, path: p.path } : null;
}

/** The units given their drop tile by the order being chosen, as they will stand there once it is played. */
export function droppedGhosts(s: GameState, mode: Mode): Unit[] {
  return (pendingOf(mode)?.drops ?? []).flatMap((d) => {
    const u = unitById(s, d.unit);
    return u ? [{ ...u, x: d.x, y: d.y, carriedBy: null, done: true }] : [];
  });
}

/** Path preview from the selected unit to the cursor, or of the move waiting for its order. */
export function previewPath(s: GameState, mode: Mode, cursor: Tile): Tile[] | null {
  if (mode.kind === 'selected') {
    const idx = tileIndex(s, cursor[0], cursor[1]);
    return mode.ends.has(idx) ? pathTo(s, mode.reach, idx) : null;
  }
  return pendingOf(mode)?.path ?? null;
}
