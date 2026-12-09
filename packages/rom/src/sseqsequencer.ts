import { s16, u16 } from './bytes.js';
import { playsSample, type NoteDef, type Sample, type SseqBank } from './sseqbank.js';
import type { LoopingTrack } from './synth.js';

/**
 * NitroSystem's sequencer for Dual Strike's SSEQ files: the tracks' commands (SndTrack_Step),
 * run a tick at a time, and the notes they start, which `sseq.ts` mixes.
 */

/** Commands one track may run in a single tick: past this it loops without waiting, and ends. */
const MAX_COMMANDS_PER_TICK = 10000;
/** The tempo counter steps a tick each time it adds up to this. */
const TICK_TEMPO = 240;
/** Envelope floor (-72.3 dB in 1/128 of 0.1 dB). */
export const SILENT = -92544;
const ATTACK_TABLE = [0x00, 0x01, 0x05, 0x0e, 0x1a, 0x26, 0x33, 0x3f, 0x49, 0x54, 0x5c, 0x64, 0x6d, 0x74, 0x7b, 0x7f, 0x84, 0x89, 0x8f];
/** The hardware's 16 channels: PSG squares play on 6 of them, noise on 2. */
const CHANNEL_LIMITS = { pcm: 16, psg: 6, noise: 2 } as const;

/** SNDi_DecibelSquareTable: 0..127 to 0.1 dB, a squared curve. */
export const decibel = (x: number) => (x <= 0 ? -723 : Math.max(-723, Math.round(400 * Math.log10(Math.min(127, x) / 127))));
const attackRate = (a: number) => (a >= 0x6d ? ATTACK_TABLE[0x7f - a]! : 0xff - a);
const fallRate = (r: number) => (r === 0x7f ? 0xffff : r === 0x7e ? 0x3c00 : r < 0x32 ? r * 2 + 1 : Math.floor(0x1e00 / (0x7e - r)));

/** A command argument given in place, drawn at random (0xA0 prefix) or read from a variable (0xA1). */
type ArgSource = 'random' | 'variable' | null;

export interface Channel {
  track: Track;
  def: NoteDef;
  sample: Sample | null;
  key: number;
  velocity: number;
  /** Ticks left before release; -1: held (tie). */
  length: number;
  phase: 'attack' | 'decay' | 'sustain' | 'release';
  ampl: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  pos: number;
  noise: number;
  /** Portamento: semitones still to slide, per frame. */
  slide: number;
  slideStep: number;
  lfoPhase: number;
  lfoDelay: number;
}

export interface Track extends LoopingTrack {
  pos: number;
  wait: number;
  /** Calls and repeats share one stack of 3 (count 0: a call, or an endless repeat). */
  stack: { pos: number; count: number }[];
  /** Result of the last test (0xB8-0xBD), for the 0xA2 prefix. */
  compare: boolean;
  program: number;
  volume: number;
  expression: number;
  pan: number;
  transpose: number;
  bend: number;
  bendRange: number;
  noteWait: boolean;
  tie: boolean;
  tied: Channel | null;
  portamento: boolean;
  portaKey: number;
  portaTime: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  modDepth: number;
  modSpeed: number;
  modType: number;
  modRange: number;
  modDelay: number;
  sweep: number;
}

function newTrack(pos: number): Track {
  return {
    pos, wait: 0, ended: false, stack: [], compare: true, program: 0, volume: 127, expression: 127, pan: 64, transpose: 0, bend: 0, bendRange: 2,
    noteWait: true, tie: false, tied: null, portamento: false, portaKey: 60, portaTime: 0, attack: 0xff, decay: 0xff, sustain: 0xff, release: 0xff,
    modDepth: 0, modSpeed: 16, modType: 0, modRange: 1, modDelay: 0, sweep: 0, seen: new Map(), jumpedBack: null,
  };
}

/** The hardware channel group a note plays on. */
const channelKind = (c: Channel) => (c.def.type === 2 ? 'psg' : c.def.type === 3 ? 'noise' : 'pcm');

