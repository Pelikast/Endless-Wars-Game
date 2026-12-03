import type { Action } from '@awm/engine';
import { t } from '../i18n/index.js';
import { online } from '../online/client.js';
import { loadRecords, saveRecords } from '../records.js';
import { MAX_SAVE_FILE_BYTES, readSaveFile, saveFileName, saveFileText } from '../saves/file.js';
import { DeviceSlots } from '../saves/local.js';
import { mergeRecords } from '../saves/reconcile.js';
import { CloudSync } from '../saves/sync.js';
import { loadGame, saveGame } from '../settings.js';
import { downloadJson } from '../ui/dom.js';
import type { SaveCommand, SavesView } from '../ui/options-saves.js';
import { app } from './context.js';
import { reportProblem } from './problem-report.js';

/**
 * The app's cloud saves: one `CloudSync` on the device's slots, reconciled at
 * start, at each sign-in and when the network returns; the game screen and the
 * mission records say when they saved; Options exports and imports save files.
 */

let sync: CloudSync | null = null;
/** The last export or import's message in Options. */
let message: SavesView['message'] = null;

function cloud(): CloudSync {
  sync ??= new CloudSync({
    service: online,
    slots: new DeviceSlots(),
    playing: () => app.screens.game !== null,
    online: () => navigator.onLine !== false,
  });
  return sync;
}

/** Starts the cloud saves (once, at boot). */
export function startCloudSaves(): void {
  const s = cloud();
  s.onChange(() => app.screens.options?.render());
  online().onUserChange(() => s.sync());
  window.addEventListener('online', () => s.sync());
  window.addEventListener('offline', () => s.sync());
  s.sync();
}

/** The game screen saved the game on the device after an action: the end of a turn (or of the game) goes to the cloud. */
export function gameSaved(action: Action | undefined, over: boolean): void {
  if (over || action?.type === 'endTurn') cloud().changed('game');
}

/** A new game replaced the one in progress on the device (a start, Restart, Play again): the cloud gets it now, not at its first turn end. */
export const gameStarted = (): void => cloud().changed('game');

/** A mission's record was kept on the device. */
export const recordsSaved = (): void => cloud().changed('records');

/** Report a problem from Options: its outcome in the tab's message. */
async function reported(): Promise<void> {
  const outcome = await reportProblem();
  const key = { shared: 'report.shared', saved: 'report.ready', failed: 'report.failed', cancelled: null }[outcome];
  message = key === null ? null : { text: t(key), error: outcome === 'failed' };
  app.screens.options?.render();
}

/** What the Save tab of Options needs. */
export function saveOptions() {
  return {
    saves: (): SavesView => ({ status: cloud().status(), message }),
    saveCommand: (cmd: SaveCommand) => {
      if (cmd === 'saveSync') return cloud().sync();
      if (cmd === 'saveReport') return void reported();
      const now = new Date();
      downloadJson(saveFileName(now), saveFileText({ game: loadGame(), records: loadRecords() }, now));
      message = { text: t('saves.exported'), error: false };
    },
    readSave: async (file: File) => {
      const checked = file.size > MAX_SAVE_FILE_BYTES ? ({ ok: false, reason: 'size' } as const) : readSaveFile(await file.text());
      if (!checked.ok) {
        message = { text: t(`saves.errors.${checked.reason}`), error: true };
        return null;
      }
      message = null;
      const { game, records } = checked.value;
      return {
        text: `${t(game ? 'saves.confirmGame' : 'saves.confirmNoGame')} ${t('saves.confirmRecords')}`,
        apply: () => {
          // The file's game replaces the device's; records keep the best of both.
          if (game) {
            saveGame(game);
            cloud().changed('game');
          }
          saveRecords(mergeRecords(loadRecords(), records));
          cloud().changed('records');
          message = { text: t('saves.imported'), error: false };
        },
      };
    },
  };
}
