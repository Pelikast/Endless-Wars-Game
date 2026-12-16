import { describe, expect, it } from 'vitest';
import { canSeeUnit, tileIndex, type Action, type GameEvent, type GameState } from '@awm/engine';
import { applyViewDiff, diffView, HIDDEN_UNIT, matchView, playAction, stepsFor, type MatchView } from '../src/index.js';
import { demoGames, hiddenFrom, type PlayedGame, type Transition } from './match-games.js';

/** Steps of a battle (docs/MATCHES.md § 4.4, § 8b): diffs that rebuild the head view, and the security tests of § 4.3 applied to steps. */

const games = demoGames(150);
const bytes = (v: unknown) => JSON.stringify(v);

const stepsOf = (g: PlayedGame, t: Transition, seq: number) => stepsFor({ before: t.before, after: t.after, seq, actor: t.actor, action: t.action, events: t.events }, g.rules);

/** Unit ids an action or event names. */
function unitIds(a: Action | null, events: GameEvent[]): number[] {
  const out: number[] = [];
  if (a?.type === 'move') out.push(a.unit, ...(a.then.type === 'unload' ? a.then.drops.map((d) => d.unit) : []));
  for (const e of events) {
    if (e.type === 'battle') out.push(e.attacker, e.defender);
    else if (e.type === 'moved' || e.type === 'destroyed' || e.type === 'built') out.push(e.unit);
    else if (e.type === 'deployed' || e.type === 'structureHealed') out.push(...e.units);
    else if (e.type === 'strike' || e.type === 'laser' || e.type === 'structureFired') out.push(...e.hits.map((h) => h.unit));
    else if (e.type === 'structureHit') out.push(e.attacker);
  }
  return out;
}

describe('view diffs', () => {
  it('rebuild every seat head view byte for byte, step after step', () => {
    let applied = 0;
    for (const g of games) {
      let views: MatchView[] = g.start.players.map((p) => matchView(g.start, g.rules, p.index, 0));
      g.transitions.forEach((t, i) => {
        const steps = stepsOf(g, t, i + 1);
        views = views.map((v) => {
          const next = applyViewDiff(v, steps.find((s) => s.seat === v.seat)!.diff);
          expect(next).not.toBeNull();
          expect(bytes(next)).toBe(bytes(matchView(t.after, g.rules, v.seat, i + 1)));
          applied++;
          return next!;
        });
      });
    }
    expect(applied).toBeGreaterThan(500);
  });

  it('refuses a diff that does not follow the view, and leaves the view untouched', () => {
    const g = games[0]!;
    const [t1, t2] = g.transitions;
    const v0 = matchView(g.start, g.rules, 0, 0);
    const copy = bytes(v0);
    const d2 = diffView(matchView(t1!.after, g.rules, 0, 1), matchView(t2!.after, g.rules, 0, 2));
    expect(applyViewDiff(v0, d2)).toBeNull();
    expect(applyViewDiff(v0, diffView(v0, matchView(t1!.after, g.rules, 0, 1)))).not.toBeNull();
    expect(bytes(v0)).toBe(copy);
  });

  it('keeps steps small', () => {
    const sizes = games.flatMap((g) => g.transitions.flatMap((t, i) => stepsOf(g, t, i + 1).map((s) => bytes(s).length))).sort((a, b) => a - b);
    // Demo maps: a step is a fraction of the ≈ 10 KB view (docs/MATCHES.md § 8b).
    expect(sizes[Math.floor(sizes.length / 2)]).toBeLessThan(1500);
  });
});

