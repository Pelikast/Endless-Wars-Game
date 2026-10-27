import { describeCustomRules, type RuleChange, type Ruleset, type UnitTypeId } from '@awm/engine';
import { t } from '../i18n/index.js';
import { coLabel, terrainName, unitName } from '../names.js';

/** Plain-language lines for the "rules of this map" screen. */
export interface RulesSummary {
  game: string;
  custom: boolean;
  sections: { title: string; lines: string[] }[];
  /** Units taken from another game than the base one ("Neotank: Dual Strike"). */
  origins: string[];
}

function value(v: RuleChange['from'], c: RuleChange): string {
  if (v === null) return t(c.section === 'general' && c.field === 'luck' ? 'rules.coLuck' : 'rules.byDefault');
  if (typeof v === 'boolean') return t(v ? 'rules.yes' : 'rules.no');
  if (c.section === 'unit' && c.field === 'moveType') return t(`moveTypes.${v}`);
  if (c.section === 'move' && v === -1) return t('rules.impassable');
  if (c.section === 'damage') return `${v} %`;
  return String(v);
}

function label(c: RuleChange): string {
  switch (c.section) {
    case 'general':
      return t(`rules.general.${c.field}`);
    case 'unit':
      return `${unitName(c.subject)}, ${t(`rules.unitField.${c.field}`)}`;
    case 'damage': {
      const [weapon, target] = c.field.split('.') as [string, string];
      return t('rules.damage', { unit: unitName(c.subject), target: unitName(target), weapon: t(`rules.${weapon}`) });
    }
    case 'terrain':
      return `${terrainName(c.subject)}, ${t(`rules.terrainField.${c.field}`)}`;
    case 'move':
      return t('rules.move', { type: t(`moveTypes.${c.subject}`), terrain: terrainName(c.field) });
    case 'co': {
      const parts = c.field.split('.');
      if (parts[0] !== 'blocks') return `${coLabel(c.subject)}, ${t(`rules.coField.${c.field}`)}`;
      const block = t(`rules.blocks.${parts[1]}`);
      const field = parts[2] === 'stats' ? `${t(`rules.coField.${parts[4]}`)} ${t(`unitClasses.${parts[3]}`)}` : t(`rules.coField.${parts[2]}`);
      return `${coLabel(c.subject)}, ${field} (${block})`;
    }
  }
}

export function summarizeRules(rules: Ruleset, exact: Ruleset): RulesSummary {
  const game = t(`games.${rules.base}`);
  const changes = rules.choice.custom ? describeCustomRules(exact, rules.choice.custom) : [];
  const order: RuleChange['section'][] = ['general', 'unit', 'damage', 'terrain', 'move', 'co'];
  const sections = order
    .map((sec) => ({
      title: t(`rules.sections.${sec}`),
      lines: changes.filter((c) => c.section === sec).map((c) => t('rules.change', { label: label(c), from: value(c.from, c), to: value(c.to, c) })),
    }))
    .filter((s) => s.lines.length);
  const origins = (Object.entries(rules.units) as [UnitTypeId, { from: string }][])
    .filter(([, u]) => u.from !== rules.base)
    .map(([type, u]) => `${unitName(type)} : ${t(`games.${u.from}`)}`);
  return { game, custom: rules.custom, sections, origins };
}
