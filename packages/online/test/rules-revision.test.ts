import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RULES_REVISION } from '../src/index.js';

/** The replay reference each revision of the rules was released with (SHA-256 of the file). */
const REFERENCE: Record<number, string> = {
  1: '1aa99e3d3ad9926a7ff6fcc6aa0e1154a2d76ffedb93d74464dfc243ac8f59a2',
  2: '4fb142056a7fd8e724ce9da786b903d0b1fe6629227f33587dd9d48530fa2ee0',
  3: '52e02f31d04271f85c8fd3591883607b4181e267cd0f884259a8ffa202c9eb65',
  // AW2's meteor aim and Dual Strike's Eagle: no game of the reference calls it, so the file is the same.
  4: '52e02f31d04271f85c8fd3591883607b4181e267cd0f884259a8ffa202c9eb65',
};

describe('the rules revision', () => {
  it('is raised with every new replay reference', () => {
    const file = readFileSync(new URL('../../../scripts/golden/reference/replay.txt', import.meta.url));
    const fingerprint = createHash('sha256').update(file).digest('hex');
    expect(REFERENCE[RULES_REVISION], 'the replay reference changed: raise RULES_REVISION by one and pin the new fingerprint here').toBe(fingerprint);
  });
});
