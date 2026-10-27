import type { RenderedSong, SoundKit } from '@awm/rom';
import { unitStats, type GameEvent, type GameState, type Ruleset, type UnitTypeId } from '@awm/engine';
import MusicWorker from './music-worker.ts?worker&inline';
import { loadSound } from '../rom/store.js';

const FADE = 0.6;
/** Rendered songs kept in memory (about 30 MB each for three minutes). */
const KEEP = 3;

/**
 * Plays the music of the player's Dual Strike ROM: each CO's theme on its
 * turns, the power themes while a power runs, the result music at the end.
 * Silent until a ROM with music has been loaded on this device.
 */
export class Music {
  private kit: SoundKit | null = null;
  private worker: Worker | null = null;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: { node: AudioBufferSourceNode; gain: GainNode; id: number } | null = null;
  private cache = new Map<number, AudioBuffer>();
  private waiting = new Map<number, ((b: AudioBuffer | null) => void)[]>();
  private wanted: number | null = null;
  /** Named song asked for before the kit was loaded (the home screen at start-up). */
  private wantedUse: string | null = null;
  private volume = 0.5;
  private sfxGain: GainNode | null = null;
  private sfxVolume = 0.5;
  private effects = new Map<number, AudioBuffer>();

  constructor() {
    // Browsers start audio only after a gesture: resume on the first one.
    const unlock = () => void this.ctx?.resume();
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
  }

  async load(): Promise<void> {
    this.kit = await loadSound();
    this.cache.clear();
    this.worker?.terminate();
    this.worker = null;
    if (!this.kit) {
      this.play(null);
      return;
    }
    const w = new MusicWorker();
    w.onmessage = (e: MessageEvent<{ id: number; song: RenderedSong | null }>) => this.rendered(e.data.id, e.data.song);
    w.postMessage({ type: 'kit', sdat: this.kit.sdat });
    this.worker = w;
    const want = this.wanted ?? this.song(this.wantedUse ?? '');
    this.wanted = null;
    this.play(want);
  }

  /** Plays a named song (`menu`, `editor`...), also once the kit is loaded. */
  playSong(use: string): void {
    this.wantedUse = use;
    this.play(this.song(use));
  }

