import type { Tile } from '@awm/ai';
import type { Camera, ScreenRect } from '../render/camera.js';
import type { GameUI } from '../ui/game/game-ui.js';
import type { BoardDisplay } from './board-display.js';

/** What the lift needs of the board's view. */
export interface LiftedView {
  /** The height of the screen the board is drawn on. */
  height(): number;
  tileRect(x: number, y: number): ScreenRect;
  /** Where the map's top-left corner is on the screen, in tiles. */
  where(): [number, number];
  /** Scrolls just enough to show the tile. */
  show(x: number, y: number): void;
  /** Keeps `px` clear for the sheet at the bottom of the board's view. */
  keepClear(px: number): void;
  /** Gives the sheet's room back to the board and moves it by (dx, dy) tiles. */
  release(dx: number, dy: number): void;
}

/**
 * A phone held upright shows menus and the target's forecast as a sheet across the bottom, where
 * the thumb is, and the sheet has nowhere else to go: when it would hide a tile the player has to
 * touch (the unit about to act, the targets it can pick), the board moves up from under it
 * instead, and comes back when the sheet closes. A menu moves nothing: what it hides is not needed
 * to choose in it. A board the sheet hides nothing of stays where the player left it.
 */
export class SheetLift {
  /** The height kept clear for the sheet (0: the board is not lifted). */
  height = 0;
  private sheet = 0;
  private version = -1;
  /**
   * How far the board moved by itself under the sheet (tiles). It is moved back by as much when
   * the sheet closes: the board's own limits, which let a corner rest in the middle of the screen,
   * would leave it up there. What the player panned meanwhile stays.
   */
  private readonly moved: [number, number] = [0, 0];

  constructor(private view: LiftedView) {}

  /** Runs a move the view makes by itself and counts how far the board went. */
  private count(move: () => void): void {
    const from = this.view.where();
    move();
    const to = this.view.where();
    this.moved[0] += to[0] - from[0];
    this.moved[1] += to[1] - from[1];
  }

  /**
   * The view goes to the cursor (the target Fire starts on). Under a sheet `sheet` tall that move
   * is given back with the lift's own, or the board would end the order a little off its place.
   */
  follow(sheet: number, move: () => void): void {
    if (sheet) this.count(move);
    else move();
  }

  /**
   * Called each frame. `sheet`: the height of the open sheet (0: none, or a panel that moves by
   * itself); `tiles` lists what must stay in sight (nothing: the board stays as it is), the last
   * ones first served, and is read again when `version` changes.
   */
  step(sheet: number, version: number, tiles: () => Tile[]): void {
    if (!sheet) {
      if (this.height || this.moved[0] || this.moved[1]) {
        this.height = 0;
        this.view.release(-this.moved[0], -this.moved[1]);
        this.moved[0] = this.moved[1] = 0;
      }
      this.sheet = 0;
      return;
    }
    if (sheet === this.sheet && version === this.version) return;
    this.sheet = sheet;
    this.version = version;
    const list = tiles();
    const edge = this.view.height() - sheet;
    if (!this.height && !list.some(([x, y]) => this.view.tileRect(x, y).bottom > edge)) return;
    this.count(() => {
      this.view.keepClear((this.height = sheet));
      for (const [x, y] of list) this.view.show(x, y);
    });
  }
}

/** The lift of a game's board, flat or HD-2D: the camera's bottom inset holds the sheet, over the tile card's. */
export function boardLift(camera: Camera, display: BoardDisplay, ui: GameUI): SheetLift {
  return new SheetLift({
    height: () => camera.viewH,
    tileRect: (x, y) => display.tileRect(x, y),
    where: () => [camera.x / camera.tile, camera.y / camera.tile],
    // Half a tile of ground around it: the unit does not touch the sheet.
    show: (x, y) => display.ensureVisible(x, y, 0.5),
    keepClear: (px) => {
      camera.insetBottom = Math.max(ui.insets().bottom, px);
      camera.clamp();
    },
    release: (dx, dy) => {
      camera.insetBottom = ui.insets().bottom;
      camera.pan(dx * camera.tile, dy * camera.tile);
    },
  });
}
