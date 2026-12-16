import { ARMY_ORDER } from '@awm/rom';
import type { GameSession } from '../game/session.js';
import { t } from '../i18n/index.js';
import { DayScene } from '../render/day-scene.js';
import { drawnDayPictures, romDayPictures } from '../render/day/pictures.js';
import { app } from './context.js';
import type { Show } from './show.js';

/** The "DAY N" banner of the turn that starts: Dual Strike's when its battle kit has it, ours otherwise. */
export function dayShow(session: GameSession): Show {
  const s = session.state;
  const army = Math.max(0, ARMY_ORDER.indexOf(s.players[s.current]?.army ?? ''));
  const kit = app.battleKit?.day;
  const pictures = (kit && romDayPictures(kit, army, s.day)) || drawnDayPictures(army, t('turn.title', { day: s.day }));
  return new DayScene(pictures);
}
