import type { Tile } from '@awm/ai';
import type { Camera, ScreenRect } from '../render/camera.js';
import type { GameUI } from '../ui/game/game-ui.js';
import type { BoardDisplay } from './board-display.js';

/** What the lift needs of the board's view. */
export interface LiftedView {
  /** The height of the screen the board is drawn on. */
  height(): number;
  tileRect(x: number, y: number): ScreenRect;
  /** Scrolls just enough to show the tile. */
  show(x: number, y: number): void;
  /** Keeps `px` clear at the bottom of the board's view (0: only what the interface always keeps). */
  keepClear(px: number): void;
}

/**
 * A phone held upright shows menus and the target's forecast as a sheet across the bottom, where
 * the thumb is, and the sheet has nowhere else to go: when it would hide the unit about to act or
 * what it can pick, the board moves up from under it instead, and comes back when the sheet closes.
 * A board the sheet hides nothing of stays where the player left it.
 */
export class SheetLift {
  /** The height kept clear for the sheet (0: the board is not lifted). */
  height = 0;
  private sheet = 0;
  private version = -1;

  constructor(private view: LiftedView) {}

  /**
   * Called each frame. `sheet`: the height of the open sheet (0: none, or a panel that moves by
   * itself); `tiles` lists what must stay in sight, the last ones first served, and is read again
   * when `version` changes.
   */
  step(sheet: number, version: number, tiles: () => Tile[]): void {
    if (!sheet) {
      if (this.height) this.view.keepClear((this.height = 0));
      this.sheet = 0;
      return;
    }
    if (sheet === this.sheet && version === this.version) return;
    this.sheet = sheet;
    this.version = version;
    const list = tiles();
    const edge = this.view.height() - sheet;
    if (!this.height && !list.some(([x, y]) => this.view.tileRect(x, y).bottom > edge)) return;
    this.view.keepClear((this.height = sheet));
    for (const [x, y] of list) this.view.show(x, y);
  }
}

/** The lift of a game's board, flat or HD-2D: the camera's bottom inset holds the sheet, over the tile card's. */
export function boardLift(camera: Camera, display: BoardDisplay, ui: GameUI): SheetLift {
  return new SheetLift({
    height: () => camera.viewH,
    tileRect: (x, y) => display.tileRect(x, y),
    // Half a tile of ground around it: the unit does not touch the sheet.
    show: (x, y) => display.ensureVisible(x, y, 0.5),
    keepClear: (px) => {
      camera.insetBottom = Math.max(ui.insets().bottom, px);
      camera.clamp();
    },
  });
}
