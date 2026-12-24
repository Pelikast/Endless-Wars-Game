import type { Container } from 'pixi.js';
import type { Unit } from '@awm/engine';

/**
 * The units' resting views and the side each one looks to: a view is made anew only when its
 * unit turns round (never every frame), and only its picture mirrors, not its badges.
 */
export class UnitSides {
  private readonly sides = new WeakMap<Container, boolean>();

  constructor(private readonly draw: (unit: Unit, faceRight: boolean, size: number) => Container) {}

  make(unit: Unit, faceRight: boolean, size: number): Container {
    const view = this.draw(unit, faceRight, size);
    this.sides.set(view, faceRight);
    return view;
  }

  /** `view` of `unit` looking to `faceRight`: itself, or a new one in its place among its siblings. */
  face(view: Container, unit: Unit, faceRight: boolean, size: number): Container {
    const parent = view.parent;
    if (!parent || this.sides.get(view) === faceRight) return view;
    const next = parent.addChildAt(this.make(unit, faceRight, size), parent.getChildIndex(view));
    next.position.copyFrom(view.position);
    next.visible = view.visible;
    view.destroy({ children: true });
    return next;
  }
}
