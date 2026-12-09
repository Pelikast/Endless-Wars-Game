import type { M4aDriver, M4aMemory, M4aSong } from './m4a.js';
import { M4aSequencer, type Channel } from './m4asequencer.js';
import { finishRender, songLoop, type LoopFrames, type RenderedSong } from './synth.js';

/**
 * MusicPlayer2000's mixer: once a frame (59.73 Hz) the sequencer runs, then every channel adds
 * its samples: DirectSound ones (8-bit samples on the game's mixing-rate grid, no
 * interpolation, envelopes that add and multiply) and the four GB channels (two squares, the
 * 4-bit wave, noise; 15-step envelopes); the reverb feeds back the mixing buffer.
 */

/** GBA frames per second (VBlank). */
const FRAME_RATE = 16777216 / 280896;
/** A GB channel at its loudest against a full DirectSound channel (rough, as sturmds). */
const CGB_LEVEL = 0.25;
/** gNoiseTable: noise channel setting by key - 21 (shift in the high nibble, divider in the low 3 bits). */
const NOISE = [
  0xd7, 0xd6, 0xd5, 0xd4, 0xc7, 0xc6, 0xc5, 0xc4, 0xb7, 0xb6, 0xb5, 0xb4, 0xa7, 0xa6, 0xa5, 0xa4, 0x97, 0x96, 0x95, 0x94, 0x87, 0x86, 0x85, 0x84, 0x77, 0x76, 0x75, 0x74, 0x67, 0x66,
  0x65, 0x64, 0x57, 0x56, 0x55, 0x54, 0x47, 0x46, 0x45, 0x44, 0x37, 0x36, 0x35, 0x34, 0x27, 0x26, 0x25, 0x24, 0x17, 0x16, 0x15, 0x14, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01, 0x00,
];
/** Square duty cycles by the voice's low two bits. */
const DUTIES = [0.125, 0.25, 0.5, 0.75];

/** The output buffers and the samples of the frame being mixed. */
interface Mixdown {
  left: Float32Array;
  right: Float32Array;
  from: number;
  to: number;
  rate: number;
  /** DirectSound mixing rate, and its samples per output sample. */
  mixRate: number;
  mixStep: number;
  /** The driver's master volume, 0-1. */
  master: number;
}

/**
 * Renders a song: until every track loops back once (the loop is reported) or ends, or
 * `maxSeconds` pass.
 */
export function renderM4a(mem: M4aMemory, driver: M4aDriver, song: M4aSong, maxSeconds = 240, rate = 22050): RenderedSong {
  const seq = new M4aSequencer(mem, driver, song);
  const frameSamples = rate / FRAME_RATE;
  const maxFrames = Math.ceil(maxSeconds * FRAME_RATE);
  const left = new Float32Array(Math.ceil(maxSeconds * rate) + rate);
  const out: Mixdown = { left, right: new Float32Array(left.length), from: 0, to: 0, rate, mixRate: driver.mixRate, mixStep: driver.mixRate / rate, master: (driver.masterVolume + 1) / 16 };
  const reverb = song.reverb ?? driver.reverb;
  // The reverb reads the mixing buffer as it was 6 and 7 buffer lengths ago (pcmDmaPeriod at 13379 Hz).
  const samplesPerFrame = Math.round(driver.mixRate / FRAME_RATE);
  const period = Math.max(2, Math.floor(1584 / samplesPerFrame));
  const echoA = Math.round(period * frameSamples);
  const echoB = Math.round((period - 1) * frameSamples);
  let written = 0;
  let loop: LoopFrames | null = null;
  for (let frame = 0; frame < maxFrames; frame++) {
    seq.runFrame(frame);
    loop = songLoop(seq.tracks);
    if (loop || seq.finished) break;
    out.from = Math.round(frame * frameSamples);
    out.to = Math.round((frame + 1) * frameSamples);
    if (reverb) addReverb(out, reverb, echoA, echoB);
    const channels = seq.channels;
    for (let i = channels.length - 1; i >= 0; i--) if (!mixChannel(channels[i]!, out)) channels.splice(i, 1);
    written = out.to;
  }
  return finishRender(left, out.right, written, rate, loop, FRAME_RATE);
}

/** Reverb: the frame's buffer starts from the mono sum of older buffers x reverb / 128. */
function addReverb(out: Mixdown, reverb: number, echoA: number, echoB: number): void {
  const { left, right } = out;
  for (let k = out.from; k < out.to; k++) {
    const a = k - echoA >= 0 ? left[k - echoA]! + right[k - echoA]! : 0;
    const b = k - echoB >= 0 ? left[k - echoB]! + right[k - echoB]! : 0;
    const v = ((a + b) * reverb) / 512;
    left[k] = v;
    right[k] = v;
  }
}

