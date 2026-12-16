import { describe, expect, it } from 'vitest';
import { blastTaskEffect, dayMultipleCheck, objectCoveringCheck, satelliteSceneCall, satelliteSetup, tileBlastCall, timeUpCheck, unitAtTileCall, unitSpawnCall } from '../src/arm.js';
import { GbaRom } from '../src/bytes.js';

// The words of the North American Dual Strike's functions (overlay 1 and main ARM9), as capstone
// lists them in docs/research/scripts-audit.md § 5.4, placed in a small image at their address.
const at = (base: number, words: number[]) => new GbaRom(new Uint8Array(new Uint32Array(words).buffer), base);

describe('recognisers of the map scripts’ game effects', () => {
  // func_ov001_02350d44: func_020eee1c(13, 5, 100, NULL).
  const blastCall = [0xe59fc010, 0xe3a0000d, 0xe3a01005, 0xe3a02064, 0xe3a03000, 0xe12fff1c, 0x020eee1c];
  // func_020eee1c: the task's tile, damage and effect 1.
  const blastTask = [
    0xe92d4070, 0xe1a06000, 0xe1a05001, 0xe1a04002, 0xe3530000, 0x0a000003, 0xe59f0030, 0xe1a01003, 0xebfcd2f2, 0xea000002, 0xe59f0020,
    0xe3a01003, 0xebfcd301, 0xe580602c, 0xe5805030, 0xe1c044ba, 0xe3a01001, 0xe5801054, 0xe8bd4070, 0xe12fff1e,
  ];
  // func_ov001_02351cc8: the day is a multiple of 6.
  const daySix = [
    0xe92d4000, 0xe24dd004, 0xe59f1048, 0xe59f0048, 0xe5911000, 0xe5900000, 0xe0810100, 0xe5900048, 0xe1d000b0, 0xe3500000, 0x028dd004,
    0x03a00000, 0x08bd4000, 0x012fff1e, 0xe3a01006, 0xebf2c490, 0xe3500000, 0x03a00001, 0x13a00000, 0xe28dd004, 0xe8bd4000, 0xe12fff1e,
  ];
  // Ov001_CanSpawnOoziumAt15_10.
  const canSpawn = [
    0xe92d4000, 0xe24dd004, 0xe3a0000f, 0xe3a01009, 0xe3a0200d, 0xebf62482, 0xe3500000, 0x028dd004, 0x03a00000, 0x08bd4000, 0x012fff1e,
    0xe59f1070, 0xe59f0070, 0xe5911000, 0xe5900000, 0xe0810100, 0xe5902048, 0xe2820901, 0xe59013d0, 0xe2810c41, 0xe1d007bc, 0xe280000f,
    0xe0810000, 0xe5d01508, 0xe3510000, 0x0a000006, 0xe1d200b6, 0xe20110c0, 0xe1510000, 0x028dd004, 0x03a00000, 0x08bd4000, 0x012fff1e,
    0xe1d200b2, 0xebf5d9cc, 0xe3500000, 0x03a00000, 0x13a00001, 0xe28dd004, 0xe8bd4000, 0xe12fff1e,
  ];
  // Ov001_SpawnOoziumAt15_10.
  const spawn = [0xe92d4000, 0xe24dd004, 0xe3a0000f, 0xe3a0100a, 0xe3a0201a, 0xebfd7137, 0xe3a0000f, 0xe3a0100a, 0xe3a0201a, 0xebf5d755, 0xe28dd004, 0xe8bd4000, 0xe12fff1e];
  // Ov001_StartUnitTaskAt15_10.
  const unitTask = [
    0xe92d4000, 0xe24dd004, 0xe59f1064, 0xe59f0064, 0xe5911000, 0xe5900000, 0xe3a0200e, 0xe0810100, 0xe5901048, 0xe2810901, 0xe590c3d0,
    0xe2810a05, 0xe28c1c41, 0xe1d117bc, 0xe590375c, 0xe281000f, 0xe08c0000, 0xe5d00508, 0xe0020290, 0xe7d31002, 0xe0830002, 0xe3510000,
    0x028dd004, 0x08bd4000, 0x012fff1e, 0xebf66f37, 0xe28dd004, 0xe8bd4000, 0xe12fff1e,
  ];
  // func_ov001_02350900: TimeLimit_GetRemaining(&left) and left == 0 (scripts-audit.md § 5.2).
  const timeUp = [
    0xe92d4000, 0xe24dd004, 0xe28d0000, 0xebf34dfa, 0xe3500000, 0x028dd004, 0x03a00000, 0x08bd4000, 0x012fff1e, 0xe59d0000, 0xe3500000,
    0x03a00001, 0x13a00000, 0xe28dd004, 0xe8bd4000, 0xe12fff1e,
  ];
  const OV = 0x02350000;

  it('reads the blast call and its task’s effect', () => {
    expect(tileBlastCall(at(OV, blastCall), OV)).toEqual({ x: 13, y: 5, damage: 100, target: 0x020eee1c });
    expect(blastTaskEffect(at(0x020eee1c, blastTask), 0x020eee1c)).toBe(1);
    // Rachel's covering fire stores effect 0: nothing spared.
    const covering = blastTask.map((w) => (w === 0xe3a01001 ? 0xe3a01000 : w));
    expect(blastTaskEffect(at(0x020eee1c, covering), 0x020eee1c)).toBe(0);
  });

  it('reads the day test, the object the spawn needs, the spawn and the unit taken away', () => {
    expect(dayMultipleCheck(at(OV, daySix), OV)).toBe(6);
    expect(objectCoveringCheck(at(OV, canSpawn), OV)).toEqual({ x: 15, y: 9, kind: 13 });
    expect(unitSpawnCall(at(OV, spawn), OV)).toEqual({ x: 15, y: 10, type: 26 });
    expect(unitAtTileCall(at(OV, unitTask), OV)).toBe(true);
    expect(timeUpCheck(at(OV, timeUp), OV)).toBe(true);
    // Frames left compared with another value: not the time running out.
    expect(timeUpCheck(at(OV, timeUp.map((w, i) => (i === 10 ? 0xe3500001 : w))), OV)).toBe(false);
  });

  it('refuses the other shapes', () => {
    for (const fn of [blastCall, blastTask, daySix, canSpawn, spawn, unitTask, timeUp]) {
      const img = at(OV, fn);
      const hits = [
        tileBlastCall(img, OV),
        blastTaskEffect(img, OV),
        dayMultipleCheck(img, OV),
        objectCoveringCheck(img, OV),
        unitSpawnCall(img, OV),
        unitAtTileCall(img, OV) || null,
        timeUpCheck(img, OV) || null,
      ];
      expect(hits.filter((h) => h !== null)).toHaveLength(1);
    }
    // A spawn whose two calls get other tiles is not one spawn.
    expect(unitSpawnCall(at(OV, spawn.map((w, i) => (i === 6 ? 0xe3a0000e : w))), OV)).toBeNull();
  });
});

