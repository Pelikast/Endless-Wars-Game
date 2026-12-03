import { Session } from '../game/session.js';
import { t } from '../i18n/index.js';
import { reportFileName, reportText, type GameInProgress, type ReportContext } from '../saves/report.js';
import { loadGame } from '../settings.js';
import { downloadJson } from '../ui/dom.js';
import { isStandalone } from '../ui/import-screen.js';
import { APP_VERSION } from '../ui/title-screen.js';
import { app, type OpenScreens } from './context.js';
import { errorLog } from './error-log.js';

/**
 * "Report a problem": the report file (`saves/report.ts`) made from this
 * page (device, settings, errors, the game on screen or saved on the device)
 * and handed to the player to send: the share sheet where the browser shares
 * files (iPhone, Android), else a download.
 */

/** The open screen (`OpenScreens` key), `''` between two. */
export function openScreen(screens: OpenScreens): string {
  return Object.entries(screens).find(([, s]) => s !== null)?.[0] ?? '';
}

function context(): ReportContext {
  return {
    app: APP_VERSION,
    device: {
      userAgent: navigator.userAgent,
      screen: { width: screen.width, height: screen.height },
      viewport: { width: innerWidth, height: innerHeight },
      pixelRatio: devicePixelRatio || 1,
      languages: [...(navigator.languages ?? [navigator.language])],
      standalone: isStandalone(),
    },
    settings: app.settings,
    screen: openScreen(app.screens),
    errors: errorLog.list(),
  };
}

/** The game on screen, else the one saved on the device, else null. */
function gameInProgress(): GameInProgress | null {
  const game = app.screens.game;
  if (game) {
    const { setup, log, state } = game.ctrl.session;
    return { setup, log, state, ranked: game.ranked !== null };
  }
  const saved = loadGame();
  if (!saved) return null;
  let state: GameInProgress['state'] = null;
  try {
    state = Session.replay(saved.setup, saved.log).state;
  } catch (e) {
    // The saved game no longer replays: that is worth reporting, with its log.
    errorLog.record('caught', 'saved game not replayed', e);
  }
  return { setup: saved.setup, log: saved.log, state, ranked: !!saved.ranked };
}

/** How the report left: shared, downloaded, the share sheet closed, or not made. */
export type ReportOutcome = 'shared' | 'saved' | 'cancelled' | 'failed';

/**
 * Makes the problem report and hands it to the player. Entry points: Options > Save, and the
 * game menu (it calls this too).
 */
export async function reportProblem(): Promise<ReportOutcome> {
  const now = new Date();
  try {
    const text = await reportText(context(), gameInProgress(), now);
    const name = reportFileName(now);
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: t('report.title') });
        return 'shared';
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
        // Sharing refused (the tap's permission spent): the download still works.
      }
    }
    downloadJson(name, text);
    return 'saved';
  } catch (e) {
    console.error('problem report not made', e);
    return 'failed';
  }
}
