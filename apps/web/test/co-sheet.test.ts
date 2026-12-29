import { afterAll, describe, expect, it } from 'vitest';
import { activateEffects, type CoBlock, type CoDef, type GameId, type Ruleset } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { setLanguage, t, LANGUAGES, type Lang } from '../src/i18n/index.js';
import { coSectionsHtml } from '../src/ui/co-sheet.js';
import { coTraits, NO_EFFECT_ACTIVATIONS, powerText, tagLines, traitLines } from '../src/ui/co-text.js';

const GAMES: GameId[] = ['aw1', 'aw2', 'awds'];

function start(base: GameId, cos: [string | null, string | null] = [null, null]) {
  return new Session({ mapId: 'island', map: DEMO_MAPS.island!, base, cos, seed: 1 });
}

/** Each game's own COs under its own rules. */
const ROSTER = GAMES.flatMap((game) => {
  const { rules } = start(game);
  return Object.values(rules.cos)
    .filter((co) => co.game === game)
    .map((co) => ({ name: `${game}:${co.id}`, co, rules }));
});

/** The block without one value of one field, for each value it holds: the sheet must read differently. */
function without(block: CoBlock): { what: string; block: CoBlock }[] {
  return Object.entries(block).flatMap(([field, value]): { what: string; block: CoBlock }[] => {
    const rest = (next: unknown) => ({ ...block, [field]: next });
    if (field === 'stats') {
      return Object.entries(value as object).flatMap(([row, stats]) =>
        Object.entries(stats as object).map(([stat, n]) => ({ what: `stats.${row}.${stat}=${n}`, block: rest({ ...(value as object), [row]: { ...(stats as object), [stat]: 0 } }) })),
      );
    }
    if (field === 'skills') return (value as string[]).map((skill) => ({ what: `skill ${skill}`, block: rest((value as string[]).filter((s) => s !== skill)) }));
    if (field === 'terrainFirepower') {
      return Object.keys(value as object).map((terrain) => ({ what: `terrainFirepower.${terrain}`, block: rest(Object.fromEntries(Object.entries(value as object).filter(([x]) => x !== terrain))) }));
    }
    // The plain values every CO has: nothing to say about them.
    if ((field === 'goodLuck' || field === 'towerFirepower') && value === 10) return [];
    const bare: CoBlock = { ...block, [field]: undefined };
    if (field === 'goodLuck') bare.goodLuck = 10;
    if (field === 'towerFirepower') bare.towerFirepower = 10;
    return [{ what: `${field}=${JSON.stringify(value)}`, block: bare }];
  });
}

/** Values that rightly read the same without: no effect of their own, or said with another field. */
function silent(what: string): boolean {
  // Which units a bonus applies to: said by the bonus itself (and "except Oozium" where Oozium exists).
  if (what.startsWith('affects=')) return true;
  // Screen flashes, and War Bonds, said by its skill.
  if (what.startsWith('activate=')) return NO_EFFECT_ACTIVATIONS.has(JSON.parse(what.slice('activate='.length)) as string);
  // Transports have no weapon.
  if (what.startsWith('stats.transport.firepower')) return true;
  return false;
}

afterAll(() => setLanguage('en'));

