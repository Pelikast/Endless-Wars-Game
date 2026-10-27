import type { Sdat } from './sound.js';

/**
 * Renders a Dual Strike sequence (SSEQ) to PCM, the way NitroSystem's sound
 * driver plays it: the sequencer and the channel envelopes advance once per
 * sound frame (about 192 per second), volumes add up in decibels, samples come
 * from the bank's wave archives (PCM8, PCM16, IMA-ADPCM) or the PSG square and
 * noise channels. It is a software approximation of the DS mixer, run on the
 * player's device (formats: public SDAT descriptions, sturmds `docs/sound.md`).
 */
export interface RenderedSong {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
  /** Loop in seconds (the song jumps back there), or null when it ends. */
  loop: { start: number; end: number } | null;
}

const DEFAULT_RATE = 32768;
/** Sound frames per second: the driver runs every 64 x 2728 cycles of the 33.5 MHz bus (about 192 Hz). */
const FRAMES_PER_SECOND = 33513982 / (64 * 2728);
/** Envelope floor (-72.3 dB in 1/128 of 0.1 dB). */
const SILENT = -92544;
const ATTACK_TABLE = [0x00, 0x01, 0x05, 0x0e, 0x1a, 0x26, 0x33, 0x3f, 0x49, 0x54, 0x5c, 0x64, 0x6d, 0x74, 0x7b, 0x7f, 0x84, 0x89, 0x8f];

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;

/** SNDi_DecibelSquareTable: 0..127 to 0.1 dB, a squared curve. */
const decibel = (x: number) => (x <= 0 ? -723 : Math.max(-723, Math.round(400 * Math.log10(Math.min(127, x) / 127))));
const attackRate = (a: number) => (a >= 0x6d ? ATTACK_TABLE[0x7f - a]! : 0xff - a);
const fallRate = (r: number) => (r === 0x7f ? 0xffff : r === 0x7e ? 0x3c00 : r < 0x32 ? r * 2 + 1 : Math.floor(0x1e00 / (0x7e - r)));

/** One playable note definition of a bank. */
interface NoteDef {
  type: number;
  wave: number;
  archive: number;
  root: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  pan: number;
}

interface Sample {
  pcm: Float32Array;
  rate: number;
  loopStart: number;
  loops: boolean;
}

function readDef(b: Uint8Array, o: number, type: number): NoteDef {
  return { type, wave: u16(b, o), archive: u16(b, o + 2), root: b[o + 4]!, attack: b[o + 5]!, decay: b[o + 6]!, sustain: b[o + 7]!, release: b[o + 8]!, pan: b[o + 9]! };
}

/** The note definition an instrument plays for a key. */
function instrumentDef(bank: Uint8Array, program: number, key: number): NoteDef | null {
  const count = u32(bank, 0x38);
  if (program >= count) return null;
  const rec = 0x3c + program * 4;
  const type = bank[rec]!;
  const off = u16(bank, rec + 1);
  if (type >= 1 && type <= 5) return readDef(bank, off, type);
  if (type === 16) {
    const lo = bank[off]!;
    const hi = bank[off + 1]!;
    if (key < lo || key > hi) return null;
    const e = off + 2 + (key - lo) * 12;
    return readDef(bank, e + 2, bank[e]!);
  }
  if (type === 17) {
    let n = 0;
    for (let r = 0; r < 8; r++) {
      const top = bank[off + r]!;
      if (!top) break;
      if (key <= top) return readDef(bank, off + 8 + n * 12 + 2, bank[off + 8 + n * 12]!);
      n++;
    }
  }
  return null;
}

const IMA_STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

