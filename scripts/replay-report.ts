// Plays the game of a problem report ("Report a problem", Options > Save) again from its setup and
// action log, and says where it ends: the final state's hash (and whether it is the one the device
// had), or the action the engine refuses. A ROM's mission is read from the ROMs in roms/.
// Usage: npm run -s replay:report -- <report.json>
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GameId, MapDef } from '@awm/engine';
import { readRom } from '@awm/rom';
import { readReport, replayReport } from '../apps/web/src/saves/report.js';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const ROM_FILES: Record<GameId, string> = { aw1: 'AdvanceWars1.gba', aw2: 'AdvanceWars2.gba', awds: 'AdvanceWars3.nds' };

/**
 * Prints a line of the report, which anyone may have sent: its control characters (terminal escape
 * sequences) and direction overrides are shown as \u escapes, never sent to the terminal.
 */
const say = (line: string) =>
  console.log(line.replace(/[\u{0}-\u{9}\u{B}-\u{1F}\u{7F}-\u{9F}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));

/** The map of a ROM's mission (`aw1:12`), from the game's ROM in roms/, or null. */
function missionMap(id: string): MapDef | null {
  const game = id.slice(0, id.indexOf(':')) as GameId;
  const path = `${root}/roms/${ROM_FILES[game] ?? ''}`;
  if (!ROM_FILES[game] || !existsSync(path)) {
    say(`no ROM for ${game} in roms/`);
    return null;
  }
  return readRom(new Uint8Array(readFileSync(path))).missions.find((m) => m.id === id)?.map ?? null;
}

const file = process.argv[2];
if (!file) {
  say('usage: npm run -s replay:report -- <report.json>');
  process.exit(2);
}
const read = readReport(readFileSync(file, 'utf8'));
if (!read.ok) {
  say(`not a report: ${read.reason}`);
  process.exit(2);
}
const r = read.value;
say(`report of ${r.createdAt}, app ${r.app}, screen "${r.screen}", ${r.device.viewport.width}x${r.device.viewport.height} @${r.device.pixelRatio}`);
say(`  ${r.device.userAgent}`);
for (const e of r.errors) say(`  ${e.at} [${e.kind}] ${e.screen}: ${e.message}`);
const g = r.game;
if (g) say(`game ${g.setup.mapId}${g.mission ? ` (mission ${g.mission.mapHash.slice(0, 12)})` : ''}, ${g.log.length} actions, day ${g.day}${g.ranked ? ', ranked' : ''}`);
const replay = await replayReport(r, missionMap);
if (replay.ok) {
  say(`replayed ${replay.actions} actions: day ${replay.state.day}, player ${replay.state.current}, state ${replay.stateHash}`);
  say(replay.same ? 'same state as on the device' : `DIFFERENT from the device's state ${g?.stateHash || '(unknown)'}`);
  process.exit(replay.same ? 0 : 1);
} else if (replay.reason === 'action') {
  say(`action ${replay.index} refused: ${replay.detail}\n  ${JSON.stringify(replay.action)}`);
  process.exit(1);
} else {
  say(`not replayed: ${replay.reason}`);
  process.exit(1);
}
