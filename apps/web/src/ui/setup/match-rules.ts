/** The words of the match rules of the setup window's custom page: each line's label and value. */
import type { MatchRule, MatchRules } from '../../game/match-rules.js';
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
