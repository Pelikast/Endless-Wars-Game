/** The words of the match rules' page of the setup window: each line's label and value, and the line leading to it. */
import type { MapDef } from '@awm/engine';
import { matchRulesChanged, type MatchRule, type MatchRules } from '../../game/match-rules.js';
import { t } from '../../i18n/index.js';

const LABELS: Record<MatchRule, string> = {
  fog: 'home.fog',
  weather: 'editor.weather',
  startingFunds: 'editor.startingFunds',
  fundsPerProperty: 'editor.fundsPerProperty',
  dayLimit: 'editor.dayLimit',
  captureLimit: 'editor.captureLimit',
  powers: 'rules.general.powers',
};

export const matchRuleLabel = (rule: MatchRule): string => t(LABELS[rule]);

const onOff = (on: boolean) => t(on ? 'setup.on' : 'setup.off');

export function matchRuleValue(rules: MatchRules, rule: MatchRule): string {
  switch (rule) {
    case 'fog':
    case 'powers':
      return onOff(rules[rule]);
    case 'weather':
      return t(`editor.weathers.${rules.weather}`);
    case 'startingFunds':
      return rules.startingFunds === null ? t('matchRules.byArmy') : String(rules.startingFunds);
    case 'fundsPerProperty':
      return String(rules.fundsPerProperty);
    case 'dayLimit':
    case 'captureLimit':
      return rules[rule] === null ? onOff(false) : String(rules[rule]);
  }
}

/** The value of the line that leads to the page. */
export const matchRulesValue = (map: MapDef, rules: MatchRules): string => t(matchRulesChanged(map, rules) ? 'matchRules.changed' : 'matchRules.mapOwn');
