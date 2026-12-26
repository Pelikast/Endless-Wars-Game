import { describe, expect, it } from 'vitest';
import { distance, FAMILIES, orderByVariety, type Features } from '../src/index.js';

const COS = ['aw2:andy', 'aw2:max', 'aw2:sami', 'aw2:olaf', 'aw2:grit', 'awds:andy', 'awds:jake'];

function features(i: number): Features {
  return {
    family: FAMILIES[i % FAMILIES.length]!,
    base: i % 3 === 0 ? 'aw1' : 'aw2',
    size: 'small',
    width: 10 + (i % 6),
    height: 9,
    cos: [COS[i % COS.length]!, COS[(i * 3 + 1) % COS.length]!],
    economy: 'normal',
    fog: i % 5 === 0,
    weather: 'clear',
    silos: false,
    comTowers: false,
    airports: i % 2 === 0,
    ports: false,
    predeployed: false,
  };
}

const stock = Array.from({ length: 70 }, (_, i) => ({ id: i, features: features(i) }));
const pair = (f: Features) => f.cos.map((c) => c.split(':')[1]).sort().join();

describe('variety', () => {
  it('is nil between a challenge and itself, larger for another family than for another option', () => {
    const a = features(0);
    expect(distance(a, a)).toBe(0);
    expect(distance(a, { ...a, family: 'coast' })).toBeGreaterThan(distance(a, { ...a, fog: false }));
  });

  it('orders the whole stock, never twice the same family or pair of COs within a few days', () => {
    const order = orderByVariety(stock);
    expect(order.map((c) => c.id).sort((a, b) => a - b)).toEqual(stock.map((c) => c.id));
    order.slice(0, 60).forEach((day, i) => {
      const before = order.slice(Math.max(0, i - 3), i);
      expect(before.map((d) => d.features.family)).not.toContain(day.features.family);
      expect(before.map((d) => pair(d.features))).not.toContain(pair(day.features));
    });
  });

  it('follows the days already published', () => {
    const history = [features(1), features(2)];
    const [first] = orderByVariety(stock, history);
    expect(history.map((f) => f.family)).not.toContain(first!.features.family);
  });
});
