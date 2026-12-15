import type { DialogueWhen } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import { findThumbFunction, type ThumbSignature } from './thumb.js';

/** AW2's test functions of the state scenes (a unit out of fuel or hurt, the CO Power Meter, two armies meeting), found by their code in any build. */

const bytes = (hex: string): number[] => Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));

/**
 * The tests as the US build has them (aw2bhr addresses). In the European build the code moved
 * (+0x598 and +0x8E0) and the literal pools hold other RAM addresses, so each test is known by
 * its first instructions, and the three wrappers by the function they call:
 * - all the turn's player's units out of fuel (0x08045924: none with fuel left);
 * - one of them hurt (0x080459E4: shown HP under 10); two Battle Copters or more, one hurt (0x08045A78);
 * - player 1's CO Power usable (0x08074598 → 0x0804423C: meter at the CO Power's cost);
 * - player 1's meter not empty (0x080745A8 → 0x08044094: the meter, player struct +0x20);
 * - player 1's CO Power on (0x08045B18 → 0x08044374: power state, +0x25, is 1);
 * - the unit that acted (0x030040D8; its owner = unit slot / 12 >> 6) stands next to a unit of the
 *   other army of Orange Star and Green Earth (0x08045D4C: the owners' player struct +0x56, army 1
 *   or 3, then the four neighbours on the unit grid at +0x51A; To the Rescue).
 */
const STATE_TESTS: [ThumbSignature, DialogueWhen][] = [
  [{ bytes: bytes('70b50025114912480088400040180088431c041c3334a342') }, { type: 'fuel' }],
  [{ bytes: bytes('f0b54f464646c0b400261b4a1b4908680088400080180088') }, { type: 'hurt' }],
  [{ bytes: bytes('f0b557464e464546e0b4002600271d4a1d49086800884000') }, { type: 'hurt', unit: 'bCopter' }],
  [{ bytes: bytes('00b50120cff74efe0006000e02bc0847'), calls: { 4: { bytes: bytes('30b5051cfff78cff0006002813d1281cfff7c2ff') } } }, { type: 'meter', full: true, of: 0 }],
  [{ bytes: bytes('00b50120cff772fd002801d1002000e0012002bc0847'), calls: { 4: { bytes: bytes('03490a680101091a89008918086a7047') } } }, { type: 'meter', of: 0 }],
  [{ bytes: bytes('00b50120fef72afc012801d0002000e0012002bc0847'), calls: { 4: { bytes: bytes('04490a680101091a8900891825310878') } } }, { type: 'power', of: 0 }],
  [
    { bytes: bytes('f0b5114800688578c47810490968401a81000918080109180802091808040918494209120a4b186802680801401a80008018563000781e1c01280bd0032800d0') },
    { type: 'meet', armies: ['orangeStar', 'greenEarth'] },
  ],
];

/** The state tests this ROM has, by the address the trigger records call them at (Thumb bit set). */
export function findAw2StateTests(rom: GbaRom): Map<number, DialogueWhen> {
  const found = new Map<number, DialogueWhen>();
  for (const [sig, when] of STATE_TESTS) {
    const at = findThumbFunction(rom, sig);
    if (at !== null) found.set(at, when);
  }
  return found;
}
