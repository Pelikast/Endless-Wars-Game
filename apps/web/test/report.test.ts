import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { ErrorLog, MAX_ERRORS, watchErrors } from '../src/app/error-log.js';
import { Controller } from '../src/game/controller.js';
import { Session, type GameSetup } from '../src/game/session.js';
import { setLanguage } from '../src/i18n/index.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { problemReport, readReport, replayReport, reportFileName, reportFileText, type ReportContext } from '../src/saves/report.js';
import { reportSheetHtml } from '../src/ui/options-saves.js';

const island = DEMO_MAPS.island!;
/** The island with a scene from a ROM and one of the player's own. */
const withScenes: MapDef = {
  ...island,
  dialogues: [
    { when: { type: 'start' }, lines: [{ face: 'aw2:nell', text: 'from the cartridge' }], rom: true },
    { when: { type: 'start' }, lines: [{ face: 'aw2:nell', text: 'my own' }] },
  ],
};

const context: ReportContext = {
  app: 'test',
  device: { userAgent: 'node', screen: { width: 393, height: 852 }, viewport: { width: 393, height: 852 }, pixelRatio: 3, languages: ['fr-FR'], standalone: false },
  settings: { lang: 'fr' },
  screen: 'game',
  errors: [],
};

/** A computer-against-computer game played for a few days on the device. */
function played(mapId: string, map: MapDef): Session {
  const setup: GameSetup = { mapId, map, base: 'awds', cos: [null, null], ai: [true, true], seed: 9 };
  const session = new Session(setup);
  const ctrl = new Controller(session);
  for (let i = 0; i < 80 && ctrl.mode.kind === 'ai'; i++) ctrl.aiStep();
  return session;
}

async function report(session: Session): Promise<string> {
  return reportFileText(await problemReport(context, { setup: session.setup, log: session.log, state: session.state, ranked: false }, new Date(Date.UTC(2026, 11, 3, 15, 42))));
}

describe('problem reports', () => {
  it('play a game made in the editor again to the same state, without the ROM’s scenes', async () => {
    const session = played('my:abc', withScenes);
    expect(session.log.length).toBeGreaterThan(10);
    const text = await report(session);
    expect(text).not.toContain('from the cartridge');
    expect(text).toContain('my own');
    const read = readReport(text);
    if (!read.ok) throw new Error(read.reason);
    expect(read.value.game?.mission).toBeUndefined();
    const replay = await replayReport(read.value, () => null);
    expect(replay).toMatchObject({ ok: true, actions: session.log.length, same: true });
    if (replay.ok) expect(replay.state).toEqual(session.state);
  });

  it('name a ROM’s mission by id and map hash, never by its content', async () => {
    const session = played('aw1:12', withScenes);
    const text = await report(session);
    expect(text).not.toContain('"tiles"');
    expect(text).not.toContain('cartridge');
    const read = readReport(text);
    if (!read.ok) throw new Error(read.reason);
    expect(read.value.game?.mission).toMatchObject({ id: 'aw1:12', game: 'aw1' });
    expect(await replayReport(read.value, () => null)).toEqual({ ok: false, reason: 'noMission' });
    expect(await replayReport(read.value, () => island)).toMatchObject({ ok: true, same: true });
    const other: MapDef = { ...island, startingFunds: 9000 };
    expect(await replayReport(read.value, () => other)).toEqual({ ok: false, reason: 'otherMap' });
  });

  it('say which action no longer plays', async () => {
    const session = played('my:abc', island);
    const read = readReport(await report(session));
    if (!read.ok || !read.value.game) throw new Error('no game');
    const log = read.value.game.log;
    log.splice(3, 0, { type: 'build', x: 0, y: 0, unitType: 'infantry' });
    expect(await replayReport(read.value, () => null)).toMatchObject({ ok: false, reason: 'action', index: 3 });
  });

  it('refuse files that are not reports', () => {
    expect(readReport('{')).toEqual({ ok: false, reason: 'json' });
    expect(readReport('{"kind":"endless-wars-save"}')).toEqual({ ok: false, reason: 'kind' });
    expect(reportFileName(new Date(Date.UTC(2026, 11, 3, 15, 42)))).toBe('endless-wars-report-2026-12-03-1542.json');
  });
});

describe('Report a problem in a game’s options sheet', () => {
  setLanguage('en');

  it('offers Send only where there is a server, and always the file', () => {
    expect(reportSheetHtml(true, null)).toContain('data-cmd="reportSend"');
    const offline = reportSheetHtml(false, null);
    expect(offline).not.toContain('reportSend');
    expect(offline).toContain('data-cmd="reportFile"');
  });

  it('shows the last report’s news, escaped, as an error when it failed', () => {
    expect(reportSheetHtml(true, null)).not.toContain('role="status"');
    expect(reportSheetHtml(true, { text: 'Report sent (no. 12). <b>', error: false })).toContain('role="status">Report sent (no. 12). &#60;b&#62;</p>');
    expect(reportSheetHtml(true, { text: 'no', error: true })).toContain('ew-status error');
  });
});

describe('the error log', () => {
  it('keeps the latest errors with their time, screen and stack', () => {
    let now = 0;
    const log = new ErrorLog(() => now);
    log.where = () => 'game';
    for (let i = 0; i < MAX_ERRORS + 5; i++) {
      now = i * 1000;
      log.record('caught', `failure ${i}`, new Error('boom'));
    }
    const list = log.list();
    expect(list).toHaveLength(MAX_ERRORS);
    expect(list[0]).toMatchObject({ at: '1970-01-01T00:00:05.000Z', screen: 'game', kind: 'caught', message: 'failure 5 Error: boom' });
    expect(list[0]!.stack).toContain('boom');
  });

  it('catches uncaught errors, rejections and the guards’ console.error lines', () => {
    const log = new ErrorLog();
    const target = new EventTarget();
    const printed: unknown[][] = [];
    const out = { error: (...args: unknown[]) => void printed.push(args) };
    watchErrors(target, log, () => 'menu', out);
    target.dispatchEvent(Object.assign(new Event('error'), { error: new TypeError('x is undefined') }));
    target.dispatchEvent(Object.assign(new Event('error'), {})); // an image that did not load
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'offline' }));
    out.error('map not deleted', { code: 42 });
    expect(log.list().map((e) => [e.kind, e.screen, e.message])).toEqual([
      ['error', 'menu', 'TypeError: x is undefined'],
      ['rejection', 'menu', 'offline'],
      ['caught', 'menu', 'map not deleted {"code":42}'],
    ]);
    expect(printed).toEqual([['map not deleted', { code: 42 }]]);
  });
});
