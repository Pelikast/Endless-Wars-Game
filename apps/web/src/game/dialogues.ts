import { dialogueLines, dueDialogues, type DialogueLine, type DialogueMoment, type GameEvent, type GameState, type MapDef } from '@awm/engine';
import { readyUnits } from '@awm/ai';
import type { GameSession } from './session.js';

/**
 * Which mission dialogue to show and when: scenes are queued at their moments (in map order) and
 * shown line by line. Presentation only: the game waits while a scene shows, nothing else.
 */
export class DialogueDirector {
  private played = new Set<number>();
  private scenes: DialogueLine[][] = [];
  /** At the last action: the scenes seen before it, and those queued since (`rollback`). */
  private mark: { played: Set<number>; queued: DialogueLine[][] } | null = null;

  /** `shown` false (the Dialogue setting): scenes pass as seen without showing. */
  constructor(
    private map: MapDef,
    private shown: () => boolean = () => true,
  ) {}

  /**
   * A game taken up again (saved, or a replay): the scenes it had shown (`seen`, kept with the
   * game: a selection or an End held for a scene leaves nothing in the action log), and in any case
   * the briefing and the turn scenes up to the turn on screen, all that a save without them tells.
   */
  resume(s: GameState, seen: readonly number[] = []): void {
    for (const i of seen) this.played.add(i);
    (this.map.dialogues ?? []).forEach((d, i) => {
      const w = d.when;
      if (w.type === 'start') this.played.add(i);
      else if (w.type === 'turn' && w.day !== undefined && (w.day < s.day || (w.day === s.day && (w.player ?? 0) <= s.current))) this.played.add(i);
    });
  }

  /**
   * Queues the scenes due at a moment; true when one was queued. A scene whose lines all have
   * conditions that do not hold has nothing to show: it passes as seen (an empty window would
   * hold the game until a tap).
   */
  moment(s: GameState, m: DialogueMoment): boolean {
    let queued = false;
    for (const i of dueDialogues(this.map, s, m, this.played)) {
      this.played.add(i);
      const scene = this.map.dialogues?.[i];
      if (!scene || !this.shown()) continue;
      const lines = dialogueLines(s, scene);
      if (!lines.length) continue;
      this.queue(lines);
      queued = true;
    }
    return queued;
  }

  /** The map's scenes shown (or passed as seen) so far in this game, in map order: kept with the game. */
  seen(): number[] {
    return [...this.played].sort((a, b) => a - b);
  }

  /** Queues lines that are not the map's (a CO's words when a power goes off), unless dialogue is off. */
  say(lines: DialogueLine[]): void {
    if (lines.length && this.shown()) this.queue(lines);
  }

  private queue(lines: DialogueLine[]): void {
    this.scenes.push(lines);
    this.mark?.queued.push(lines);
  }

  /** An action is played: `rollback` can take the scenes back to this point. */
  checkpoint(): void {
    this.mark = { played: new Set(this.played), queued: [] };
  }

  /** The action since the checkpoint was taken back: the scenes it brought are unseen again and leave the queue. */
  rollback(): void {
    const mark = this.mark;
    if (!mark) return;
    this.played = mark.played;
    this.scenes = this.scenes.filter((scene) => !mark.queued.includes(scene));
    this.mark = null;
  }

  get active(): boolean {
    return this.scenes.length > 0;
  }

  /** The line on screen. */
  get line(): DialogueLine | null {
    return this.scenes[0]?.[0] ?? null;
  }

  /** The next line (of this scene or the next one); false when nothing is left. */
  next(): boolean {
    const scene = this.scenes[0];
    if (scene) scene.shift();
    if (scene && !scene.length) this.scenes.shift();
    return this.active;
  }

  /** Skips the rest of the scene on screen. */
  skip(): boolean {
    this.scenes.shift();
    return this.active;
  }
}

/**
 * The moment a person's End makes while some of their units still wait for orders, or null. A
 * unit aboard a transport waits for nothing (only its transport takes orders).
 */
export function endTurnMoment(session: GameSession): Extract<DialogueMoment, { type: 'endTurn' }> | null {
  const s = session.state;
  return readyUnits(s).length ? { type: 'endTurn', day: s.day, player: s.current, orders: session.orders } : null;
}

/**
 * The dialogue moments an action brings, in order: each turn's start (its turn and state scenes), a
 * cannon firing at a unit (AW2's event 0x2C: a Black Cannon's or a Minicannon's shot), the battle
 * satellite's fall or capture and the end,
 * whoever plays; then, for a person's own action only (the computer's play no scene), a capture,
 * a deployment, and the state scenes looked at after it, with the unit that acted and the orders
 * given so far.
 */
export function actionMoments(session: GameSession, events: GameEvent[]): DialogueMoment[] {
  const s = session.state;
  const { rules, orders } = session;
  const person = !session.setup.ai?.[s.current];
  const out: DialogueMoment[] = [];
  const action = session.log.at(-1);
  const move = action?.type === 'move' ? action : null;
  // Dual Strike's event 45, raised as a Black Bomb's blast starts, whoever set it off.
  if (move?.then.type === 'explode') out.push({ type: 'blast', day: s.day, player: s.current });
  for (const e of events) {
    if (e.type === 'turn') out.push({ type: 'turn', day: e.day, player: e.player }, { type: 'state', day: e.day, player: e.player, turnStart: true, rules, orders });
    if (e.type === 'gameOver') out.push({ type: 'end', winnerTeam: e.winnerTeam });
    if (e.type === 'structureFired' && e.hits.length) {
      const kind = s.structures.find((st) => st.id === e.structure)?.type;
      if (kind === 'blackCannon' || kind === 'minicannon') out.push({ type: 'cannon', day: s.day, player: s.current });
    }
    // The battle satellite falls (list 3, op 91) or its own team launches a silo (event 50), whoever plays.
    if (e.type === 'satellite' && e.what !== 'hit') out.push({ type: 'satellite', is: e.what, day: s.day, player: s.current });
    if (!person) continue;
    if (e.type === 'capturing' || e.type === 'captured') out.push({ type: 'capture', day: s.day, player: s.current });
    if (e.type === 'built') {
      const u = s.units.find((x) => x.id === e.unit);
      if (u) out.push({ type: 'build', unit: u.type, day: s.day, player: u.owner });
    }
  }
  if (person && !events.some((e) => e.type === 'gameOver' || e.type === 'turn')) {
    // The tile the move ended on (Dual Strike's actingUnitDestX / Y): the path's last, or where the unit stood.
    const start = move && s.units.find((u) => u.id === move.unit);
    const end = move?.path.at(-1) ?? (start ? [start.x, start.y] : null);
    const unit = move ? { unit: move.unit, ...(end ? { to: { x: end[0], y: end[1] } } : {}) } : {};
    out.push({ type: 'state', day: s.day, player: s.current, turnStart: false, rules, ...unit, orders });
  }
  return out;
}

/** A line's pages ("\f" starts a new page of the box). */
export const dialoguePages = (text: string): string[] => text.split('\f');

/**
 * A page without the games' own line breaks, for a box too narrow for their lines (a phone held
 * upright): the box then wraps the whole page itself, where keeping the breaks left a lone word
 * after each of the game's lines. A word the game cut at a break ("Haupt-" then "quartier", in the
 * German texts) keeps its hyphen, where the box may break it again.
 */
export const unbrokenPage = (page: string): string => page.replace(/(\p{L}-)\n(?=\p{Ll})/gu, '$1').replace(/\n/g, ' ');
