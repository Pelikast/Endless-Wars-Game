import type { M4aDriver, M4aMemory, M4aSong } from './m4a.js';
import type { LoopingTrack } from './synth.js';

/**
 * MusicPlayer2000's sequencer: the tracks' commands (pret's `ply_*` handlers), run a tick at a
 * time, and the notes they start on DirectSound or GB channels (`ply_note`), which
 * `m4arender.ts` mixes.
 */

/** Note and wait lengths in ticks, by command - 0x80 (waits) or - 0xcf (notes). */
const CLOCKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 28, 30, 32, 36, 40, 42, 44, 48, 52, 54, 56, 60, 64, 66, 68, 72, 76, 78, 80, 84, 88, 90, 92, 96];
/** Commands one track may run in a single tick: past this it loops without waiting. */
const MAX_COMMANDS_PER_TICK = 10000;
/** The tempo counter steps a tick each time it adds up to this (`m4aSoundMain`: tempo x 2 per frame against 150). */
const TICK_TEMPO = 150;

/** One 12-byte ToneData. */
export interface Voice {
  type: number;
  key: number;
  pan: number;
  wav: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  keymap: number;
}

export interface Sample {
  data: Int8Array;
  /** Hz at key 60. */
  rate: number;
  loop: boolean;
  loopStart: number;
}

export interface Track extends LoopingTrack {
  pc: number;
  wait: number;
  stack: number[];
  repeat: number;
  running: number;
  key: number;
  velocity: number;
  voice: Voice | null;
  priority: number;
  vol: number;
  pan: number;
  bend: number;
  bendRange: number;
  tune: number;
  keyShift: number;
  mod: number;
  modType: number;
  lfoSpeed: number;
  lfoDelay: number;
  lfoDelayCount: number;
  lfoPhase: number;
  modM: number;
}

export interface Channel {
  track: Track;
  voice: Voice;
  /** 0 direct, 1-2 square, 3 wave, 4 noise. */
  kind: number;
  /** The note's key, and the key it sounds at (a drum's own). */
  note: number;
  key: number;
  velocity: number;
  priority: number;
  /** Ticks left (0: held until its EOT). */
  gate: number;
  phase: 'attack' | 'decay' | 'sustain' | 'release';
  env: number;
  /** GB channels: frames to the next envelope step, and the level goal. */
  counter: number;
  goal: number;
  rhythmPan: number;
  sample: Sample | null;
  pos: number;
  /** Mixing-rate samples played (DirectSound steps on that grid). */
  mixed: number;
  noise: number;
  wave: number[] | null;
  age: number;
  started: boolean;
}

/** A note's channel as it starts: the envelope at its attack. */
interface NoteStart {
  track: Track;
  voice: Voice;
  kind: number;
  note: number;
  key: number;
  velocity: number;
  priority: number;
  gate: number;
  rhythmPan: number;
}

function newTrack(pc: number): Track {
  return {
    pc, wait: 0, ended: false, stack: [], repeat: 0, running: 0, key: 60, velocity: 127, voice: null, priority: 0,
    vol: 100, pan: 0, bend: 0, bendRange: 2, tune: 0, keyShift: 0, mod: 0, modType: 0, lfoSpeed: 22, lfoDelay: 0, lfoDelayCount: 0, lfoPhase: 0, modM: 0,
    seen: new Map(), jumpedBack: null,
  };
}

/** Releases a channel (its note ended): GB channels restart their envelope counter at the release rate. */
function release(c: Channel): void {
  if (c.phase === 'release') return;
  c.phase = 'release';
  if (c.kind) c.counter = c.voice.release & 7;
}

/** One song's tracks and the channels their notes play on. */
export class M4aSequencer {
  readonly tracks: Track[];
  /** Sounding channels, oldest first; `m4arender.ts` mixes and removes them. */
  readonly channels: Channel[] = [];
  /** The GB channel of each kind (1-4) last started. */
  private readonly cgb: (Channel | null)[] = [null, null, null, null, null];
  private readonly samples = new Map<number, Sample | null>();
  private tempo = 150;
  private tempoCount = 0;
  private frame = 0;
  private age = 0;

  constructor(
    private readonly mem: M4aMemory,
    private readonly driver: M4aDriver,
    private readonly song: M4aSong,
  ) {
    this.tracks = song.tracks.map(newTrack);
  }

  /** True once every track has ended and every note has died away. */
  get finished(): boolean {
    return this.tracks.every((t) => t.ended) && this.channels.length === 0;
  }

  /** Frame `frame` of the sequencer: as many ticks as the tempo adds up to, each with its LFO step. */
  runFrame(frame: number): void {
    this.frame = frame;
    this.tempoCount += this.tempo;
    while (this.tempoCount >= TICK_TEMPO) {
      this.tempoCount -= TICK_TEMPO;
      for (const t of this.tracks) {
        if (t.ended) continue;
        for (const c of this.channels) if (c.track === t && c.gate > 0 && --c.gate === 0) release(c);
        this.step(t);
        stepLfo(t);
      }
    }
  }

