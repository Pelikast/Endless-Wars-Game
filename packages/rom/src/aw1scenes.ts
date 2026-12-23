import type { DialogueLine, DialogueWhen } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { firstEnemy } from './dialogue.js';
import { readGbaDialogue, readGbaScenes, type GbaDialogues, type GbaScriptOpts } from './gbadialogue.js';

/** AW1's mission dialogue: its missions have no trigger lists, only a setup script and an end script. */

/**
 * The victory test of the end scripts' op 0x1e (US 0x0803A638; the European build has it elsewhere):
 * for players 1 to 4, one still standing (`bl`, any target) and of the first player's team (army
 * records of 0x68 bytes, team at +0x26, the first player's at +0x8E) makes it answer true.
 */
const VICTORY_TEST = [
  0x30, 0xb5, 0x00, 0x25, 0x01, 0x24, 0x20, 0x1c, null, null, null, null, 0x00, 0x06, 0x00, 0x28, 0x0e, 0xd0, null, 0x48,
  0x01, 0x68, 0x0a, 0x1c, 0x8e, 0x32, 0x68, 0x20, 0x60, 0x43, 0x40, 0x18, 0x26, 0x30,
];

/**
 * The end scenes. The game runs the script after a victory and after a defeat, and branches on the
 * victory test: each side is read along its path (lines before the branch are on both). The script's
 * other tests (op 0x1e on 0x08037EE5, the answer of the call before it: how and how fast the battle
 * ended, story flags, the COs chosen) are unknown here and read as false, in both difficulties: the
 * game's general lines.
 */
function endScenes(rom: GbaRom, end: number, o: GbaScriptOpts): [DialogueWhen, DialogueLine[]][] {
  const script = { ...o, hard: false };
  const won = readGbaDialogue(rom, end, { ...script, answersTrue: (fn) => rom.isPtr(fn) && matchesAt(rom, rom.off(fn & ~1), VICTORY_TEST) });
  const lost = readGbaDialogue(rom, end, script);
  // A script that does not ask says the same whoever won.
  if (JSON.stringify(won) === JSON.stringify(lost)) return [[{ type: 'end' }, won]];
  const enemy = firstEnemy(o.map.players);
  const victory: [DialogueWhen, DialogueLine[]] = [{ type: 'end', winner: 0 }, won];
  return enemy < 0 ? [victory] : [victory, [{ type: 'end', winner: enemy }, lost]];
}

/**
 * AW1: the setup script's scenes (the briefing before the first turn, then those after a wait for a turn: day 1
 * player 2's, day 2's...), then the end script's, after a victory and after a defeat. Scenes of one moment are one.
 */
export function readAw1Dialogues(rom: GbaRom, setup: number | null, end: number | null, o: GbaScriptOpts): GbaDialogues {
  const res: GbaDialogues = { dialogues: [], unplaced: 0 };
  const players = o.map.players.length;
  const add = (when: DialogueWhen, lines: DialogueLine[]) => {
    const same = res.dialogues.find((d) => JSON.stringify(d.when) === JSON.stringify(when));
    if (same) same.lines.push(...lines);
    else if (lines.length) res.dialogues.push({ when, lines, rom: true });
  };
  let when: DialogueWhen = { type: 'start' };
  for (const { at, lines } of setup === null ? [] : readGbaScenes(rom, setup, o)) {
    // A wait that names no turn of this map (no such player) leaves its lines with the scene before.
    if (at && at.day >= 1 && at.player >= 1 && at.player <= players) when = { type: 'turn', day: at.day, player: at.player - 1 };
    add(when, lines);
  }
  for (const [moment, lines] of end === null ? [] : endScenes(rom, end, o)) add(moment, lines);
  return res;
}