/** One sequence's tracks and the channels their notes play on. */
export class SseqSequencer {
  readonly tracks: Track[];
  /** Sounding channels, oldest first; `sseq.ts` mixes and removes them. */
  readonly channels: Channel[] = [];
  /** The sequence's master volume (0xC2 changes it). */
  master: number;
  private tempo = 120;
  private tempoCount = 0;
  private frame = 0;
  /** The sequence's 32 variables (0xB0-0xBD). */
  private readonly vars = new Int16Array(32);
  /** A small deterministic generator for the random commands (SndDrv_NextRandom: 16-bit results). */
  private seed = 0x12345678;

  /** `s`: the SSEQ or SSAR file, whose command offsets count from `base`; the first track starts at `start`. */
  constructor(
    private readonly s: Uint8Array,
    private readonly base: number,
    start: number,
    volume: number,
    private readonly bank: SseqBank,
  ) {
    this.tracks = [newTrack(start)];
    this.master = volume;
  }

  /** True once every track has ended and every note has died away. */
  get finished(): boolean {
    return this.tracks.every((t) => t.ended) && this.channels.length === 0;
  }

  /** Frame `frame` of the sequencer: as many ticks as the tempo adds up to; each counts the notes' lengths down first. */
  runFrame(frame: number): void {
    this.frame = frame;
    this.tempoCount += this.tempo;
    while (this.tempoCount >= TICK_TEMPO) {
      this.tempoCount -= TICK_TEMPO;
      for (const c of this.channels) {
        if (c.length > 0 && --c.length === 0 && c.phase !== 'release') c.phase = 'release';
      }
      // A track may start others (0x93): they run from this tick on.
      for (let i = 0; i < this.tracks.length; i++) this.step(this.tracks[i]!);
    }
  }

  /** One tick of a track (SndTrack_Step): its commands up to the next wait. */
  private step(t: Track): void {
    if (t.ended) return;
    if (t.wait > 0 && --t.wait > 0) return;
    const s = this.s;
    for (let guard = 0; !t.ended && t.wait === 0; guard++) {
      if (guard === MAX_COMMANDS_PER_TICK) {
        t.ended = true;
        break;
      }
      if (!t.seen.has(t.pos)) t.seen.set(t.pos, this.frame);
      let cmd = s[t.pos++];
      if (cmd === undefined) {
        t.ended = true;
        break;
      }
      // Prefixes: 0xA2 runs the command only if the last test held; 0xA0 and 0xA1 replace its argument.
      let run = true;
      let source: ArgSource = null;
      if (cmd === 0xa2) {
        cmd = s[t.pos++]!;
        run = t.compare;
      }
      if (cmd === 0xa0) {
        cmd = s[t.pos++]!;
        source = 'random';
      }
      if (cmd === 0xa1) {
        cmd = s[t.pos++]!;
        source = 'variable';
      }
      if (cmd < 0x80) this.note(t, cmd, run, source);
      else this.command(t, cmd, run, source);
    }
  }

  /** A note command: its key is the command, then the velocity and the length. */
  private note(t: Track, cmd: number, run: boolean, source: ArgSource): void {
    const velocity = this.s[t.pos++]!;
    const length = this.arg(t, 'var', source);
    if (!run) return;
    const key = Math.max(0, Math.min(127, cmd + t.transpose));
    this.noteOn(t, key, velocity, length > 0 ? length : -1);
    t.portaKey = key;
    if (t.noteWait) t.wait = length;
  }

  private command(t: Track, cmd: number, run: boolean, source: ArgSource): void {
    switch (cmd & 0xf0) {
      case 0x80: {
        const v = this.arg(t, 'var', source);
        if (!run) break;
        if (cmd === 0x80) t.wait = v;
        else if (cmd === 0x81 && v < 0x10000) t.program = v;
        break;
      }
      case 0x90: this.flow(t, cmd, run); break;
      case 0xc0:
      case 0xd0: {
        const v = this.arg(t, 'u8', source) & 0xff;
        if (run) this.set(t, cmd, v);
        break;
      }
      case 0xe0: {
        const v = (this.arg(t, 'u16', source) << 16) >> 16;
        if (!run) break;
        if (cmd === 0xe1) this.tempo = v;
        else if (cmd === 0xe0) t.modDelay = v;
        else if (cmd === 0xe3) t.sweep = v;
        break;
      }
      case 0xb0: {
        const index = this.s[t.pos++]! & 31;
        const v = (this.arg(t, 'u16', source) << 16) >> 16;
        if (run) this.variable(t, cmd, index, v);
        break;
      }
      case 0xf0: if (run) this.stackCommand(t, cmd); break;
    }
  }