describe('battle steps (stepsFor)', () => {
  it('gives the acting team its action and events as played', () => {
    for (const g of games.slice(0, 2)) {
      g.transitions.slice(0, 40).forEach((t, i) => {
        const step = stepsOf(g, t, i + 1).find((s) => s.seat === t.actor)!;
        expect(step.action).toEqual(t.action);
        expect(step.events).toEqual(t.events);
      });
    }
  });

  it('names only units the seat saw, and none of a hidden unit fields', () => {
    let checked = 0;
    for (const g of games) {
      g.transitions.forEach((t, i) => {
        for (const p of t.before.players) {
          if (p.team === t.before.players[t.actor]!.team) continue;
          // Units hidden before and after: a unit coming into sight shows its fields from then on, and
          // the mover may be glimpsed on its way.
          const hiddenAfter = new Set(hiddenFrom(t.after, g.rules, p.index).hidden.map((u) => u.id));
          const hidden = new Set(hiddenFrom(t.before, g.rules, p.index).hidden.filter((u) => hiddenAfter.has(u.id)).map((u) => u.id));
          const marked = structuredClone(t.before);
          const mover = t.action.type === 'move' ? t.action.unit : null;
          for (const u of marked.units) if (hidden.has(u.id) && u.id !== mover) u.fuel = 31337;
          const played = playAction(marked, g.rules, t.action);
          const step = stepsFor({ before: marked, after: played.state, seq: i + 1, actor: t.actor, action: played.action, events: played.events }, g.rules).find((s) => s.seat === p.index)!;
          const known = new Set([...matchView(marked, g.rules, p.index, i).state.units, ...matchView(played.state, g.rules, p.index, i + 1).state.units, ...(step.glimpse ?? [])].map((u) => u.id));
          for (const id of unitIds(step.action, step.events)) expect(id === HIDDEN_UNIT || known.has(id), `unit ${id} in ${g.name} step ${i}`).toBe(true);
          expect(bytes(step)).not.toContain('31337');
          checked++;
        }
      });
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('shows a move only on the tiles the seat saw it, and what it did only when it saw it stop', () => {
    let clipped = 0;
    for (const g of games) {
      g.transitions.forEach((t, i) => {
        if (t.action.type !== 'move') return;
        const mover = t.before.units.find((u) => u.id === (t.action as { unit: number }).unit)!;
        const moved = t.events.find((e): e is Extract<GameEvent, { type: 'moved' }> => e.type === 'moved');
        const real = moved?.path ?? t.action.path;
        for (const step of stepsOf(g, t, i + 1)) {
          if (step.seat === t.actor || t.before.players[step.seat]!.team === t.before.players[t.actor]!.team) continue;
          const { vis, team } = hiddenFrom(t.before, g.rules, step.seat);
          const sees = ([x, y]: [number, number]) => canSeeUnit(t.before, vis, team, { ...mover, x, y, carriedBy: null });
          const route: [number, number][] = [[mover.x, mover.y], ...real];
          const shown = step.action?.type === 'move' ? step.action : null;
          expect(!!shown).toBe(route.some(sees));
          expect(shown?.path ?? []).toEqual(shown ? real.filter(sees) : []);
          for (const u of step.glimpse ?? []) expect(sees([u.x, u.y])).toBe(true);
          const event = step.events.find((e): e is Extract<GameEvent, { type: 'moved' }> => e.type === 'moved' && e.unit === mover.id);
          expect(event?.path ?? []).toEqual(moved && route.some(sees) ? moved.path.filter(sees) : []);
          if (shown && !sees(route[route.length - 1]!)) expect(shown.then).toEqual({ type: 'wait' });
          if (shown && shown.path.length < real.length) clipped++;
        }
      });
    }
    expect(clipped).toBeGreaterThan(20);
  });

  it('is the same bytes whatever the seat cannot see of units the action does not touch', () => {
    let compared = 0;
    for (const g of games) {
      g.transitions.forEach((t, i) => {
        const involved = new Set(unitIds(t.action, t.events));
        const spots = new Set<number>();
        if (t.action.type === 'move') for (const [x, y] of t.action.path) spots.add(tileIndex(t.before, x, y));
        for (const p of t.before.players) {
          if (p.team === t.before.players[t.actor]!.team) continue;
          const hiddenAfter = new Set(hiddenFrom(t.after, g.rules, p.index).hidden.map((u) => u.id));
          const target = hiddenFrom(t.before, g.rules, p.index).hidden.find((u) => !involved.has(u.id) && hiddenAfter.has(u.id) && !spots.has(tileIndex(t.before, u.x, u.y)));
          if (!target) continue;
          const other: GameState = structuredClone(t.before);
          const u = other.units.find((x) => x.id === target.id)!;
          u.hp = u.hp === 10 ? 20 : 10;
          let played: ReturnType<typeof playAction>;
          try {
            played = playAction(other, g.rules, t.action);
          } catch {
            continue;
          }
          const seat = (b: GameState, a: GameState, action: Action, events: GameEvent[]) =>
            stepsFor({ before: b, after: a, seq: i + 1, actor: t.actor, action, events }, g.rules).find((s) => s.seat === p.index);
          expect(bytes(seat(other, played.state, played.action, played.events)), `${g.name} step ${i}, seat ${p.index}`).toBe(bytes(seat(t.before, t.after, t.action, t.events)));
          compared++;
        }
      });
    }
    expect(compared).toBeGreaterThan(200);
  });
});
