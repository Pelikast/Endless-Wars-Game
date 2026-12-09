import { DIALOGUE_LIMITS, type DialogueLine, type MapDef, type MapDialogue } from '@awm/engine';

/** Editing a map's dialogue scenes without graphics: scenes and lines added, removed, moved, and a line's text as typed. */

/** A new scene: the briefing, with one empty line. */
export function newScene(face: string): MapDialogue {
  return { when: { type: 'start' }, lines: [{ face, text: '' }] };
}

/** A line's text as the editor shows it: a new page of the box ("\f") is a blank line. */
export const lineToText = (text: string): string => text.replace(/\f/g, '\n\n');

/** What was typed, as a line's text: blank lines start a new page. */
export function textToLine(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .replace(/\n{2,}/g, '\f')
    .slice(0, DIALOGUE_LIMITS.text);
}

/** Moves a scene or a line up (-1) or down (+1) in its list. */
export function moveItem<T>(list: T[], i: number, by: -1 | 1): boolean {
  const j = i + by;
  const a = list[i];
  const b = list[j];
  if (!a || !b) return false;
  list[i] = b;
  list[j] = a;
  return true;
}

/** Removes scene `i`; a map left without scenes loses its list. False when there is no such scene. */
export function removeScene(m: MapDef, i: number): boolean {
  if (!m.dialogues?.[i]) return false;
  m.dialogues.splice(i, 1);
  if (!m.dialogues.length) delete m.dialogues;
  return true;
}

/**
 * Adds a line to scene `i`. Speakers take turns: the line before last's speaker, else (after a
 * single line) the second player's CO facing the first speaker; `face(player)` names a player's CO.
 */
export function addLine(m: MapDef, i: number, face: (player: number) => string): boolean {
  const lines = m.dialogues?.[i]?.lines;
  if (!lines) return false;
  const n = lines.length;
  const like = n >= 2 ? lines[n - 2] : undefined;
  const last = lines[n - 1];
  lines.push({
    face: like?.face ?? face(last ? 1 : 0),
    ...((like ? like.right : last ? !last.right : false) ? { right: true } : {}),
    text: '',
  });
  return true;
}

/** Removes line `j` of scene `i`, and the scene with its last line ('scene'); null when there is no such scene. */
export function removeLine(m: MapDef, i: number, j: number): 'line' | 'scene' | null {
  const lines = m.dialogues?.[i]?.lines;
  if (!lines) return null;
  lines.splice(j, 1);
  if (lines.length) return 'line';
  removeScene(m, i);
  return 'scene';
}

/** Line `j` of scene `i`, if any. */
export const lineAt = (m: MapDef, i: number, j: number): DialogueLine | undefined => m.dialogues?.[i]?.lines[j];

/** A new speaker for a line; a mood the new face has no portrait for (`moods` portraits, at least 3) goes back to the plain one. */
export function setLineFace(l: DialogueLine, face: string, moods: number): void {
  l.face = face;
  if ((l.mood ?? 0) >= Math.max(3, moods)) delete l.mood;
}
