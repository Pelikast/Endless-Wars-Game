import { describe, expect, it } from 'vitest';
import type { GameEvent, Unit } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { unitLabels } from '../src/game/service.js';
import { heldSteps, LABEL_ZOOM } from '../src/render/unit-labels.js';

function game() {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
  const s = session.state;
  const before = new Map<number, Unit>(s.units.map((u) => [u.id, { ...u }]));
  const all = { team: s.players[0]!.team, vis: s.tiles.map(() => true) };
  return { s, before, all };
}

describe('labels popped up at units', () => {
  it('shows TRAP! where a hidden enemy stopped a move', () => {
    const { s, before, all } = game();
    const moved: GameEvent = { type: 'moved', unit: s.units[0]!.id, path: [[2, 3]], trapped: true };
    expect(unitLabels([moved], s, before, all)).toEqual([{ x: 2, y: 3, kind: 'trap' }]);
    expect(unitLabels([{ ...moved, trapped: false }], s, before, all)).toEqual([]);
  });

  it('shows SUPPLY on each of the new player’s units served at the start of the day', () => {
    const { s, before, all } = game();
    const [a, b] = s.units.filter((u) => u.owner === s.current);
    a!.hp -= 20;
    b!.fuel -= 5;
    const repaired = new Map(before);
    repaired.set(a!.id, { ...a! });
    repaired.set(b!.id, { ...b! });
    a!.hp += 20;
    b!.fuel += 5;
    const turn: GameEvent = { type: 'turn', player: s.current, day: 2 };
    expect(unitLabels([turn], s, repaired, all)).toEqual([
      { x: a!.x, y: a!.y, kind: 'supply' },
      { x: b!.x, y: b!.y, kind: 'supply' },
    ]);
    // A power's healing shows nothing.
    expect(unitLabels([turn, { type: 'power', player: s.current, which: 'power' }], s, repaired, all)).toEqual([]);
  });

  it('shows REPAIR or SUPPLY next to a supplier that acted, nothing after another unit’s move', () => {
    const { s, before, all } = game();
    const boat = s.units[0]!;
    const friend = s.units[1]!;
    boat.type = 'blackBoat';
    friend.x = boat.x + 1;
    friend.y = boat.y;
    const was = new Map(before);
    was.set(friend.id, { ...friend, hp: friend.hp - 10 });
    const moved: GameEvent = { type: 'moved', unit: boat.id, path: [], trapped: false };
    expect(unitLabels([moved], s, was, all)).toEqual([{ x: friend.x, y: friend.y, kind: 'repair' }]);
    boat.type = 'tank';
    expect(unitLabels([moved], s, was, all)).toEqual([]);
  });

  it('zooms from twice the size like ZoomSpriteTask_Update, and holds the last picture', () => {
    expect(LABEL_ZOOM[0]).toBe(2);
    expect(LABEL_ZOOM.at(-1)).toBe(1);
    expect(heldSteps([[7, 0], [2, 1], [1, 0]], 48)).toEqual([[7, 0], [2, 1], [39, 0]]);
    expect(heldSteps([[1, 0]], 24)).toEqual([[24, 0]]);
  });
});
