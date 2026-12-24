import { describe, expect, it } from 'vitest';
import { canSeeUnit, playerAt, visibleTiles, type Action, type GameEvent, type Unit } from '@awm/engine';
import { diffView, LocalMatches, type MatchService, type Profile } from '@awm/online';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Controller } from '../src/game/controller.js';
import { MatchSession } from '../src/game/match-session.js';
import { setLanguage } from '../src/i18n/index.js';
import { hudHtml } from '../src/ui/game/hud.js';

setLanguage('en');

/** A battle refereed by its server (`LocalMatches`, the same `playMatch` as the edge function), played through the controller from each seat's view. */

const ann: Profile = { id: 'u-ann', name: 'Ann' };
const bob: Profile = { id: 'u-bob', name: 'Bob' };

function server() {
  let user: Profile = ann;
  const clock = { now: Date.parse('2026-12-17T12:00:00Z') };
  const matches = new LocalMatches({ user: () => user, get: async () => null }, { seed: () => 9, now: () => clock.now });
  /** The service as one player's device sees it: every call is theirs. */
  const as = (p: Profile): MatchService =>
    new Proxy(matches, {
      get(target, key) {
        const f: unknown = Reflect.get(target, key);
        return typeof f === 'function'
          ? (...args: unknown[]) => {
              user = p;
              return Reflect.apply(f, target, args);
            }
          : f;
      },
    });
  return { as, clock };
}

/** A seat's device: its session on the head view, its controller, and what the screen was asked to present. */
async function device(service: MatchService, id: string) {
  const { view } = await service.view(id);
  const session = new MatchSession(id, view, 'aw2', service);
  const shown: GameEvent[][] = [];
  const undone: number[] = [];
  const glimpsed: Unit[] = [];
  const sent: Action[] = [];
  let recalled = 0;
  const ctrl = new Controller(session, {
    onAction: (events, _trapped, glimpse) => {
      shown.push(events);
      glimpsed.push(...glimpse);
    },
    onUndo: () => undone.push(session.seq),
    onSent: (a) => sent.push(a),
    onRecalled: () => recalled++,
  });
  return { session, ctrl, shown, undone, glimpsed, sent, recalled: () => recalled, service };
}
type Device = Awaited<ReturnType<typeof device>>;

/** Moves the seat's first unit that can go somewhere else, and has it wait there. */
async function moveOne(d: Device): Promise<boolean> {
  const s = d.session.state;
  for (const u of s.units.filter((x) => x.owner === s.current && !x.done && x.carriedBy === null)) {
    d.ctrl.tap(u.x, u.y);
    const m = d.ctrl.mode;
    const end = m.kind === 'selected' ? [...m.ends].find((i) => i !== u.y * s.width + u.x) : undefined;
    if (end === undefined) {
      d.ctrl.cancel();
      continue;
    }
    d.ctrl.tap(end % s.width, Math.floor(end / s.width));
    d.ctrl.choose('wait');
    expect(d.ctrl.mode.kind).toBe('pending');
    // The screen is told as the order leaves, so that the move walks while the server answers.
    expect(d.sent.at(-1)).toMatchObject({ type: 'move', unit: u.id });
    await d.ctrl.settled();
    return true;
  }
  return false;
}

async function endTurn(d: Device): Promise<void> {
  d.ctrl.openMainMenu();
  d.ctrl.choose('endTurn');
  await d.ctrl.settled();
}

/** The other seats' steps, fetched and presented one by one until the seat's turn (or the end). */
async function watch(d: Device): Promise<void> {
  await d.session.sync();
  for (let n = 0; n < 200 && d.ctrl.mode.kind === 'remote'; n++) {
    d.ctrl.remoteStep();
    await d.ctrl.settled();
  }
}

/** Every enemy unit the seat's view holds is one its team sees: fog hides the rest. */
function onlySeen(d: Device): void {
  const s = d.session.state;
  const team = playerAt(s, d.session.seat).team;
  const vis = visibleTiles(s, d.session.rules, team);
  for (const u of s.units) if (playerAt(s, u.owner).team !== team && u.carriedBy === null) expect(canSeeUnit(s, vis, team, u)).toBe(true);
}

async function fogBattle() {
  const { as, clock } = server();
  const created = await as(ann).create({ map: DEMO_MAPS.river, settings: { fog: true, funds: 3000, turnHours: 72 }, co: null });
  await as(bob).join(created.code, null);
  const a = await device(as(ann), created.match.id);
  const b = await device(as(bob), created.match.id);
  return { a, b, as, clock, id: created.match.id };
}

