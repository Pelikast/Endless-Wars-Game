import type { RenderedSong, SoundKit } from '@awm/rom';
import type { GameEvent, GameState, Ruleset, UnitTypeId } from '@awm/engine';
import { effectKinds } from './effects.js';
import MusicWorker from './music-worker.ts?worker&inline';
import type { MusicReply, MusicRequest } from './music-worker.js';
import { loadSounds } from '../rom/store.js';
import type { MusicSource } from '../settings.js';

const FADE = 0.6;
/** Seconds a sound effect cut short takes to fade out (a hard stop would click). */
const EFFECT_FADE = 0.03;
/** Rendered songs kept in memory (about 30 MB each for three minutes). */
const KEEP = 3;

/** A song of one of the loaded kits: `game:number` (`aw2:209`). */
export type SongRef = string;

/** Kits tried in order when the setting is automatic (or its game is not loaded): AW2 first (the owner's choice). */
const ORDER = ['aw2', 'awds', 'aw1'] as const;

/** Fallback interface sounds: [wave, start Hz, end Hz, start s, length s, level]. */
const SYNTH: Record<string, [OscillatorType, number, number, number, number, number][]> = {
  'ui:menuCursor': [['square', 1320, 1320, 0, 0.035, 0.07]],
  'ui:cursor': [['square', 990, 990, 0, 0.025, 0.04]],
  'ui:targetCursor': [['square', 1480, 1480, 0, 0.03, 0.05]],
  'ui:confirm': [
    ['square', 988, 988, 0, 0.05, 0.08],
    ['square', 1319, 1319, 0.05, 0.08, 0.08],
  ],
  'ui:open': [['triangle', 523, 1047, 0, 0.09, 0.2]],
  'ui:close': [
    ['square', 784, 784, 0, 0.045, 0.07],
    ['square', 523, 523, 0.045, 0.07, 0.07],
  ],
  'ui:error': [
    ['square', 196, 185, 0, 0.06, 0.08],
    ['square', 196, 175, 0.075, 0.07, 0.08],
  ],
};

/** A rendered song's loop, kept on its buffer. */
type LoopedBuffer = AudioBuffer & { loopRange?: { start: number; end: number } };

/**
 * Plays the music of the player's ROMs (Dual Strike, AW2, AW1): each CO's
 * theme on its turns, the power themes while a power runs, the result music
 * at the end. Sound effects come from Dual Strike. Silent until a ROM with
 * music has been loaded on this device.
 */
export class Music {
  private kits = new Map<string, SoundKit>();
  private worker: Worker | null = null;
  /** The audio graph, made on first use: music and effects each through their own volume. */
  private out: { ctx: AudioContext; music: GainNode; sfx: GainNode } | null = null;
  private source: { node: AudioBufferSourceNode; gain: GainNode; id: SongRef } | null = null;
  private cache = new Map<SongRef, AudioBuffer>();
  private waiting = new Map<SongRef, ((b: AudioBuffer | null) => void)[]>();
  private wanted: SongRef | null = null;
  /** Setting: which game's music; `auto` is AW2, then DS, then AW1 (a CO missing from a game takes its theme from the next). */
  private choice: MusicSource = 'auto';
  /** Named song asked for before the kit was loaded (the home screen at start-up). */
  private wantedUse: string | null = null;
  private volume = 0.5;
  private sfxVolume = 0.5;
  private effects = new Map<SongRef, AudioBuffer>();
  /** Battle sounds still playing, by sequence: a new start cuts the old one. */
  private sounding = new Map<number, AudioBufferSourceNode>();

