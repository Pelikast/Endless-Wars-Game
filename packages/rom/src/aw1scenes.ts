import type { DialogueCond, DialogueLine, DialogueWhen } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { firstEnemy } from './dialogue.js';
import { COS } from './gba.js';
import { readGbaScenes, type GbaDialogues, type GbaScene, type GbaScriptOpts } from './gbadialogue.js';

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
 * A test of the first player's CO, whose answer the next branch reads (US 0x08037990, 0x080379C8...):
 * `ldr r0,=settings; ldr r0,[r0]; adds r0,#0x85; ldrb rN,[r0]; cmp rN,#co; bne`.
 */
const CO_TEST = [null, 0x48, 0x00, 0x68, 0x85, 0x30, null, 0x78, null, null, null, 0xd1];

/** The CO the function at `fn` tests for, or null when it is no CO test. */
function testedCo(rom: GbaRom, fn: number | null): string | null {
  if (fn === null || !rom.isPtr(fn)) return null;
  const at = rom.off(fn & ~1);
  // The compare is on the register the byte was loaded in.
  if (!matchesAt(rom, at, CO_TEST) || rom.u8(at + 9) !== 0x28 + rom.u8(at + 6)) return null;
  return COS[rom.u8(at + 8)] ?? null;
}

/**
 * The lines of one scene as each CO hears them: `each` in the order of `cos`, `other` for any other CO. The
 * lines every path starts and ends with (same command, same window) stay plain; the rest is said to its CO.
 */
function mergeByCo(cos: string[], each: (GbaScene | undefined)[], other: GbaScene): DialogueLine[] {
  const all = [...each, other].map((scene) => (scene?.lines ?? []).map((l, i) => `${scene?.from[i]} ${JSON.stringify(l)}`));
  const shortest = Math.min(...all.map((l) => l.length));
  const last = all[all.length - 1]!;
  let head = 0;
  while (head < shortest && all.every((l) => l[head] === last[head])) head++;
  let tail = 0;
  while (tail < shortest - head && all.every((l) => l[l.length - 1 - tail] === last[last.length - 1 - tail])) tail++;
  const only = (lines: DialogueLine[], conds: DialogueCond[]) => lines.slice(head, lines.length - tail).map((l) => ({ ...l, if: [...(l.if ?? []), ...conds] }));
  const playing = (co: string): DialogueCond => ({ player: 0, cos: [`aw1:${co}`] });
  return [
    ...other.lines.slice(0, head),
    ...cos.flatMap((co, i) => only(each[i]?.lines ?? [], [playing(co)])),
    ...only(other.lines, cos.map((co) => ({ ...playing(co), not: true }))),
    ...other.lines.slice(other.lines.length - tail),
  ];
}

/**
 * The scenes of a script which branches on the player's CO: read along each tested CO's path and the one for
 * any other, the lines that differ under the CO's condition, so a scene follows the CO really played.
 */
function scenesByCo(rom: GbaRom, start: number, o: GbaScriptOpts): GbaScene[] {
  const tested = new Set<string>();
  const along = (chosen: string | null) =>
    readGbaScenes(rom, start, {
      ...o,
      answersTrue: (fn, called) => {
        const co = testedCo(rom, called);
        if (!co) return o.answersTrue?.(fn, called) ?? false;
        tested.add(co);
        return co === chosen;
      },
    });
  const other = along(null);
  const cos = [...tested];
  const each = cos.map(along);
  return other.map((scene, i) => ({ ...scene, lines: mergeByCo(cos, each.map((scenes) => scenes[i]), scene) }));
}

/**
 * The end scenes. The game runs the script after a victory and after a defeat, and branches on the
 * victory test: each side is read along its path (lines before the branch are on both). Of the script's
 * other tests (op 0x1e on 0x08037EE5, the answer of the call before it), those of the CO chosen are
 * followed (`scenesByCo`); how and how fast the battle ended and the story flags are unknown here and
 * read as false, in both difficulties: the game's general lines.
 */
function endScenes(rom: GbaRom, end: number, o: GbaScriptOpts): [DialogueWhen, DialogueLine[]][] {
  const script = { ...o, hard: false };
  const said = (opts: GbaScriptOpts) => scenesByCo(rom, end, opts).flatMap((scene) => scene.lines);
  const won = said({ ...script, answersTrue: (fn) => rom.isPtr(fn) && matchesAt(rom, rom.off(fn & ~1), VICTORY_TEST) });
  const lost = said(script);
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
  for (const { at, lines } of setup === null ? [] : scenesByCo(rom, setup, o)) {
    // A wait that names no turn of this map (no such player) leaves its lines with the scene before.
    if (at && at.day >= 1 && at.player >= 1 && at.player <= players) when = { type: 'turn', day: at.day, player: at.player - 1 };
    add(when, lines);
  }
  for (const [moment, lines] of end === null ? [] : endScenes(rom, end, o)) add(moment, lines);
  return res;
}
