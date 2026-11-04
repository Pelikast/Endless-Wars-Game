import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NdsRom } from '../src/nds.js';
import { BATTLE_GROUNDS, BATTLE_SKIES, battleFrameBounds, paintBattleFrame, readDsBattle } from '../src/battle.js';
import { readDsSound, Sdat } from '../src/sound.js';
import { destroyEffect } from '../src/dsexplode.js';
import { renderSequence } from '../src/sseq.js';
import { UNITS } from '../src/gba.js';

// Needs the working ROM in roms/ (ignored by git); only shapes are checked.
const path = fileURLToPath(new URL('../../../roms/AdvanceWars3.nds', import.meta.url));

describe.skipIf(!existsSync(path))('Dual Strike battle screen', () => {
  const nds = existsSync(path) ? new NdsRom(new Uint8Array(readFileSync(path))) : null;
  const kit = nds ? readDsBattle(nds) : null;

  it('reads every unit type with its palettes, figures and scripts', () => {
    expect(Object.keys(kit!.units)).toHaveLength(UNITS.filter(Boolean).length);
    expect(kit!.fxPalette.length).toBeGreaterThanOrEqual(16);
    for (const [type, u] of Object.entries(kit!.units)) {
      expect(u!.palettes, type).toHaveLength(5);
      expect(u!.cells.length, type).toBe(u!.single ? 1 : 5);
      for (const l of u!.weapons[0]!) {
        const sprite = kit!.sprites[l.sprites[0]!]!;
        // The idle script exists and shows frames of the table.
        expect(sprite.scripts[l.idle], type).toBeDefined();
        for (const e of sprite.scripts[l.idle]!) if (e < 0xfc00) expect(e >> 8).toBeLessThan(sprite.frames.length);
      }
    }
    // Five infantry figures that fire, fall and make their gun's sounds.
    const inf = kit!.units.infantry!;
    expect(inf.single).toBe(false);
    expect(inf.gun[0]).toBe(2);
    expect(kit!.units.battleship!.single).toBe(true);
    expect(kit!.units.tank!.fx.blast).not.toBeNull();
    // Muzzle flashes: by army style for small figures, one per shot for large ones; each plays a script.
    for (const t of ['tank', 'mdTank', 'battleship', 'cruiser', 'bCopter'] as const) {
      const fl = kit!.units[t]!.flashes![0]!;
      expect(fl, t).not.toBeNull();
      expect(fl.offsets, t).toHaveLength(5);
      expect(kit!.sprites[fl.sprite]!.scripts[fl.scripts[0]], t).toBeDefined();
    }
    expect(kit!.units.battleship!.flashes![0]!.perShot).toBe(true);
    expect(kit!.units.tank!.flashes![0]!.perShot).toBeUndefined();
  });

  it('reads every sprite a unit plays with frames and scripts (the Carrier\'s missile starts on two null frames)', () => {
    for (const [type, u] of Object.entries(kit!.units)) {
      const used = [...u!.weapons.flat().flatMap((l) => l.sprites), ...u!.shots.map((s) => s?.sprite), ...u!.fx.hit, ...u!.fx.shell, u!.fx.blast, u!.fx.dust, ...(u!.flashes ?? []).map((f) => f?.sprite)];
      for (const id of used) {
        if (id === null || id === undefined) continue;
        expect(kit!.sprites[id]!.frames.some((f) => f.length), `${type} ${id}`).toBe(true);
        expect(kit!.sprites[id]!.scripts.length, `${type} ${id}`).toBeGreaterThan(0);
      }
    }
    const missile = kit!.sprites[kit!.units.carrier!.shots[0]!.sprite]!;
    expect(missile.frames.slice(0, 2)).toEqual([[], []]);
  });

  it('gives the Anti-Air one firing pose, its flash telling ground from air (the only per-target pictures the kit has for it)', () => {
    const aa = kit!.units.antiAir!;
    const body = aa.weapons[0]![0]!;
    expect(new Set(body.fire).size).toBe(1);
    const fl = aa.flashes![0]!;
    expect(fl.scripts[0]).not.toBe(fl.scripts[1]);
    // The infantry aims its rifle at aircraft (its own firing script by matchup).
    expect(new Set(kit!.units.infantry!.weapons[0]![0]!.fire).size).toBe(3);
  });

  it('reads the sky layer of each kind (air, woods, mountains, buildings, plain)', () => {
    expect(Object.keys(kit!.skies!).sort()).toEqual([...BATTLE_SKIES].sort());
    for (const sky of Object.values(kit!.skies!)) {
      expect(sky!.pixels).toHaveLength(256 * 192);
      expect(new Set(sky!.pixels).size).toBeGreaterThan(4);
    }
  });

  it('reads the CO faces (three moods each) and the speech bubbles and lines', () => {
    const faces = kit!.faces!;
    expect(faces).toHaveLength(28);
    for (let co = 1; co < 28; co++) {
      expect(faces[co]!.moods.map((m) => m.length), `${co}`).toEqual([0x3c0, 0x3c0, 0x3c0]);
      expect(faces[co]!.palette.some((c) => c !== 0)).toBe(true);
    }
    // Moods differ (Nell winks when happy); COs differ.
    expect(faces[1]!.moods[1]).not.toEqual(faces[1]!.moods[0]);
    expect(faces[2]!.moods[0]).not.toEqual(faces[1]!.moods[0]);
    const q = kit!.quotes!;
    expect(q.bubbles).toHaveLength(4);
    expect(q.lines).toHaveLength(8);
    for (const p of [...q.bubbles, ...q.lines]) expect(p.some((b) => b !== 0)).toBe(true);
    expect(q.palette.some((c) => c !== 0)).toBe(true);
  });

  it('reads the dialogue pictures of the COs and the soldiers (48x48, three moods)', () => {
    const p = kit!.portraits!;
    expect(p).toHaveLength(33);
    for (let id = 1; id <= 32; id++) {
      expect(p[id]!.moods.map((m) => m.length), `${id}`).toEqual([0x480, 0x480, 0x480]);
      expect(p[id]!.palette.some((c) => c !== 0)).toBe(true);
    }
    expect(p[21]!.moods[2]).not.toEqual(p[21]!.moods[0]);
    expect(p[28]!.moods[0]).not.toEqual(p[29]!.moods[0]);
  });

  it('reads a background for each terrain kind, each HQ army and the plain', () => {
    expect(Object.keys(kit!.grounds).sort()).toEqual([...BATTLE_GROUNDS, 'hq:0', 'hq:1', 'hq:2', 'hq:3', 'hq:4', 'plain'].sort());
    for (const g of Object.values(kit!.grounds)) {
      expect(g.back.length).toBe(0x1000);
      expect(g.floor.length).toBe(0x2000);
      expect(g.floorPalette.some((c) => c !== 0)).toBe(true);
    }
  });

  it('reads the snow, desert and wasteland backgrounds, each with its own colours', () => {
    expect(kit!.tilesets).toHaveLength(3);
    for (const set of kit!.tilesets!) {
      expect(Object.keys(set.grounds).length).toBe(Object.keys(kit!.grounds).length);
      expect(Object.keys(set.skies).sort()).toEqual([...BATTLE_SKIES].sort());
      expect([...set.grounds.plain!.floorPalette]).not.toEqual([...kit!.grounds.plain!.floorPalette]);
    }
  });

  it('reads the pauses of frames kept in .bss: muzzle flashes of the infantry, all the Megatank firing', () => {
    const flash = kit!.units.infantry!.flashes![0]!;
    expect(kit!.sprites[flash.sprite]!.frames.some((f) => f.length)).toBe(true);
    const turret = kit!.units.megatank!.weapons[0]![1]!;
    expect(kit!.sprites[turret.sprites[0]!]!.scripts.length).toBe(3);
    expect(kit!.pipe?.texture.length).toBe(0x800);
    expect(kit!.pipe?.palette.some((c) => c !== 0)).toBe(true);
  });

  it('reads the side panels (Battle_BuildSideTilemaps): globe frame, HP figures, face places, army colours', () => {
    const hud = kit!.hud!;
    expect(hud.tiles.length).toBe(304 * 32);
    // Globe frame 4x6, HP figures 6x4 (0 to 10), face 5x6 from the bottom row up (tile 0x19 first).
    expect([hud.blocks[0], hud.blocks[1]]).toEqual([3, 5]);
    expect([hud.blocks[0x64 + 10 * 50], hud.blocks[0x65 + 10 * 50]]).toEqual([5, 3]);
    expect([hud.blocks[0x32c], hud.blocks[0x32d], hud.blocks[0x32e]]).toEqual([4, 5, 0x19]);
    expect(hud.palettes).toHaveLength(5);
    expect(new Set(hud.palettes.map((p) => p.join())).size).toBe(5);
  });

  it('paints an idle frame with the army palette', () => {
    const u = kit!.units.tank!;
    const l = u.weapons[0]![0]!;
    const id = l.sprites[0]!;
    const frame = kit!.sprites[id]!.scripts[l.idle]![0]! >> 8;
    const [x0, y0, x1, y1] = battleFrameBounds(kit!.sprites[id]!.frames[frame]!);
    const w = x1 - x0;
    const out = new Uint8Array(w * (y1 - y0) * 4);
    paintBattleFrame(kit!, id, frame, kit!.palettes[u.palettes[0]!]!, out, w, -x0, -y0);
    let opaque = 0;
    for (let i = 3; i < out.length; i += 4) opaque += out[i] ? 1 : 0;
    expect(opaque).toBeGreaterThan(w * (y1 - y0) * 0.2);
  });

  it('names sounds of the battle sequence archives', () => {
    const sdat = new Sdat(readDsSound(nds!)!.sdat);
    const s = kit!.units.tank!.sounds;
    for (const id of [s.move, s.fire[0], s.hit, s.destroyed]) {
      const r = renderSequence(sdat, id!, 3, 22050)!;
      expect(r.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.05);
    }
  });

  it('reads what a power shows: backdrop, letters, each CO picture, names, lines and map effects', () => {
    const p = kit!.powers!;
    expect(p.backdrop.allied).toHaveLength(256 * 192);
    expect(p.backdrop.palettes).toHaveLength(5);
    expect(p.font.glyphs.filter((g) => g)).toHaveLength(64);
    expect(p.cos).toHaveLength(28);
    const andy = p.cos[2]!;
    expect(andy.names).toEqual(['Hyper Repair', 'Hyper Upgrade']);
    expect(andy.quotes).toContain('Pass me my wrench!');
    expect(andy.picture).toHaveLength(0x3600);
    expect(andy.blackHole).toBe(false);
    expect(p.cos[15]!.blackHole).toBe(true);
    expect(andy.effects[0]).toEqual({ effect: 6, colour: 1, targets: 'all' });
    expect([3, 5, 6, 9].map((co) => p.cos[co]!.effects[0].targets)).toEqual(['direct', 'foot', 'indirect', 'nonFootWaited']);
    expect(p.effects.map((e) => e?.length ?? 0)).toEqual([0, 4096, 4096, 4096, 4096, 4096, 4096, 4096, 0]);
    expect(p.effectPalettes.every((c) => c?.length === 16)).toBe(true);
    expect(p.superLayers!.burst.some((v) => v >= 16)).toBe(true);
  });

  it('reads what a capture shows: card, banner, properties, soldiers and their animations', () => {
    const c = kit!.capture!;
    expect(c.properties).toHaveLength(10);
    expect(c.properties.every((p) => p.length === 0x400)).toBe(true);
    expect(c.soldiers.map((s) => s.length)).toEqual([1024, 1024, 1024, 1024, 1024]);
    expect(c.palettes).toHaveLength(6);
    expect(c.text).toHaveLength(96 * 32);
    // CapturePicture_Draw's sprites: the card 64x64 above the position, the property 32x64, the soldier 16x32.
    expect(c.card.cells.map(({ x, y, w, h, tile }) => [x, y, w, h, tile])).toEqual([[-32, -64, 64, 64, 0], [-32, -32, 64, 32, 64]]);
    expect(c.property.cells[0]).toEqual({ x: -16, y: -48, w: 32, h: 64, tile: 0 });
    expect(c.soldier.cells.map((s) => s.y)).toEqual([-24, -24, -28, -30, -33, -34, -24, -24]);
    // The jump: 13 frames (CaptureShake_Start's child waits as long), then animation 3, the salute.
    expect(c.soldier.animations[1]!.reduce((n, [f]) => n + f, 0)).toBe(13);
    expect(c.soldier.cells[c.soldier.animations[3]![0]![1]]!.tile).toBe(0x18);
  });

  it('reads the explosions played on the map: effect by unit type, graphics, colours and frames', () => {
    const x = kit!.explosions!;
    // UnitStats byte 0x1d: foot soldiers and most vehicles share effect 0, air units 12-17, ships 18-23.
    expect(x.units).toMatchObject({ infantry: 0, tank: 5, megatank: 8, fighter: 12, bCopter: 16, lander: 18, carrier: 23, oozium: 24 });
    expect(x.effects).toHaveLength(36);
    expect(x.sets).toHaveLength(8);
    expect(x.effects[0]!.set).toBe(x.effects[27]!.set);
    expect(x.effects[31]!.set).toBe(x.effects[35]!.set);
    expect(x.effects[31]!.palette).not.toEqual(x.effects[35]!.palette);
    // The default blast: 9 frames of one 32x32 object, 35 frames in all, rising from the tile.
    const blast = x.sets[x.effects[0]!.set]!;
    expect(blast.frames.map(([, c]) => c)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(blast.frames.reduce((n, [f]) => n + f, 0)).toBe(35);
    expect(blast.cells[0]).toEqual([{ x: -16, y: -32, w: 32, h: 32, tile: 0, hflip: false, vflip: false }]);
    expect(destroyEffect(x, 'oozium', 2)).toBe(33);
    expect(destroyEffect(x, 'bomber', 2)).toBe(13);
  });

  it('reads the shots on the map: silo missile, cannon flashes and impacts, eruption and rocks, bomb blast', () => {
    const sh = kit!.shots!;
    expect(kit!.powers?.bolt?.impact.animations).toHaveLength(1);
    // The launch flash plays once, the missile loops while it rises and falls, the blast lasts 54 frames.
    expect(sh.silo.animations.map((a) => a.reduce((n, [f]) => n + f, 0))).toEqual([42, 4, 4, 54]);
    expect(sh.silo.palettes).toHaveLength(1);
    // Cannons: a flash and an impact per facing (down and up; the Minicannon turns left and right too), two palette rows.
    expect(sh.blackCannon.animations).toHaveLength(4);
    expect(sh.minicannon.animations).toHaveLength(8);
    expect(sh.blackCannon.palettes).toHaveLength(2);
    expect(sh.eruption.animations[0]!.reduce((n, [f]) => n + f, 0)).toBe(112);
    expect(sh.rock.animations.map((a) => a.length)).toEqual([10, 6]);
    expect(sh.bomb.animations[0]).toHaveLength(18);
    expect(sh.bomb.cells[2]).toHaveLength(11);
  });

  it('reads the weather: particle sprites and speeds, the birds of clear skies', () => {
    const w = kit!.weather!;
    expect(w.palette).toHaveLength(16);
    expect(w.speeds).toHaveLength(16);
    expect(w.speeds[0]).toEqual([192, 224, 0]);
    expect(w.speeds[15]![2]).toBe(2);
    // Rain: a drop, then two streaks; snow: a big flake then two small ones; sand: one 32x32 cloud.
    expect(w.particles.rain.frames.map((o) => `${o.w}x${o.h}:${o.tile}`)).toEqual(['8x8:2', '8x16:0', '8x16:0']);
    expect(w.particles.snow.frames.map((o) => `${o.w}x${o.h}:${o.tile}`)).toEqual(['16x16:3', '8x8:1', '8x8:2']);
    expect(w.particles.sandstorm.frames.map((o) => `${o.w}x${o.h}`)).toEqual(['32x32']);
    expect(w.particles.rain.frames[0]!.palette).toBe(1);
    // Four birds flapping (four 8x16 frames) that glide for 75 frames, flying up and right.
    expect(w.birds.cells).toHaveLength(4);
    expect(w.birds.animation).toEqual([[8, 0], [6, 1], [8, 2], [10, 3], [75, 2]]);
    expect(w.birdSpeeds).toEqual([[48, -80], [96, -32], [64, -112], [128, -32]]);
  });

  it('reads the day banner: discs, army colours, word and digits', () => {
    const d = kit!.day!;
    expect(d.bands.map((b) => b.length)).toEqual([256 * 256, 256 * 256]);
    // The disc fills the middle and leaves the corners clear.
    expect(d.bands[0][128 * 256 + 128]).not.toBe(0);
    expect(d.bands[0][0]).toBe(0);
    expect(d.palettes).toHaveLength(5);
    expect(d.sprites).toHaveLength(13 * 16 * 32);
  });

  it('reads the labels popped up at a unit: trap, supply and repair, pointing either way', () => {
    const l = kit!.labels!;
    expect(l.animations).toHaveLength(6);
    // The trap shakes for 18 frames; supply and repair hold one 64x32 picture.
    expect(l.animations[0]!.reduce((n, [f]) => n + f, 0)).toBe(18);
    const supply = l.cells[l.animations[2]![0]![1]]!;
    expect(supply).toEqual([{ x: 3, y: -24, w: 64, h: 32, tile: 64, hflip: false, vflip: false }]);
    expect(l.cells[l.animations[3]![0]![1]]![0]!.x).toBe(-67);
  });
});