  constructor() {
    // Browsers start audio only inside a gesture, and a finger's `pointerdown` is not one (HTML's
    // activation-triggering events: a lifted finger, a click, a key). The context is made then
    // if need be (made later, it would start suspended), and resumed after iOS suspends it.
    const unlock = () => {
      const { ctx } = this.audio();
      if (ctx.state !== 'running') void ctx.resume();
    };
    for (const type of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(type, unlock, { capture: true, passive: true });
    // Out of sight (another app, the home screen, a locked phone), the game is silent: iOS would
    // otherwise go on playing "playback" sound in the background. Back in sight, the sound goes on
    // where it stopped (or at the next touch, if the browser wants a gesture for that).
    document.addEventListener('visibilitychange', () => {
      const ctx = this.out?.ctx;
      if (!ctx) return;
      if (document.hidden) void ctx.suspend();
      else if (ctx.state !== 'running') void ctx.resume();
    });
  }

  async load(): Promise<void> {
    this.kits = new Map((await loadSounds()).map((k) => [k.game, k]));
    this.cache.clear();
    this.effects.clear();
    this.worker?.terminate();
    this.worker = null;
    // The old worker will never answer: settle its pending renders, or later requests for the
    // same songs would wait on them forever.
    for (const list of this.waiting.values()) for (const r of list) r(null);
    this.waiting.clear();
    this.wanted = null;
    if (!this.kits.size) {
      this.play(null);
      return;
    }
    const w = new MusicWorker();
    w.onmessage = (e: MessageEvent<MusicReply>) => this.rendered(e.data.key, e.data.song);
    for (const kit of this.kits.values()) w.postMessage({ type: 'kit', kit } satisfies MusicRequest);
    this.worker = w;
    this.play(this.song(this.wantedUse ?? ''));
  }

  /** Game whose kit named songs come from first (the main ROM on the title screen), whatever the setting. */
  private prefer: string | null = null;

  /** Plays a named song (`menu`, `editor`...), also once the kit is loaded. */
  playSong(use: string): void {
    this.prefer = null;
    this.wantedUse = use;
    this.play(this.song(use));
  }

  /** Plays a named song from `game`'s kit when it has one (else as `playSong`). */
  playSongOf(use: string, game: string | null): void {
    this.prefer = game;
    this.wantedUse = use;
    this.play(this.song(use));
  }

  get available(): boolean {
    return this.kits.size > 0;
  }

  /** Games whose music is loaded. */
  get games(): string[] {
    return [...this.kits.keys()];
  }

  /** Changes which game's music plays; the current song follows. */
  setSource(choice: MusicSource): void {
    if (choice === this.choice) return;
    this.choice = choice;
    if (this.wantedUse) this.play(this.song(this.wantedUse));
    else if (this.game) this.play(this.forGame(this.game.s, this.game.humans, this.game.base));
  }

  /** The kit to play from: the chosen game's, else AW2, DS, AW1 (the first loaded). */
  private kit(): SoundKit | null {
    return this.order()[0] ?? null;
  }

  /** The loaded kits in the order the setting asks for. */
  private order(): SoundKit[] {
    const games = this.choice === 'auto' ? [...ORDER] : [this.choice, ...ORDER.filter((g) => g !== this.choice)];
    return games.flatMap((g) => this.kits.get(g) ?? []);
  }

  /** The game position the music follows (for `setSource`). */
  private game: { s: GameState; humans: number[]; base?: string } | null = null;

  setVolume(v: number): void {
    this.volume = v;
    if (this.out) this.out.music.gain.setTargetAtTime(v, this.out.ctx.currentTime, 0.05);
    if (v === 0) this.play(null);
  }

  setEffectsVolume(v: number): void {
    this.sfxVolume = v;
    if (this.out) this.out.sfx.gain.setTargetAtTime(v, this.out.ctx.currentTime, 0.05);
  }

  /**
   * Plays a sound effect once (`turn`, `move:foot`...; see `SoundKit.effects`), cut after `ms`
   * when it would sound longer.
   */
  effect(use: string, ms = Infinity): void {
    const id = this.kits.get('awds')?.effects[use];
    if (id !== undefined) this.effectSeq(id, false, ms);
    else if (!this.kits.has('awds')) this.synth(use);
  }

  /**
   * Our own short interface sounds (square and triangle waves, under 150 ms), used when no
   * Dual Strike ROM gives its own. Only `ui:*` uses have one.
   */
  private synth(use: string): void {
    const notes = SYNTH[use];
    if (!notes || !this.sfxVolume) return;
    const { ctx, sfx } = this.audio();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.005;
    for (const [type, from, to, start, dur, level] of notes) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t0 + start);
      if (to !== from) osc.frequency.linearRampToValueAtTime(to, t0 + start + dur);
      env.gain.setValueAtTime(0, t0 + start);
      env.gain.linearRampToValueAtTime(level, t0 + start + 0.004);
      env.gain.setValueAtTime(level, t0 + start + dur * 0.6);
      env.gain.linearRampToValueAtTime(0, t0 + start + dur);
      osc.connect(env).connect(sfx);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.01);
    }
  }

  /**
   * Plays a Dual Strike sequence once as a sound effect (an `arcSeqId` for archived ones).
   * `restart`: a new start cuts the one still playing, as the game's sound effect player does;
   * `ms`: it fades out that long after this call (a sequence that loops until the game stops
   * it), however long its first rendering takes.
   */
  effectSeq(id: number, restart = false, ms = Infinity): void {
    if (!this.kits.has('awds') || !this.sfxVolume || !this.worker) return;
    const ref = `awds:${id}`;
    const due = performance.now() + ms;
    const play = (b: AudioBuffer) => {
      const left = (due - performance.now()) / 1000;
      if (left <= 0) return;
      const { ctx, sfx } = this.audio();
      const node = ctx.createBufferSource();
      node.buffer = b;
      const cut = left < b.duration;
      if (cut) {
        const fade = ctx.createGain();
        fade.gain.setValueAtTime(1, ctx.currentTime + left);
        fade.gain.linearRampToValueAtTime(0, ctx.currentTime + left + EFFECT_FADE);
        node.connect(fade).connect(sfx);
      } else node.connect(sfx);
      if (restart) {
        try {
          this.sounding.get(id)?.stop();
        } catch {
          // Already over.
        }
        this.sounding.set(id, node);
        node.onended = () => {
          if (this.sounding.get(id) === node) this.sounding.delete(id);
        };
      }
      node.start();
      if (cut) node.stop(ctx.currentTime + left + EFFECT_FADE);
    };
    const hit = this.effects.get(ref);
    if (hit) return play(hit);
    void this.prepare(id).then((b) => b && play(b));
  }

  /** Renders a sound effect ahead of its first use. */
  prepare(id: number): Promise<AudioBuffer | null> {
    const ref = `awds:${id}`;
    const hit = this.effects.get(ref);
    if (hit || !this.worker || !this.kits.has('awds')) return Promise.resolve(hit ?? null);
    return this.buffer(ref, 3).then((b) => {
      if (b) this.effects.set(ref, b);
      return b;
    });
  }

  /** The effects of a game action's events; `types` are the unit types before the action. */
  effectsFor(events: GameEvent[], rules: Ruleset, types: Map<number, UnitTypeId>): void {
    for (const [use, ms] of effectKinds(events, rules, types)) this.effect(use, ms);
  }

  /** A named song (`menu`, `editor`, `victory`...). */
  song(use: string): SongRef | null {
    const preferred = this.prefer ? this.kits.get(this.prefer) : undefined;
    const kit = preferred && preferred.songs[use] !== undefined ? preferred : this.kit();
    const id = kit?.songs[use];
    // Kits read before the title music was known: the menu music instead.
    if (kit && id === undefined && use === 'title') return this.song('menu');
    return kit && id !== undefined ? `${kit.game}:${id}` : null;
  }

  /**
   * The music for a game position: the current CO's theme, or its power's, or the result.
   * `base` is the map's game (kept with the position; the setting and the CO pick the kit).
   */
  forGame(s: GameState, humanTeams: number[], base?: string): SongRef | null {
    this.game = { s, humans: humanTeams, base };
    const first = this.kit();
    if (!first) return null;
    if (s.winnerTeam !== null) {
      const id = first.songs[humanTeams.length && !humanTeams.includes(s.winnerTeam) ? 'defeat' : 'victory'];
      return id === undefined ? null : `${first.game}:${id}`;
    }
    const p = s.players[s.current];
    if (!p) return null;
    const full = (p.co?.id ?? '').replace(/^[a-z0-9]+:/, '');
    const co = full.replace(/2$/, '');
    const themeOf = (k: SoundKit) => k.themes[full] ?? k.themes[co] ?? (co === 'sturm' ? k.themes.vonBolt : co === 'vonBolt' ? k.themes.sturm : undefined);
    // The CO's turn plays its own game's music: a Dual Strike-only CO keeps its DS theme and powers.
    const kit = this.order().find((k) => themeOf(k) !== undefined) ?? first;
    const ref = (id: number | undefined) => (id === undefined ? null : `${kit.game}:${id}`);
    const enemy = kit.blackHole.includes(co) || co === 'sturm';
    const side = enemy ? 'Enemy' : '';
    // AW1 has no power music: the CO's theme goes on.
    const power = p.tagHalf ? 'tagPower' : p.powerState === 'superPower' ? 'superPower' : p.powerState === 'power' ? 'power' : null;
    if (power && kit.songs[`${power}${side}`] !== undefined) return ref(kit.songs[`${power}${side}`]);
    return ref(themeOf(kit) ?? kit.songs.map);
  }

  /** Switches to song `id` (null: silence), with a short fade. */
  play(id: SongRef | null): void {
    if (id !== this.song(this.wantedUse ?? '')) this.wantedUse = null;
    if (this.wantedUse) this.game = null;
    if (id === this.wanted) return;
    this.wanted = id;
    if (id === null || !this.kits.size || this.volume === 0) {
      this.stop();
      return;
    }
    void this.buffer(id, 240).then((b) => {
      if (b && this.wanted === id) this.start(id, b);
    });
  }

  /** Fades the current song out. */
  private stop(): void {
    const old = this.source;
    this.source = null;
    if (!old || !this.out) return;
    const now = this.out.ctx.currentTime;
    old.gain.gain.setTargetAtTime(0, now, FADE / 4);
    old.node.stop(now + FADE);
  }

  /** Fades song `id` in over the one playing, looped as the game loops it. */
  private start(id: SongRef, b: LoopedBuffer): void {
    const { ctx, music } = this.audio();
    if (this.source?.id === id) return;
    this.stop();
    const node = ctx.createBufferSource();
    node.buffer = b;
    const loop = b.loopRange;
    if (loop) {
      node.loop = true;
      node.loopStart = loop.start;
      node.loopEnd = loop.end;
    }
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, ctx.currentTime, FADE / 4);
    node.connect(gain).connect(music);
    node.start();
    this.source = { node, gain, id };
  }

  private audio(): { ctx: AudioContext; music: GainNode; sfx: GainNode } {
    if (!this.out) {
      // iOS puts the page's sound in the "ambient" category, silenced by the ring/silent switch;
      // a game's sound is "playback", like a video's (Safari 16.4+).
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      const ctx = new AudioContext();
      const music = ctx.createGain();
      music.gain.value = this.volume;
      music.connect(ctx.destination);
      const sfx = ctx.createGain();
      sfx.gain.value = this.sfxVolume;
      sfx.connect(ctx.destination);
      this.out = { ctx, music, sfx };
    }
    return this.out;
  }

  private buffer(id: SongRef, seconds: number): Promise<AudioBuffer | null> {
    const hit = this.cache.get(id);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve) => {
      const list = this.waiting.get(id);
      if (list) list.push(resolve);
      else {
        this.waiting.set(id, [resolve]);
        const [game, n] = id.split(':');
        this.worker?.postMessage({ type: 'render', key: id, game: game ?? '', id: Number(n), seconds } satisfies MusicRequest);
      }
    });
  }

  /** A render came back: songs (and long effects) are kept, a few at a time. */
  private rendered(id: SongRef, song: RenderedSong | null): void {
    let b: LoopedBuffer | null = null;
    if (song && song.left.length) {
      b = this.audio().ctx.createBuffer(2, song.left.length, song.sampleRate) as LoopedBuffer;
      b.copyToChannel(song.left as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(song.right as Float32Array<ArrayBuffer>, 1);
      if (song.loop) b.loopRange = song.loop;
      if (song.loop || song.left.length / song.sampleRate > 5) this.cache.set(id, b);
      while (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value!);
    }
    for (const r of this.waiting.get(id) ?? []) r(b);
    this.waiting.delete(id);
  }
}
