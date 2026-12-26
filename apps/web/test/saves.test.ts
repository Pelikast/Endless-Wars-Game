import { describe, expect, it } from 'vitest';
import { LocalService, OnlineError, type CloudSave, type OnlineService, type SaveSlot } from '@awm/online';
import type { Action } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import type { GameSetup } from '../src/game/session.js';
import type { MissionRecord, Records } from '../src/records.js';
import type { SavedGame } from '../src/settings.js';
import { readSaveFile, saveFileName, saveFileText } from '../src/saves/file.js';
import type { LocalSlots } from '../src/saves/local.js';
import { PAYLOADS, readRecords, readSavedGame, type SlotData } from '../src/saves/progress.js';
import { mergeRecords, reconcileNewest, reconcileRecords, type RemoteSlot, type SlotMeta } from '../src/saves/reconcile.js';
import { CloudSync, PUSH_GAP_MS } from '../src/saves/sync.js';

const setup = (seed = 1): GameSetup => ({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed });
const END: Action = { type: 'endTurn' };
const game = (turns = 1, seed = 1): SavedGame => ({ setup: setup(seed), log: Array.from({ length: turns }, () => END), startedAt: 1000 });
const rec = (score: number, days = 10): MissionRecord => ({ rank: 'A', score, speed: 100, power: 100, technique: 100, days, unitsLost: 1, timeMs: 5000, at: '2026-11-01T10:00:00.000Z' });
const meta = (revision: number, pending: boolean, user: string | null = 'u1'): SlotMeta => ({ revision, pending, user });
const remote = <T>(revision: number, data: T | undefined): RemoteSlot<T> => ({ revision, read: () => data });