  /** One tick of a track: its commands up to the next wait. */
  private step(t: Track): void {
    for (let guard = 0; t.wait === 0 && !t.ended && guard < MAX_COMMANDS_PER_TICK; guard++) {
      if (!t.seen.has(t.pc)) t.seen.set(t.pc, this.frame);
      let cmd = this.mem.byte(t.pc);
      let p = t.pc + 1;
      if (cmd < 0x80) {
        // Running status: the byte is the first argument of the last command.
        cmd = t.running;
        p = t.pc;
        if (cmd < 0xbd) {
          t.ended = true;
          return;
        }
      } else if (cmd >= 0xbd) t.running = cmd;
      if (cmd <= 0xb0) {
        t.wait = CLOCKS[cmd - 0x80]!;
        t.pc = p;
      } else if (cmd >= 0xcf) this.note(t, cmd, p);
      else if (cmd === 0xce) this.endTie(t, p);
      else if (!this.flow(t, cmd, p)) this.set(t, cmd, p);
    }
    if (t.wait > 0) t.wait--;
  }

  /** TIE / N1-N96: the key, velocity and extra gate are optional, each kept from the last note. */
  private note(t: Track, cmd: number, at: number): void {
    const byte = (a: number) => this.mem.byte(a);
    let p = at;
    let gate = 0;
    if (byte(p) < 0x80) {
      t.key = byte(p++);
      if (byte(p) < 0x80) {
        t.velocity = byte(p++);
        if (byte(p) < 0x80) gate = byte(p++);
      }
    }
    const len = CLOCKS[cmd - 0xcf]!;
    t.pc = p;
    this.noteOn(t, t.key, t.velocity, len ? len + gate : 0);
  }

  /** EOT: releases the track's held note of that key (or of the last key). */
  private endTie(t: Track, at: number): void {
    let p = at;
    if (this.mem.byte(p) < 0x80) t.key = this.mem.byte(p++);
    t.pc = p;
    const c = this.channels.find((c) => c.track === t && c.gate === 0 && c.phase !== 'release' && c.note === t.key);
    if (c) release(c);
  }

  /** Flow and argument-skipping commands (FINE, GOTO, PATT, PEND, REPT, MEMACC, XCMD...); false for the others. */
  private flow(t: Track, cmd: number, p: number): boolean {
    const word = (a: number) => this.mem.u32(a);
    if (cmd === 0xb1) t.ended = true;
    else if (cmd === 0xb2) this.jump(t, word(p));
    else if (cmd === 0xb3) {
      if (t.stack.length >= 3) t.pc = p + 4;
      else {
        t.stack.push(p + 4);
        t.pc = word(p);
      }
    } else if (cmd === 0xb4) t.pc = t.stack.pop() ?? p;
    else if (cmd === 0xb5) {
      const count = this.mem.byte(p);
      const to = word(p + 1);
      if (count === 0) this.jump(t, to);
      else if (++t.repeat < count) t.pc = to;
      else {
        t.repeat = 0;
        t.pc = p + 5;
      }
    } else if (cmd === 0xb9) t.pc = p + 3;
    else if (cmd === 0xcc) t.pc = p + 2;
    else if (cmd === 0xcd) {
      const n = this.mem.byte(p);
      t.pc = p + 1 + (n === 0x00 || n === 0x0d ? 4 : 1);
    } else return false;
    return true;
  }

  /** GOTO (or an endless REPT): a jump to a command already run is the song's loop. */
  private jump(t: Track, to: number): void {
    if (t.seen.has(to) && !t.jumpedBack) t.jumpedBack = { frame: this.frame, to };
    t.pc = to;
  }

  /** The one-byte settings (PRIO, TEMPO, KEYSH, VOICE, VOL, PAN, BEND...); any other command ends the track. */
  private set(t: Track, cmd: number, p: number): void {
    const a = this.mem.byte(p);
    t.pc = p + 1;
    switch (cmd) {
      case 0xba: t.priority = a; break;
      case 0xbb: this.tempo = a * 2; break;
      case 0xbc: t.keyShift = a >= 0x80 ? a - 256 : a; break;
      case 0xbd: t.voice = this.mem.valid(this.song.voicegroup + 12 * a) ? this.voiceAt(this.song.voicegroup + 12 * a) : null; break;
      case 0xbe: t.vol = a; break;
      case 0xbf: t.pan = a - 0x40; break;
      case 0xc0: t.bend = a - 0x40; break;
      case 0xc1: t.bendRange = a; break;
      case 0xc2: t.lfoSpeed = a; break;
      case 0xc3: t.lfoDelay = a; break;
      case 0xc4: t.mod = a; if (!a) t.modM = 0; break;
      case 0xc5: t.modType = a; t.modM = 0; break;
      case 0xc8: t.tune = a - 0x40; break;
      default: t.ended = true;
    }
  }

