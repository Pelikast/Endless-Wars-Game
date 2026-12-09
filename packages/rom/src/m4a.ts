import { finishRender, type RenderedSong } from './sseq.js';

/**
 * Renders the music of a GBA game (AW1, AW2) to PCM, the way Nintendo's
 * MusicPlayer2000 driver ("m4a", "Sappy") plays it: the sequencer runs once per
 * frame (59.73 Hz) and steps a tick each time the tempo adds up to 150, notes
 * play on DirectSound channels (8-bit samples mixed at the game's rate, no
 * interpolation) or the four GB channels (two squares, the 4-bit wave, noise),
 * envelopes step once a frame, and the reverb feeds back the mixing buffer.
 * Formats and behaviour: sturmds `docs/m4a.md` (CC0) and pret's decompilation
 * of the driver. Runs on the player's ROM, on their device.
 */

/** First 30 bytes of `m4aSongNumStart`; the word 40 bytes after holds `gSongTable`. */
const SELECT_SONG = [0x00, 0xb5, 0x00, 0x04, 0x07, 0x4a, 0x08, 0x49, 0x40, 0x0b, 0x40, 0x18, 0x83, 0x88, 0x59, 0x00, 0xc9, 0x18, 0x89, 0x00, 0x89, 0x18, 0x0a, 0x68, 0x01, 0x68, 0x10, 0x1c, 0x00, 0xf0];
/** Note and wait lengths in ticks, by command - 0x80 (waits) or - 0xcf (notes). */
const CLOCKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 28, 30, 32, 36, 40, 42, 44, 48, 52, 54, 56, 60, 64, 66, 68, 72, 76, 78, 80, 84, 88, 90, 92, 96];
const MIX_RATES = [0, 5734, 7884, 10512, 13379, 15768, 18157, 21024, 26758, 31536, 36314, 40137, 42048];
/** GBA frames per second (VBlank). */
const FRAME_RATE = 16777216 / 280896;
/** A GB channel at its loudest against a full DirectSound channel (rough, as sturmds). */
const CGB_LEVEL = 0.25;
/** gNoiseTable: noise channel setting by key - 21 (shift in the high nibble, divider in the low 3 bits). */
const NOISE = [
  0xd7, 0xd6, 0xd5, 0xd4, 0xc7, 0xc6, 0xc5, 0xc4, 0xb7, 0xb6, 0xb5, 0xb4, 0xa7, 0xa6, 0xa5, 0xa4, 0x97, 0x96, 0x95, 0x94, 0x87, 0x86, 0x85, 0x84, 0x77, 0x76, 0x75, 0x74, 0x67, 0x66,
  0x65, 0x64, 0x57, 0x56, 0x55, 0x54, 0x47, 0x46, 0x45, 0x44, 0x37, 0x36, 0x35, 0x34, 0x27, 0x26, 0x25, 0x24, 0x17, 0x16, 0x15, 0x14, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01, 0x00,
];

const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Bytes of the ROM the driver reads, by GBA bus address (a whole ROM, or the parts a song uses). */
export interface M4aMemory {
  valid(addr: number): boolean;
  /** A byte, or 0xb1 (FINE) outside the known bytes. */
  byte(addr: number): number;
  u32(addr: number): number;
  /** `n` bytes from addr as signed samples, or null. */
  s8(addr: number, n: number): Int8Array | null;
}

/** The driver's settings, from `m4aSoundMode`'s argument. */
export interface M4aDriver {
  mixRate: number;
  channels: number;
  masterVolume: number;
  reverb: number;
}

export interface M4aSong {
  index: number;
  /** Address of each track's commands (GBA bus addresses). */
  tracks: number[];
  voicegroup: number;
  priority: number;
  /** Reverb the song sets (0-127), or null to keep the driver's. */
  reverb: number | null;
}

