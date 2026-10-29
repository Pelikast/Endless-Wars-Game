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
/** data_02161b8c: 42 sets {u8 modsId; u8 templateIds[28]}; gAiProfileMods: 41 x 64; gAiProfileTemplates: 34 x 348. */
const SETS = 42;
const MODS = 41;
const TEMPLATES = 34;

const s8 = (b: number) => (b > 127 ? b - 256 : b);
const bytes = (from: number, n: number) => [...rom.subarray(from, from + n)];

const sets = Array.from({ length: SETS }, (_, i) => bytes(at(0x02161b8c) + 29 * i, 29));

// AiProfileMods: unk_00[12] (AiProfile.unk_08), then per unit type [unk_00 (build), unk_05 (local chance)].
const mods = Array.from({ length: MODS }, (_, i) => {
  const m = at(0x02162050) + 64 * i;
  return { flags: bytes(m, 12), units: UNITS.map((_u, k) => bytes(m + 12 + 2 * k, 2)) };
});

// AiProfileTemplate: power hook, power settings [6], then per unit type
// [base1, spread1, base2, spread2, fuel %, repair HP, orderWeights[7] (signed)].
const templates = Array.from({ length: TEMPLATES }, (_, t) => {
  const b = at(0x02162a90) + 348 * t;
  const address = view.getUint32(b, true);
  const hook = HOOKS[address];
  if (!hook) throw new Error(`template ${t}: unknown power hook 0x${address.toString(16)}`);
  const units = UNITS.map((_u, k) => {
    const o = b + 10 + 13 * k;
    return [...bytes(o, 6), ...bytes(o + 6, 7).map(s8)];
  });
  return { hook, power: bytes(b + 4, 6), units };
});

const out = fileURLToPath(new URL('../data/ds-profiles.json', import.meta.url));
const json = JSON.stringify(
  {
    source: 'Advance Wars: Dual Strike arm9: data_02161b8c (sets), gAiProfileMods, gAiProfileTemplates',
    layout: {
      sets: '[modsId, templateId by CO (cos order)]',
      mods: 'flags = AiProfile.unk_08[12]; units by type (units order): [build %, local chance %]',
      templates: 'units by type (units order): [base1, spread1, base2, spread2, fuel %, repair HP, order weights 0-6]',
    },
    cos: COS,
    units: UNITS,
    sets,
    mods,
    templates,
  },
  null,
  1,
);
// One line per innermost list: the file stays readable and diffable.
writeFileSync(out, json.replace(/\[[^[\]{}]*\]/g, (m) => m.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']')) + '\n');
console.log(`wrote ${out}: ${SETS} sets, ${MODS} mods, ${TEMPLATES} templates`);
