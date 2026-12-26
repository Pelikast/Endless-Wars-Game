/** Draws from a seed, on the engine's generator: the same seed gives the same map everywhere. */
import { rollMod, seedRng, type RngState } from '@awm/engine';

export class Draw {
  private readonly state: RngState;

  /** `salt` separates the streams of one seed (the plan, each layout attempt). */
  constructor(seed: number, salt = 0) {
    this.state = seedRng((Math.imul(seed >>> 0, 0x9e3779b1) + salt) >>> 0);
  }

  /** 0 to n - 1. */
  int(n: number): number {
    return rollMod(this.state, Math.max(1, n));
  }

  /** `min` to `max`, both included. */
  between(min: number, max: number): number {
    return min + this.int(max - min + 1);
  }

  /** True `percent` times in 100. */
  chance(percent: number): boolean {
    return this.int(100) < percent;
  }

  pick<T>(list: readonly T[]): T {
    const v = list[this.int(list.length)];
    if (v === undefined) throw new RangeError('pick from an empty list');
    return v;
  }

  /** One key of `weights`, in proportion to its weight. */
  weighted<K extends string>(weights: Readonly<Record<K, number>>): K {
    const keys = Object.keys(weights) as K[];
    let left = this.int(keys.reduce((n, k) => n + weights[k], 0));
    for (const k of keys) {
      left -= weights[k];
      if (left < 0) return k;
    }
    return this.pick(keys);
  }

  shuffle<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  }
}
