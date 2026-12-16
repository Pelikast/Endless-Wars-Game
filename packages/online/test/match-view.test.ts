import { describe, expect, it } from 'vitest';
import { availableActions, attackTargets, buildOptions, destinations, forecast, readyUnits, visibleUnitAt, type View } from '@awm/ai';
import { canUsePower, isProperty, playerAt, unitStats, visibleTiles, type GameState, type Ruleset, type Unit } from '@awm/engine';
import { matchView, startGame, viewFor } from '../src/index.js';
import { demoGames, DEMO_MAPS, fogGame, hiddenFrom } from './match-games.js';

/** Security tests of the battle view (docs/MATCHES.md § 4.3): indistinguishable, no leak, faithful. */

const games = demoGames(120);
/** Every third state of every game, with each seat. */
const samples = games.flatMap((g) => g.transitions.filter((_, i) => i % 3 === 0).flatMap((t) => t.before.players.map((p) => ({ g, s: t.before, seat: p.index }))));

const bytes = (v: unknown) => JSON.stringify(v);

/** A tile the seat cannot see, with no unit on it and none of its units next to it. */
function hiddenTile(s: GameState, rules: Ruleset, seat: number): [number, number] | null {
  const { vis, team } = hiddenFrom(s, rules, seat);
  for (let i = s.tiles.length - 1; i >= 0; i--) {
    const x = i % s.width;
    const y = Math.floor(i / s.width);
    if (vis[i] === 1 || s.units.some((u) => u.carriedBy === null && Math.abs(u.x - x) + Math.abs(u.y - y) <= (playerAt(s, u.owner).team === team ? 1 : 0))) continue;
    return [x, y];
  }
  return null;
}

/** A copy of `s` changed by `change` (which gets the copy and the copy's first hidden unit). */
function variant(s: GameState, rules: Ruleset, seat: number, change: (c: GameState, u: Unit) => boolean): GameState | null {
  const c = structuredClone(s);
  const u = hiddenFrom(c, rules, seat).hidden.find((x) => x.carriedBy === null);
  return u && change(c, u) ? c : null;
}

const moveTo = (c: GameState, u: Unit, [x, y]: [number, number]) => {
  for (const v of c.units) if (v.id === u.id || v.carriedBy === u.id) Object.assign(v, { x, y });
};