  get available(): boolean {
    return !!this.kit;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.gain && this.ctx) this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    if (v === 0) this.play(null);
  }

  setEffectsVolume(v: number): void {
    this.sfxVolume = v;
    if (this.sfxGain && this.ctx) this.sfxGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Plays a sound effect once (`turn`, `move:foot`...); see `SoundKit.effects`. */
  effect(use: string): void {
    const id = this.kit?.effects[use];
    if (id === undefined || !this.sfxVolume || !this.worker) return;
    const play = (b: AudioBuffer) => {
      const ctx = this.audio();
      const node = ctx.createBufferSource();
      node.buffer = b;
      node.connect(this.sfxGain!);
      node.start();
    };
    const hit = this.effects.get(id);
    if (hit) return play(hit);
    void this.buffer(id, 3).then((b) => {
      if (!b) return;
      this.effects.set(id, b);
      play(b);
    });
  }

  /** The effects of a game action's events; `types` are the unit types before the action. */
  effectsFor(events: GameEvent[], s: GameState, rules: Ruleset, types: Map<number, UnitTypeId>): void {
    const kinds = new Set<string>();
    for (const e of events) {
      if (e.type === 'moved' && e.path.length) {
        const type = types.get(e.unit);
        if (type) kinds.add(`move:${moveSound(rules, type)}`);
      } else if (e.type === 'battle') kinds.add('attack');
      else if (e.type === 'destroyed') {
        const type = types.get(e.unit);
        if (type) kinds.add(`explode:${explodeSound(rules, type)}`);
      } else if (e.type === 'capturing') kinds.add('capturing');
      else if (e.type === 'captured') kinds.add(s.tiles[e.y * s.width + e.x]?.terrain === 'city' && events.some((x) => x.type === 'defeated') ? 'capturedHq' : 'captured');
      else if (e.type === 'turn') kinds.add('turn');
      else if (e.type === 'power') kinds.add('power');
      else if (e.type === 'structureFired') {
        const st = s.structures[e.structure];
        kinds.add(st?.type === 'volcano' ? 'volcano' : st?.type === 'minicannon' ? 'minicannon' : 'cannon');
      } else if (e.type === 'structureDestroyed') kinds.add('structureDestroyed');
    }
    for (const k of kinds) this.effect(k);
  }

  /** Sequence of a named song (`menu`, `editor`, `victory`...). */
  song(use: string): number | null {
    return this.kit?.songs[use] ?? null;
  }

  /** The music for a game position: the current CO's theme, or its power's, or the result. */
  forGame(s: GameState, humanTeams: number[]): number | null {
    const kit = this.kit;
    if (!kit) return null;
    if (s.winnerTeam !== null) return kit.songs[humanTeams.length && !humanTeams.includes(s.winnerTeam) ? 'defeat' : 'victory'] ?? null;
    const p = s.players[s.current];
    if (!p) return null;
    const name = (id: string | undefined) => (id ?? '').replace(/^[a-z0-9]+:/, '').replace(/2$/, '');
    const co = name(p.co?.id);
    const enemy = kit.blackHole.includes(co) || co === 'sturm';
    const side = enemy ? 'Enemy' : '';
    if (p.tagHalf) return kit.songs[`tagPower${side}`] ?? null;
    if (p.powerState === 'superPower') return kit.songs[`superPower${side}`] ?? null;
    if (p.powerState === 'power') return kit.songs[`power${side}`] ?? null;
    return kit.themes[co === 'sturm' ? 'vonBolt' : co] ?? kit.songs.map ?? null;
  }

  /** Switches to sequence `id` (null: silence), with a short fade. */
  play(id: number | null): void {
    if (id !== this.song(this.wantedUse ?? '')) this.wantedUse = null;
    if (id === this.wanted) return;
    this.wanted = id;
    if (id === null || !this.kit || this.volume === 0) {
      this.stop();
      return;
    }
    void this.buffer(id, 240).then((b) => {
      if (b && this.wanted === id) this.start(id, b);
    });
  }

  private stop(): void {
    const old = this.source;
    this.source = null;
    if (!old || !this.ctx) return;
    old.gain.gain.setTargetAtTime(0, this.ctx.currentTime, FADE / 4);
    old.node.stop(this.ctx.currentTime + FADE);
  }

  private start(id: number, b: AudioBuffer): void {
    const ctx = this.audio();
    if (this.source?.id === id) return;
    this.stop();
    const node = ctx.createBufferSource();
    node.buffer = b;
    const loop = (b as AudioBuffer & { loopRange?: { start: number; end: number } }).loopRange;
    if (loop) {
      node.loop = true;
      node.loopStart = loop.start;
      node.loopEnd = loop.end;
    }
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, ctx.currentTime, FADE / 4);
    node.connect(gain).connect(this.gain!);
    node.start();
    this.source = { node, gain, id };
  }

  private audio(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private buffer(id: number, seconds: number): Promise<AudioBuffer | null> {
    const hit = this.cache.get(id);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve) => {
      const list = this.waiting.get(id);
      if (list) list.push(resolve);
      else {
        this.waiting.set(id, [resolve]);
        this.worker?.postMessage({ type: 'render', id, seconds });
      }
    });
  }

  private rendered(id: number, song: RenderedSong | null): void {
    let b: AudioBuffer | null = null;
    if (song && song.left.length) {
      b = this.audio().createBuffer(2, song.left.length, song.sampleRate);
      b.copyToChannel(song.left as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(song.right as Float32Array<ArrayBuffer>, 1);
      if (song.loop) (b as AudioBuffer & { loopRange?: { start: number; end: number } }).loopRange = song.loop;
      if (song.loop || song.left.length / song.sampleRate > 5) this.cache.set(id, b);
      while (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value!);
    }
    for (const r of this.waiting.get(id) ?? []) r(b);
    this.waiting.delete(id);
  }
}

/** Which move effect a unit type makes. */
function moveSound(rules: Ruleset, type: UnitTypeId): string {
  const st = unitStats(rules, type);
  if (type === 'sub') return 'sub';
  if (st.moveType === 'air') return st.unitClass === 'copter' ? 'copter' : 'plane';
  if (st.moveType === 'sea' || st.moveType === 'lander') return 'ship';
  if (st.moveType === 'foot' || st.moveType === 'boots') return 'foot';
  return st.moveType === 'tires' || st.moveType === 'treads' || st.moveType === 'oozium' || st.moveType === 'pipe' ? st.moveType : 'treads';
}

/** Which explosion a destroyed unit type makes. */
function explodeSound(rules: Ruleset, type: UnitTypeId): string {
  const c = unitStats(rules, type).unitClass;
  return type === 'oozium' ? 'oozium' : c === 'foot' || c === 'plane' || c === 'copter' ? c : c === 'navy' ? 'ship' : 'vehicle';
}