/** Mixes a channel's frame; false once it has died away (the caller removes it). */
function mixChannel(c: Channel, out: Mixdown): boolean {
  const t = c.track;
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
  return c.kind ? mixGb(c, out, rightVolume, leftVolume, pitch) : mixDirect(c, out, rightVolume, leftVolume, pitch);
}

/** DirectSound envelope, once a frame: attack adds, decay and release multiply; false once silent. */
function stepDirectEnvelope(c: Channel): boolean {
  const v = c.voice;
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
  return c.env > 0 || c.phase === 'attack';
}

/** A DirectSound channel's frame: the nearest sample on the mixing rate's grid, as the GBA plays it. */
function mixDirect(c: Channel, out: Mixdown, rightVolume: number, leftVolume: number, pitch: number): boolean {
  if (!stepDirectEnvelope(c)) return false;
  const gr = (c.env * rightVolume * out.master) / (256 * 256);
  const gl = (c.env * leftVolume * out.master) / (256 * 256);
  const { left, right, from, to, mixStep } = out;
  const smp = c.sample;
  if (!smp) return false;
  const len = smp.data.length;
  const inc = c.voice.type & 8 ? 1 : (smp.rate * Math.pow(2, (pitch - 60) / 12)) / out.mixRate;
  let gone = false;
  for (let k = from; k < to; k++) {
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
  return !gone;
}

/** A GB envelope enters its decay, or straight its sustain when the decay rate is 0. */
function enterDecay(c: Channel, goal: number, sustainGoal: number): void {
  c.env = goal;
  c.phase = 'decay';
  c.counter = c.voice.decay & 7;
  if (!c.counter) {
    c.env = sustainGoal;
    c.phase = 'sustain';
  }
}

/** GB envelope: one of 15 steps every n frames toward the goal; false once the channel is done. */
function stepGbEnvelope(c: Channel, goal: number): boolean {
  const v = c.voice;
  const sustainGoal = (goal * v.sustain + 15) >> 4;
  if (!c.started) {
    c.started = true;
    c.goal = goal;
    if (!(v.attack & 7)) enterDecay(c, goal, sustainGoal);
  }
  if (c.phase === 'release' && !(v.release & 7)) return false;
  if (c.phase === 'sustain' || --c.counter > 0) return true;
  if (c.phase === 'attack') {
    c.env++;
    c.counter = v.attack & 7;
    if (c.env >= goal) enterDecay(c, goal, sustainGoal);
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
    if (c.env <= 0) return false;
  }
  return true;
}

/** A GB channel's frame; pan puts it on one side only when that side is twice as loud as the other. */
function mixGb(c: Channel, out: Mixdown, rightVolume: number, leftVolume: number, pitch: number): boolean {
  if (!stepGbEnvelope(c, Math.min(15, (rightVolume + leftVolume) >> 4))) return false;
  const level = (c.env / 15) * CGB_LEVEL;
  const gl = rightVolume >= leftVolume * 2 ? 0 : level;
  const gr = leftVolume >= rightVolume * 2 ? 0 : level;
  if (c.kind === 4) mixNoise(c, out, gl, gr, pitch);
  else mixTone(c, out, gl, gr, pitch);
  return true;
}

/** The noise channel: a 15-bit (or 7-bit) LFSR clocked at the gNoiseTable rate of the key. */
function mixNoise(c: Channel, out: Mixdown, gl: number, gr: number, pitch: number): void {
  const { left, right, from, to } = out;
  const n = NOISE[Math.max(0, Math.min(59, pitch - 21)) | 0]!;
  const div = n & 7 || 0.5;
  const freq = 524288 / div / 2 ** ((n >> 4) + 1);
  const inc = freq / out.rate;
  const short = (c.voice.wav & 1) !== 0;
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
}

/** Squares at the key's pitch; the wave channel an octave below (32 steps a period). */
function mixTone(c: Channel, out: Mixdown, gl: number, gr: number, pitch: number): void {
  const { left, right, from, to } = out;
  const freq = 440 * Math.pow(2, (pitch - 69) / 12) / (c.kind === 3 ? 2 : 1);
  const inc = freq / out.rate;
  const duty = DUTIES[c.voice.wav & 3]!;
  for (let k = from; k < to; k++) {
    const s = c.wave ? (c.wave[Math.floor(c.pos * 32) & 31]! - 7.5) / 7.5 : c.pos % 1 < duty ? 1 : -1;
    left[k] = left[k]! + s * gl;
    right[k] = right[k]! + s * gr;
    c.pos += inc;
    if (c.pos >= 1024) c.pos -= 1024;
  }
}
