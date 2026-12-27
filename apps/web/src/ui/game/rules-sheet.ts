/** The "rules of this map" text, in a game's window and in the mission setup window. */
import type { GameState } from '@awm/engine';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { bugNames } from '../setup/bug-fixes.js';
import { summarizeRules } from '../rules-text.js';

type RulesArgs = Parameters<typeof summarizeRules>;

/** The rules of a map without a close button (the setup window has its own). */
export function rulesBodyHtml(rules: RulesArgs[0], exact: RulesArgs[1]): string {
  const sum = summarizeRules(rules, exact);
  const badge = sum.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : `<span class="badge">${esc(t('home.exactRules'))}</span>`;
  let html = `<h2>${esc(t('rules.title'))} ${badge}</h2><p>${esc(t(sum.custom ? 'rules.custom' : 'rules.exact', { game: sum.game }))}</p>`;
  for (const sec of sum.sections) html += `<h3>${esc(sec.title)}</h3><ul>${sec.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  if (sum.origins.length) html += `<h3>${esc(t('rules.units'))}</h3><ul>${sum.origins.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  return html;
}

/** The options of a game that its rules sheet says, one line each. */
type GameOptions = Pick<GameState, 'fixBugs' | 'luckLockOff'>;

/** The rules sheet of a game: the mission's objectives (`objectives`, HTML), a line per option in force, the rules, and Close. */
export function rulesSheetHtml(objectives: string, rules: RulesArgs[0], exact: RulesArgs[1], options: GameOptions = {}): string {
  const fixed = bugNames(options.fixBugs, rules.base);
  const notes = [fixed.length ? t('rules.bugsFixed', { list: fixed.join(', ') }) : null, options.luckLockOff ? t('rules.luckLockOff') : null];
  const variant = notes.map((note) => (note ? `<p class="gm-note">${esc(note)}</p>` : '')).join('');
  return `<div class="gm-screen" data-cmd="closeModal"><div class="gm-win gm-sheet gm-rules" role="dialog" aria-label="${esc(t('rules.title'))}"><div class="gm-sheetbody">${objectives}${variant}${rulesBodyHtml(rules, exact)}</div>
    <div class="gm-row"><button class="gm-cmd primary" data-cmd="closeModal">${esc(t('rules.close'))}</button></div></div></div>`;
}
