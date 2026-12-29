/**
 * A CO's traits in words, generated from the data of its blocks (`CoDef`), so that custom rules count
 * too. Each effect is worded after what the engine does with it (query.ts, movement.ts, powers.ts).
 */
import { PROPERTY_TERRAINS, WEATHERS, type CoBlock, type CoDef, type CoSkill, type Ruleset, type StatRow, type StatRowKey, type TerrainId, type Weather } from '@awm/engine';
import { t } from '../i18n/index.js';
import { coName, terrainName, unitName } from '../names.js';

export type CoRules = Pick<Ruleset, 'base' | 'general' | 'units' | 'moveCharts' | 'weatherChart' | 'fuelRate'>;

/** One thing a block does. `id` says what it is about (to compare two blocks); with a `subject`, `text` is what those units get. */
export interface Trait {
  id: string;
  text: string;
  subject?: StatRowKey;
}

const ROW_ORDER: readonly StatRowKey[] = ['all', 'foot', 'directVehicle', 'indirectVehicle', 'plane', 'copter', 'navy', 'directCombat', 'indirectCombat', 'transport', 'explodes'];
const CLASS_ROWS: readonly StatRowKey[] = ['foot', 'directVehicle', 'indirectVehicle', 'plane', 'copter', 'navy'];
const STATS: readonly (keyof StatRow)[] = ['firepower', 'defense', 'move', 'range', 'terrain'];

/** The damage and repair (shown HP), fuel and weather of the powers' one-off waves (powers.ts). */
interface Wave {
  damage?: number;
  heal?: number;
  halfFuel?: boolean;
  weather?: 'snow' | 'rain';
}

const WAVES: Record<string, Wave> = {
  Blizzard: { weather: 'snow' },
  WinterFury: { damage: 2, weather: 'snow' },
  Tsunami: { damage: 1, halfFuel: true },
  TsunamiNoFuel: { damage: 1 },
  Typhoon: { damage: 2, halfFuel: true, weather: 'rain' },
  BlackWave: { damage: 1, heal: 1 },
  BlackStorm: { damage: 2, heal: 2 },
};

/** Activations the engine gives no effect of their own: screen flashes, and War Bonds, whose effect is its skill. */
export const NO_EFFECT_ACTIVATIONS: ReadonlySet<string> = new Set(['HachiFlash', 'SonjaFlash', 'WarBonds']);

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** The lines of a power's one-off effect (`CoBlock.activate`); empty for one without any, or unknown. */
function activationTraits(id: string): Trait[] {
  const line = (key: string, text: string): Trait => ({ id: `act:${key}`, text });
  const wave = WAVES[id];
  if (wave) {
    const out: Trait[] = [];
    if (wave.damage) out.push(line('damage', t('coInfo.act.damage', { n: wave.damage })));
    if (wave.heal) out.push(line('heal', t('coInfo.act.heal', { n: wave.heal })));
    if (wave.halfFuel) out.push(line('fuel', t('coInfo.act.halfFuel')));
    if (wave.weather) out.push(line('weather', t(`coInfo.act.${wave.weather}`)));
    return out;
  }
  switch (id) {
    case 'UrbanBlight':
      return [line('urban', t('coInfo.act.urban', { n: 3 }))];
    case 'GoldRush':
      return [line('gold', t('coInfo.act.gold'))];
    case 'MarketCrash':
      return [line('crash', t('coInfo.act.crash'))];
    case 'CopterCommand':
    case 'AirborneAssault':
      return [line('drop', t('coInfo.act.drop', { unit: unitName(id === 'CopterCommand' ? 'infantry' : 'mech'), hp: 9 }))];
    case 'ExMachina':
      return [line('missile', t('coInfo.act.exMachina', { n: 3 }))];
    case 'CoveringFire':
      return [line('missile', t('coInfo.act.coveringFire', { n: 3 }))];
    case 'MeteorStrike':
    case 'MeteorStrike4':
      return [line('meteor', t('coInfo.act.meteor', { n: id === 'MeteorStrike' ? 8 : 4 }))];
    default:
      return [];
  }
}

/** The bonus each own unit gets when the power starts (`CoBlock.unitBonus`, filtered by `affects`). */
function unitBonusTraits(block: CoBlock, rules: CoRules): Trait[] {
  // Oozium is left out by the data's "all but Oozium" filter; said only where Oozium exists.
  const except = block.affects?.includes('AllButOozium') && rules.units.oozium ? ` ${t('coInfo.bonus.exceptOozium', { unit: unitName('oozium') })}` : '';
  const line = (key: string, text: string): Trait[] => [{ id: `bonus:${key}`, text: text + except }];
  switch (block.unitBonus) {
    case 'UnitRepair2HP':
      return line('repair', t('coInfo.act.heal', { n: 2 }));
    case 'UnitRepair5HP':
      return line('repair', t('coInfo.act.heal', { n: 5 }));
    case 'UnitNonInfantryMove':
      return line('move', t('coInfo.bonus.moveAgain'));
    case 'UnitResupply':
      return line('resupply', t('coInfo.bonus.resupply'));
    default:
      return [];
  }
}

