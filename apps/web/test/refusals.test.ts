import { describe, expect, it } from 'vitest';
import { unitAt, type Action } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Controller } from '../src/game/controller.js';
import { refusalFallback, refusalKey } from '../src/game/refusals.js';
import { Session, type GameSetup } from '../src/game/session.js';

const setup = (ai: boolean[]): GameSetup => ({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], ai, seed: 1 });

/** A game where the computer plays first, and every refusal the controller reports. */
function computerFirst() {
  const session = new Session(setup([true, false]));
  const refused: { message: string; computer: boolean }[] = [];
  const ctrl = new Controller(session, { onError: (message, computer) => refused.push({ message, computer }) });
  const infantry = unitAt(session.state, 2, 4);
  if (!infantry) throw new Error('island has no infantry at 2,4');
  return { session, ctrl, refused, infantry };
}

describe('actions the engine refuses', () => {
  it('give a sentence per known reason, a general one otherwise', () => {
    expect(refusalKey('not enough funds')).toBe('refused.funds');
    expect(refusalKey('drop tile occupied')).toBe('refused.dropOccupied');
    expect(refusalKey('something new')).toBe('refused.other');
    expect(refusalKey('toString')).toBe('refused.other');
  });

  it('show the person why their order was refused', () => {
    const session = new Session(setup([false, true]));
    const errors: boolean[] = [];
    const ctrl = new Controller(session, { onError: (_, computer) => errors.push(computer) });
    ctrl.tap(3, 2); // the base: its build menu
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.kind).toBe('build');
    // The money gone while the menu was open (the menu only offers what was affordable when it opened).
    session.state.players[0]!.funds = 0;
    ctrl.choose('infantry');
    expect(ctrl.toast).toBe('refused.funds');
    expect(errors).toEqual([false]);
    expect(session.log).toHaveLength(0);
  });

  it('stand in for a computer move: the unit waits where it stands, and the computer plays on', () => {
    const { session, ctrl, refused, infantry } = computerFirst();
    expect(ctrl.mode.kind).toBe('ai');
    const bad: Action = { type: 'move', unit: infantry.id, path: [[9, 9]], then: { type: 'wait' } };
    expect(refusalFallback(bad)).toEqual({ type: 'move', unit: infantry.id, path: [], then: { type: 'wait' } });
    ctrl.aiStep(bad);
    expect(refused).toEqual([{ message: 'invalid path', computer: true }]);
    expect(session.log).toEqual([refusalFallback(bad)]);
    expect(unitAt(session.state, 2, 4)?.done).toBe(true);
    expect(ctrl.cursor).toEqual([2, 4]); // on the unit that waited, not where the refused move went
    expect(ctrl.mode.kind).toBe('ai');
    expect(ctrl.toast).toBeNull();
  });

  it('never loop: the same refused action again ends the computer’s turn', () => {
    const { session, ctrl, refused, infantry } = computerFirst();
    const bad: Action = { type: 'move', unit: infantry.id, path: [[9, 9]], then: { type: 'wait' } };
    for (let i = 0; i < 5 && ctrl.mode.kind === 'ai'; i++) ctrl.aiStep(bad);
    expect(session.state.current).toBe(1);
    expect(ctrl.mode.kind).toBe('idle');
    expect(session.log.map((a) => a.type)).toEqual(['move', 'endTurn']);
    expect(refused.map((r) => r.message)).toEqual(['invalid path', 'unit already acted', 'unit already acted']);
  });

  it('end the computer’s turn when the refused action is not a move', () => {
    const { session, ctrl } = computerFirst();
    ctrl.aiStep({ type: 'build', x: 0, y: 0, unitType: 'infantry' });
    expect(session.state.current).toBe(1);
    expect(session.log.map((a) => a.type)).toEqual(['endTurn']);
  });
});