describe('battle view (viewFor)', () => {
  it('withholds what the games hide in fog, keeps what they show', () => {
    const g = fogGame('river', DEMO_MAPS.river!, 7, 60);
    const s = structuredClone(g.transitions.at(-1)!.after);
    const { vis, hidden } = hiddenFrom(s, g.rules, 0);
    expect(hidden.length).toBeGreaterThan(0);
    const v = viewFor(s, g.rules, 0);
    expect(v.rng).toEqual(startGame({ mapId: '', map: DEMO_MAPS.river!, base: 'aw2', cos: [null, null], seed: 0 }).state.rng);
    expect(v.players[1]!.funds).toBe(0);
    expect(v.players[0]!.funds).toBe(s.players[0]!.funds);
    expect(v.players[1]!.charge).toBe(s.players[1]!.charge);
    expect(v.stats.unitsBuilt).toEqual(s.stats.unitsBuilt);
    expect(v.stats.damageDealt[1]).toBe(0);
    for (const u of v.units) if (u.owner === 1) expect(u.cargo).toEqual([]);
    expect(v.units.map((u) => u.id).sort()).toEqual(s.units.filter((u) => !hidden.includes(u)).map((u) => u.id).sort());
    // River plays AW2 rules: unseen properties lose their owner, HQs keep theirs; unseen capture progress reads untouched.
    v.tiles.forEach((t, i) => {
      if (vis[i] === 1) return expect(t).toEqual(s.tiles[i]);
      expect(t.capturePoints).toBe(g.rules.general.capturePoints);
      if (isProperty(t.terrain) && t.terrain !== 'hq') expect(t.owner).toBeNull();
    });
    // Live unit counts are public (hidden units are not in the view), property counts only with a property goal.
    const { counts } = matchView(s, g.rules, 0, 1);
    expect(counts).toEqual({ units: s.players.map((p) => s.units.filter((u) => u.owner === p.index).length), properties: null });
    expect(matchView({ ...s, captureLimit: 20 }, g.rules, 0, 1).counts.properties).toEqual(s.players.map((p) => s.tiles.filter((t) => t.owner === p.index && isProperty(t.terrain)).length));
    const clear = { ...s, fog: false };
    expect(viewFor(clear, g.rules, 0)).toEqual({ ...clear, rng: v.rng });
  });

  it('shows unseen owners on Dual Strike rules', () => {
    const g = games.find((x) => x.name === 'island')!;
    const s = g.transitions.at(-1)!.after;
    const { vis } = hiddenFrom(s, g.rules, 0);
    const v = viewFor(s, g.rules, 0);
    v.tiles.forEach((t, i) => vis[i] !== 1 && expect(t.owner).toBe(s.tiles[i]!.owner));
  });

  it('is the same bytes whatever the seat cannot see (moved, damaged, added, loaded, funds, luck, capture, owner)', () => {
    const counts: Record<string, number> = {};
    const same = (name: string, a: GameState, b: GameState | null, rules: Ruleset, seat: number, whole = true) => {
      if (!b) return;
      counts[name] = (counts[name] ?? 0) + 1;
      const view = (x: GameState) => (whole ? matchView(x, rules, seat, 1) : viewFor(x, rules, seat));
      expect(bytes(view(b)), `${name}, seat ${seat}`).toBe(bytes(view(a)));
    };
    for (const { g, s, seat } of samples) {
      const { rules } = g;
      const free = hiddenTile(s, rules, seat);
      const team = playerAt(s, seat).team;
      const { vis } = hiddenFrom(s, rules, seat);
      const unseen = s.tiles.findIndex((t, i) => vis[i] !== 1 && isProperty(t.terrain) && t.terrain !== 'hq');
      same('moved', s, free && variant(s, rules, seat, (c, u) => (moveTo(c, u, free), true)), rules, seat);
      same('damaged', s, variant(s, rules, seat, (_, u) => ((u.hp = u.hp === 10 ? 20 : 10), true)), rules, seat);
      // A hidden build changes the public counts: the state's view alone must not show it.
      same('added', s, free && variant(s, rules, seat, (c, u) => (c.units.push({ ...u, id: c.nextUnitId++, x: free[0], y: free[1], cargo: [] }), true)), rules, seat, false);
      same('luck', s, { ...structuredClone(s), rng: [1, 2, 3, 4] }, rules, seat);
      const other = s.players.find((p) => p.team !== team)!;
      const richer = structuredClone(s);
      richer.players[other.index]!.funds += 1000;
      richer.stats.damageDealt[other.index] = (richer.stats.damageDealt[other.index] ?? 0) + 100;
      same('funds', s, richer, rules, seat);
      if (unseen >= 0) {
        const captured = structuredClone(s);
        captured.tiles[unseen]!.capturePoints = 5;
        same('capture', s, captured, rules, seat);
        if (rules.base !== 'awds') {
          const owned = structuredClone(s);
          owned.tiles[unseen]!.owner = owned.tiles[unseen]!.owner === other.index ? null : other.index;
          same('owner', s, owned, rules, seat, false);
        }
      }
      const transport = s.units.find((u) => {
        const carries = unitStats(rules, u.type).carries;
        return playerAt(s, u.owner).team !== team && !hiddenFrom(s, rules, seat).hidden.includes(u) && carries && u.cargo.length < carries.capacity;
      });
      if (transport && free) {
        const type = unitStats(rules, transport.type).carries!.types[0]!;
        const cargo = (c: GameState, aboard: boolean): GameState => {
          const id = c.nextUnitId++;
          const at = aboard ? { x: transport.x, y: transport.y, carriedBy: transport.id } : { x: free[0], y: free[1], carriedBy: null };
          c.units.push({ ...transport, ...at, id, type, cargo: [], hp: 100 });
          if (aboard) c.units.find((u) => u.id === transport.id)!.cargo.push(id);
          return c;
        };
        same('loaded', cargo(structuredClone(s), false), cargo(structuredClone(s), true), rules, seat);
      }
    }
    for (const name of ['moved', 'damaged', 'added', 'luck', 'funds', 'capture', 'owner', 'loaded']) expect(counts[name], name).toBeGreaterThan(5);
  });

  it('leaks nothing of a hidden unit: no id, no field of it', () => {
    let checked = 0;
    for (const { g, s, seat } of samples) {
      const marked = structuredClone(s);
      const { hidden } = hiddenFrom(marked, g.rules, seat);
      if (!hidden.length) continue;
      for (const u of hidden) u.fuel = 31337;
      const ids = new Set(hidden.map((u) => u.id));
      const view = matchView(marked, g.rules, seat, 1);
      expect(JSON.stringify(view)).not.toContain('31337');
      for (const u of view.state.units) {
        expect(ids.has(u.id)).toBe(false);
        expect(u.cargo.some((c) => ids.has(c))).toBe(false);
        if (u.carriedBy !== null) expect(ids.has(u.carriedBy)).toBe(false);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('is faithful: the seat whose turn it is gets the same vision, menus, targets, forecasts and builds', () => {
    let units = 0;
    for (const { g, s, seat } of samples) {
      if (seat !== s.current) continue;
      const { rules } = g;
      const v = viewFor(s, rules, seat);
      const team = playerAt(s, seat).team;
      const vis = visibleTiles(s, rules, team);
      expect(visibleTiles(v, rules, team)).toEqual(vis);
      const view: View = { team, vis };
      // Units the team cannot see on tiles it sees (dived): the full state blocks paths through them, the view does not, as in the games.
      const ghosts = hiddenFrom(s, rules, seat).hidden.some((u) => u.carriedBy === null && vis[u.y * s.width + u.x] === 1);
      for (const u of readyUnits(s)) {
        const w = v.units.find((x) => x.id === u.id)!;
        expect(availableActions(v, rules, w, w.x, w.y, view)).toEqual(availableActions(s, rules, u, u.x, u.y, view));
        const targets = attackTargets(s, rules, u, u.x, u.y, false, view);
        expect(attackTargets(v, rules, w, w.x, w.y, false, view)).toEqual(targets);
        for (const [x, y] of targets) {
          const target = visibleUnitAt(s, view, x, y, u.id);
          if (target) expect(forecast(v, rules, w, w.x, w.y, visibleUnitAt(v, view, x, y, u.id)!)).toEqual(forecast(s, rules, u, u.x, u.y, target));
        }
        if (!ghosts) expect(destinations(v, rules, w, view)).toEqual(destinations(s, rules, u, view));
        units++;
      }
      s.tiles.forEach((_, i) => expect(buildOptions(v, rules, i % s.width, Math.floor(i / s.width))).toEqual(buildOptions(s, rules, i % s.width, Math.floor(i / s.width))));
      for (const which of ['power', 'superPower'] as const) expect(canUsePower(v, rules, seat, which)).toBe(canUsePower(s, rules, seat, which));
    }
    expect(units).toBeGreaterThan(30);
  });
});
