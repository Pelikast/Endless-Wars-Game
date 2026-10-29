// Writes packages/ai/data/ds-profiles.json, the computer player's rule numbers of
// Dual Strike (AI profile tables of the arm9), from roms/AdvanceWars3.nds.
// Run by hand: npx vite-node packages/ai/scripts/ds-profiles.ts. Not part of `npm test`.
// Layouts: sturmds include/game/ai_profile.h, config/AWRE/data_inc.txt; see
// docs/research/ds-ai/build.md § 2.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rom = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../roms/AdvanceWars3.nds', import.meta.url))));
const view = new DataView(rom.buffer);
// Header +0x20: arm9 ROM offset, +0x28: load address (stored uncompressed in this game).
const arm9 = view.getUint32(0x20, true);
const load = view.getUint32(0x28, true);
const at = (addr: number) => arm9 + addr - load;

/** DS unit type ids 1-26 (enum UnitType) as the engine names them. */
const UNITS = [
  'infantry', 'mech', 'mdTank', 'megatank', 'tank', 'recon', 'apc', 'neotank', 'piperunner', 'artillery', 'rockets', 'stealth', 'blackBomb',
  'antiAir', 'missiles', 'fighter', 'bomber', 'blackBoat', 'bCopter', 'tCopter', 'battleship', 'cruiser', 'lander', 'sub', 'carrier', 'oozium',
];
/** enum CoId order. */
const COS = [
  'none', 'nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'vonBolt', 'jugger', 'lash',
  'koal', 'hawke', 'hachi', 'colin', 'jess', 'sensei', 'jake', 'rachel', 'sasha', 'javier', 'grimm', 'kindle', 'flak', 'adder',
];
/** The power hooks by address (ai_power_check.c, ai_data_02161b80.c). */
const HOOKS: Record<number, string> = {
  0x020995a4: 'firstCheck',
  0x02099520: 'always',
  0x020991f4: 'andy',
  0x020991b0: 'olaf',
  0x02098e7c: 'sonja',
  0x020992c8: 'drake',
  0x020994b8: 'colin',
  0x020990c4: 'sasha',
  0x02099338: 'eagle',
  0x0209937c: 'hachi',
  0x02098ef0: 'kindle',
};

const s8 = (b: number) => (b > 127 ? b - 256 : b);

// data_02161b8c set 1: the mods and the template of every CO on a plain map (MapHeader.unk_41 = 0).
const set1 = at(0x02161b8c) + 29;
const modsId = rom[set1]!;
const templateOf = Object.fromEntries(COS.map((co, i) => [co, rom[set1 + 1 + i]!]));

const m = at(0x02162050) + 64 * modsId;
const mods = {
  flags: [...rom.subarray(m, m + 12)],
  units: Object.fromEntries(UNITS.map((u, k) => [u, { build: rom[m + 12 + 2 * k]!, stayHome: rom[m + 13 + 2 * k]! }])),
};

const used = [...new Set(Object.values(templateOf))].sort((a, b) => a - b);
const templates = Object.fromEntries(
  used.map((t) => {
    const b = at(0x02162a90) + 348 * t;
    const hook = HOOKS[view.getUint32(b, true)] ?? 'none';
    const units = Object.fromEntries(
      UNITS.map((u, k) => {
        const o = b + 10 + 13 * k;
        return [u, { maxLimit: [rom[o]!, rom[o + 1]!], sumLimit: [rom[o + 2]!, rom[o + 3]!], fuel: rom[o + 4]!, repair: rom[o + 5]!, orders: [...rom.subarray(o + 6, o + 13)].map(s8) }];
      }),
    );
    return [t, { hook, power: [...rom.subarray(b + 4, b + 10)], units }];
  }),
);

const out = fileURLToPath(new URL('../data/ds-profiles.json', import.meta.url));
const json = JSON.stringify({ source: 'Advance Wars: Dual Strike arm9: data_02161b8c set 1, gAiProfileMods, gAiProfileTemplates', modsId, mods, templateOf, templates }, null, 1);
// One line per unit type: the file stays readable and diffable.
writeFileSync(out, json.replace(/\{\n\s*"maxLimit"[^}]*\}|\{\n\s*"build"[^}]*\}|\[[\d,\s-]*\]/g, (m) => m.replace(/\s+/g, ' ')) + '\n');
console.log(`wrote ${out}: mods ${modsId}, ${used.length} templates`);
