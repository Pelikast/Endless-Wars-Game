import type { UnitLabel } from '../game/service.js';
import { t } from '../i18n/index.js';
import type { BoardView } from '../render/board.js';
import type { Camera } from '../render/camera.js';
import { LABEL_FRAMES, labelAnimation } from '../render/unit-labels.js';
import { app } from './context.js';

const TEXT = { trap: 'hints.trapped', supply: 'actions.supply', repair: 'actions.repair' } as const;

/**
 * Pops up the labels of an action (`unitLabels`) one after the other (the game serves one unit at a time),
 * each with the end of its count's sound; a unit on the right half of the screen gets the
 * label that points left (`ZoomSprite_LoadGraphics`).
 */
export function playLabels(board: BoardView, camera: Camera, labels: readonly UnitLabel[], sound: (use: string) => void): void {
  const kit = app.battleKit?.labels;
  let delay = 0;
  for (const l of labels) {
    const left = camera.x + (l.x + 0.5) * camera.tile >= camera.viewW / 2;
    const anim = labelAnimation(kit, l.kind, left, t(TEXT[l.kind]));
    board.effects.play(anim, [l.x, l.y], delay, null, l.kind === 'trap' ? undefined : () => sound('money:stop'));
    delay += LABEL_FRAMES[l.kind];
  }
}
