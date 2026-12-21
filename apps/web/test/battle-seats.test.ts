import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { mapFingerprint, OnlineError, type MatchPreview } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { threeArmies } from './device-battle.js';
import { esc } from '../src/ui/dom.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { battleName, chooseMap, joinSpec, newBattleSpec, newDraft, previewHtml, type BattleDraft, type BattleMap, type JoinDraft } from '../src/ui/online/battle-windows.js';
import { battleRequest } from '../src/ui/online/battle-request.js';
import { checkJoin } from '../src/ui/online/join-check.js';
import { changedTeams, defaultSeats, isDevicesBattle, planOf, seatsIssue, seatsSpec, seatsSummary, stepSeats } from '../src/ui/online/seats-window.js';
import { onlineErrorText } from '../src/ui/online/text.js';

/** The Armies window, the kind of battle a draft makes, and what a device owns of a battle it joins. */

setLanguage('en');

const river = DEMO_MAPS.river;
const own: BattleMap = { label: 'River', map: river };
const color = () => 0x112233;

/** A map of three armies, the third meant for the computer, on a team of its own. */
const three = (): MapDef => {
  const map = threeArmies();
  map.players = map.players.map((p, i) => (i === 2 ? { ...p, team: 2, ai: true } : p));
  return map;
};

const mission = (map: MapDef, over: Partial<RomMission> = {}): RomMission => ({ id: 'aw2:140', game: 'aw2', group: 'versus', index: 140, name: 'Sea Ball', hard: false, map, coChoice: [], structures: [], issues: [], playable: true, reader: 3, ...over });
const romMap: BattleMap = { label: 'Sea Ball', map: river, rom: { missionId: 'aw2:140', game: 'aw2' } };

describe('the seats draft', () => {
  it('starts with every army a person, the host in the first, on the map\'s own teams', () => {
    const d = defaultSeats(river);
    expect(d.you).toBe(0);
    expect(d.seats.map((s) => s.by)).toEqual(river.players.map(() => 'human'));
    expect(d.seats.map((s) => s.team)).toEqual(river.players.map((p, i) => p.team ?? i));
    expect(seatsIssue(d)).toBeNull();
  });

  it('gives the computer the armies the map meant for it, while two people remain', () => {
    expect(defaultSeats(three()).seats.map((s) => s.by)).toEqual(['human', 'human', 'computer']);
    const all = { ...river, players: river.players.map((p, i) => ({ ...p, ai: i > 0 })) };
    expect(defaultSeats(all).seats.every((s) => s.by === 'human')).toBe(true);
  });

  it('steps who plays an army: another army taking the host\'s seat gives it back to a person', () => {
    let d = defaultSeats(three());
    expect(stepSeats(d, 'who:0', 1, river)).toBe(d);
    d = stepSeats(d, 'who:1', 1, river);
    expect(d.seats[1]?.by).toBe('computer');
    d = stepSeats(d, 'who:1', 1, river);
    expect([d.you, d.seats[0]?.by]).toEqual([1, 'human']);
    expect(d.seats.filter((_, i) => i === d.you).length).toBe(1);
  });

  it('cycles the team over 5 and the computer\'s CO through the game\'s COs and the map\'s own', () => {
    let d = defaultSeats(three());
    const team = d.seats[2]?.team ?? 0;
    expect(stepSeats(d, 'team:2', 1, river).seats[2]?.team).toBe((team + 1) % 5);
    expect(stepSeats(d, 'team:0', -1, river).seats[0]?.team).toBe(4);
    expect(stepSeats(d, 'co:0', 1, river)).toBe(d);
    d = stepSeats(d, 'co:2', 1, river);
    expect(d.seats[2]?.co).not.toBe('');
    expect(stepSeats(d, 'co:2', -1, river).seats[2]?.co).toBe('');
  });

  it('says why it breaks a rule: two people, two teams', () => {
    const d = defaultSeats(river);
    const alone = { ...d, seats: d.seats.map((s, i) => (i ? { ...s, by: 'computer' as const } : s)) };
    expect(seatsIssue(alone)).toBe('humans');
    const one = { ...d, seats: d.seats.map((s) => ({ ...s, team: 0 })) };
    expect(seatsIssue(one)).toBe('teams');
    const spec = newBattleSpec({ ...newDraft(own), seats: one }, '');
    expect(spec.buttons).toEqual([]);
    expect(JSON.stringify(spec.lines)).toContain(t('match.seats.issue.teams'));
  });

  it('is a battle between devices for a ROM map or any computer army, else refereed', () => {
    const d = defaultSeats(river);
    expect(isDevicesBattle(d, false)).toBe(false);
    expect(isDevicesBattle(d, true)).toBe(true);
    expect(isDevicesBattle(defaultSeats(three()), false)).toBe(true);
  });

  it('lists every army with its pickers, and the CO only for the computer', () => {
    const map = three();
    const spec = seatsSpec(defaultSeats(map), map, color, '');
    const ids = spec.lines.flatMap((l) => (l.kind === 'pick' ? [l.id] : []));
    expect(ids).toEqual(['who:0', 'team:0', 'who:1', 'team:1', 'who:2', 'team:2', 'co:2']);
    expect(spec.focus).toBe('who:1');
    expect(spec.buttons.map((b) => b.id)).toEqual(['seatsDone']);
    expect(seatsSummary(defaultSeats(map))).toBe('2 players · 1 computer');
  });

  it('is reset with the map, and summarised on the New battle window', () => {
    const d = chooseMap({ ...newDraft(own), seats: stepSeats(defaultSeats(river), 'who:1', 1, river) }, { label: 'Three', map: three() });
    expect(d.seats.seats.length).toBe(3);
    const pick = newBattleSpec(d, '').lines.find((l) => l.kind === 'pick' && l.id === 'seats');
    expect(pick).toMatchObject({ opens: true, value: '2 players · 1 computer' });
  });
});