  /** 0x93 opens a track, 0x94 jumps (back: the song's loop), 0x95 calls. */
  private flow(t: Track, cmd: number, run: boolean): void {
    if (cmd === 0x93) {
      t.pos++;
      const at = this.base + this.u24(t);
      if (run) this.tracks.push(newTrack(at));
    } else if (cmd === 0x94) {
      const to = this.base + this.u24(t);
      if (!run) return;
      if (to <= t.pos && !t.jumpedBack) t.jumpedBack = { to, frame: this.frame };
      t.pos = to;
    } else if (cmd === 0x95) {
      const to = this.base + this.u24(t);
      if (run && t.stack.length < 3) {
        t.stack.push({ pos: t.pos, count: 0 });
        t.pos = to;
      }
    }
  }

  /** The one-byte settings 0xC0-0xD5. */
  private set(t: Track, cmd: number, v: number): void {
    const signed = (v << 24) >> 24;
    switch (cmd) {
      case 0xc0: t.pan = v; break;
      case 0xc1: t.volume = v; break;
      case 0xc2: this.master = v; break;
      case 0xc3: t.transpose = signed; break;
      case 0xc4: t.bend = signed; break;
      case 0xc5: t.bendRange = v; break;
      case 0xc7: t.noteWait = v !== 0; break;
      case 0xc8:
        t.tie = v !== 0;
        for (const c of this.channels) if (c.track === t && c.phase !== 'release') c.phase = 'release';
        t.tied = null;
        break;
      case 0xc9: t.portaKey = v + t.transpose; t.portamento = true; break;
      case 0xca: t.modDepth = v; break;
      case 0xcb: t.modSpeed = v; break;
      case 0xcc: t.modType = v; break;
      case 0xcd: t.modRange = v; break;
      case 0xce: t.portamento = v !== 0; break;
      case 0xcf: t.portaTime = v; break;
      case 0xd0: t.attack = v; break;
      case 0xd1: t.decay = v; break;
      case 0xd2: t.sustain = v; break;
      case 0xd3: t.release = v; break;
      case 0xd4: if (t.stack.length < 3) t.stack.push({ pos: t.pos, count: v }); break;
      case 0xd5: t.expression = v; break;
    }
  }

  /** The variable commands: 0xB0-0xB6 set and compute, 0xB8-0xBD test (for the 0xA2 prefix). */
  private variable(t: Track, cmd: number, index: number, v: number): void {
    const vars = this.vars;
    const cur = vars[index]!;
    switch (cmd) {
      case 0xb0: vars[index] = v; break;
      case 0xb1: vars[index] = cur + v; break;
      case 0xb2: vars[index] = cur - v; break;
      case 0xb3: vars[index] = cur * v; break;
      case 0xb4: if (v) vars[index] = Math.trunc(cur / v); break;
      case 0xb5: vars[index] = v >= 0 ? cur << v : cur >> -v; break;
      case 0xb6: vars[index] = (v < 0 ? -1 : 1) * ((this.random() * (Math.abs(v) + 1)) >> 16); break;
      case 0xb8: t.compare = cur === v; break;
      case 0xb9: t.compare = cur >= v; break;
      case 0xba: t.compare = cur > v; break;
      case 0xbb: t.compare = cur <= v; break;
      case 0xbc: t.compare = cur < v; break;
      case 0xbd: t.compare = cur !== v; break;
    }
  }