describe('saved progress checks', () => {
  it('accepts a game that replays and refuses anything else', () => {
    expect(readSavedGame(game(3))).toEqual({ ok: true, value: game(3) });
    // Fields added later (optional) carry through, so the game replays the same.
    const later = { ...game(1), extra: 1, setup: { ...setup(), passive: [false, true], future: 'x' } };
    expect(readSavedGame(later)).toEqual({ ok: true, value: later });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), passive: [true] } })).toMatchObject({ ok: false, reason: 'setup.players' });
    expect(readSavedGame({ ...game(1), log: [{ type: 'move', unit: 999, path: [] }] })).toMatchObject({ ok: false, reason: 'game.replay' });
    expect(readSavedGame({ ...game(1), log: [null] })).toMatchObject({ ok: false, reason: 'game.log' });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), cos: [null] } })).toMatchObject({ ok: false, reason: 'setup.players' });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), base: 'aw9' } })).toMatchObject({ ok: false, reason: 'setup.map' });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), seed: 1.5 } })).toMatchObject({ ok: false, reason: 'setup.seed' });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), aiRevision: 99 } })).toMatchObject({ ok: false, reason: 'setup.aiRevision' });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), map: { ...setup().map, tiles: 'x' } } })).toMatchObject({ ok: false, reason: 'setup' });
    expect(readSavedGame({ ...game(1), startedAt: -1 })).toMatchObject({ ok: false, reason: 'game.startedAt' });
    expect(readSavedGame({ ...game(1), ranked: { ticket: { runId: 'r' }, startedAt: 1 } })).toMatchObject({ ok: false, reason: 'game.ranked' });
    const ticket = { runId: 'r', mapId: 'm', version: 1, seed: 4, level: 'hard' };
    expect(readSavedGame({ ...game(1), ranked: { ticket, startedAt: 1 } })).toMatchObject({ ok: true, value: { ranked: { ticket: { ...ticket, aiRevision: 0 } } } });
  });

  it('keeps a ranked game’s variant and where its ticket came from, so that Restart starts the same kind', () => {
    const ticket = { runId: 'r', mapId: 'm', version: 1, seed: 4, level: 'hard', aiRevision: 1, fixBugs: true };
    const read = (ranked: object) => readSavedGame({ ...game(1), ranked });
    expect(read({ ticket, startedAt: 1, user: 'u1' })).toMatchObject({ ok: true, value: { ranked: { ticket: { fixBugs: true }, user: 'u1' } } });
    // A device's own ticket has no run yet.
    expect(read({ ticket: { ...ticket, runId: '' }, startedAt: 1, device: true })).toMatchObject({ ok: true, value: { ranked: { ticket: { runId: '' }, device: true } } });
    expect(read({ ticket: { ...ticket, runId: '' }, startedAt: 1 })).toMatchObject({ ok: false, reason: 'game.ranked' });
    const withRules = { ...game(1), setup: { ...setup(), rulesRevision: 3 } };
    expect(readSavedGame(withRules)).toEqual({ ok: true, value: withRules });
    expect(readSavedGame({ ...game(1), setup: { ...setup(), rulesRevision: -1 } })).toMatchObject({ ok: false, reason: 'setup.rulesRevision' });
    const kept = { ...rec(200), level: 'hard' as const, fixBugs: false };
    expect(readRecords({ 'aw2:1': kept })).toEqual({ ok: true, value: { 'aw2:1': kept } });
  });

  it('keeps a game’s fixes as written, a list or the `true` of earlier versions', () => {
    const withFixes = (fixBugs: unknown) => readSavedGame({ ...game(1), setup: { ...setup(), fixBugs } });
    for (const fixBugs of [true, false, ['scoreWrap'], ['aFixOfALaterVersion']]) expect(withFixes(fixBugs)).toEqual({ ok: true, value: { ...game(1), setup: { ...setup(), fixBugs } } });
    for (const fixBugs of ['scoreWrap', 3, [3], [null], {}]) expect(withFixes(fixBugs)).toMatchObject({ ok: false, reason: 'setup.fixBugs' });
    const ticket = { runId: 'r', mapId: 'm', version: 1, seed: 4, level: 'hard', aiRevision: 1 };
    const readTicket = (fixBugs: unknown) => {
      const read = readSavedGame({ ...game(1), ranked: { ticket: { ...ticket, fixBugs }, startedAt: 1 } });
      return read.ok ? read.value.ranked!.ticket.fixBugs : read.reason;
    };
    expect(readTicket(true)).toBe(true);
    expect(readTicket(['neutralCap', 'scoreWrap'])).toEqual(['scoreWrap', 'neutralCap']);
    expect(readTicket([])).toBeUndefined();
    expect(readTicket(['unknown'])).toBeUndefined();
  });

  it('refuses records with a damaged entry', () => {
    expect(readRecords({ 'aw2:1': rec(200) })).toEqual({ ok: true, value: { 'aw2:1': rec(200) } });
    expect(readRecords({ 'aw2:1': rec(200), 'aw2:2': { ...rec(1), rank: 'Z' } })).toMatchObject({ ok: false, reason: 'records.entry' });
    expect(readRecords({ ['x'.repeat(200)]: rec(1) })).toMatchObject({ ok: false, reason: 'records.ids' });
    expect(readRecords([])).toMatchObject({ ok: false, reason: 'records' });
  });

  it('never sends the dialogue read from a ROM', () => {
    const line = { face: 'awds:andy', text: 'Hi' };
    const map = { ...DEMO_MAPS.island!, dialogues: [{ when: { type: 'start' as const }, lines: [line], rom: true }] };
    const g = { ...game(0), setup: { ...setup(), map } };
    expect(PAYLOADS.game.encode(g)).toEqual({ game: { ...g, setup: { ...g.setup, map: DEMO_MAPS.island } } });
    expect(JSON.parse(saveFileText({ game: g, records: {} }, new Date())).game.setup.map.dialogues).toBeUndefined();
    expect(PAYLOADS.game.decode({ game: null })).toEqual({ ok: true, value: null });
  });

  it('keeps the scenes a game has shown, numbered among the scenes that leave the device', () => {
    const say = (text: string, rom?: boolean) => ({ when: { type: 'start' as const }, lines: [{ face: 'awds:andy', text }], ...(rom ? { rom } : {}) });
    const map = { ...DEMO_MAPS.island!, dialogues: [say('rom 0', true), say('own 1'), say('rom 2', true), say('own 3')] };
    const g: SavedGame = { ...game(0), setup: { ...setup(), map }, scenes: [0, 1, 3] };
    // The ROM's scenes stay here: the own scenes 1 and 3 are the first and second ones that leave.
    const sent = PAYLOADS.game.encode(g).game as SavedGame;
    expect(sent.setup.map.dialogues?.map((d) => d.lines[0]?.text)).toEqual(['own 1', 'own 3']);
    expect(sent.scenes).toEqual([0, 1]);
    expect(readSavedGame(sent)).toEqual({ ok: true, value: sent });
    // Only ROM scenes seen: nothing to keep; no ROM scene at all: the list leaves as it is.
    expect((PAYLOADS.game.encode({ ...g, scenes: [2] }).game as SavedGame).scenes).toBeUndefined();
    const own = { ...g, setup: { ...g.setup, map: { ...map, dialogues: [say('a'), say('b')] } }, scenes: [1] };
    expect(PAYLOADS.game.encode(own).game).toEqual(own);
    // Scenes the map does not have, or repeated, are a damaged save.
    for (const scenes of [[5], [1, 1], [-1], ['1'], 3]) expect(readSavedGame({ ...own, scenes }), JSON.stringify(scenes)).toMatchObject({ ok: false, reason: 'game.scenes' });
  });
});