/** The driver's song table and settings in a whole ROM, found by its code. */
export class M4a implements M4aMemory, M4aDriver {
  readonly table: number;
  readonly count: number;
  /** DirectSound mixing rate (Hz), channels, master volume (1-15) and reverb. */
  readonly mixRate: number;
  readonly channels: number;
  readonly masterVolume: number;
  readonly reverb: number;

  constructor(readonly rom: Uint8Array) {
    const at = find(rom, SELECT_SONG);
    if (at < 0) throw new Error('No MusicPlayer2000 driver');
    this.table = u32(rom, at + 40);
    let n = 0;
    while (this.valid(this.table + 8 * n + 8) && this.valid(u32(rom, this.off(this.table + 8 * n)))) n++;
    this.count = n;
    // m4aSoundInit's m4aSoundMode argument, a constant just before the function.
    let mode = 0;
    for (let o = at - 4; o > Math.max(0, at - 0x100); o -= 4) {
      const w = u32(rom, o);
      if (w >>> 24 === 0 && (w & 0xff) === 0 && (w >> 20 & 15) >= 8 && (w >> 20 & 15) <= 11 && (w >> 16 & 15) >= 1 && (w >> 16 & 15) <= 12 && w >> 12 & 15 && (w >> 8 & 15) >= 1 && (w >> 8 & 15) <= 12) {
        mode = w;
        break;
      }
    }
    this.mixRate = mode ? MIX_RATES[mode >> 16 & 15]! : 13379;
    this.channels = mode ? mode >> 8 & 15 : 8;
    this.masterVolume = mode ? mode >> 12 & 15 : 15;
    this.reverb = mode & 0x80 ? mode & 0x7f : 0;
  }

  valid(addr: number): boolean {
    return addr >= 0x08000000 && addr < 0x08000000 + this.rom.length;
  }

  off(addr: number): number {
    return addr - 0x08000000;
  }

  byte(addr: number): number {
    return this.rom[addr - 0x08000000] ?? 0xb1;
  }

  u32(addr: number): number {
    return this.valid(addr + 3) ? u32(this.rom, addr - 0x08000000) : 0;
  }

  s8(addr: number, n: number): Int8Array | null {
    const o = addr - 0x08000000;
    return o >= 0 && o + n <= this.rom.length ? new Int8Array(this.rom.buffer, this.rom.byteOffset + o, n) : null;
  }

  /** The music player song `index` plays on (`gSongTable`'s `ms`): AW1 and AW2 play every tune on one, effects on others. */
  player(index: number): number {
    const at = this.off(this.table + 8 * index + 4);
    return this.rom[at]! | (this.rom[at + 1]! << 8);
  }

  song(index: number): M4aSong | null {
    if (index < 0 || index >= this.count) return null;
    const h = this.off(u32(this.rom, this.off(this.table + 8 * index)));
    const r = this.rom;
    const count = r[h]!;
    const tracks: number[] = [];
    for (let i = 0; i < count; i++) tracks.push(u32(r, h + 8 + 4 * i));
    if (!tracks.length || !tracks.every((t) => this.valid(t))) return null;
    const reverb = r[h + 3]!;
    return { index, tracks, voicegroup: u32(r, h + 4), priority: r[h + 2]!, reverb: reverb & 0x80 ? reverb & 0x7f : null };
  }
}