/** The firepower and defense a power adds to every unit (`calcBonus`), on a line of its own beside the unit figures. */
function powerBonusTraits(block: CoBlock, rules: CoRules): Trait[] {
  if (!block.calcBonus) return [];
  // AW2's power routine sets the defense only (powers.ts, setPowerBonus).
  const text = rules.base === 'aw2' ? t('coInfo.powerDefense', { n: signed(10) }) : t('coInfo.powerBoth', { n: signed(10) });
  const out: Trait[] = [{ id: 'powerBonus', text }];
  if (block.calcBonus === 'MoneyMultiplier') out.push({ id: 'money', subject: 'all', text: t('coInfo.moneyFirepower') });
  if (block.calcBonus === 'UrbanMultiplier') out.push({ id: 'urban', subject: 'all', text: t('coInfo.urbanFirepower', { n: 3 }) });
  return out;
}

/** The block's army-wide firepower and defense (AW1's COs and powers). */
function armyTraits(block: CoBlock): Trait[] {
  return (['firepower', 'defense'] as const).flatMap((stat) => {
    const n = block[stat];
    return n ? [{ id: `${stat}:all`, subject: 'all' as const, text: t(`coInfo.${stat}`, { n: signed(n) }) }] : [];
  });
}

/** Transports have no weapon (and a range of 0): a firepower figure on them does nothing, unless the rules arm one. */
function armedTransport(rules: CoRules): boolean {
  return Object.values(rules.units).some((u) => u.minRange === 0 && u.maxRange > 0 && (u.primary || u.secondary));
}

/** The unit class and combat role rows. */
function rowTraits(block: CoBlock, rules: CoRules): Trait[] {
  const out: Trait[] = [];
  for (const row of ROW_ORDER) {
    const values = block.stats?.[row];
    if (!values) continue;
    for (const stat of STATS) {
      const n = values[stat];
      if (!n || (stat === 'firepower' && row === 'transport' && !armedTransport(rules))) continue;
      // `terrain` is defense x10 on the unit's tile: 20 is two stars.
      const text = stat === 'terrain' ? t('coInfo.terrainStars', { n: signed(n / 10) }) : t(`coInfo.${stat}`, { n: signed(n) });
      out.push({ id: `${stat}:${row}`, subject: row, text });
    }
  }
  return out;
}

/** Price, repairs, capture, meter and vision. */
function economyTraits(block: CoBlock, rules: CoRules): Trait[] {
  const out: Trait[] = [];
  const add = (id: string, text: string) => out.push({ id, text });
  if (block.costPercent) add('cost', t(block.costPercent > 0 ? 'coInfo.costMore' : 'coInfo.costLess', { n: Math.abs(block.costPercent) }));
  // AW2 has no charge rate of its own (powers.ts, chargePerHp).
  if (block.chargePercent && rules.base !== 'aw2') add('charge', t('coInfo.charge', { n: block.chargePercent }));
  const usual = rules.general.repairHp;
  const repaired = Math.max(0, usual + (block.repair ?? 0));
  if (repaired !== usual) add('repair', t('coInfo.repair', { n: repaired, usual }));
  if (block.captureRate) {
    // One shown HP taking the whole property: captured at once.
    const atOnce = Math.floor((100 + block.captureRate) / 100) >= rules.general.capturePoints;
    add('capture', atOnce ? t('coInfo.captureAtOnce') : t('coInfo.capture', { n: signed(block.captureRate) }));
  }
  if (block.vision) out.push({ id: 'vision', subject: 'all', text: t('coInfo.vision', { n: signed(block.vision) }) });
  return out;
}

/** The range of the luck added to a hit, in percent; none for the plain 0 to 9, or when the rules replace every CO's luck. */
function luckTraits(block: CoBlock, rules: CoRules): Trait[] {
  if (rules.general.luck !== undefined) return [];
  const penalty = block.luckPenalty ?? 0;
  const max = block.goodLuck - 1 - penalty;
  const min = -(penalty + Math.max(0, (block.badLuck ?? 0) - 1)) || 0;
  if (max === 9 && min === 0) return [];
  return [{ id: 'luck', text: min === 0 ? t('coInfo.luckUpTo', { max }) : t('coInfo.luckRange', { min, max: signed(max) }) }];
}