const draftOn = (map: BattleMap, over: Partial<BattleDraft> = {}): BattleDraft => ({ ...newDraft(map), ...over });

describe('the request of a draft', () => {
  it('is a referee request with the teams only when the host changed them', async () => {
    const plain = await battleRequest(draftOn(own), []);
    expect(plain).toMatchObject({ ok: true, kind: 'referee' });
    expect(plain.ok && 'teams' in plain.request).toBe(false);
    const d = draftOn(own);
    const moved = { ...d, seats: stepSeats(d.seats, 'team:1', 1, river) };
    const teamed = await battleRequest(moved, []);
    expect(teamed.ok && teamed.kind === 'referee' && teamed.request.teams).toEqual(changedTeams(moved.seats, river));
  });

  it('refers a published map by its id', async () => {
    const r = await battleRequest(draftOn({ ...own, mapId: 'abc' }), []);
    expect(r.ok && r.kind === 'referee' && r.request.mapId).toBe('abc');
  });

  it('is a device request for a shared map with a computer army: the plan, the seat, the map\'s rules', async () => {
    const map = three();
    const d = draftOn({ label: 'Three', map });
    const r = await battleRequest({ ...d, co: 'aw2:andy' }, []);
    expect(r.ok && r.kind).toBe('devices');
    if (!r.ok || r.kind !== 'devices') return;
    expect(r.request).toMatchObject({ seat: 0, base: map.rules.base, co: 'aw2:andy', source: { map: { players: map.players } } });
    expect(r.request.plan.map((s) => s.by)).toEqual(['human', 'human', 'computer']);
    expect(r.request.plan).toEqual(planOf(d.seats, map));
    expect('armies' in r.request).toBe(false);
  });

  it('is a referee request when the host gives a person the army the map meant for the computer, whatever the map\'s flags', async () => {
    const map = three();
    const d = draftOn({ label: 'Three', map });
    expect(d.seats.seats[2]?.by).toBe('computer');
    const given = { ...d, seats: stepSeats(d.seats, 'who:2', -1, map) };
    expect(given.seats.seats[2]?.by).toBe('human');
    const r = await battleRequest(given, []);
    expect(r.ok && r.kind).toBe('referee');
    expect(r.ok && r.kind === 'referee' && r.request.map?.players[2]?.ai).toBe(true);
    const mine = { ...d, seats: stepSeats(d.seats, 'who:2', 1, map) };
    expect(mine.seats.you).toBe(2);
    expect((await battleRequest(mine, [])).ok).toBe(true);
  });

  it('refuses a map with scripted turns in both kinds, with the reason `scripted`', async () => {
    const map = { ...three(), scriptedTurns: [{ player: 2, day: 1, orders: [] }] };
    const d = draftOn({ label: 'Three', map });
    expect(await battleRequest(d, [])).toEqual({ ok: false, reason: 'scripted' });
    expect(await battleRequest({ ...d, seats: stepSeats(d.seats, 'who:2', -1, map) }, [])).toEqual({ ok: false, reason: 'scripted' });
    expect(t('online.reasons.scripted')).not.toBe('online.reasons.scripted');
  });

  it('is a device request on the fingerprint of a ROM map, with its armies and no map sent', async () => {
    const m = mission(river);
    const r = await battleRequest(draftOn(romMap), [m]);
    if (!r.ok || r.kind !== 'devices') throw new Error('expected a device request');
    expect(r.request.source).toEqual({ rom: await mapFingerprint('aw2', 'aw2:140', 3, river) });
    expect(r.request.armies).toEqual(river.players.map((p) => p.army));
    expect(JSON.stringify(r.request)).not.toContain('"tiles"');
  });

  it('refuses what the server would: a ROM map this device lacks, a clock, a computer army on a refereed map, a broken plan', async () => {
    expect(await battleRequest(draftOn(romMap), [])).toEqual({ ok: false, reason: 'rom' });
    const clock = mission({ ...river, objectives: [{ type: 'timeLimit', seconds: 60 }] } as MapDef);
    expect(await battleRequest(draftOn(romMap), [clock])).toEqual({ ok: false, reason: 'clock' });
    const d = draftOn(own);
    expect(await battleRequest({ ...d, seats: { ...d.seats, seats: d.seats.seats.map((s) => ({ ...s, team: 0 })) } }, [])).toEqual({ ok: false, reason: 'plan' });
    expect(t(`online.reasons.${'clock'}`)).not.toBe('online.reasons.clock');
  });
});