function find(b: Uint8Array, pat: number[]): number {
  outer: for (let i = 0; i + pat.length <= b.length; i += 2) {
    for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

/** One 12-byte ToneData. */
interface Voice {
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

interface Sample {
  data: Int8Array;
  /** Hz at key 60. */
  rate: number;
  loop: boolean;
  loopStart: number;
}

interface Track {
  pc: number;
  wait: number;
  ended: boolean;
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
  /** Command addresses passed, with the frame (to find the loop). */
  seen: Map<number, number>;
  jumpedBack: { frame: number; to: number } | null;
}

interface Channel {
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

/**
 * Renders song `index`: until every track loops back once (the loop is
 * reported) or ends, or `maxSeconds` pass.
 */
export function renderM4a(mem: M4aMemory, driver: M4aDriver, song: M4aSong, maxSeconds = 240, rate = 22050): RenderedSong {
  const byte = (a: number) => mem.byte(a);
  const word = (a: number) => mem.u32(a);
  const samples = new Map<number, Sample | null>();
  const sampleAt = (addr: number): Sample | null => {
    if (!samples.has(addr)) {
      let s: Sample | null = null;
      const size = mem.u32(addr + 12);
      const data = mem.valid(addr) && mem.byte(addr) === 0 && mem.byte(addr + 1) === 0 && size < 0x400000 ? mem.s8(addr + 16, size) : null;
      if (data) s = { data, rate: mem.u32(addr + 4) / 1024, loop: (mem.byte(addr + 3) & 0x40) !== 0, loopStart: mem.u32(addr + 8) };
      samples.set(addr, s);
    }
    return samples.get(addr)!;
  };
  const voiceAt = (addr: number): Voice => {
    const b = (k: number) => mem.byte(addr + k);
    return { type: b(0), key: b(1), pan: b(3), wav: mem.u32(addr + 4), attack: b(8), decay: b(9), sustain: b(10), release: b(11), keymap: mem.u32(addr + 8) };
  };

  const tracks: Track[] = song.tracks.map((pc) => ({
    pc, wait: 0, ended: false, stack: [], repeat: 0, running: 0, key: 60, velocity: 127, voice: null, priority: 0,
    vol: 100, pan: 0, bend: 0, bendRange: 2, tune: 0, keyShift: 0, mod: 0, modType: 0, lfoSpeed: 22, lfoDelay: 0, lfoDelayCount: 0, lfoPhase: 0, modM: 0,
    seen: new Map(), jumpedBack: null,
  }));
  const channels: Channel[] = [];
  const cgb: (Channel | null)[] = [null, null, null, null, null];
  let tempo = 150;
  let tempoCount = 0;
  let frame = 0;
  let age = 0;
  const reverb = song.reverb ?? driver.reverb;

  const release = (c: Channel) => {
    if (c.phase === 'release') return;
    c.phase = 'release';
    if (c.kind) c.counter = c.voice.release & 7;
  };
  const noteOn = (t: Track, key: number, velocity: number, length: number) => {
    let v = t.voice;
    if (!v) return;
    let k = key;
    let rhythmPan = 0;
    if (v.type & 0xc0) {
      const drums = (v.type & 0x80) !== 0;
      const index = drums ? key : byte(v.keymap + key);
      if (!mem.valid(v.wav + 12 * index)) return;
      v = voiceAt(v.wav + 12 * index);
      if (drums) {
        k = v.key;
        if (v.pan & 0x80) rhythmPan = (v.pan - 0xc0) * 2;
      }
      if (v.type & 0xc0) return;
    }
    const kind = v.type & 7;
    const priority = Math.min(255, song.priority + t.priority);
    if (kind) {
      // One GB channel of each kind: the newer note takes it unless the old one matters more.
      const ch = kind > 4 ? kind - 4 : kind;
      const old = cgb[ch];
      if (old && channels.includes(old)) {
        if (old.phase !== 'release' && old.priority > priority) return;
        channels.splice(channels.indexOf(old), 1);
      }
      const c = newChannel(t, v, ch, key, k, velocity, priority, length, rhythmPan);
      c.wave = ch === 3 && mem.valid(v.wav) ? Array.from({ length: 32 }, (_, i) => (byte(v.wav + (i >> 1)) >> (i & 1 ? 0 : 4)) & 15) : null;
      cgb[ch] = c;
      channels.push(c);
    } else {
      const smp = sampleAt(v.wav);
      if (!smp) return;
      const direct = channels.filter((c) => !c.kind);
      if (direct.length >= driver.channels) {
        // Steal a releasing channel first, then the lowest priority, then the oldest.
        const victim = direct.reduce((a, b) => {
          const ra = a.phase === 'release' ? 0 : 1;
          const rb = b.phase === 'release' ? 0 : 1;
          if (ra !== rb) return ra < rb ? a : b;
          if (a.priority !== b.priority) return a.priority < b.priority ? a : b;
          return a.age < b.age ? a : b;
        });
        if (victim.phase !== 'release' && victim.priority > priority) return;
        channels.splice(channels.indexOf(victim), 1);
      }
      const c = newChannel(t, v, 0, key, k, velocity, priority, length, rhythmPan);
      c.sample = smp;
      channels.push(c);
    }
    if (t.lfoDelay) {
      t.lfoDelayCount = t.lfoDelay;
      t.modM = 0;
    }
  };
  const newChannel = (t: Track, v: Voice, kind: number, note: number, key: number, velocity: number, priority: number, gate: number, rhythmPan: number): Channel => ({
    track: t, voice: v, kind, note, key, velocity, priority, gate, phase: 'attack', env: 0, counter: v.attack & 7, goal: 0, rhythmPan,
    sample: null, pos: 0, mixed: 0, noise: 0x7fff, wave: null, age: age++, started: false,
  });

  const step = (t: Track) => {
    for (let guard = 0; t.wait === 0 && !t.ended && guard < 10000; guard++) {
      if (!t.seen.has(t.pc)) t.seen.set(t.pc, frame);
      let cmd = byte(t.pc);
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
      } else if (cmd >= 0xcf) {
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
        noteOn(t, t.key, t.velocity, len ? len + gate : 0);
      } else if (cmd === 0xce) {
        if (byte(p) < 0x80) t.key = byte(p++);
        t.pc = p;
        const c = channels.find((c) => c.track === t && c.gate === 0 && c.phase !== 'release' && c.note === t.key);
        if (c) release(c);
      } else if (cmd === 0xb1) {
        t.ended = true;
      } else if (cmd === 0xb2) {
        const to = word(p);
        if (t.seen.has(to) && !t.jumpedBack) t.jumpedBack = { frame, to };
        t.pc = to;
      } else if (cmd === 0xb3) {
        if (t.stack.length >= 3) t.pc = p + 4;
        else {
          t.stack.push(p + 4);
          t.pc = word(p);
        }
      } else if (cmd === 0xb4) {
        t.pc = t.stack.pop() ?? p;
      } else if (cmd === 0xb5) {
        const count = byte(p);
        const to = word(p + 1);
        if (count === 0) {
          if (t.seen.has(to) && !t.jumpedBack) t.jumpedBack = { frame, to };
          t.pc = to;
        } else if (++t.repeat < count) t.pc = to;
        else {
          t.repeat = 0;
          t.pc = p + 5;
        }
      } else if (cmd === 0xb9) t.pc = p + 3;
      else if (cmd === 0xcc) t.pc = p + 2;
      else if (cmd === 0xcd) {
        const n = byte(p);
        t.pc = p + 1 + (n === 0x00 || n === 0x0d ? 4 : 1);
      } else {
        const a = byte(p);
        t.pc = p + 1;
        switch (cmd) {
          case 0xba: t.priority = a; break;
          case 0xbb: tempo = a * 2; break;
          case 0xbc: t.keyShift = a >= 0x80 ? a - 256 : a; break;
          case 0xbd: t.voice = mem.valid(song.voicegroup + 12 * a) ? voiceAt(song.voicegroup + 12 * a) : null; break;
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
    }
    if (t.wait > 0) t.wait--;
  };

  const frameSamples = rate / FRAME_RATE;
  const mixStep = driver.mixRate / rate;
  const maxFrames = Math.ceil(maxSeconds * FRAME_RATE);
  const left = new Float32Array(Math.ceil(maxSeconds * rate) + rate);
  const right = new Float32Array(left.length);
  // The reverb reads the mixing buffer as it was 6 and 7 buffer lengths ago (pcmDmaPeriod at 13379 Hz).
  const samplesPerFrame = Math.round(driver.mixRate / FRAME_RATE);
  const period = Math.max(2, Math.floor(1584 / samplesPerFrame));
  const echoA = Math.round(period * frameSamples);
  const echoB = Math.round((period - 1) * frameSamples);
  const master = (driver.masterVolume + 1) / 16;
  let written = 0;
  let loopFrames: { start: number; end: number } | null = null;
  for (; frame < maxFrames; frame++) {
    tempoCount += tempo;
    while (tempoCount >= 150) {
      tempoCount -= 150;
      for (const t of tracks) {
        if (t.ended) continue;
        for (const c of channels) if (c.track === t && c.gate > 0 && --c.gate === 0) release(c);
        step(t);
        // LFO, a triangle stepped once a tick.
        if (t.lfoSpeed && t.mod) {
          if (t.lfoDelayCount) t.lfoDelayCount--;
          else {
            t.lfoPhase = (t.lfoPhase + t.lfoSpeed) & 255;
            const r = t.lfoPhase;
            const tri = r >= 192 ? r - 256 : r < 64 ? r : 128 - r;
            t.modM = (t.mod * tri) >> 6;
          }
        }
      }
    }
    const loopers = tracks.filter((t) => t.jumpedBack);
    if (!loopFrames && loopers.length && tracks.every((t) => t.ended || t.jumpedBack)) {
      const last = loopers.reduce((a, b) => (b.jumpedBack!.frame > a.jumpedBack!.frame ? b : a));
      loopFrames = { start: last.seen.get(last.jumpedBack!.to) ?? 0, end: last.jumpedBack!.frame };
    }
    if (loopFrames || (tracks.every((t) => t.ended) && channels.length === 0)) break;

    const from = Math.round(frame * frameSamples);
    const to = Math.round((frame + 1) * frameSamples);
    // Reverb: the buffer starts from the mono sum of older buffers x reverb / 128.
    if (reverb) {
      for (let k = from; k < to; k++) {
        const a = k - echoA >= 0 ? left[k - echoA]! + right[k - echoA]! : 0;
        const b = k - echoB >= 0 ? left[k - echoB]! + right[k - echoB]! : 0;
        const v = ((a + b) * reverb) / 512;
        left[k] = v;
        right[k] = v;
      }
    }
    for (let i = channels.length - 1; i >= 0; i--) {
      const c = channels[i]!;
      const t = c.track;
      const v = c.voice;
      // TrkVolPitSet: volume x 2 (volX 64), pan, tremolo or auto-pan.
      let x = t.vol * 2;
      if (t.modType === 1) x = (x * (t.modM + 128)) >> 7;
      let y = 2 * t.pan + (t.modType === 2 ? t.modM : 0);
      y = Math.max(-128, Math.min(127, y));
      const volR = ((y + 128) * x) >> 8;
      const volL = ((127 - y) * x) >> 8;
      const rp = c.rhythmPan;
      const rightVolume = Math.min(255, (c.velocity * volR * (rp + 128)) >> 14);
      const leftVolume = Math.min(255, (c.velocity * volL * (127 - rp)) >> 14);
      const pitch = c.key + t.keyShift + ((t.tune + t.bend * t.bendRange) * 4 + (t.modType === 0 ? 16 * t.modM : 0)) / 256;
      let gl: number;
      let gr: number;
      if (!c.kind) {
        // DirectSound envelope: attack adds, decay and release multiply, once a frame.
        if (c.phase === 'attack') {
          c.env += v.attack;
          if (c.env >= 255) {
            c.env = 255;
            c.phase = 'decay';
          }
        } else if (c.phase === 'decay') {
          c.env = (c.env * v.decay) >> 8;
          if (c.env <= v.sustain) {
            c.env = v.sustain;
            c.phase = 'sustain';
          }
        } else if (c.phase === 'release') {
          c.env = (c.env * v.release) >> 8;
        }
        if (c.env <= 0 && c.phase !== 'attack') {
          channels.splice(i, 1);
          continue;
        }
        gr = (c.env * rightVolume * master) / (256 * 256);
        gl = (c.env * leftVolume * master) / (256 * 256);
        const smp = c.sample!;
        const len = smp.data.length;
        const inc = v.type & 8 ? 1 : (smp.rate * Math.pow(2, (pitch - 60) / 12)) / driver.mixRate;
        let gone = false;
        for (let k = from; k < to; k++) {
          // Nearest sample on the mixing rate's grid, as the GBA plays it.
          const m = Math.floor((k - from) * mixStep);
          while (c.mixed < m) {
            c.pos += inc;
            c.mixed++;
          }
          if (c.pos >= len) {
            if (!smp.loop || smp.loopStart >= len) {
              gone = true;
              break;
            }
            c.pos = smp.loopStart + ((c.pos - smp.loopStart) % (len - smp.loopStart));
          }
          const s = smp.data[Math.floor(c.pos)]! / 128;
          left[k] = left[k]! + s * gl;
          right[k] = right[k]! + s * gr;
        }
        c.mixed -= Math.floor((to - from) * mixStep);
        if (gone) channels.splice(i, 1);
        continue;
      }
      // GB channel: one of 15 steps every n frames toward the goal.
      const goal = Math.min(15, (rightVolume + leftVolume) >> 4);
      const sustainGoal = (goal * v.sustain + 15) >> 4;
      if (!c.started) {
        c.started = true;
        c.goal = goal;
        if (!(v.attack & 7)) {
          c.env = goal;
          c.phase = 'decay';
          c.counter = v.decay & 7;
          if (!c.counter) {
            c.env = sustainGoal;
            c.phase = 'sustain';
          }
        }
      }
      if (c.phase === 'release' && !(v.release & 7)) {
        channels.splice(i, 1);
        continue;
      }
      if (c.phase !== 'sustain' && --c.counter <= 0) {
        if (c.phase === 'attack') {
          c.env++;
          c.counter = v.attack & 7;
          if (c.env >= goal) {
            c.env = goal;
            c.phase = 'decay';
            c.counter = v.decay & 7;
            if (!c.counter) {
              c.env = sustainGoal;
              c.phase = 'sustain';
            }
          }
        } else if (c.phase === 'decay') {
          c.env--;
          c.counter = v.decay & 7;
          if (c.env <= sustainGoal) {
            c.env = sustainGoal;
            c.phase = 'sustain';
          }
        } else {
          c.env--;
          c.counter = v.release & 7;
          if (c.env <= 0) {
            channels.splice(i, 1);
            continue;
          }
        }
      }
      // Pan: one side only when it is twice as loud as the other.
      const level = (c.env / 15) * CGB_LEVEL;
      gl = rightVolume >= leftVolume * 2 ? 0 : level;
      gr = leftVolume >= rightVolume * 2 ? 0 : level;
      if (c.kind === 4) {
        const n = NOISE[Math.max(0, Math.min(59, pitch - 21)) | 0]!;
        const div = n & 7 || 0.5;
        const freq = 524288 / div / 2 ** ((n >> 4) + 1);
        const inc = freq / rate;
        const short = (v.wav & 1) !== 0;
        for (let k = from; k < to; k++) {
          const before = Math.floor(c.pos);
          c.pos += inc;
          for (let s = Math.floor(c.pos) - before; s > 0; s--) {
            const bit = (c.noise ^ (c.noise >> 1)) & 1;
            c.noise = (c.noise >> 1) | (bit << 14);
            if (short) c.noise = (c.noise & ~0x40) | (bit << 6);
          }
          const s = c.noise & 1 ? -1 : 1;
          left[k] = left[k]! + s * gl;
          right[k] = right[k]! + s * gr;
        }
        c.pos -= Math.floor(c.pos);
        continue;
      }
      // Squares at the key's pitch; the wave channel an octave below (32 steps a period).
      const freq = 440 * Math.pow(2, (pitch - 69) / 12) / (c.kind === 3 ? 2 : 1);
      const inc = freq / rate;
      const duty = [0.125, 0.25, 0.5, 0.75][v.wav & 3]!;
      for (let k = from; k < to; k++) {
        const s = c.wave ? (c.wave[Math.floor(c.pos * 32) & 31]! - 7.5) / 7.5 : c.pos % 1 < duty ? 1 : -1;
        left[k] = left[k]! + s * gl;
        right[k] = right[k]! + s * gr;
        c.pos += inc;
        if (c.pos >= 1024) c.pos -= 1024;
      }
    }
    written = to;
  }
  return finishRender(left, right, written, rate, loopFrames, FRAME_RATE);
}

/** A run of ROM bytes kept for the music, at its bus address. */
export interface M4aSegment {
  addr: number;
  data: Uint8Array;
}

/** The parts of a ROM some songs read (`extractM4a`), as memory for `renderM4a`. */
export class SparseMemory implements M4aMemory {
  private readonly segments: M4aSegment[];
  private readonly starts: number[];

  /** `segments` (a kit's, kept on the device) are left as they are: a sorted copy is searched. */
  constructor(segments: M4aSegment[]) {
    this.segments = [...segments].sort((a, b) => a.addr - b.addr);
    this.starts = this.segments.map((s) => s.addr);
  }

  private at(addr: number, n = 1): { s: M4aSegment; o: number } | null {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid]! <= addr) lo = mid + 1;
      else hi = mid - 1;
    }
    const s = this.segments[hi];
    if (!s || addr + n > s.addr + s.data.length) return null;
    return { s, o: addr - s.addr };
  }

  valid(addr: number): boolean {
    return addr >= 0x08000000 && addr < 0x0a000000;
  }

  byte(addr: number): number {
    const p = this.at(addr);
    return p ? p.s.data[p.o]! : 0xb1;
  }

  u32(addr: number): number {
    const p = this.at(addr, 4);
    return p ? u32(p.s.data, p.o) : 0;
  }

  s8(addr: number, n: number): Int8Array | null {
    const p = this.at(addr, n);
    return p ? new Int8Array(p.s.data.buffer, p.s.data.byteOffset + p.o, n) : null;
  }
}

/**
 * The bytes songs `ids` read (tracks, voices, key maps, samples), found by
 * playing each song once: enough to render them later without the ROM.
 */
export function extractM4a(m4a: M4a, ids: number[]): { songs: Record<number, M4aSong>; segments: M4aSegment[] } {
  const used = new Uint8Array(m4a.rom.length);
  const mark = (addr: number, n: number) => {
    const o = addr - 0x08000000;
    if (o >= 0) used.fill(1, o, Math.min(used.length, o + n));
  };
  const tracking: M4aMemory = {
    valid: (a) => m4a.valid(a),
    byte: (a) => (mark(a, 1), m4a.byte(a)),
    u32: (a) => (mark(a, 4), m4a.u32(a)),
    s8: (a, n) => (mark(a, n), m4a.s8(a, n)),
  };
  const songs: Record<number, M4aSong> = {};
  for (const id of ids) {
    const song = m4a.song(id);
    if (!song) continue;
    songs[id] = song;
    renderM4a(tracking, m4a, song, 600, 2000);
  }
  // Runs of used bytes, joined across short gaps.
  const segments: M4aSegment[] = [];
  for (let o = 0; o < used.length; o++) {
    if (!used[o]) continue;
    let end = o;
    for (let k = o; k < used.length && k - end <= 64; k++) if (used[k]) end = k;
    segments.push({ addr: 0x08000000 + o, data: m4a.rom.slice(o, end + 1) });
    o = end;
  }
  return { songs, segments };
}