  /** Starts a note of the track's voice (a drum kit or key split picks the voice by key). */
  private noteOn(t: Track, key: number, velocity: number, length: number): void {
    let v = t.voice;
    if (!v) return;
    let k = key;
    let rhythmPan = 0;
    if (v.type & 0xc0) {
      const drums = (v.type & 0x80) !== 0;
      const index = drums ? key : this.mem.byte(v.keymap + key);
      if (!this.mem.valid(v.wav + 12 * index)) return;
      v = this.voiceAt(v.wav + 12 * index);
      if (drums) {
        k = v.key;
        if (v.pan & 0x80) rhythmPan = (v.pan - 0xc0) * 2;
      }
      if (v.type & 0xc0) return;
    }
    const kind = v.type & 7;
    const start = { track: t, voice: v, kind, note: key, key: k, velocity, priority: Math.min(255, this.song.priority + t.priority), gate: length, rhythmPan };
    const started = kind ? this.startGb(start) : this.startDirect(start);
    if (started && t.lfoDelay) {
      t.lfoDelayCount = t.lfoDelay;
      t.modM = 0;
    }
  }

  /** One GB channel of each kind: the newer note takes it unless the old one matters more. */
  private startGb(start: NoteStart): boolean {
    const ch = start.kind > 4 ? start.kind - 4 : start.kind;
    const old = this.cgb[ch];
    if (old && this.channels.includes(old)) {
      if (old.phase !== 'release' && old.priority > start.priority) return false;
      this.channels.splice(this.channels.indexOf(old), 1);
    }
    const c = this.newChannel({ ...start, kind: ch });
    const wav = start.voice.wav;
    c.wave = ch === 3 && this.mem.valid(wav) ? Array.from({ length: 32 }, (_, i) => (this.mem.byte(wav + (i >> 1)) >> (i & 1 ? 0 : 4)) & 15) : null;
    this.cgb[ch] = c;
    this.channels.push(c);
    return true;
  }

  /** A DirectSound channel: when all `driver.channels` play, steals a releasing one first, then the lowest priority, then the oldest. */
  private startDirect(start: NoteStart): boolean {
    const smp = this.sampleAt(start.voice.wav);
    if (!smp) return false;
    const direct = this.channels.filter((c) => !c.kind);
    if (direct.length >= this.driver.channels) {
      const victim = direct.reduce((a, b) => {
        const ra = a.phase === 'release' ? 0 : 1;
        const rb = b.phase === 'release' ? 0 : 1;
        if (ra !== rb) return ra < rb ? a : b;
        if (a.priority !== b.priority) return a.priority < b.priority ? a : b;
        return a.age < b.age ? a : b;
      });
      if (victim.phase !== 'release' && victim.priority > start.priority) return false;
      this.channels.splice(this.channels.indexOf(victim), 1);
    }
    const c = this.newChannel({ ...start, kind: 0 });
    c.sample = smp;
    this.channels.push(c);
    return true;
  }

  private newChannel(s: NoteStart): Channel {
    return {
      ...s, phase: 'attack', env: 0, counter: s.voice.attack & 7, goal: 0,
      sample: null, pos: 0, mixed: 0, noise: 0x7fff, wave: null, age: this.age++, started: false,
    };
  }

  private voiceAt(addr: number): Voice {
    const b = (k: number) => this.mem.byte(addr + k);
    return { type: b(0), key: b(1), pan: b(3), wav: this.mem.u32(addr + 4), attack: b(8), decay: b(9), sustain: b(10), release: b(11), keymap: this.mem.u32(addr + 8) };
  }

  /** The WaveData at `addr` (16-byte header, then signed 8-bit samples), cached; null when it is not one. */
  private sampleAt(addr: number): Sample | null {
    const known = this.samples.get(addr);
    if (known !== undefined) return known;
    const mem = this.mem;
    const size = mem.u32(addr + 12);
    const data = mem.valid(addr) && mem.byte(addr) === 0 && mem.byte(addr + 1) === 0 && size < 0x400000 ? mem.s8(addr + 16, size) : null;
    const s = data ? { data, rate: mem.u32(addr + 4) / 1024, loop: (mem.byte(addr + 3) & 0x40) !== 0, loopStart: mem.u32(addr + 8) } : null;
    this.samples.set(addr, s);
    return s;
  }
}

/** The track's LFO, a triangle stepped once a tick after its delay. */
function stepLfo(t: Track): void {
  if (!t.lfoSpeed || !t.mod) return;
  if (t.lfoDelayCount) t.lfoDelayCount--;
  else {
    t.lfoPhase = (t.lfoPhase + t.lfoSpeed) & 255;
    const r = t.lfoPhase;
    const tri = r >= 192 ? r - 256 : r < 64 ? r : 128 - r;
    t.modM = (t.mod * tri) >> 6;
  }
}
