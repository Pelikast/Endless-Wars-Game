import { s16, u16, u32 } from './bytes.js';
import type { Sdat } from './sound.js';

/**
 * A Dual Strike instrument bank (SBNK) and the samples of its wave archives (SWAR): the note
 * definition an instrument plays for a key, and the samples decoded (PCM8, PCM16, IMA-ADPCM).
 * Formats: public SDAT descriptions, sturmds `docs/sound.md`.
 */

/** One playable note definition of a bank: type 1 PCM, 2 PSG square, 3 noise, 4 directly addressed PCM. */
export interface NoteDef {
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

export interface Sample {
  pcm: Float32Array;
  rate: number;
  loopStart: number;
  loops: boolean;
}

const IMA_STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

/** True for the note types that play a sample of a wave archive. */
export const playsSample = (def: NoteDef) => def.type === 1 || def.type === 4;

function readDef(b: Uint8Array, o: number, type: number): NoteDef {
  return { type, wave: u16(b, o), archive: u16(b, o + 2), root: b[o + 4]!, attack: b[o + 5]!, decay: b[o + 6]!, sustain: b[o + 7]!, release: b[o + 8]!, pan: b[o + 9]! };
}

/** A sequence's bank, with its samples decoded once each. */
export class SseqBank {
  private readonly archives: (Uint8Array | null)[];
  private readonly samples = new Map<string, Sample | null>();

  constructor(
    private readonly bank: Uint8Array,
    waveArcs: (number | null)[],
    sdat: Sdat,
  ) {
    this.archives = waveArcs.map((w) => (w === null ? null : sdat.waveArc(w)));
  }

  /** The note definition instrument `program` plays for `key`: a single one, a drum set (16) or a key split (17). */
  noteDef(program: number, key: number): NoteDef | null {
    const bank = this.bank;
    const count = u32(bank, 0x38);
    if (program >= count) return null;
    const rec = 0x3c + program * 4;
    const type = bank[rec]!;
    const off = u32(bank, rec) >>> 8;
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

  /** The sample a note definition plays, or null when its archive or wave is missing. */
  sample(def: NoteDef): Sample | null {
    const key = `${def.archive}:${def.wave}`;
    const known = this.samples.get(key);
    if (known !== undefined) return known;
    const swar = this.archives[def.archive];
    const s = swar ? readSample(swar, def.wave) : null;
    this.samples.set(key, s);
    return s;
  }
}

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
  return { pcm: decodeImaAdpcm(swar, d, bytes), rate, loopStart: Math.max(0, (loopWords * 4 - 4) * 2), loops };
}

/** IMA-ADPCM: a header word (predictor, step index), then nibbles, low first. */
function decodeImaAdpcm(swar: Uint8Array, d: number, bytes: number): Float32Array {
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
  return pcm;
}
