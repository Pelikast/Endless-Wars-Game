import { describe, expect, it } from 'vitest';
import { checkClaim, refusal, RULES_REVISION } from '../src/index.js';

describe('a claim', () => {
  it('keeps the figures the device found, checked, and drops anything else', () => {
    expect(checkClaim({ days: 7, unitsLost: 0, extra: 'x'.repeat(1000) })).toEqual({ days: 7, unitsLost: 0 });
    expect(checkClaim({ days: 99, unitsLost: 100_000, score: 999, rank: 'S' })).toEqual({ days: 99, unitsLost: 100_000, score: 999, rank: 'S' });
  });

  it('is refused whole when a figure is out of range, or score and rank come apart', () => {
    const good = { days: 7, unitsLost: 2 };
    const bad = [
      null,
      [],
      'claim',
      { ...good, days: 0 },
      { ...good, days: 100 },
      { ...good, days: 1.5 },
      { ...good, unitsLost: -1 },
      { ...good, unitsLost: 100_001 },
      { days: 7 },
      { ...good, score: 100 },
      { ...good, rank: 'A' },
      { ...good, score: 1000, rank: 'S' },
      { ...good, score: 100, rank: 'Z' },
    ];
    for (const v of bad) expect(checkClaim(v), JSON.stringify(v)).toBeNull();
  });
});

describe('a refused replay', () => {
  const claim = { days: 7, unitsLost: 2 };

  it('is kept as not verified when older rules explain it and the device claims a result', () => {
    for (const reason of ['aiMismatch', 'ai', 'illegal', 'fog', 'afterEnd', 'unfinished', 'setup', 'days']) {
      expect(refusal(reason, RULES_REVISION - 1, claim), reason).toBe('unverified');
      // A client older than the revisions says none.
      expect(refusal(reason, undefined, claim), reason).toBe('unverified');
      expect(refusal(reason, null, claim), reason).toBe('unverified');
    }
  });

  it('is rejected under the current rules, without a claim, or for another reason', () => {
    expect(refusal('aiMismatch', RULES_REVISION, claim)).toBe('rejected');
    expect(refusal('aiMismatch', 0, null)).toBe('rejected');
    for (const reason of ['version', 'co', 'level', 'aiRevision', 'actions', 'action']) expect(refusal(reason, 0, claim), reason).toBe('rejected');
  });
});