describe('reconciliation', () => {
  it('lets the newest revision of the game win', () => {
    const mine = game(2);
    const theirs = game(5);
    // Fresh device: the cloud's game comes down.
    expect(reconcileNewest(null, meta(0, false, null), remote(4, theirs), 'u1', false)).toEqual({ meta: meta(4, false), apply: theirs });
    // Played here since the cloud's revision: sent.
    expect(reconcileNewest(mine, meta(6, true), remote(4, theirs), 'u1', false)).toEqual({ meta: meta(6, true), push: { revision: 6, data: mine } });
    // Another device went further: its game wins, a tie too.
    expect(reconcileNewest(mine, meta(4, true), remote(7, theirs), 'u1', false)).toEqual({ meta: meta(7, false), apply: theirs });
    expect(reconcileNewest(mine, meta(7, true), remote(7, theirs), 'u1', false)).toEqual({ meta: meta(7, false), apply: theirs });
    // ...unless the game is on screen: the device's game is sent above the cloud's revision.
    expect(reconcileNewest(mine, meta(4, true), remote(7, theirs), 'u1', true)).toEqual({ meta: meta(8, true), push: { revision: 8, data: mine } });
    expect(reconcileNewest(mine, meta(4, false), remote(7, theirs), 'u1', true)).toEqual({ meta: meta(4, false) });
    // In step: nothing to do; no cloud copy yet: what waits is sent.
    expect(reconcileNewest(mine, meta(4, false), remote(4, theirs), 'u1', false)).toEqual({ meta: meta(4, false) });
    expect(reconcileNewest(mine, meta(1, true, null), null, 'u1', false)).toEqual({ meta: meta(1, true), push: { revision: 1, data: mine } });
    // An unreadable cloud copy is replaced.
    expect(reconcileNewest(mine, meta(2, true), remote(5, undefined), 'u1', false)).toEqual({ meta: meta(6, true), push: { revision: 6, data: mine } });
  });

  it('keeps one account’s progress out of another’s cloud', () => {
    const mine = game(2);
    expect(reconcileNewest(mine, meta(3, true, 'ann'), remote(9, game(5)), 'bob', false)).toEqual({ meta: meta(3, true, 'ann') });
    expect(reconcileNewest(mine, meta(3, false, 'ann'), null, 'bob', false)).toEqual({ meta: meta(3, false, 'ann') });
    expect(reconcileNewest(mine, meta(3, false, 'ann'), remote(1, null), 'bob', false)).toEqual({ meta: meta(1, false, 'bob'), apply: null });
    expect(reconcileRecords({ a: rec(1) }, meta(3, true, 'ann'), remote(1, {}), 'bob')).toEqual({ meta: meta(3, true, 'ann') });
    expect(reconcileRecords({ a: rec(1) }, meta(3, false, 'ann'), remote(2, { b: rec(2) }), 'bob')).toEqual({ meta: meta(2, false, 'bob'), apply: { b: rec(2) } });
  });

  it('merges records so that a better one is never lost', () => {
    const local: Records = { a: rec(300), b: rec(100), c: rec(150, 8) };
    const cloud: Records = { a: rec(200), b: rec(250), d: rec(50), c: rec(150, 9) };
    const best = { a: rec(300), b: rec(250), c: rec(150, 8), d: rec(50) };
    expect(mergeRecords(local, cloud)).toEqual(best);
    expect(mergeRecords(cloud, local)).toEqual(best);
    expect(reconcileRecords(local, meta(2, true), remote(5, cloud), 'u1')).toEqual({ meta: meta(6, true), push: { revision: 6, data: best }, apply: best });
    expect(reconcileRecords(best, meta(5, false), remote(5, best), 'u1')).toEqual({ meta: meta(5, false) });
    expect(reconcileRecords({}, meta(0, false, null), remote(5, best), 'u1')).toEqual({ meta: meta(5, false), apply: best });
    expect(reconcileRecords(best, meta(1, true, null), null, 'u1')).toEqual({ meta: meta(1, true), push: { revision: 1, data: best } });
  });
});

