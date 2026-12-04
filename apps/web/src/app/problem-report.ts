import { Session } from '../game/session.js';
import { t } from '../i18n/index.js';
import { online } from '../online/client.js';
import { problemReport, reportFileName, reportFileText, type GameInProgress, type ProblemReport, type ReportContext } from '../saves/report.js';
import { loadGame } from '../settings.js';
import { downloadJson } from '../ui/dom.js';
import { isStandalone } from '../ui/import-screen.js';
import { onlineErrorText } from '../ui/online/text.js';
import type { ReportNews } from '../ui/options-saves.js';
import { APP_VERSION } from '../ui/title-screen.js';
import { app, type OpenScreens } from './context.js';
import { errorLog } from './error-log.js';

/**
 * "Report a problem": the report (`saves/report.ts`) made from this page
 * (device, settings, errors, the game on screen or saved on the device), then
 * sent to the server when the player presses Send, or handed to them as a
 * file: the share sheet where the browser shares files (iPhone, Android),
 * else a download. Nothing leaves the device without one of those two presses.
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

/** Where a report goes: to the server, or into a file the player keeps or shares. */
export type ReportWay = 'send' | 'file';

/** True where a report can be sent (a build with a server): elsewhere it is a file only. */
export const canSendReport = (): boolean => online().remote;

/** Sends the report; the server answers with its number, which the player can quote to us. */
async function sent(report: ProblemReport): Promise<ReportNews> {
  try {
    const id = await online().sendProblemReport('', report);
    return { text: t('report.sent', { id }), error: false };
  } catch (e) {
    return { text: onlineErrorText(e), error: true };
  }
}

/** Hands the report's file to the player; null when they closed the share sheet. */
async function handed(report: ProblemReport, now: Date): Promise<ReportNews> {
  const text = reportFileText(report);
  const name = reportFileName(now);
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: t('report.title') });
      return { text: t('report.shared'), error: false };
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null;
      // Sharing refused (the tap's permission spent): the download still works.
    }
  }
  downloadJson(name, text);
  return { text: t('report.ready'), error: false };
}

/**
 * Makes the problem report and sends it or hands it over, as the player chose; what to tell them
 * after. Entry points: Options > Save, and the options sheet of a game.
 */
export async function reportProblem(way: ReportWay): Promise<ReportNews> {
  const now = new Date();
  try {
    const report = await problemReport(context(), gameInProgress(), now);
    return await (way === 'send' ? sent(report) : handed(report, now));
  } catch (e) {
    console.error('problem report not made', e);
    return { text: t('report.failed'), error: true };
  }
}