  /** 0xFD returns, 0xFC closes a repeat (an endless one is the song's loop, like a jump back), 0xFF ends. */
  private stackCommand(t: Track, cmd: number): void {
    if (cmd === 0xfd) {
      const back = t.stack.pop();
      if (back) t.pos = back.pos;
    } else if (cmd === 0xfc) {
      const top = t.stack[t.stack.length - 1];
      if (!top) return;
      if (top.count !== 0 && --top.count === 0) {
        t.stack.pop();
        return;
      }
      if (top.count === 0 && !t.jumpedBack) t.jumpedBack = { to: top.pos, frame: this.frame };
      t.pos = top.pos;
    } else if (cmd === 0xfe) t.pos += 2;
    else if (cmd === 0xff) t.ended = true;
  }

  /** Starts a note, or retunes the tied one; when the hardware is full, the quietest voice of the kind gives way. */
  private noteOn(t: Track, key: number, velocity: number, length: number): void {
    if (t.tie && t.tied && this.channels.includes(t.tied)) {
      const c = t.tied;
      c.key = key;
      c.velocity = velocity;
      return;
    }
    const def = this.bank.noteDef(t.program, key);
    if (!def) return;
    const c: Channel = {
      track: t, def, sample: playsSample(def) ? this.bank.sample(def) : null, key, velocity, length: t.tie ? -1 : length,
      phase: 'attack', ampl: SILENT,
      attack: attackRate(t.attack !== 0xff ? t.attack : def.attack),
      decay: fallRate(t.decay !== 0xff ? t.decay : def.decay),
      sustain: decibel(t.sustain !== 0xff ? t.sustain : def.sustain) << 7,
      release: fallRate(t.release !== 0xff ? t.release : def.release),
      pos: 0, noise: 0x7fff, slide: 0, slideStep: 0, lfoPhase: 0, lfoDelay: t.modDelay,
    };
    if (t.portamento) {
      c.slide = t.portaKey - key;
      const frames = t.portaTime ? (t.portaTime * t.portaTime * Math.abs(c.slide)) >> 11 : length;
      c.slideStep = frames > 0 ? c.slide / frames : c.slide;
    }
    if (t.sweep) {
      c.slide += t.sweep / 64;
      c.slideStep = length > 0 ? c.slide / length : c.slide;
    }
    t.portaKey = key;
    if (playsSample(c.def) && !c.sample) return;
    if (t.tie) t.tied = c;
    const kind = channelKind(c);
    const same = this.channels.filter((x) => channelKind(x) === kind || kind === 'pcm');
    if (same.length >= CHANNEL_LIMITS[kind] || this.channels.length >= 16) {
      const pool = this.channels.length >= 16 ? this.channels : same;
      const victim = pool.reduce((a, b) => ((b.phase === 'release' ? 1 : 0) - (a.phase === 'release' ? 1 : 0) || a.ampl - b.ampl) > 0 ? b : a);
      this.channels.splice(this.channels.indexOf(victim), 1);
    }
    this.channels.push(c);
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed >>> 16;
  }

  /** A command's argument: in place (u8, u16 or variable-length), random between two s16, or a variable's value. */
  private arg(t: Track, kind: 'u8' | 'u16' | 'var', source: ArgSource): number {
    const s = this.s;
    if (source === 'random') {
      const min = s16(s, t.pos);
      const max = s16(s, t.pos + 2);
      t.pos += 4;
      return min + ((this.random() * (max - min + 1)) >> 16);
    }
    if (source === 'variable') return this.vars[s[t.pos++]! & 31]!;
    if (kind === 'u8') return s[t.pos++]!;
    if (kind === 'u16') {
      const v = u16(s, t.pos);
      t.pos += 2;
      return v;
    }
    return this.varlen(t);
  }

  /** A MIDI-style variable-length number: 7 bits a byte, high bit set on all but the last. */
  private varlen(t: Track): number {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const b = this.s[t.pos++]!;
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  }

  private u24(t: Track): number {
    const s = this.s;
    const v = s[t.pos]! | (s[t.pos + 1]! << 8) | (s[t.pos + 2]! << 16);
    t.pos += 3;
    return v;
  }
}