/** The device's slots in memory. */
function deviceSlots(game: SavedGame | null = null, records: Records = {}): LocalSlots & { data: SlotData; metas: Partial<Record<SaveSlot, SlotMeta>> } {
  const data: SlotData = { game, records };
  const metas: Partial<Record<SaveSlot, SlotMeta>> = {};
  return {
    data,
    metas,
    read: (slot) => data[slot],
    write: (slot, d) => void (data[slot] = d),
    meta: (slot) => metas[slot] ?? { revision: 0, pending: false, user: null },
    setMeta: (slot, m) => void (metas[slot] = m),
  };
}

/** Timers run by hand. */
function clock() {
  let now = 0;
  const due: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  return {
    timers: {
      now: () => now,
      set: (fn: () => void, ms: number) => (due.push({ at: now + ms, fn, id: next }), next++),
      clear: (id: unknown) => void due.splice(due.findIndex((d) => d.id === id) >>> 0, due.some((d) => d.id === id) ? 1 : 0),
    },
    due,
    /** Moves time on and runs what falls due. */
    async advance(ms: number) {
      now += ms;
      for (const d of due.filter((x) => x.at <= now)) {
        due.splice(due.indexOf(d), 1);
        d.fn();
      }
      await flush();
    },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A service that is remote (a LocalService underneath) and can lose the network. */
function cloud() {
  const inner = new LocalService();
  let down = false;
  const puts: CloudSave[] = [];
  const service: OnlineService = Object.assign(Object.create(inner) as OnlineService, {
    remote: true,
    listSaves: () => (down ? Promise.reject(new OnlineError('network')) : inner.listSaves()),
    putSave: (s: CloudSave) => (down ? Promise.reject(new OnlineError('network')) : (puts.push(s), inner.putSave(s))),
  });
  return { inner, service, puts, setDown: (v: boolean) => (down = v) };
}

describe('cloud sync', () => {
  it('sends the game at the end of turns, at most every few seconds, and reads the cloud at sign-in', async () => {
    const c = cloud();
    const t = clock();
    const slots = deviceSlots(game(1));
    const sync = new CloudSync({ service: () => c.service, slots, playing: () => true, online: () => true, timers: t.timers });
    sync.sync();
    await flush();
    expect(sync.status()).toBe('signedOut');
    await c.inner.verifyCode('ann@example.com', '1');
    sync.changed('game');
    expect(slots.metas.game).toEqual(meta(1, true, c.inner.user()!.id));
    await t.advance(0);
    expect(c.puts.map((p) => p.revision)).toEqual([1]);
    expect(sync.status()).toBe('synced');
    // Two more turns at once: one send, after the gap.
    slots.data.game = game(3);
    sync.changed('game');
    sync.changed('game');
    await t.advance(PUSH_GAP_MS - 1);
    expect(c.puts).toHaveLength(1);
    await t.advance(1);
    expect(c.puts.map((p) => [p.revision, (p.data.game as SavedGame).log.length])).toEqual([[1, 1], [3, 3]]);
    expect(slots.metas.game?.pending).toBe(false);
  });

  it('keeps the save on the device while offline and sends it once the network is back, with growing delays', async () => {
    const c = cloud();
    const t = clock();
    const slots = deviceSlots(null, { a: rec(100) });
    let online = true;
    const sync = new CloudSync({ service: () => c.service, slots, playing: () => false, online: () => online, timers: t.timers });
    await c.inner.verifyCode('ann@example.com', '1');
    c.setDown(true);
    slots.data.records = { a: rec(300) };
    sync.changed('records');
    await t.advance(0);
    expect(sync.status()).toBe('offline');
    expect(t.due.map((d) => d.at)).toEqual([2000]);
    await t.advance(2000);
    expect(t.due.map((d) => d.at)).toEqual([2000 + 4000]);
    // The browser says offline: no request until it is back.
    online = false;
    await t.advance(4000);
    expect(t.due).toEqual([]);
    expect(sync.status()).toBe('offline');
    online = true;
    c.setDown(false);
    sync.sync();
    await flush();
    expect(sync.status()).toBe('synced');
    expect((await c.inner.listSaves()).map((s) => s.data)).toEqual([{ records: { a: rec(300) } }]);
  });

  it('brings another device’s newer game and better records down, and reads again when a send was stale', async () => {
    const c = cloud();
    await c.inner.verifyCode('ann@example.com', '1');
    await c.inner.putSave({ slot: 'game', revision: 1, format: 1, data: PAYLOADS.game.encode(game(1)) });
    await c.inner.putSave({ slot: 'records', revision: 2, format: 1, data: { records: { a: rec(500), b: rec(10) } } });
    const t = clock();
    // A fresh device: no game, records of its own.
    const slots = deviceSlots(null, { a: rec(100), c: rec(7) });
    let applied = 0;
    const sync = new CloudSync({ service: () => c.service, slots, playing: () => false, online: () => true, timers: t.timers });
    sync.onChange((a) => (applied += a ? 1 : 0));
    slots.setMeta('records', meta(1, true, null));
    sync.sync();
    await flush();
    expect(slots.data.game).toEqual(game(1));
    expect(slots.data.records).toEqual({ a: rec(500), b: rec(10), c: rec(7) });
    expect(applied).toBe(1);
    expect((await c.inner.listSaves()).find((s) => s.slot === 'records')).toMatchObject({ revision: 3, data: { records: { a: rec(500), b: rec(10), c: rec(7) } } });
    // Another device plays on; this one ends a turn: its blind send is stale, so it reads and takes the newer game.
    await c.inner.putSave({ slot: 'game', revision: 9, format: 1, data: PAYLOADS.game.encode(game(4)) });
    slots.data.game = game(2);
    sync.changed('game');
    await t.advance(PUSH_GAP_MS);
    expect(c.puts.filter((p) => p.slot === 'game').map((p) => p.revision)).toEqual([2]);
    expect(slots.data.game).toEqual(game(4));
    expect(slots.metas.game).toEqual(meta(9, false, c.inner.user()!.id));
    expect(sync.status()).toBe('synced');
  });

  it('says when no server is configured', async () => {
    const sync = new CloudSync({ service: () => new LocalService(), slots: deviceSlots(), playing: () => false, online: () => true });
    sync.sync();
    await flush();
    expect(sync.status()).toBe('unavailable');
  });
});

describe('save files', () => {
  const progress = { game: game(2), records: { 'aw2:1': rec(280) } };
  const now = new Date('2026-11-04T09:00:00Z');

  it('round-trips the progress', () => {
    expect(saveFileName(now)).toBe('endless-wars-save-2026-11-04.json');
    const text = saveFileText(progress, now);
    expect(JSON.parse(text)).toMatchObject({ kind: 'endless-wars-save', version: 1, exportedAt: '2026-11-04T09:00:00.000Z' });
    expect(readSaveFile(text)).toEqual({ ok: true, value: progress });
    expect(readSaveFile(saveFileText({ game: null, records: {} }, now))).toEqual({ ok: true, value: { game: null, records: {} } });
  });

  it('refuses anything that is not an intact save file of a known version', () => {
    const file = JSON.parse(saveFileText(progress, now));
    const text = (f: unknown) => JSON.stringify(f);
    expect(readSaveFile('{')).toMatchObject({ reason: 'json' });
    expect(readSaveFile(text({ ...file, kind: 'map' }))).toMatchObject({ reason: 'kind' });
    expect(readSaveFile(text({ ...file, version: 2 }))).toMatchObject({ reason: 'newer' });
    expect(readSaveFile(text({ ...file, version: 0 }))).toMatchObject({ reason: 'version' });
    expect(readSaveFile(text({ ...file, records: { 'aw2:1': rec(999) } }))).toMatchObject({ reason: 'checksum' });
    expect(readSaveFile('x'.repeat(4_000_001))).toMatchObject({ reason: 'size' });
    // A consistent file whose game does not replay.
    const broken = JSON.parse(saveFileText({ game: { ...game(0), log: [{ type: 'move', unit: 99, path: [] } as never] }, records: {} }, now));
    expect(readSaveFile(text(broken))).toMatchObject({ reason: 'content' });
  });
});
