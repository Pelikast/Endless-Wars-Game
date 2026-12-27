/**
 * The submenu of the original games' bugs, one switch per bug of the rules' game: the words for a
 * bug, what the line leading to it says, and the submenu as a form (the maps' pages; the setup window
 * draws the same lines among its own).
 */
import { bugFixesOf, enabledBugFixes, type BugFixes, type BugFixId, type GameId } from '@awm/engine';
import { t } from '../../i18n/index.js';
import { formButton, paraLine, type FormLine, type FormSpec } from '../widgets/form.js';

export const bugName = (id: BugFixId): string => t(`bugFix.names.${id}`);

export const bugHelp = (id: BugFixId): string => t(`bugFix.help.${id}`);

/** What a bug's switch says: the game as it was, or this bug fixed (On / Off would not say which is which). */
export const bugSwitchValue = (on: boolean): string => t(on ? 'bugFix.fixed' : 'setup.bugsOriginal');

/** The names of the fixes that are on under `base`'s rules, in the table's order. */
export const bugNames = (fixBugs: BugFixes | undefined, base: GameId): string[] => enabledBugFixes(fixBugs, base).map(bugName);

/** The value of the line that leads to the submenu: the original, or how many of the game's fixes are on. */
export function bugFixesValue(fixBugs: BugFixes | undefined, base: GameId): string {
  const n = enabledBugFixes(fixBugs, base).length;
  return n ? t('bugFix.count', { n, total: bugFixesOf(base).length }) : t('setup.bugsOriginal');
}

/** The line that leads to the submenu from a form. */
export const bugFixesLine = (id: string, fixBugs: BugFixes | undefined, base: GameId): FormLine => ({ kind: 'pick', id, label: t('setup.fixBugs'), value: bugFixesValue(fixBugs, base), opens: true, tap: true });

const SWITCH = 'fix-';

/** The bug whose switch a line's id names, if any. */
export const bugOfLine = (id: string, base: GameId): BugFixId | undefined => bugFixesOf(base).find((fix) => id === `${SWITCH}${fix}`);

/** The submenu as a form: the note on the two leaderboards, a switch per bug with its help, and Back. */
export function bugFixesSpec(chosen: readonly BugFixId[], base: GameId): FormSpec {
  const switches = bugFixesOf(base).map((fix): FormLine => ({ kind: 'pick', id: `${SWITCH}${fix}`, label: bugName(fix), value: bugSwitchValue(chosen.includes(fix)), note: bugHelp(fix), tap: true }));
  return {
    title: t('bugFix.title'),
    lines: [paraLine(t('bugFix.note')), ...switches],
    buttons: [formButton('done', t('mainMenu.back'), true)],
    focus: switches[0]?.kind === 'pick' ? switches[0].id : 'done',
  };
}
