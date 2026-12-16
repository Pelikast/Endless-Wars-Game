import { describe, expect, it } from 'vitest';
import { nextAiAction } from '@awm/ai';
import type { Profile, PublishedMap } from '../src/index.js';
import { applyViewDiff, LocalMatches, publicMap, OnlineError, rulesFor, type LocalMatchData, type MatchView } from '../src/index.js';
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
    { inviteBase: 'https://example.test/', seed: () => 42, random: (k) => new Uint8Array(k).fill(++n), storage: { load: () => saved, save: (d) => (saved = structuredClone(d)) } },
  );
  return { matches, as: (p: Profile | null) => (user = p), saved: () => saved };
}

const tokenOf = (url: string) => new URL(url).searchParams.get('join')!;

describe('LocalMatches', () => {
  it('invites, starts, plays a fog battle from each seat view and lists it', async () => {
    const { matches, as, saved } = service();
    const { match, inviteUrl } = await matches.create({ map: DEMO_MAPS.river!, settings: { fog: true, funds: 2000, turnHours: 72 }, co: null });
    expect(match.status).toBe('open');
    expect(inviteUrl).toMatch(/^https:\/\/example\.test\/\?join=[A-Za-z0-9_-]{22}$/);
    expect(JSON.stringify(saved())).not.toContain(tokenOf(inviteUrl));
    await expect(matches.join('A'.repeat(22), null)).rejects.toThrow(OnlineError);
    as(bob);
    const joined = await matches.join(tokenOf(inviteUrl), null);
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

  it('lets one device hold every seat, and takes a quiet order back', async () => {
    const island = '00000000-0000-4000-8000-0000000000aa';
    const { matches, as } = service({ [island]: { map: DEMO_MAPS.island! } as PublishedMap });
    const settings = { fog: false, funds: 0, turnHours: null };
    await expect(matches.create({ mapId: '00000000-0000-4000-8000-00000000000f', settings, co: null })).rejects.toMatchObject({ code: 'notFound' });
    const { match, inviteUrl } = await matches.create({ mapId: island, settings, co: 'awds:andy' });
    expect(match.mapName).toBe(DEMO_MAPS.island!.name);
    await matches.join(tokenOf(inviteUrl), 'awds:max');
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
