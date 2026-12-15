import type { DialogueLine, GameState, GuideInput, GuideNode, MapGuide } from '@awm/engine';
import { readyUnits, type ActionId, type Tile } from '@awm/ai';

/**
 * AW1 Field Training's guidance (`MapGuide`, read from the tutorial's script): it walks the script's
 * steps as the person acts, says Nell's lines, and lets an input through only when the step accepts
 * it; a wrong one gets the script's correction and is refused, as in the game, where the script held
 * the A press. Presentation and input only: what is played goes through the engine as always.
 */

/** What the controller asks the guidance about: an input of the script's, or taking a step back. */
export type GuideAsk = GuideInput | 'cancel' | 'undo';

/** The unit menu's commands the script sees (the others go through untouched). */
const MENU_INPUTS: Partial<Record<ActionId, GuideInput>> = {
  attack: 'fire',
  wait: 'wait',
  capture: 'capture',
  join: 'join',
  supply: 'supply',
  load: 'load',
  unload: 'drop',
  dive: 'dive',
  surface: 'surface',
};

/** The guidance's input for a command of the unit menu, or null when the script does not see it. */
export const menuInput = (id: ActionId): GuideInput | null => MENU_INPUTS[id] ?? null;

/** Steps walked at most for one input (the script's loops always wait somewhere). */
const MAX_WALK = 500;

export class GuideDirector {
  /** The step waiting (an input, an event table, the enemy's turn), or -1 once the guidance is over. */
  private at = -1;

  /**
   * `say` queues lines in the dialogue window; `player` is the army the guidance teaches (the first).
   * Without a guide, or `on` false (the Dialogue setting), it lets everything through.
   */
  constructor(
    private guide: MapGuide | undefined,
    private say: (lines: DialogueLine[]) => void,
    private player = 0,
  ) {}

  /** From the first step: the briefing, up to where the script first waits for the person. */
  start(s: GameState): void {
    if (this.guide?.nodes.length) this.walk(0, null, s);
  }

  /** A game taken up again at step `at` (`step` kept with it); another value leaves the guidance off. */
  resume(at: number | undefined): void {
    const n = at === undefined ? undefined : this.guide?.nodes[at];
    this.at = n && n.type !== 'end' ? (at as number) : -1;
  }

  /** The step to keep with the game (null once the guidance is over). */
  get step(): number | null {
    return this.at >= 0 ? this.at : null;
  }

  /** The guidance still leads the person. */
  get active(): boolean {
    return this.at >= 0;
  }

  /**
   * The person's input on `tile` (the cursor's): true lets it be played. A step waiting for an input
   * tests it; an event table answers the inputs it lists; the guidance holds the person to its steps,
   * so stepping back (B on a tested choice, undo) is refused while it leads.
   */
  allow(ask: GuideAsk, tile: Tile, s: GameState): boolean {
    const n = this.node();
    if (!n || s.current !== this.player) return true;
    if (ask === 'undo') return false;
    if (ask === 'cancel') return n.type !== 'input';
    if (n.type === 'input') return this.walk(n.next, { input: ask, tile }, s);
    if (n.type === 'on') {
      const e = n.events.find((x) => x.input === ask);
      return e ? this.walk(e.next, { input: ask, tile }, s) : true;
    }
    return true;
  }

  /** A turn began: the guided player's ends the enemy's that the guidance waited for. */
  turn(player: number, s: GameState): void {
    const n = this.node();
    if (n?.type === 'enemy' && player === this.player) this.walk(n.next, null, s);
  }

  private node(): GuideNode | undefined {
    return this.at >= 0 ? this.guide?.nodes[this.at] : undefined;
  }

  /** Runs the steps from `i` with the input `held`, until one waits; true when the input was accepted. */
  private walk(i: number, held: { input: GuideAsk; tile: Tile } | null, s: GameState): boolean {
    const nodes = this.guide?.nodes ?? [];
    let accepted = false;
    for (let k = 0; k < MAX_WALK; k++) {
      const n = nodes[i];
      if (!n || n.type === 'end') {
        this.at = -1;
        return accepted || held !== null;
      }
      switch (n.type) {
        case 'say':
          this.say(n.lines);
          i = n.next;
          break;
        case 'accept':
          if (held) accepted = true;
          i = n.next;
          break;
        case 'test':
          i = held && passes(n, held.tile, s) ? n.ok : n.wrong;
          break;
        default:
          // `input`, `on`, `enemy`: the script waits here.
          this.at = i;
          return accepted;
      }
    }
    this.at = -1;
    return true;
  }
}

/** A test step: the cursor on one of its tiles, or none of the player's units waiting for orders (asked on the player's turn). */
function passes(n: Extract<GuideNode, { type: 'test' }>, [x, y]: Tile, s: GameState): boolean {
  if (n.idle) return readyUnits(s).length === 0;
  return !n.tiles || n.tiles.some((t) => t.x === x && t.y === y);
}
