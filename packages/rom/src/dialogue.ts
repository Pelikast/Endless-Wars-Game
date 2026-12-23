import { STATE_MOMENTS, type DialogueCond, type DialogueLine, type DialogueWhen, type MapDef } from '@awm/engine';

/**
 * What the GBA and Dual Strike dialogue readers share (`gbadialogue.ts`, `dsdialogue.ts`): the
 * window a script sets up line after line, and how scenes are told apart.
 */

/** The first player of another team than the first player's (the winner of an `end` scene said after a defeat), or -1. */
export function firstEnemy(players: MapDef['players']): number {
  const team = (p: number) => players[p]?.team ?? p + 1;
  return players.findIndex((_, p) => team(p) !== team(0));
}

/** What the dialogue window shows as a script runs. */
export interface DialogueWindow {
  face: string | null;
  mood: number;
  focus: { x: number; y: number } | null;
  marks: { x: number; y: number }[];
  /** Song started since the last line, given with the next one. */
  song: number | null;
}

/**
 * The line `text` said by `face` in the window's state, with only the fields that say something;
 * the view and the song it brings are then spent. `songOf`: the game whose song numbers these are (GBA).
 */
export function sayLine(w: DialogueWindow, face: string, text: string, right: boolean, conds: DialogueCond[], songOf?: 'aw1' | 'aw2'): DialogueLine {
  const line: DialogueLine = {
    face,
    ...(w.mood ? { mood: w.mood } : {}),
    ...(right ? { right: true } : {}),
    text,
    ...(w.focus ? { focus: w.focus } : {}),
    ...(w.marks.length ? { marks: w.marks } : {}),
    ...(w.song !== null ? { song: w.song, ...(songOf ? { songOf } : {}) } : {}),
    ...(conds.length ? { if: conds } : {}),
  };
  w.focus = null;
  w.song = null;
  return line;
}

/**
 * What tells two scenes apart: a state scene by its kind and texts (the same scene both at the
 * turn start and after actions: the first is kept), any other by its moment and lines.
 */
export const sceneKey = (when: DialogueWhen, lines: DialogueLine[]): string =>
  STATE_MOMENTS.includes(when.type) ? JSON.stringify([when.type, lines.map((l) => l.text)]) : JSON.stringify([when, lines]);

/** A scene whose moment names no day and that is not the start, the end or a state scene: it can play on any day. */
export const playsAnyDay = (when: DialogueWhen): boolean =>
  when.type !== 'start' && when.type !== 'end' && !STATE_MOMENTS.includes(when.type) && when.day === undefined;