/** Counterattacks, Com Towers and terrain. */
function battleTraits(block: CoBlock): Trait[] {
  const out: Trait[] = [];
  const add = (id: string, text: string) => out.push({ id, text });
  if (block.counter) add('counter', t('coInfo.counter', { n: signed(block.counter) }));
  // Every CO gets +10 % per tower: said only when it differs.
  if (block.towerFirepower !== 10) add('towerFirepower', t('coInfo.towerFirepower', { n: signed(block.towerFirepower) }));
  if (block.towerDefense) add('towerDefense', t('coInfo.towerDefense', { n: signed(block.towerDefense) }));
  if (block.terrainStarCut) add('starCut', t('coInfo.starCut', { n: block.terrainStarCut }));
  const byBonus = new Map<number, TerrainId[]>();
  for (const [terrain, n] of Object.entries(block.terrainFirepower ?? {}) as [TerrainId, number][]) byBonus.set(n, [...(byBonus.get(n) ?? []), terrain]);
  for (const [n, terrains] of byBonus) {
    const properties = terrains.length === PROPERTY_TERRAINS.size && terrains.every((x) => PROPERTY_TERRAINS.has(x));
    const where = properties ? t('coInfo.properties') : terrains.map(terrainName).join(', ');
    add(`terrainFirepower:${terrains.join('+')}`, t('coInfo.onTerrain', { where, n: signed(n) }));
  }
  return out;
}

/** What the CO changes to movement costs in one weather, from the chart its units read (movement.ts). */
function weatherMove(block: CoBlock, rules: CoRules, weather: Weather): string | null {
  const usual = rules.weatherChart[weather] ?? 'default';
  const chart = block.weatherCharts?.[weather] ?? block.moveChart ?? usual;
  const known = (id: string) => (rules.moveCharts[id as Weather] ? id : 'default');
  if (known(chart) === known(usual)) return null;
  if (chart === 'free') return 'free';
  if (chart.startsWith('sami')) return 'foot';
  if (chart === 'default') return weather === 'rain' || weather === 'snow' ? `no.${weather}` : 'other';
  return chart === 'snow' && weather === 'rain' ? 'rainAsSnow' : 'other';
}

/** Movement costs: one line per kind of change, naming the weathers it leaves out. */
function movementTraits(block: CoBlock, rules: CoRules): Trait[] {
  const changes = new Map<string, Weather[]>();
  // Only the weathers the rules give costs of their own can tell a change apart, plus clear.
  const weathers = WEATHERS.filter((w) => w === 'clear' || rules.weatherChart[w]);
  for (const w of weathers) {
    const kind = weatherMove(block, rules, w);
    if (kind) changes.set(kind, [...(changes.get(kind) ?? []), w]);
  }
  return [...changes].map(([kind, where]) => {
    const missing = weathers.filter((w) => !where.includes(w));
    const except = (kind === 'free' || kind === 'foot' || kind === 'other') && missing.length ? ` ${t('coInfo.moveExcept', { weather: missing.map((w) => t(`coInfo.weather.${w}`)).join(', ') })}` : '';
    return { id: `movement:${kind}`, text: t(`coInfo.movement.${kind}`) + except };
  });
}

/** One sentence per skill. */
function skillTraits(skill: CoSkill, rules: CoRules): Trait[] {
  const line = (text: string, id: string = skill): Trait[] => [{ id: `skill:${id}`, text }];
  switch (skill) {
    case 'terrainFirepower':
      // Dual Strike halves the terrain defense it adds to firepower; AW2 takes it whole (query.ts).
      return line(t('coInfo.skill.terrainFirepower', { n: rules.base === 'awds' ? 5 : 10 }));
    case 'snowFirepower': {
      const lines = line(t('coInfo.skill.snowFirepower', { n: 20 }));
      return (rules.fuelRate.snow ?? 1) > 1 ? [...lines, ...line(t('coInfo.skill.snowFuel'), 'snowFuel')] : lines;
    }
    case 'indirectDefense20':
    case 'indirectDefense40':
    case 'indirectDefense80':
      return line(t('coInfo.skill.indirectDefense', { n: Number(skill.slice('indirectDefense'.length)) }), 'indirectDefense');
    case 'hiddenHp':
    case 'deployFromCities':
    case 'counterFirst':
    case 'piercingVision':
    case 'doubleTerrain':
    case 'airFuelSaving':
    case 'damageToFunds':
    case 'fundsPerProperty':
      return line(t(`coInfo.skill.${skill}`));
    default:
      return [];
  }
}

/** AW1 and AW2 draw random weather with each CO's own chance added (weather.ts). */
function weatherChanceTraits(co: CoDef, rules: CoRules): Trait[] {
  if (rules.base === 'awds') return [];
  return (['rain', 'snow'] as const)
    .filter((w) => co.weatherChance?.[w])
    .map((w) => ({ id: `chance:${w}`, text: t(`coInfo.chance.${w}`, { n: co.weatherChance?.[w] ?? 0 }) }));
}