/** Decodes sample `n` of a SWAR wave archive. */
function readSample(swar: Uint8Array, n: number): Sample | null {
  if (n >= u32(swar, 0x38)) return null;
  const o = u32(swar, 0x3c + n * 4);
  const kind = swar[o]!;
  const loops = swar[o + 1] !== 0;
  const rate = u16(swar, o + 2);
  const loopWords = u16(swar, o + 6);
  const bytes = (loopWords + u32(swar, o + 8)) * 4;
  const d = o + 12;
  if (kind === 0) {
    const pcm = new Float32Array(bytes);
    for (let i = 0; i < bytes; i++) pcm[i] = ((swar[d + i]! << 24) >> 24) / 128;
    return { pcm, rate, loopStart: loopWords * 4, loops };
  }
  if (kind === 1) {
    const pcm = new Float32Array(bytes / 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = s16(swar, d + i * 2) / 32768;
    return { pcm, rate, loopStart: loopWords * 2, loops };
  }
  // IMA-ADPCM: a header word (predictor, step index), then nibbles, low first.
  const pcm = new Float32Array(Math.max(0, (bytes - 4) * 2));
  let pred = s16(swar, d);
  let index = Math.min(88, swar[d + 2]!);
  for (let i = 0; i < pcm.length; i++) {
    const nib = (swar[d + 4 + (i >> 1)]! >> ((i & 1) * 4)) & 15;
    const step = IMA_STEPS[index]!;
    let diff = step >> 3;
    if (nib & 1) diff += step >> 2;
    if (nib & 2) diff += step >> 1;
    if (nib & 4) diff += step;
    pred = nib & 8 ? Math.max(-32768, pred - diff) : Math.min(32767, pred + diff);
    index = Math.min(88, Math.max(0, index + IMA_INDEX[nib & 7]!));
    pcm[i] = pred / 32768;
  }
  return { pcm, rate, loopStart: Math.max(0, (loopWords * 4 - 4) * 2), loops };
}

interface Channel {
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

interface Track {
  pos: number;
  wait: number;
  ended: boolean;
  calls: number[];
  loops: { pos: number; count: number }[];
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
  /** Command offsets already passed, with the frame (to find the loop). */
  seen: Map<number, number>;
  jumpedBack: { from: number; to: number; frame: number } | null;
}

function newTrack(pos: number): Track {
  return {
    pos, wait: 0, ended: false, calls: [], loops: [], program: 0, volume: 127, expression: 127, pan: 64, transpose: 0, bend: 0, bendRange: 2,
    noteWait: true, tie: false, tied: null, portamento: false, portaKey: 60, portaTime: 0, attack: 0xff, decay: 0xff, sustain: 0xff, release: 0xff,
    modDepth: 0, modSpeed: 16, modType: 0, modRange: 1, modDelay: 0, sweep: 0, seen: new Map(), jumpedBack: null,
  };
}

/**
 * Renders sequence `id` of the archive: until the song loops back (then the
 * loop is reported), ends, or `maxSeconds` pass.
 */
export function renderSequence(sdat: Sdat, id: number, maxSeconds = 240, RATE = DEFAULT_RATE): RenderedSong | null {
  const seq = sdat.seq(id);
  const bankInfo = seq && sdat.bank(seq.bank);
  if (!seq || !bankInfo) return null;
  const s = seq.data;
  const bank = bankInfo.data;
  const base = u32(s, 0x18);
  const archives = bankInfo.waveArcs.map((w) => (w === null ? null : sdat.waveArc(w)));
  const samples = new Map<string, Sample | null>();
  const sampleOf = (def: NoteDef): Sample | null => {
    const key = `${def.archive}:${def.wave}`;
    if (!samples.has(key)) {
      const swar = archives[def.archive];
      samples.set(key, swar ? readSample(swar, def.wave) : null);
    }
    return samples.get(key)!;
  };

  const tracks: Track[] = [newTrack(base)];
  const channels: Channel[] = [];
  let tempo = 120;
  let tempoCount = 0;
  let master = seq.volume;
  const vars = new Int16Array(32);

  const varlen = (t: Track) => {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const b = s[t.pos++]!;
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  };
  const u24 = (t: Track) => {
    const v = s[t.pos]! | (s[t.pos + 1]! << 8) | (s[t.pos + 2]! << 16);
    t.pos += 3;
    return v;
  };

  const noteOn = (t: Track, key: number, velocity: number, length: number) => {
    key = Math.max(0, Math.min(127, key + t.transpose));
    if (t.tie && t.tied && channels.includes(t.tied)) {
      const c = t.tied;
      c.key = key;
      c.velocity = velocity;
      return;
    }
    const def = instrumentDef(bank, t.program, key);
    if (!def) return;
    const c: Channel = {
      track: t, def, sample: def.type === 1 || def.type === 4 ? sampleOf(def) : null, key, velocity, length: t.tie ? -1 : length,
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
    if ((c.def.type === 1 || c.def.type === 4) && !c.sample) return;
    if (t.tie) t.tied = c;
    channels.push(c);
  };

  const step = (t: Track, frame: number) => {
    while (!t.ended && t.wait === 0) {
      if (!t.seen.has(t.pos)) t.seen.set(t.pos, frame);
      const cmd = s[t.pos++];
      if (cmd === undefined) {
        t.ended = true;
        break;
      }
      if (cmd < 0x80) {
        const velocity = s[t.pos++]!;
        const length = varlen(t);
        noteOn(t, cmd, velocity, length);
        if (t.noteWait) t.wait = length;
        continue;
      }
      switch (cmd) {
        case 0x80: t.wait = varlen(t); break;
        case 0x81: t.program = varlen(t); break;
        case 0x93: {
          const n = s[t.pos++]!;
          const at = u24(t);
          void n;
          tracks.push(newTrack(base + at));
          break;
        }
        case 0x94: {
          const to = base + u24(t);
          if (to <= t.pos && !t.jumpedBack) t.jumpedBack = { from: t.pos, to, frame };
          t.pos = to;
          break;
        }
        case 0x95: {
          const to = base + u24(t);
          if (t.calls.length < 3) {
            t.calls.push(t.pos);
            t.pos = to;
          }
          break;
        }
        // Random, variable and conditional prefixes: run the command with its first argument.
        case 0xa0: case 0xa1: case 0xa2: {
          const sub = s[t.pos]!;
          if (cmd === 0xa2) break;
          t.pos++;
          if (sub < 0x80) {
            t.pos++;
            const length = 0;
            noteOn(t, sub, 100, length);
          } else t.pos += cmd === 0xa0 ? 4 : 1;
          break;
        }
        case 0xb0: case 0xb1: case 0xb2: case 0xb3: case 0xb4: case 0xb5: case 0xb6: case 0xb7: case 0xb8: case 0xb9: case 0xba: case 0xbb: case 0xbc: case 0xbd: {
          const v = s[t.pos++]!;
          const val = s16(s, t.pos);
          t.pos += 2;
          if (cmd === 0xb0) vars[v & 31] = val;
          else if (cmd === 0xb1) vars[v & 31] = vars[v & 31]! + val;
          break;
        }
        case 0xc0: t.pan = s[t.pos++]!; break;
        case 0xc1: t.volume = s[t.pos++]!; break;
        case 0xc2: master = s[t.pos++]!; break;
        case 0xc3: t.transpose = (s[t.pos++]! << 24) >> 24; break;
        case 0xc4: t.bend = (s[t.pos++]! << 24) >> 24; break;
        case 0xc5: t.bendRange = s[t.pos++]!; break;
        case 0xc6: t.pos++; break;
        case 0xc7: t.noteWait = s[t.pos++] !== 0; break;
        case 0xc8: t.tie = s[t.pos++] !== 0; if (!t.tie && t.tied) { t.tied.phase = 'release'; t.tied = null; } break;
        case 0xc9: t.portaKey = s[t.pos++]! + t.transpose; t.portamento = true; break;
        case 0xca: t.modDepth = s[t.pos++]!; break;
        case 0xcb: t.modSpeed = s[t.pos++]!; break;
        case 0xcc: t.modType = s[t.pos++]!; break;
        case 0xcd: t.modRange = s[t.pos++]!; break;
        case 0xce: t.portamento = s[t.pos++] !== 0; break;
        case 0xcf: t.portaTime = s[t.pos++]!; break;
        case 0xd0: t.attack = s[t.pos++]!; break;
        case 0xd1: t.decay = s[t.pos++]!; break;
        case 0xd2: t.sustain = s[t.pos++]!; break;
        case 0xd3: t.release = s[t.pos++]!; break;
        case 0xd4: t.loops.push({ pos: -1, count: s[t.pos++]! }); t.loops[t.loops.length - 1]!.pos = t.pos; break;
        case 0xd5: t.expression = s[t.pos++]!; break;
        case 0xd6: t.pos++; break;
        case 0xd7: case 0xd8: case 0xd9: case 0xda: case 0xdb: case 0xdc: case 0xdd: case 0xde: case 0xdf: t.pos++; break;
        case 0xe0: t.modDelay = u16(s, t.pos); t.pos += 2; break;
        case 0xe1: tempo = u16(s, t.pos); t.pos += 2; break;
        case 0xe2: case 0xe4: case 0xe5: case 0xe6: case 0xe7: t.pos += 2; break;
        case 0xe3: t.sweep = s16(s, t.pos); t.pos += 2; break;
        case 0xfc: {
          const l = t.loops[t.loops.length - 1];
          if (!l) break;
          if (l.count === 0) t.pos = l.pos; // endless
          else if (--l.count > 0) t.pos = l.pos;
          else t.loops.pop();
          break;
        }
        case 0xfd: {
          const back = t.calls.pop();
          if (back !== undefined) t.pos = back;
          break;
        }
        case 0xfe: t.pos += 2; break;
        case 0xff: t.ended = true; break;
        default: break;
      }
    }
    if (t.wait > 0) t.wait--;
  };

  const sinLfo = (phase: number) => Math.sin(phase * 2 * Math.PI);
  const frameSamples = RATE / FRAMES_PER_SECOND;
  const maxFrames = Math.ceil(maxSeconds * FRAMES_PER_SECOND);
  const left = new Float32Array(Math.ceil(maxSeconds * RATE) + RATE);
  const right = new Float32Array(left.length);
  let written = 0;
  let loopFrames: { start: number; end: number } | null = null;
  let frame = 0;
  for (; frame < maxFrames; frame++) {
    // Sequencer: one tick each time the tempo adds up to 240.
    tempoCount += tempo;
    while (tempoCount >= 240) {
      tempoCount -= 240;
      for (let i = 0; i < tracks.length; i++) step(tracks[i]!, frame);
      for (const c of channels) {
        if (c.length > 0 && --c.length === 0 && c.phase !== 'release') c.phase = 'release';
      }
    }
    // The loop: every track that loops has jumped back once.
    const loopers = tracks.filter((t) => t.jumpedBack);
    if (!loopFrames && loopers.length && tracks.every((t) => t.ended || t.jumpedBack)) {
      const first = loopers.reduce((a, b) => (b.jumpedBack!.frame > a.jumpedBack!.frame ? b : a));
      const start = first.seen.get(first.jumpedBack!.to) ?? 0;
      loopFrames = { start, end: first.jumpedBack!.frame };
    }
    if (loopFrames || tracks.every((t) => t.ended) && channels.length === 0) break;

    // Channels: envelope, then the samples of this frame.
    const from = Math.round(frame * frameSamples);
    const to = Math.round((frame + 1) * frameSamples);
    for (let i = channels.length - 1; i >= 0; i--) {
      const c = channels[i]!;
      const t = c.track;
      if (c.phase === 'attack') {
        c.ampl = -((-c.ampl * c.attack) >> 8);
        if (c.ampl >= 0) {
          c.ampl = 0;
          c.phase = 'decay';
        }
      } else if (c.phase === 'decay') {
        c.ampl -= c.decay;
        if (c.ampl <= c.sustain) {
          c.ampl = c.sustain;
          c.phase = 'sustain';
        }
      } else if (c.phase === 'release') {
        c.ampl -= c.release;
        if (c.ampl <= SILENT) {
          channels.splice(i, 1);
          continue;
        }
      }
      // Modulation (vibrato, tremolo or pan swing) after its delay.
      let lfo = 0;
      if (t.modDepth) {
        if (c.lfoDelay > 0) c.lfoDelay--;
        else {
          c.lfoPhase += (t.modSpeed * 64) / 32768;
          lfo = sinLfo(c.lfoPhase) * t.modDepth * t.modRange;
        }
      }
      if (c.slide) {
        c.slide = Math.abs(c.slide) <= Math.abs(c.slideStep) ? 0 : c.slide - c.slideStep;
      }
      const cb = decibel(c.velocity) + decibel(t.volume) + decibel(t.expression) + decibel(master) + (c.ampl >> 7) + (t.modType === 1 ? lfo / 64 : 0);
      const gain = cb <= -723 ? 0 : Math.pow(10, cb / 200);
      const pan = Math.max(0, Math.min(127, t.pan + c.def.pan - 64 + (t.modType === 2 ? lfo / 128 : 0)));
      const gl = (gain * (127 - pan)) / 127;
      const gr = (gain * pan) / 127;
      const semis = c.key - c.def.root + (t.bend * t.bendRange) / 128 + c.slide + (t.modType === 0 ? lfo / 128 : 0);
      const ratio = Math.pow(2, semis / 12);
      if (!gain) continue;
      if (c.sample) {
        const smp = c.sample;
        const inc = (smp.rate * ratio) / RATE;
        const len = smp.pcm.length;
        for (let k = from; k < to; k++) {
          let p = c.pos;
          if (p >= len) {
            if (!smp.loops || len <= smp.loopStart) {
              channels.splice(i, 1);
              break;
            }
            p = smp.loopStart + ((p - smp.loopStart) % (len - smp.loopStart));
            c.pos = p;
          }
          const i0 = Math.floor(p);
          const f = p - i0;
          const a = smp.pcm[i0]!;
          const b = smp.pcm[i0 + 1 < len ? i0 + 1 : smp.loops ? smp.loopStart : i0]!;
          const v = a + (b - a) * f;
          left[k] = left[k]! + v * gl;
          right[k] = right[k]! + v * gr;
          c.pos += inc;
        }
      } else if (c.def.type === 2 || c.def.type === 3) {
        // PSG: square waves (duty in eighths) at C4 for the root key, or noise.
        const freq = 261.63 * ratio;
        const inc = freq / RATE;
        const duty = c.def.type === 2 ? Math.min(7, c.def.wave + 1) / 8 : 0;
        for (let k = from; k < to; k++) {
          let v: number;
          if (c.def.type === 2) v = c.pos % 1 < duty ? 0.5 : -0.5;
          else {
            const before = Math.floor(c.pos * 8);
            c.pos += inc;
            if (Math.floor(c.pos * 8) !== before) c.noise = (c.noise >> 1) ^ (c.noise & 1 ? 0x6000 : 0);
            v = c.noise & 1 ? 0.5 : -0.5;
            left[k] = left[k]! + v * gl;
            right[k] = right[k]! + v * gr;
            continue;
          }
          c.pos += inc;
          left[k] = left[k]! + v * gl;
          right[k] = right[k]! + v * gr;
        }
      }
    }
    written = to;
  }
  // The DS mixes up to 16 channels at full scale: bring the sum back into range.
  let peak = 0;
  for (let k = 0; k < written; k++) peak = Math.max(peak, Math.abs(left[k]!), Math.abs(right[k]!));
  const norm = peak > 0.95 ? 0.95 / peak : 1;
  if (norm !== 1) for (let k = 0; k < written; k++) {
    left[k] = left[k]! * norm;
    right[k] = right[k]! * norm;
  }
  return {
    sampleRate: RATE,
    left: left.slice(0, written),
    right: right.slice(0, written),
    loop: loopFrames ? { start: loopFrames.start / FRAMES_PER_SECOND, end: loopFrames.end / FRAMES_PER_SECOND } : null,
  };
}
