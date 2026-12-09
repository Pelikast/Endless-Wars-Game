import { u32 } from './bytes.js';
import type { Sdat } from './sound.js';
import { SseqBank, type Sample } from './sseqbank.js';
import { decibel, SILENT, SseqSequencer, type Channel } from './sseqsequencer.js';
import { finishRender, songLoop, type LoopFrames, type RenderedSong } from './synth.js';

/**
 * Renders a Dual Strike sequence (SSEQ) to PCM, the way NitroSystem's sound
 * driver plays it: the sequencer (`sseqsequencer.ts`) and the channel envelopes
 * advance once per sound frame (about 192 per second), volumes add up in
 * decibels, samples come from the bank's wave archives (`sseqbank.ts`) or the
 * PSG square and noise channels. It is a software approximation of the DS mixer,
 * run on the player's device (formats: public SDAT descriptions, sturmds `docs/sound.md`).
 */

const DEFAULT_RATE = 32768;
/** Sound frames per second: the driver runs every 64 x 2728 cycles of the 33.5 MHz bus (about 192 Hz). */
const FRAMES_PER_SECOND = 33513982 / (64 * 2728);
/** PSG pitch at a note definition's root key: C4. */
const PSG_ROOT_HZ = 261.63;

/** The output buffers and the samples of the frame being mixed. */
interface Mixdown {
  left: Float32Array;
  right: Float32Array;
  from: number;
  to: number;
  rate: number;
}

/**
 * Renders sequence `id` of the archive: until the song loops back (then the
 * loop is reported), ends, or `maxSeconds` pass.
 */
export function renderSequence(sdat: Sdat, id: number, maxSeconds = 240, rate = DEFAULT_RATE): RenderedSong | null {
  const seq = sdat.seq(id);
  const bankInfo = seq && sdat.bank(seq.bank);
  if (!seq || !bankInfo) return null;
  const bank = new SseqBank(bankInfo.data, bankInfo.waveArcs, sdat);
  // Command offsets count from the data start the file's header gives at 0x18.
  const player = new SseqSequencer(seq.data, u32(seq.data, 0x18), seq.start, seq.volume, bank);
  const frameSamples = rate / FRAMES_PER_SECOND;
  const maxFrames = Math.ceil(maxSeconds * FRAMES_PER_SECOND);
  const left = new Float32Array(Math.ceil(maxSeconds * rate) + rate);
  const out: Mixdown = { left, right: new Float32Array(left.length), from: 0, to: 0, rate };
  let written = 0;
  let loop: LoopFrames | null = null;
  for (let frame = 0; frame < maxFrames; frame++) {
    player.runFrame(frame);
    loop = songLoop(player.tracks);
    if (loop || player.finished) break;
    out.from = Math.round(frame * frameSamples);
    out.to = Math.round((frame + 1) * frameSamples);
    const channels = player.channels;
    for (let i = channels.length - 1; i >= 0; i--) if (!mixChannel(channels[i]!, player.master, out)) channels.splice(i, 1);
    written = out.to;
  }
  // The DS mixes up to 16 channels at full scale: bring the sum back into range.
  return finishRender(left, out.right, written, rate, loop, FRAMES_PER_SECOND);
}

/** The channel's envelope, once a frame; false once a released note has faded out. */
function stepEnvelope(c: Channel): boolean {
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
    if (c.ampl <= SILENT) return false;
  }
  return true;
}

/** Mixes a channel's frame (envelope, modulation, volume and pan in decibels); false once it is done. */
function mixChannel(c: Channel, master: number, out: Mixdown): boolean {
  if (!stepEnvelope(c)) return false;
  const t = c.track;
  // Modulation (vibrato, tremolo or pan swing) after its delay.
  let lfo = 0;
  if (t.modDepth) {
    if (c.lfoDelay > 0) c.lfoDelay--;
    else {
      c.lfoPhase += (t.modSpeed * 64) / 32768;
      lfo = Math.sin(c.lfoPhase * 2 * Math.PI) * t.modDepth * t.modRange;
    }
  }
  if (c.slide) {
    c.slide = Math.abs(c.slide) <= Math.abs(c.slideStep) ? 0 : c.slide - c.slideStep;
  }
  // SndExChannel_UpdateLfo: sine (±127) x depth x range, x 60 (volume, 0.1 dB) or x 64 (pan, pitch in 1/64 semitone), >> 14.
  const lfoUnits = (lfo * 127) / 16384;
  const cb = decibel(c.velocity) + decibel(t.volume) + decibel(t.expression) + decibel(master) + (c.ampl >> 7) + (t.modType === 1 ? lfoUnits * 60 : 0);
  const gain = cb <= -723 ? 0 : Math.pow(10, cb / 200);
  const pan = Math.max(0, Math.min(127, t.pan + c.def.pan - 64 + (t.modType === 2 ? lfoUnits * 64 : 0)));
  const gl = (gain * (127 - pan)) / 127;
  const gr = (gain * pan) / 127;
  const semis = c.key - c.def.root + (t.bend * t.bendRange) / 128 + c.slide + (t.modType === 0 ? lfoUnits : 0);
  const ratio = Math.pow(2, semis / 12);
  if (!gain) return true;
  if (c.sample) return mixSample(c, c.sample, out, gl, gr, ratio);
  if (c.def.type === 2) mixSquare(c, out, gl, gr, ratio);
  else if (c.def.type === 3) mixNoise(c, out, gl, gr, ratio);
  return true;
}

/** A sample, linearly interpolated; false when a sample that does not loop has played out. */
function mixSample(c: Channel, smp: Sample, out: Mixdown, gl: number, gr: number, ratio: number): boolean {
  const { left, right, from, to } = out;
  const inc = (smp.rate * ratio) / out.rate;
  const len = smp.pcm.length;
  for (let k = from; k < to; k++) {
    let p = c.pos;
    if (p >= len) {
      if (!smp.loops || len <= smp.loopStart) return false;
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
  return true;
}

/** A PSG square wave, its duty in eighths, at C4 for the root key. */
function mixSquare(c: Channel, out: Mixdown, gl: number, gr: number, ratio: number): void {
  const { left, right, from, to } = out;
  const inc = (PSG_ROOT_HZ * ratio) / out.rate;
  const duty = Math.min(7, c.def.wave + 1) / 8;
  for (let k = from; k < to; k++) {
    const v = c.pos % 1 < duty ? 0.5 : -0.5;
    c.pos += inc;
    left[k] = left[k]! + v * gl;
    right[k] = right[k]! + v * gr;
  }
}

/** PSG noise: a 15-bit LFSR clocked 8 times a period of the note's pitch. */
function mixNoise(c: Channel, out: Mixdown, gl: number, gr: number, ratio: number): void {
  const { left, right, from, to } = out;
  const inc = (PSG_ROOT_HZ * ratio) / out.rate;
  for (let k = from; k < to; k++) {
    const before = Math.floor(c.pos * 8);
    c.pos += inc;
    if (Math.floor(c.pos * 8) !== before) c.noise = (c.noise >> 1) ^ (c.noise & 1 ? 0x6000 : 0);
    const v = c.noise & 1 ? 0.5 : -0.5;
    left[k] = left[k]! + v * gl;
    right[k] = right[k]! + v * gr;
  }
}
