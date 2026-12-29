import { Container } from 'pixi.js';
import type { Tile } from '@awm/ai';
import type { Unit } from '@awm/engine';
import type { WalkHeading } from '@awm/rom';
import type { ghostOf } from '../game/modes.js';
import { looksRight } from './army-sides.js';
import { headingOf, lastHeading, restingHeading } from './heading.js';

const MOVE_MS_PER_TILE = 70;

/** How long a walk of `tiles` steps lasts on the board. */
export const walkMs = (tiles: number): number => tiles * MOVE_MS_PER_TILE;

/** A walking drawing on the board, made for one heading at one tile size. */
interface Walker {
  id: number;
  heading: WalkHeading;
  size: number;
  view: Container | null;
}

/**
 * A unit with no place on the board once its move is played (gone out of sight, only crossing it,
 * loaded, joined): it walks as it was, with a drawing of its own made for the walk, then goes.
 */
export interface Passer {
  unit: Unit;
  view: Container;
}

interface Walk {
  points: Tile[];
  t: number;
  walker: Walker | null;
  passer: Passer | null;
}

/**
 * Shows unit `id` once it has walked `steps` steps of `points` (0: at rest): `view`, or another
 * one made in its place when the unit turns round (`sideAlong`).
 */
export type Turn = (id: number, view: Container, passer: Unit | null, points: readonly Tile[], steps: number) => Container;

/** Position and heading at `t` ms along a path of neighbouring tiles. */
export function pathPoint(points: readonly Tile[], t: number): { x: number; y: number; heading: WalkHeading; done: boolean } {
  const segs = points.length - 1;
  const pos = Math.max(0, Math.min(segs, t / walkMs(1)));
  const i = Math.max(0, Math.min(segs - 1, Math.floor(pos)));
  const f = pos - i;
  const [ax, ay] = points[i] ?? [0, 0];
  const [bx, by] = points[i + 1] ?? [ax, ay];
  return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, heading: headingOf(bx - ax, by - ay), done: pos >= segs };
}

/** A unit walking on the spot, on tile `at`. */
export interface March {
  id: number;
  heading: WalkHeading;
  at: Tile;
}

/**
 * Who walks on the spot, and which way: the selected unit, turned to its resting side; while its
 * order is being chosen (`ghost`), a unit that `holds` its heading (AW1 and AW2, seen in the
 * emulator) goes on walking where it arrived, the way of its last step, sideways if it did not move.
 */
export function marchOf(selected: Unit | undefined, ghost: ReturnType<typeof ghostOf>, holds: (unit: Unit) => boolean, sides: readonly boolean[]): March | null {
  const resting = (unit: Unit) => restingHeading(looksRight(sides, unit.owner));
  if (ghost && holds(ghost.unit)) {
    const { unit, x, y, path } = ghost;
    return { id: unit.id, heading: lastHeading([unit.x, unit.y], path) ?? resting(unit), at: [x, y] };
  }
  return selected ? { id: selected.id, heading: resting(selected), at: [selected.x, selected.y] } : null;
}

/**
 * Units moving along their paths: each one walks with the theme's drawing for the heading of the
 * step it is on (Dual Strike's UnitShowTask frames), or its resting view slides when the theme has
 * none (built-in drawings, older kits), turned to the side it goes (`turn`). The selected unit
 * marches on the spot, as the show task Dual Strike makes on selection does (map_cursor_select_tile).
 */
export class UnitWalks {
  readonly layer = new Container();
  private walks = new Map<number, Walk>();
  private marching: { id: number; walker: Walker } | null = null;

  /** The walker shown for each unit walking or marching on the spot, by id (`BoardView.scene`). */
  readonly views = new Map<number, Container>();

  /** `draw` makes the walking drawing of a unit (a passer's own, else the board's), or null when there is none. */
  constructor(
    private draw: (id: number, heading: WalkHeading, size: number, passer: Unit | null) => Container | null,
    private turn: Turn = (_id, view) => view,
  ) {}

  /**
   * Walks unit `id` along `points` after `delay` tiles' time, hidden until then (a unit dropped once its
   * transport arrives); a `passer` walks with its own drawing, destroyed when the walk ends.
   */
  start(id: number, points: Tile[], delay = 0, passer: Passer | null = null): void {
    this.stop(id);
    this.walks.set(id, { points, t: -walkMs(delay), walker: null, passer });
  }

