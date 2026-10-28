import type { CoDef } from './co.js';
import type { UnitTypeId } from './ids.js';
import type { GameState, MapDef } from './state.js';

/**
 * Mission dialogue: presentation only. The engine never reads it while playing (rules, replays
 * and ranked-run checks ignore it); these helpers only say which scenes are due at a moment.
 */
export interface MapDialogue {
  when: DialogueWhen;
  lines: DialogueLine[];
  /** Plays every time its moment comes (default: once per game). */
  repeat?: boolean;
  /** Read from the player's ROM: kept on the device, never published. */
  rom?: boolean;
}

/**
 * - `start`: before the first turn (the mission briefing).
 * - `turn`: when that player's turn starts on that day (absent: any player / any day).
 * - `select`: when a player selects one of their units of that type (on that day).
 * - `build`: when a player deploys a unit (of that type) from a base, airport or port.
 * - `capture`: when one of a player's units starts capturing a property.
 * - `endTurn`: when a player chooses End while some of their units have not acted yet.
 * - `end`: when the game ends and `winner`'s team won (absent: whoever won).
 */
export type DialogueWhen =
  | { type: 'start' }
  | { type: 'turn'; day?: number; player?: number }
  | { type: 'select'; unit: UnitTypeId; day?: number; player?: number }
  | { type: 'build'; unit?: UnitTypeId; day?: number; player?: number }
  | { type: 'capture'; day?: number; player?: number }
  | { type: 'endTurn'; day?: number; player?: number }
  | { type: 'end'; winner?: number };

export interface DialogueLine {
  /** Portrait: a CO id ("awds:rachel", "aw2:nell") or an army's soldier ("soldier:blackHole"). */
  face: string;
  /** 0 normal, 1 happy, 2 angry; AW1's Nell and Andy also 3 surprised, 4 worried. */
  mood?: number;
  /** Portrait on the right of the box (in the games: Black Hole speakers). */
  right?: boolean;
  /** "\n" breaks a line, "\f" starts a new page of the box. */
  text: string;
  /** The view moves to this tile before the line. */
  focus?: { x: number; y: number };
  /** Arrows pointing at these tiles while the line shows. */
  marks?: { x: number; y: number }[];
  /** Song started at this line: a Dual Strike sequence number, or AW1 / AW2's m4a number with `songOf`. */
  song?: number;
  songOf?: 'aw1' | 'aw2';
  /** Shown only when all of these hold. */
  if?: DialogueCond[];
}

/**
 * The COs a player has: `cos` with one CO tests the front CO (the tag partner with `tag`), with
 * two the pair in either order. `player` absent: the player whose turn it is.
 */
export interface DialogueCond {
  player?: number;
  cos: string[];
  tag?: boolean;
  not?: boolean;
}

export const DIALOGUE_LIMITS = { scenes: 300, lines: 400, text: 1200, marks: 16 } as const;

function coKey(co: CoDef | null | undefined): string {
  if (!co) return '';
  return co.id.includes(':') ? co.id : `${co.game}:${co.id}`;
}

export function dialogueCondHolds(s: GameState, c: DialogueCond): boolean {
  const p = s.players[c.player ?? s.current];
  let ok = false;
  if (p) {
    const front = coKey(p.co);
    const back = coKey(p.tag?.co);
    if (c.cos.length >= 2) ok = (c.cos[0] === front && c.cos[1] === back) || (c.cos[1] === front && c.cos[0] === back);
    else ok = c.cos[0] === (c.tag ? back : front);
  }
  return c.not ? !ok : ok;
}

/** The lines of a scene shown in this game state (its CO conditions met). */
export function dialogueLines(s: GameState, d: MapDialogue): DialogueLine[] {
  return d.lines.filter((l) => !l.if || l.if.every((c) => dialogueCondHolds(s, c)));
}

export type DialogueMoment =
  | { type: 'start' }
  | { type: 'turn'; day: number; player: number }
  | { type: 'select'; unit: UnitTypeId; day: number; player: number }
  | { type: 'build'; unit: UnitTypeId; day: number; player: number }
  | { type: 'capture'; day: number; player: number }
  | { type: 'endTurn'; day: number; player: number }
  | { type: 'end'; winnerTeam: number | null };

/**
 * Indices of the map's scenes due at a moment, in order, skipping those in `played` that do not
 * repeat (the caller adds the ones it shows).
 */
export function dueDialogues(map: MapDef, s: GameState, m: DialogueMoment, played: ReadonlySet<number> = new Set()): number[] {
  const out: number[] = [];
  (map.dialogues ?? []).forEach((d, i) => {
    if (played.has(i) && !d.repeat) return;
    const w = d.when;
    let hit = false;
    if (w.type === 'start') hit = m.type === 'start';
    else if (w.type !== 'end' && m.type === w.type && 'day' in m) {
      const unit = 'unit' in w ? w.unit : undefined;
      hit = (w.day === undefined || w.day === m.day) && (w.player === undefined || w.player === m.player) && (unit === undefined || ('unit' in m && unit === m.unit));
    } else if (w.type === 'end' && m.type === 'end') {
      hit = w.winner === undefined || (m.winnerTeam !== null && s.players[w.winner]?.team === m.winnerTeam);
    }
    if (hit && dialogueLines(s, d).length) out.push(i);
  });
  return out;
}
