/**
 * The submenu of the original games' bugs, one switch per group of bugs of the rules' game: the words for a
 * group, what the line leading to it says, and the submenu as a form (the maps' pages; the setup window
 * draws the same lines among its own).
 */
import { bugFixGroupsOf, bugFixGroupState, type BugFixes, type BugFixGroup, type BugFixId, type GameId } from '@awm/engine';
import { fixedBugGroups } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { formButton, paraLine, type FormLine, type FormSpec } from '../widgets/form.js';

/** AW2 has only part of some groups' bugs: the words that would not be true of it have its own. */
export const bugName = (group: BugFixGroup, base: GameId): string => t(base === 'aw2' && group === 'army' ? `bugFix.namesAw2.${group}` : `bugFix.names.${group}`);

export const bugHelp = (group: BugFixGroup, base: GameId): string => t(base === 'aw2' ? `bugFix.helpAw2.${group}` : `bugFix.help.${group}`);

/** What a group's switch says: the game as it was, these bugs fixed (On / Off would not say which is which), or partly. */
export const bugSwitchValue = (state: ReturnType<typeof bugFixGroupState>): string => t({ off: 'setup.bugsOriginal', on: 'bugFix.fixed', partial: 'bugFix.partly' }[state]);

/** The names of the groups that are on under `base`'s rules, in the screen's order, a partly fixed one said so. */
export const bugNames = (fixBugs: BugFixes | undefined, base: GameId): string[] =>
  fixedBugGroups(fixBugs, base).map((group) => {
    const name = bugName(group, base);
    return bugFixGroupState(fixBugs, group, base) === 'partial' ? t('bugFix.partlyNamed', { name }) : name;
  });

/** The value of the line that leads to the submenu: the original, or how many of the game's groups are on. */
export function bugFixesValue(fixBugs: BugFixes | undefined, base: GameId): string {
  const n = fixedBugGroups(fixBugs, base).length;
  return n ? t('bugFix.count', { n, total: bugFixGroupsOf(base).length }) : t('setup.bugsOriginal');
}

/** The line that leads to the submenu from a form. */
export const bugFixesLine = (id: string, fixBugs: BugFixes | undefined, base: GameId): FormLine => ({ kind: 'pick', id, label: t('setup.fixBugs'), value: bugFixesValue(fixBugs, base), opens: true, tap: true });

const SWITCH = 'fix-';

/** The group whose switch a line's id names, if any. */
export const groupOfLine = (id: string, base: GameId): BugFixGroup | undefined => bugFixGroupsOf(base).find((group) => id === `${SWITCH}${group}`);

/** The submenu as a form: the note on the two leaderboards, a switch per group with its help, and Back. */
export function bugFixesSpec(chosen: readonly BugFixId[], base: GameId): FormSpec {
  const switches = bugFixGroupsOf(base).map((group): FormLine => ({
    kind: 'pick',
    id: `${SWITCH}${group}`,
    label: bugName(group, base),
    value: bugSwitchValue(bugFixGroupState(chosen, group, base)),
    note: bugHelp(group, base),
    tap: true,
  }));
  return {
    title: t('bugFix.title'),
    lines: [paraLine(t('bugFix.note')), ...switches],
    buttons: [formButton('done', t('mainMenu.back'), true)],
    focus: switches[0]?.kind === 'pick' ? switches[0].id : 'done',
  };
}
