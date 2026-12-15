import { DIALOGUE_LIMITS, type DialogueLine, type DialogueWhen, type MapDef, type MapDialogue, type UnitTypeId } from '@awm/engine';
import { intOrNull } from './form.js';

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

/**
 * The moments a scene of the map's author can take; the games' tiles owned, armies meeting, orders
 * given, units and structures lost, units in sight, units that acted and moves' ends come only from
 * a ROM (their tests have no fields here).
 */
export const EDITABLE_MOMENTS = ['start', 'turn', 'select', 'build', 'capture', 'endTurn', 'meter', 'power', 'fuel', 'hurt', 'cannon', 'blast', 'end'] as const satisfies readonly DialogueWhen['type'][];

/** Sets a scene's moment field from its input (`data-tf`); false when nothing changed. */
export function setSceneField(sc: MapDialogue, players: number, field: string, value: string, checked: boolean): boolean {
  const w = sc.when;
  const v = intOrNull(value);
  if (field === 'type') {
    const type = EDITABLE_MOMENTS.find((k) => k === value);
    if (!type || type === w.type) return false;
    sc.when =
      type === 'turn' ? { type, day: 1, player: 0 }
      : type === 'select' ? { type, unit: 'infantry', player: 0 }
      : type === 'end' ? { type, winner: 0 }
      : type === 'start' ? { type }
      : { type, player: 0 };
    if (type === 'start' || type === 'end') delete sc.repeat;
  } else if (field === 'repeat') {
    if (checked) sc.repeat = true;
    else delete sc.repeat;
  } else if (field === 'unit' && w.type === 'select') w.unit = value as UnitTypeId;
  else if (field === 'full' && w.type === 'meter') {
    if (value) w.full = value === 'true';
    else delete w.full;
  } else if (field === 'of' && (w.type === 'meter' || w.type === 'power')) {
    if (v === null || Number.isNaN(v)) delete w.of;
    else w.of = v;
  } else if ((field === 'half' || field === 'onTurn') && (w.type === 'meter' || w.type === 'power' || w.type === 'fuel' || w.type === 'hurt')) {
    if (field === 'half' && w.type === 'fuel') {
      if (checked) w.half = true;
      else {
        delete w.half;
        delete w.unit;
      }
    } else if (field === 'onTurn') {
      if (checked) w.onTurn = true;
      else delete w.onTurn;
    } else return false;
  } else if (field === 'unit' && (w.type === 'build' || w.type === 'hurt' || w.type === 'fuel')) {
    if (value) w.unit = value as UnitTypeId;
    else delete w.unit;
  } else if ((field === 'day' || field === 'player') && w.type !== 'start' && w.type !== 'end') {
    if (v === null || Number.isNaN(v) || v < (field === 'day' ? 1 : 0)) delete w[field];
    else w[field] = Math.min(field === 'day' ? 99 : players - 1, v);
  } else if (field === 'winner' && w.type === 'end') {
    if (v === null || Number.isNaN(v)) delete w.winner;
    else w.winner = v;
  } else return false;
  return true;
}
