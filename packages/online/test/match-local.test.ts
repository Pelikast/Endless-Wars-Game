import { describe, expect, it } from 'vitest';
import { nextAiAction } from '@awm/ai';
import type { Profile, PublishedMap } from '../src/index.js';
import { applyViewDiff, formatCode, LocalMatches, publicMap, OnlineError, rulesFor, type LocalMatchData, type MatchView } from '../src/index.js';
import { sha256Hex } from '../src/index.js';
import { DEMO_MAPS } from './match-games.js';

/** `LocalMatches` (docs/MATCHES.md § 4.6): a whole battle on one device, through the same checks as the server. */

const ann: Profile = { id: 'u-ann', name: 'Ann' };
const bob: Profile = { id: 'u-bob', name: 'Bob' };

function service(published: Record<string, PublishedMap> = {}) {
  let user: Profile | null = ann;
  let saved: LocalMatchData | null = null;
  let n = 0;
  const matches = new LocalMatches(
    { user: () => user, get: async (id) => published[id] ?? null },
    { seed: () => 42, random: (k) => new Uint8Array(k).fill(++n), storage: { load: () => saved, save: (d) => (saved = structuredClone(d)) } },
  );
  return { matches, as: (p: Profile | null) => (user = p), saved: () => saved };
}

describe('LocalMatches', () => {
  it('invites, starts, plays a fog battle from each seat view and lists it', async () => {
    const { matches, as, saved } = service();
    const { match, code } = await matches.create({ map: DEMO_MAPS.river!, settings: { fog: true, funds: 2000, turnHours: 72 }, co: null });
    expect(match.status).toBe('open');
    expect(code).toMatch(/^[23456789A-HJ-NP-Z]{8}$/);
    expect(JSON.stringify(saved())).not.toContain(code);
    await expect(matches.join('A'.repeat(22), null)).rejects.toThrow(OnlineError);
    as(bob);
    const joined = await matches.join(code, null);
    expect(joined.status).toBe('active');
    expect(joined.seats.map((s) => [s.name, s.you])).toEqual([['Ann', false], ['Bob', true]]);
    expect((await matches.list())[0]!.yourTurn).toBe(false);

    const rules = rulesFor(DEMO_MAPS.river!, 'aw2').rules;
    const views = new Map<string, MatchView>();
    for (let n = 0; n < 80; n++) {
      // The army whose turn it is plays from its own view, as the client will, kept up to date by its steps.
      as(ann);
      const p = (await matches.list())[0]!.yourTurn ? ann : bob;
      as(p);
      const known = views.get(p.id);
      const { view, steps } = await matches.view(match.id, known?.seq);
      if (known) {
        const rebuilt = steps.reduce<MatchView | null>((v, s) => v && applyViewDiff(v, s.diff), known);
        expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(view));
      }
      // The public map comes with the view: its rules for the client, never its opening units.
      expect(view.map).toEqual(publicMap(DEMO_MAPS.river!));
      expect(Object.keys(view.map ?? {}).sort()).toEqual(['name', 'rules']);
      views.set(p.id, view);
      const step = await matches.act(match.id, view.seq, nextAiAction(view.state, rules, 'normal'));
      expect(step.seat).toBe(view.seat);
      expect(step.seq).toBe(view.seq + 1);
    }
    expect((await matches.list())[0]!.day).toBeGreaterThan(2);
    await matches.resign(match.id);
    const [ended] = await matches.list();
    expect(ended!.status).toBe('ended');
    expect(ended!.ended?.winnerTeam).not.toBe(null);
    const again = await matches.rematch(match.id);
    expect(again.match.status).toBe('open');
    expect(again.match.seats[0]!.you).toBe(true);
    expect((await matches.list()).map((m) => m.status)).toEqual(['open', 'ended']);
  });

  it('lets a person play an army the map meant for the computer, and keeps it a person\'s through a rematch', async () => {
    const { matches, as } = service();
    const map = { ...DEMO_MAPS.river!, players: DEMO_MAPS.river!.players.map((p, i) => ({ ...p, ai: i === 1 })) };
    const { match, code } = await matches.create({ map, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    as(bob);
    expect((await matches.join(code, null)).status).toBe('active');
    const rules = rulesFor(map, 'aw2').rules;
    // Ann plays her turn; the second army, flagged for the computer, then waits for Bob: nothing plays it.
    as(ann);
    let { view } = await matches.view(match.id);
    for (let n = 0; n < 40 && view.state.current === 0; n++) {
      await matches.act(match.id, view.seq, nextAiAction(view.state, rules, 'normal'));
      view = (await matches.view(match.id)).view;
    }
    expect(view.state.current).toBe(1);
    expect(view.state.players.map((p) => p.ai)).toEqual([false, false]);
    as(bob);
    ({ view } = await matches.view(match.id));
    const step = await matches.act(match.id, view.seq, nextAiAction(view.state, rules, 'normal'));
    expect(step.seat).toBe(1);
    await matches.resign(match.id);
    const again = await matches.rematch(match.id);
    expect(again.match.status).toBe('open');
    as(ann);
    expect((await matches.join(again.code, null)).status).toBe('active');
  });

  it('shows an invitation before it is taken, and takes it by the code as typed (lower case, with the dash, spaces)', async () => {
    const { matches, as } = service();
    const { match, code } = await matches.create({ map: DEMO_MAPS.river!, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    as(bob);
    expect(await matches.peek(formatCode(code))).toEqual({ mapName: DEMO_MAPS.river!.name, base: 'aw2', creator: 'Ann', taken: 1, seats: 2 });
    // Peeking takes no seat.
    expect((await matches.list()).length).toBe(0);
    const typed = ` ${formatCode(code).toLowerCase()} `;
    expect((await matches.join(typed, null)).id).toBe(match.id);
    await expect(matches.peek(code)).rejects.toMatchObject({ code: 'invalid', reason: 'started' });
    await expect(matches.join(code, null)).rejects.toMatchObject({ code: 'invalid', reason: 'started' });
  });

  it('refuses a code nobody holds, and what is not a code', async () => {
    const { matches, as } = service();
    await matches.create({ map: DEMO_MAPS.river!, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    as(bob);
    await expect(matches.peek('ZZZZ-ZZZZ')).rejects.toMatchObject({ code: 'notFound' });
    await expect(matches.join('ZZZZZZZZ', null)).rejects.toMatchObject({ code: 'notFound' });
    for (const typed of ['', 'ABCD', 'ABCD-EFG0', 'ABCD-EFGHJ', 'ABCD EFG!']) {
      await expect(matches.peek(typed)).rejects.toMatchObject({ code: 'invalid', reason: 'code' });
      await expect(matches.join(typed, null)).rejects.toMatchObject({ code: 'invalid', reason: 'code' });
    }
  });

  it('still joins a battle by the token of its old invitation link, as it is', async () => {
    const token = 'Ab-_Ab-_Ab-_Ab-_Ab-_Ab';
    const { matches, as, saved } = service();
    const { match } = await matches.create({ map: DEMO_MAPS.river!, settings: { fog: false, funds: 1000, turnHours: 72 }, co: null });
    // A battle made before codes: its invitation is the token's hash.
    const data = saved()!;
    data.matches[match.id]!.record.inviteHash = await sha256Hex(token);
    const legacy = new LocalMatches({ user: () => bob, get: async () => null }, { storage: { load: () => data, save: () => undefined } });
    expect(await legacy.peek(token)).toMatchObject({ creator: 'Ann', taken: 1 });
    // Case matters in a token: it is not normalised.
    await expect(legacy.join(token.toUpperCase(), null)).rejects.toMatchObject({ code: 'notFound' });
    expect((await legacy.join(token, null)).status).toBe('active');
    as(ann);
  });

  it('plays the host\'s teams, from a published map or an own one, and keeps them for the rematch', async () => {
    const island = '00000000-0000-4000-8000-0000000000aa';
    const { matches, as } = service({ [island]: { map: DEMO_MAPS.island! } as PublishedMap });
    const settings = { fog: false, funds: 0, turnHours: null };
    const teamsIn = async (id: string) => (await matches.view(id)).view.state.players.map((p) => p.team);
    // The length is checked once the published map is loaded; a map sent with the request is checked at once.
    await expect(matches.create({ mapId: island, settings, co: null, teams: [0, 1, 0] })).rejects.toMatchObject({ code: 'invalid', reason: 'teams' });
    await expect(matches.create({ map: DEMO_MAPS.island!, settings, co: null, teams: [0, 1, 0] })).rejects.toMatchObject({ code: 'invalid', reason: 'teams' });
    await expect(matches.create({ mapId: island, settings, co: null, teams: [2, 2] })).rejects.toMatchObject({ code: 'invalid', reason: 'teams' });
    // The map's own teams are 0 and 1: the host swaps them.
    const first = await matches.create({ mapId: island, settings, co: null, teams: [3, 2] });
    as(bob);
    await matches.join(first.code, null);
    as(ann);
    expect(await teamsIn(first.match.id)).toEqual([3, 2]);
    const again = await matches.rematch(first.match.id);
    as(bob);
    await matches.join(again.code, null);
    as(ann);
    expect(await teamsIn(again.match.id)).toEqual([3, 2]);
    const own = await matches.create({ map: DEMO_MAPS.island!, settings, co: null, teams: [1, 0] });
    as(bob);
    await matches.join(own.code, null);
    as(ann);
    expect(await teamsIn(own.match.id)).toEqual([1, 0]);
    const plain = await matches.create({ mapId: island, settings, co: null });
    as(bob);
    await matches.join(plain.code, null);
    as(ann);
    expect(await teamsIn(plain.match.id)).toEqual([0, 1]);
  });

  it('lets one device hold every seat, and takes a quiet order back', async () => {
    const island = '00000000-0000-4000-8000-0000000000aa';
    const { matches, as } = service({ [island]: { map: DEMO_MAPS.island! } as PublishedMap });
    const settings = { fog: false, funds: 0, turnHours: null };
    await expect(matches.create({ mapId: '00000000-0000-4000-8000-00000000000f', settings, co: null })).rejects.toMatchObject({ code: 'notFound' });
    const { match, code } = await matches.create({ mapId: island, settings, co: 'awds:andy' });
    expect(match.mapName).toBe(DEMO_MAPS.island!.name);
    await matches.join(code, 'awds:max');
    const { view } = await matches.view(match.id);
    const unit = view.state.units.find((u) => u.owner === view.seat)!;
    const step = await matches.act(match.id, view.seq, { type: 'move', unit: unit.id, path: [], then: { type: 'wait' } });
    const back = await matches.undo(match.id, step.seq);
    expect(back.cause).toBe('undo');
    expect((await matches.view(match.id)).view.state).toEqual(view.state);
    await expect(matches.undo(match.id, back.seq)).rejects.toMatchObject({ code: 'invalid' });
    await matches.act(match.id, back.seq, { type: 'endTurn' });
    expect((await matches.view(match.id)).view.seat).toBe(1);
    as(null);
    await expect(matches.list()).rejects.toMatchObject({ code: 'signedOut' });
  });
});