  /** Stops unit `id`'s walk (the order that set it going was refused): it shows where it rests. */
  stop(id: number): void {
    const w = this.walks.get(id);
    if (!w) return;
    this.end(w);
    this.walks.delete(id);
  }

  /** Tiles' time left of unit `id`'s walk (0 when it is not walking). */
  left(id: number): number {
    const w = this.walks.get(id);
    return w ? Math.max(0, w.points.length - 1 - w.t / walkMs(1)) : 0;
  }

  /** True while a unit is on its way. */
  get busy(): boolean {
    return this.walks.size > 0;
  }

  /** Stops every walk at once (the move was taken back): the units show where they rest. */
  clear(): void {
    for (const w of this.walks.values()) this.end(w);
    this.walks.clear();
  }

  /**
   * Moves the walking units by `dt` ms. `views` are the resting views of the units drawn on the
   * board (a unit without one is hidden, and stays so); a view is hidden while its walker shows.
   */
  step(dt: number, size: number, views: ReadonlyMap<number, Container>, standing: March | null): void {
    for (const [id, w] of this.walks) {
      w.t += dt;
      const view = w.passer?.view ?? views.get(id);
      if (w.t < 0) {
        if (view) view.visible = false;
        continue;
      }
      const p = pathPoint(w.points, w.t);
      if (p.done && w.passer) {
        this.end(w);
        this.walks.delete(id);
        continue;
      }
      if (p.done || !view) {
        this.drop(w.walker);
        w.walker = null;
        if (p.done) this.walks.delete(id);
        if (!view) continue;
        const rest = p.done ? this.turn(id, view, null, w.points, 0) : view;
        rest.visible = true;
        rest.position.set(Math.round(p.x * size), Math.round(p.y * size));
        continue;
      }
      w.walker = this.walker(id, p.heading, size, w.walker, w.passer?.unit ?? null);
      let shown = view;
      if (!w.walker.view) {
        const step = Math.min(w.points.length - 1, Math.floor(w.t / walkMs(1)) + 1);
        shown = this.turn(id, view, w.passer?.unit ?? null, w.points, step);
        if (w.passer) w.passer.view = shown;
      }
      this.place(w.walker, shown, p.x * size, p.y * size);
    }
    const march = standing && !this.walks.has(standing.id) ? standing : null;
    const view = march && views.get(march.id);
    if (!march || !view) {
      // Not one that now walks its path: its walk has just hidden it.
      if (this.marching && !this.walks.has(this.marching.id)) this.show(views.get(this.marching.id));
      this.drop(this.marching?.walker ?? null);
      this.marching = null;
      return;
    }
    if (this.marching && this.marching.id !== march.id) {
      this.show(views.get(this.marching.id));
      this.drop(this.marching.walker);
      this.marching = null;
    }
    const walker = this.walker(march.id, march.heading, size, this.marching?.walker ?? null, null);
    this.marching = { id: march.id, walker };
    this.place(walker, view, march.at[0] * size, march.at[1] * size);
  }

  /** The walker for a heading and size, made anew when they changed. */
  private walker(id: number, heading: WalkHeading, size: number, old: Walker | null, passer: Unit | null): Walker {
    if (old && old.heading === heading && old.size === size) return old;
    this.drop(old);
    const view = this.draw(id, heading, size, passer);
    if (view) this.views.set(id, this.layer.addChild(view));
    return { id, heading, size, view };
  }

  /** Puts the walker at (x, y) pixels, hiding the resting view; without a walker the view slides there. */
  private place(walker: Walker, view: Container, x: number, y: number): void {
    const target = walker.view ?? view;
    view.visible = !walker.view;
    target.position.set(Math.round(x), Math.round(y));
  }

  private show(view: Container | undefined): void {
    if (view) view.visible = true;
  }

  /** A walk's drawings go: its walker, and a passer's own view. */
  private end(w: Walk): void {
    this.drop(w.walker);
    w.walker = null;
    w.passer?.view.destroy({ children: true });
  }

  private drop(walker: Walker | null): void {
    if (!walker?.view) return;
    if (this.views.get(walker.id) === walker.view) this.views.delete(walker.id);
    walker.view.destroy({ children: true });
  }
}