describe('CO sheets', () => {
  it('says every value of every CO of the three games', () => {
    setLanguage('en');
    expect(ROSTER.length).toBe(12 + 19 + 27);
    const unsaid: string[] = [];
    for (const { name, co, rules } of ROSTER) {
      for (const index of [0, 1, 2] as const) {
        const read = (block: CoBlock) => {
          const blocks: CoDef['blocks'] = [...co.blocks];
          blocks[index] = block;
          return JSON.stringify(coTraits({ ...co, blocks }, index, rules));
        };
        const full = read(co.blocks[index]);
        for (const v of without(co.blocks[index])) {
          if (read(v.block) === full && !silent(v.what)) unsaid.push(`${name} block ${index}: ${v.what}`);
        }
      }
    }
    expect(unsaid).toEqual([]);
  });

  it('words every line in the six languages, with no raw identifier left', () => {
    for (const lang of Object.keys(LANGUAGES) as Lang[]) {
      setLanguage(lang);
      for (const { name, co, rules } of ROSTER) {
        const partners = Object.keys(co.tag?.firepower ?? {}).map((id) => rules.cos[`${co.game}:${id}`]!);
        const html = coSectionsHtml(co, rules, partners[0]);
        expect(html, `${lang} ${name}`).not.toMatch(/coInfo\.|hud\.|units\.|terrains\.|\{\w|undefined|NaN/);
        for (const partner of partners) expect(tagLines(co, partner).join(), `${lang} ${name}`).not.toMatch(/coInfo\.|\{\w/);
      }
    }
  });

  it('says what each weather or damage wave does with the engine’s own figures', () => {
    setLanguage('en');
    const seen = new Set<string>();
    for (const { co, rules } of ROSTER) {
      for (const index of [1, 2] as const) {
        const block = co.blocks[index];
        if (!block.activate || seen.has(block.activate) || NO_EFFECT_ACTIVATIONS.has(block.activate)) continue;
        seen.add(block.activate);
        const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: co.game, cos: [`${co.game}:${co.id}`, null], seed: 1 });
        const s = session.state;
        const enemy = s.units.find((u) => u.owner === 1)!;
        const own = s.units.find((u) => u.owner === 0)!;
        enemy.hp = 100;
        own.hp = 50;
        const fuel = enemy.fuel;
        // Drops are written on a copy: only the waves are read here.
        activateEffects(s, rules, 0, block, () => ({ ...own }));
        const lines = traitLines(coTraits(co, index, rules)).join('\n');
        if (enemy.hp < 100 && s.units.length && /Every enemy unit loses \d/.test(lines)) expect(lines, block.activate).toContain(t('coInfo.act.damage', { n: (100 - enemy.hp) / 10 }));
        if (own.hp > 50 && !block.unitBonus) expect(lines, block.activate).toContain(t('coInfo.act.heal', { n: (own.hp - 50) / 10 }));
        if (enemy.fuel < fuel) expect(lines, block.activate).toContain(t('coInfo.act.halfFuel'));
        if (s.weather !== 'clear') expect(lines, block.activate).toContain(t(`coInfo.act.${s.weather}`));
      }
    }
    expect(seen.size).toBeGreaterThan(10);
  });

  it('reads a plain CO, a power against the day to day, and each game’s own numbers', () => {
    setLanguage('en');
    const aw1 = start('aw1').rules;
    const aw2 = start('aw2').rules;
    const ds = start('awds').rules;
    const day = (rules: Ruleset, key: string) => traitLines(coTraits(rules.cos[key]!, 0, rules));
    expect(day(aw2, 'aw2:andy')).toEqual([]);
    expect(coSectionsHtml(aw2.cos['aw2:andy']!, aw2)).toContain(t('coInfo.none'));
    expect(day(aw2, 'aw2:eagle')).toContain('Ships: -30% firepower');
    expect(day(aw2, 'aw2:colin')).toEqual(['All units: -10% firepower', 'Units cost 20% less']);
    expect(day(aw2, 'aw2:nell')).toEqual(['Luck up to +19']);
    expect(day(aw1, 'aw1:sonja')).toContain('Luck from -15 to +9');
    // AW1 adds firepower to every power; AW2 only the defense.
    expect(powerText(aw1.cos['aw1:andy']!, 1, aw1).changed).toEqual(expect.arrayContaining(['All units: +10% firepower', 'All units: +10% defense']));
    expect(powerText(aw2.cos['aw2:andy']!, 1, aw2).changed).toEqual(['Own units recover 2 HP', 'Every unit: +10% defense from the power']);
    expect(powerText(ds.cos['awds:andy']!, 1, ds).changed).toContain('Every unit: +10% firepower and defense from the power');
    const lash = powerText(ds.cos['awds:lash']!, 1, ds);
    expect(lash.kept).toContain('+5% firepower per terrain defense star');
    expect(lash.changed).toContain('Every terrain costs 1 movement point');
    expect(day(aw2, 'aw2:lash')).toContain('+10% firepower per terrain defense star');
    // The sheet has a section for each power the CO has, and no more.
    expect(coSectionsHtml(aw1.cos['aw1:andy']!, aw1).match(/<h3>/g)).toHaveLength(2);
    expect(coSectionsHtml(ds.cos['awds:vonBolt']!, ds).match(/<h3>/g)).toHaveLength(2);
  });

  it('follows the rules of the map: custom luck replaces the COs’, powers can be off', () => {
    setLanguage('en');
    const { rules } = start('aw2');
    const custom = { ...rules, general: { ...rules.general, luck: 0, powers: false } };
    expect(traitLines(coTraits(rules.cos['aw2:nell']!, 0, custom))).toEqual([]);
    expect(coSectionsHtml(rules.cos['aw2:nell']!, custom)).toContain(t('coInfo.powersOff'));
  });
});