/** Everything that holds while the CO's block `index` is the active one (0 day to day, 1 power, 2 super power). */
export function coTraits(co: CoDef, index: 0 | 1 | 2, rules: CoRules): Trait[] {
  const block = co.blocks[index];
  const power = index > 0;
  return [
    ...(power && block.activate ? activationTraits(block.activate) : []),
    ...(power && block.unitBonus ? unitBonusTraits(block, rules) : []),
    ...(power ? powerBonusTraits(block, rules) : []),
    ...armyTraits(block),
    ...rowTraits(block, rules),
    ...economyTraits(block, rules),
    ...battleTraits(block),
    ...luckTraits(block, rules),
    ...movementTraits(block, rules),
    ...(block.skills ?? []).flatMap((skill) => skillTraits(skill, rules)),
    ...weatherChanceTraits(co, rules),
  ];
}

/** The units a line names: "All units", "Vehicles", or the list of the rows. */
function subjectNames(rows: StatRowKey[]): string {
  let left = rows;
  const names: string[] = [];
  if (rows.includes('all') || CLASS_ROWS.every((r) => rows.includes(r))) {
    left = rows.filter((r) => r !== 'all' && !CLASS_ROWS.includes(r));
    names.push(t('coInfo.subject.all'));
  } else if (rows.includes('directVehicle') && rows.includes('indirectVehicle')) {
    left = rows.filter((r) => r !== 'directVehicle' && r !== 'indirectVehicle');
    names.push(t('coInfo.subject.vehicles'));
  }
  names.push(...left.map((r) => t(`coInfo.subject.${r}`)));
  const list = names.join(', ');
  return list.charAt(0).toUpperCase() + list.slice(1);
}

/** The traits as lines, the units that get the same thing sharing one. */
export function traitLines(traits: readonly Trait[]): string[] {
  const groups = new Map<string, StatRowKey[]>();
  const order: (string | Trait)[] = [];
  for (const trait of traits) {
    if (!trait.subject) order.push(trait);
    else {
      const rows = groups.get(trait.text);
      if (rows) rows.push(trait.subject);
      else {
        groups.set(trait.text, [trait.subject]);
        order.push(trait.text);
      }
    }
  }
  return order.map((o) => (typeof o === 'string' ? t('coInfo.line', { subject: subjectNames(groups.get(o) ?? []), effect: o }) : o.text));
}

export interface PowerText {
  /** What the power brings or changes. */
  changed: string[];
  /** Day-to-day traits still holding. */
  kept: string[];
  /** Day-to-day traits its block does not have. */
  gone: string[];
}

/** A power's block read against the day to day: it replaces it entirely while it runs. */
export function powerText(co: CoDef, index: 1 | 2, rules: CoRules): PowerText {
  const day = coTraits(co, 0, rules);
  const power = coTraits(co, index, rules);
  const same = (a: Trait, list: Trait[]) => list.some((b) => b.id === a.id && b.text === a.text);
  return {
    changed: traitLines(power.filter((x) => !same(x, day))),
    kept: traitLines(power.filter((x) => same(x, day))),
    gone: traitLines(day.filter((x) => !power.some((y) => y.id === x.id))),
  };
}

/** AW1 and AW2 multiply the army-wide firepower (AW1 the defense too) with the unit rows instead of adding them (combat.ts). */
export function compounds(co: CoDef, index: 0 | 1 | 2, rules: CoRules): boolean {
  if (rules.base === 'awds') return false;
  const block = co.blocks[index];
  const money = index > 0 && block.calcBonus === 'MoneyMultiplier';
  // AW1's powers carry their bonus in the army-wide values; AW2's add defense only, which adds up.
  const stats = rules.base === 'aw1' ? (['firepower', 'defense'] as const) : (['firepower'] as const);
  return stats.some((stat) => (block[stat] || (stat === 'firepower' && money)) && Object.values(block.stats ?? {}).some((row) => row[stat]));
}

/** Dual Strike's pair: what `co` gets with `partner` behind it (query.ts, tagFirepower and tagStars). */
export function tagLines(co: CoDef, partner: CoDef): string[] {
  if (partner.game !== co.game) return [];
  const lines: string[] = [];
  const firepower = co.tag?.firepower?.[partner.id] ?? 0;
  const stars = co.tag?.stars?.[partner.id] ?? 0;
  if (firepower) lines.push(t('coInfo.tagFirepower', { co: coName(partner.id), n: signed(firepower) }));
  if (stars) lines.push(t('coInfo.tagLuck', { co: coName(partner.id), n: stars * 5 }));
  return lines;
}