describe('recognisers of the Black Onyx (main ARM9, scripts-audit.md § 5.3)', () => {
  // func_020f2134: SceneMode_Request(7), EffectScene_SetMode(3), the charge back to 0.
  const fire = [0xe92d4000, 0xe24dd004, 0xe3a00007, 0xeb000944, 0xe3a00003, 0xeb000014, 0xe59f0014, 0xe3a01000, 0xe5900000, 0xe580103c, 0xe28dd004, 0xe8bd4000, 0xe12fff1e, 0x021694c0];
  // func_020f3604(hp, frames), its literal, then func_020f368c's call `ldr r1, =0x8ca0; mov r0, #9; bl`.
  const setup = [
    0xe92d4030, 0xe24dd004, 0xe1a05000, 0xe1a04001, 0xebfffadd, 0xe1a00005, 0xebfffafb, 0xe1a00005, 0xebfffaef, 0xe59f102c, 0xe3a03000,
    0xe5912000, 0xe3a00005, 0xe582303c, 0xe5912000, 0xe5824038, 0xe5911000, 0xe5815014, 0xeb0004cf, 0xe28dd004, 0xe8bd4030, 0xe12fff1e,
    0x021694c0, 0xe59f1004, 0xe3a00009, 0xebffffe5, 0x00008ca0,
  ];
  const BASE = 0x020f3604;

  it('reads the scene mode a call asks for, and the set-up\'s HP and charge', () => {
    expect(satelliteSceneCall(at(0x020f2134, fire), 0x020f2134)).toBe(3);
    expect(satelliteSceneCall(at(0x020f2134, fire.map((w) => (w === 0xe3a00003 ? 0xe3a00002 : w))), 0x020f2134)).toBe(2);
    expect(satelliteSetup(at(BASE, setup))).toEqual({ hp: 9, frames: 36000 });
  });

  it('refuses the other shapes', () => {
    // Another scene than the satellite's (SceneMode_Request(6)).
    expect(satelliteSceneCall(at(0x020f2134, fire.map((w) => (w === 0xe3a00007 ? 0xe3a00006 : w))), 0x020f2134)).toBeNull();
    // A set-up that does not store the charge is not the satellite's.
    expect(satelliteSetup(at(BASE, setup.map((w) => (w === 0xe5824038 ? 0xe5824040 : w))))).toBeNull();
    expect(satelliteSetup(at(BASE, fire))).toBeNull();
  });
});