const PLAN_PREVIEW = (fingerprint: MatchPreview['fingerprint']): MatchPreview => ({ mapName: '', base: 'aw2', creator: 'Ann', taken: 1, seats: 3, kind: 'devices', fingerprint, plan: [{ by: 'human', team: 0 }, { by: 'human', team: 1 }, { by: 'computer', team: 1 }] });

describe('joining a battle between devices', () => {
  it('needs the game: without the mission, says so and offers no Join', async () => {
    const fp = await mapFingerprint('aw2', 'aw2:140', 3, river);
    const check = await checkJoin(PLAN_PREVIEW(fp), []);
    expect(check.blocked).toBe('match.device.noGame.aw2');
    const spec = joinSpec({ code: 'X', preview: PLAN_PREVIEW(fp), co: '', check } as JoinDraft, '');
    expect(spec.buttons).toEqual([]);
    expect(JSON.stringify(spec.lines)).toContain(t('match.device.noGame.aw2'));
  });

  it('refuses another version of the game', async () => {
    const fp = await mapFingerprint('aw2', 'aw2:140', 3, river);
    const other = { ...river, units: river.units.slice(1) };
    expect((await checkJoin(PLAN_PREVIEW(fp), [mission(other)])).blocked).toBe('match.device.otherRom');
  });

  it('sends its own fingerprint when the map is the same, and shows the plan, the limits and the mission\'s name', async () => {
    const fp = await mapFingerprint('aw2', 'aw2:140', 3, river);
    const preview = PLAN_PREVIEW(fp);
    const check = await checkJoin(preview, [mission(river)]);
    expect(check).toMatchObject({ fingerprint: fp });
    expect(check.blocked).toBeUndefined();
    const spec = joinSpec({ code: 'X', preview, co: '', check }, '');
    expect(spec.buttons.map((b) => b.id)).toEqual(['join']);
    const html = JSON.stringify(spec.lines);
    expect(html).toContain('Sea Ball');
    expect(html).toContain(esc(t('match.limits')));
    expect(html).toContain('1 of 2 seats taken');
    expect(previewHtml(preview, check)).toContain('Computer');
    expect(previewHtml(preview, check)).toContain('Team 2');
  });

  it('asks nothing of the ROM for a shared map, and shows the game for a nameless ROM battle', async () => {
    expect(await checkJoin({ mapName: 'River', base: 'aw2', creator: 'Ann', taken: 1, seats: 2 }, [])).toEqual({});
    expect(battleName('', 'aw2')).toBe(t('match.gameMap', { game: t('games.aw2') }));
    expect(battleName('River', 'aw2')).toBe('River');
    expect(battleName('', 'aw2', 'Sea Ball')).toBe('Sea Ball');
  });
});

describe('refusal texts', () => {
  it('tells the new reasons, and groups the technical ones under one text', () => {
    for (const reason of ['plan', 'fingerprint', 'kind', 'rom', 'scripted', 'clock']) expect(onlineErrorText(new OnlineError('invalid', reason))).not.toContain('online.reasons');
    const generic = t('online.reasons.technical');
    for (const reason of ['seat', 'forced', 'desync', 'base']) expect(onlineErrorText(new OnlineError('invalid', reason))).toBe(generic);
  });
});
