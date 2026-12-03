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

/** The map of a ROM's mission (`aw1:12`), from the game's ROM in roms/, or null. */
function missionMap(id: string): MapDef | null {
  const game = id.slice(0, id.indexOf(':')) as GameId;
  const path = `${root}/roms/${ROM_FILES[game] ?? ''}`;
  if (!ROM_FILES[game] || !existsSync(path)) {
    console.log(`no ROM for ${game} in roms/`);
    return null;
  }
  return readRom(new Uint8Array(readFileSync(path))).missions.find((m) => m.id === id)?.map ?? null;
}

const file = process.argv[2];
if (!file) {
  console.log('usage: npm run -s replay:report -- <report.json>');
  process.exit(2);
}
const read = readReport(readFileSync(file, 'utf8'));
if (!read.ok) {
  console.log(`not a report: ${read.reason}`);
  process.exit(2);
}
const r = read.value;
console.log(`report of ${r.createdAt}, app ${r.app}, screen "${r.screen}", ${r.device.viewport.width}x${r.device.viewport.height} @${r.device.pixelRatio}`);
console.log(`  ${r.device.userAgent}`);
for (const e of r.errors) console.log(`  ${e.at} [${e.kind}] ${e.screen}: ${e.message}`);
const g = r.game;
if (g) console.log(`game ${g.setup.mapId}${g.mission ? ` (mission ${g.mission.mapHash.slice(0, 12)})` : ''}, ${g.log.length} actions, day ${g.day}${g.ranked ? ', ranked' : ''}`);
const replay = await replayReport(r, missionMap);
if (replay.ok) {
  console.log(`replayed ${replay.actions} actions: day ${replay.state.day}, player ${replay.state.current}, state ${replay.stateHash}`);
  console.log(replay.same ? 'same state as on the device' : `DIFFERENT from the device's state ${g?.stateHash || '(unknown)'}`);
  process.exit(replay.same ? 0 : 1);
} else if (replay.reason === 'action') {
  console.log(`action ${replay.index} refused: ${replay.detail}\n  ${JSON.stringify(replay.action)}`);
  process.exit(1);
} else {
  console.log(`not replayed: ${replay.reason}`);
  process.exit(1);
}