describe('online battle play', () => {
  it('plays a fog battle from both seats: orders wait for the server, the other seat sees its steps, views match the head by content', async () => {
    const { a, b } = await fogBattle();
    expect(a.ctrl.mode.kind).toBe('idle');
    expect(b.ctrl.mode.kind).toBe('remote');
    expect(a.session.setup.map.units).toEqual([]);
    for (let turn = 0; turn < 6; turn++) {
      const [me, other] = turn % 2 === 0 ? [a, b] : [b, a];
      expect(me.ctrl.mode.kind).toBe('idle');
      const before = me.shown.length;
      while (await moveOne(me)) onlySeen(me);
      expect(me.shown.length).toBeGreaterThan(before);
      await endTurn(me);
      expect(me.ctrl.mode.kind).toBe('remote');
      const seen = other.shown.length;
      await watch(other);
      expect(other.shown.length).toBeGreaterThan(seen);
      expect(other.ctrl.mode.kind).toBe('idle');
      onlySeen(other);
      // Rebuilt from the steps, the view is the server's head view (compared by content: jsonb reorders keys).
      expect(other.session.state).toEqual((await other.service.view(other.session.id)).view.state);
    }
    expect(a.session.state.day).toBeGreaterThan(2);
  });

  it('takes an order back once through the server, and explains a refused order', async () => {
    const { a, as, id } = await fogBattle();
    const start = structuredClone(a.session.state);
    expect(await moveOne(a)).toBe(true);
    expect(a.session.undoBlock()).toBeNull();
    a.ctrl.undo();
    expect(a.ctrl.mode.kind).toBe('pending');
    await a.ctrl.settled();
    expect(a.undone).toHaveLength(1);
    expect(a.session.state).toEqual(start);
    expect(a.session.log).toHaveLength(0);

    // A second device of the same player, left behind: its order is refused as stale, then it catches up.
    expect(await moveOne(a)).toBe(true);
    const late = await device(as(ann), id);
    expect(await moveOne(a)).toBe(true);
    const t = late.session.state;
    const unit = t.units.find((u) => u.owner === t.current && !u.done && !a.session.state.units.find((x) => x.id === u.id)?.done);
    expect(unit).toBeDefined();
    if (!unit) return;
    late.ctrl.tap(unit.x, unit.y);
    const m = late.ctrl.mode;
    const end = m.kind === 'selected' ? [...m.ends].find((i) => i !== unit.y * t.width + unit.x) : undefined;
    expect(end).toBeDefined();
    late.ctrl.tap((end ?? 0) % t.width, Math.floor((end ?? 0) / t.width));
    late.ctrl.choose('wait');
    expect(late.sent).toHaveLength(1);
    await late.ctrl.settled();
    expect(late.ctrl.toast).toBe('match.refused.stale');
    // The move that walked ahead of the answer is called back.
    expect(late.recalled()).toBe(1);
    expect(a.recalled()).toBe(0);
    // The order it missed comes as a step to present, then the turn is its own again.
    expect(late.ctrl.mode.kind).toBe('remote');
    await watch(late);
    expect(late.ctrl.mode.kind).toBe('idle');
    expect(late.session.state).toEqual(a.session.state);
  });

  it('brings the other seat\'s steps by polling (`refresh`) only while their turn is on', async () => {
    const { a, b } = await fogBattle();
    // An online battle has no Restart: not on the player's turn,
    a.ctrl.openMainMenu();
    expect(a.ctrl.mode.kind === 'menu' ? a.ctrl.mode.menu.items.map((i) => i.id) : []).not.toContain('restart');
    a.ctrl.cancel();
    // While the other seat plays, the game menu holds Options and Quit only, and closing it goes back to watching.
    b.ctrl.openMainMenu();
    expect(b.ctrl.mode.kind === 'menu' ? b.ctrl.mode.menu.items.map((i) => i.id) : []).toEqual(['settings', 'exit']);
    b.ctrl.cancel();
    expect(b.ctrl.mode.kind).toBe('remote');
    await a.ctrl.refresh();
    expect(a.ctrl.mode.kind).toBe('idle');
    expect(await moveOne(a)).toBe(true);
    await b.ctrl.refresh();
    expect(b.session.waiting).toBe(true);
    // While steps wait to be presented, polling asks nothing more.
    const seq = b.session.seq;
    await b.ctrl.refresh();
    expect(b.session.seq).toBe(seq);
    await endTurn(a);
    for (let n = 0; n < 50 && b.ctrl.mode.kind === 'remote'; n++) {
      if (!b.session.waiting) await b.ctrl.refresh();
      b.ctrl.remoteStep();
      await b.ctrl.settled();
    }
    expect(b.ctrl.mode.kind).toBe('idle');
    expect(b.session.state).toEqual((await b.service.view(b.session.id)).view.state);
  });

  it('opened later from the view it last presented, a seat watches the turn it missed step by step', async () => {
    const { a, b, as, id } = await fogBattle();
    // Bob's device closes on its view before Ann's turn; Ann plays her whole turn meanwhile.
    const kept = structuredClone(b.session.presented);
    while (await moveOne(a)) onlySeen(a);
    await endTurn(a);
    const head = await as(bob).view(id, kept.seq);
    expect(head.steps.length).toBeGreaterThan(1);

    const later = new MatchSession(id, kept, 'aw2', as(bob));
    later.receive(head.view, head.steps);
    const shown: GameEvent[][] = [];
    const ctrl = new Controller(later, { onAction: (events) => shown.push(events) });
    expect(ctrl.mode.kind).toBe('remote');
    for (let n = 0; n < 200 && ctrl.mode.kind === 'remote'; n++) {
      ctrl.remoteStep();
      await ctrl.settled();
    }
    expect(shown).toHaveLength(head.steps.length);
    expect(ctrl.mode.kind).toBe('idle');
    expect(later.state).toEqual(head.view.state);

    // Steps that no longer follow the kept view (the server dropped older ones): the head view, nothing to present.
    const stale = new MatchSession(id, kept, 'aw2', as(bob));
    stale.receive(head.view, head.steps.slice(1));
    expect(stale.waiting).toBe(false);
    expect(stale.state).toEqual(head.view.state);
  });

  it('hands the screen the units a step shows only crossing the seat\'s sight (`glimpse`)', async () => {
    const { b } = await fogBattle();
    const view = b.session.presented;
    const passing: Unit = { ...structuredClone(view.state.units[0]!), id: 999, x: 3, y: 2 };
    const step = { seq: view.seq + 1, seat: view.seat, action: null, events: [], diff: diffView(view, { ...view, seq: view.seq + 1 }), glimpse: [passing] };
    b.session.receive(view, [step]);
    b.ctrl.remoteStep();
    await b.ctrl.settled();
    expect(b.glimpsed).toEqual([passing]);
    // It is presented, never kept: the view holds no such unit.
    expect(b.session.state.units.some((u) => u.id === 999)).toBe(false);
  });

  it('shows "?" for the funds fog withholds: the other team\'s, never the seat\'s own', async () => {
    const { a, b } = await fogBattle();
    const funds = (d: Device) => hudHtml({ ctrl: d.ctrl, color: () => '#000', num: new Intl.NumberFormat('en'), picture: () => '' }, false).match(/gm-funds">([^<]*)</)?.[1];
    expect(funds(a)).toMatch(/^[\d,]+ G$/);
    expect(b.session.fundsWithheld(0)).toBe(true);
    expect(b.session.fundsWithheld(1)).toBe(false);
    expect(funds(b)).toBe('? G');
  });

  it('ends a turn the clock ran out, says so on the other device, and resigns an army after two in a row', async () => {
    const { a, b, as, id, clock } = await fogBattle();
    const HOUR = 3_600_000;
    // Ann is away: 71 hours change nothing, 73 end her turn (3 days a turn).
    clock.now += 71 * HOUR;
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('remote');
    clock.now += 2 * HOUR;
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('idle');
    expect(b.ctrl.toast).toBe('match.timeUp');
    expect(b.ctrl.toastPlayer).toBe(0);
    await endTurn(b);
    // Ann's device opens on her turn, then she stays away again: the second missed turn resigns her army.
    await watch(a);
    expect(a.ctrl.mode.kind).toBe('idle');
    clock.now += 73 * HOUR;
    // Opened again (here, a fresh device), the battle is over: Ann's army resigned.
    const later = await device(as(ann), id);
    expect(later.ctrl.mode.kind).toBe('gameOver');
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('gameOver');
    expect(b.session.state.winnerTeam).toBe(b.session.viewerTeam());
  });

  it('ends the battle for both seats when one resigns', async () => {
    const { a, b } = await fogBattle();
    a.ctrl.openMainMenu();
    a.ctrl.choose('exit');
    // Quit offers Resign and Back to menu only.
    const quit = a.ctrl.mode.kind === 'menu' ? a.ctrl.mode.menu.items.map((i) => i.id) : [];
    expect(quit).toEqual(['resign', 'quit', 'cancel']);
    a.ctrl.choose('resign');
    a.ctrl.choose('resignYes');
    await a.ctrl.settled();
    // The resignation goes through `MatchService.resign`; its step comes back like another seat's.
    expect(a.ctrl.mode.kind).toBe('remote');
    await watch(a);
    expect(a.ctrl.mode.kind).toBe('gameOver');
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('gameOver');
    expect(b.session.ended).toBe(true);
  });
});
