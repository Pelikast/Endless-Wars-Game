/** The words of the setup window's lines (pure): each line's label and value. */
import { bugFixGroupState } from '@awm/engine';
import { rowValue, type SetupDraft, type SetupRow } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel } from '../../names.js';
import { bugFixesValue, bugName, bugSwitchValue } from './bug-fixes.js';
import { matchRuleLabel, matchRuleValue } from './match-rules.js';

const LABELS = { level: 'home.level', difficulty: 'setup.difficulty', co: 'setup.co', tag: 'home.tagCo', myTag: 'home.tagCo', custom: 'setup.customise', fixBugs: 'setup.fixBugs', luckLock: 'setup.luckLock' };

const army = (d: SetupDraft, player: number) => armyName(d.map.players[player]?.army ?? '');

/**
 * The army's name labels its first line (who plays it). On the first page the first of the player's CO lines
 * is "Your CO"; an ally whose CO is free too is named (`rows`: the lines of the page).
 */
export function rowLabel(d: SetupDraft, row: SetupRow, rows: readonly SetupRow[]): string {
  if (row.kind === 'who') return army(d, row.player);
  if (row.kind === 'myCo') return rows.find((r) => r.kind === 'myCo')?.player === row.player ? t('setup.yourCo') : army(d, row.player);
  if (row.kind === 'bugFix') return bugName(row.group, d.base);
  if (row.kind === 'rule') return matchRuleLabel(row.rule);
  return t(LABELS[row.kind]);
}

/** `changed`: whether the custom page holds a change, which its line on the first page says. */
export function valueLabel(d: SetupDraft, row: SetupRow, changed: boolean): string {
  const v = rowValue(d, row);
  switch (row.kind) {
    case 'who':
      return t(`home.${v}`);
    case 'level':
    case 'difficulty':
      return t(`aiLevels.${v}`);
    case 'co':
    case 'myCo':
      return v ? coLabel(v) : t('home.noCo');
    case 'tag':
    case 'myTag':
      return v ? coLabel(v) : t('home.noTag');
    case 'custom':
      return t(changed ? 'setup.changed' : 'setup.original');
    case 'rule':
      return d.rules ? matchRuleValue(d.rules, row.rule) : '';
    case 'fixBugs':
      return bugFixesValue(d.fixBugs, d.base);
    case 'bugFix':
      return bugSwitchValue(bugFixGroupState(d.fixBugs, row.group, d.base));
    case 'luckLock':
      return t(`setup.${v}`);
  }
}
