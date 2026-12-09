import type { Tile } from '@awm/ai';
import type { UnitRange } from './unit-range.js';

/** The states of the player's side of a turn (`Controller.mode`): what is selected, which menu is open, the move waiting for its order. */

type MenuKind = 'actions' | 'unloadPick' | 'unloadMore' | 'build' | 'main';

export interface MenuItem {
  id: string;
  enabled: boolean;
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
  | { kind: 'idle' }
  | ({ kind: 'selected'; unit: number } & UnitRange)
  | ({ kind: 'inspect'; unit: number } & UnitRange)
  /** A structure's next shot (red) or heal (green) zone, like a unit's range. */
  | { kind: 'structure'; id: number; fire: Set<number>; heal: Set<number> }
  | { kind: 'menu'; menu: Menu; pending?: Pending }
  | { kind: 'target'; purpose: TargetPurpose; tiles: Tile[]; pending: Pending; cargo?: number }
  | { kind: 'gameOver' };

/** The move a menu or a target pick is about, if any. */
export const pendingOf = (mode: Mode): Pending | undefined => (mode.kind === 'menu' || mode.kind === 'target' ? mode.pending : undefined);

/** Nothing is chosen, only looked at: the modes from which the game menu, a power or the next unit can be called. */
export const isBrowsing = (mode: Mode): boolean => mode.kind === 'idle' || mode.kind === 'inspect' || mode.kind === 'structure';
