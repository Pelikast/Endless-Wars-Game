/**
 * How a ROM's series and missions read in a list (the campaign screen and the battle map chooser):
 * the rows, the title with its Normal / Hard switch, and the preview's texts.
 */
import type { MissionGroup, RomMission } from '@awm/rom';
import type { Series } from '../../game/campaign-list.js';
import { t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import { esc } from '../dom.js';
import type { ListRow } from '../widgets/list.js';
import type { PreviewText } from './preview.js';

/** A warning the player should see in the list: parts of the mission that do not play as in the game. */
export const warns = (m: RomMission): boolean => m.issues.some((i) => i.type === 'structures' || i.type === 'objectiveUnread');

/** One row per series: its name and number of missions. */
export const seriesRows = (series: Series[]): ListRow[] =>
  series.map((s) => ({ html: `<span class="ew-name">${esc(t(`rom.groups.${s.group}`))}</span><span class="ew-count">${s.count}</span>` }));

/** A mission's row: its number in the series, its name, a flag when it does not play as in the game; `tail` (html) ends it (a rank). */
export function missionRow(m: RomMission, i: number, tail = ''): ListRow {
  const flag = warns(m) || !m.playable ? '<span class="ew-flag">!</span>' : '';
  return {
    html: `<span class="ew-num">${String(i + 1).padStart(2, '0')}</span><span class="ew-name">${esc(m.name)}</span>${flag}${tail}`,
    cls: `mapcard${m.playable ? '' : ' off'}`,
  };
}

/** The title of a series' missions: its name, with the Normal / Hard switch when it has both (`hard`: the one shown). */
export function missionsTitleHtml(group: MissionGroup, hasHard: boolean, hard: boolean): string {
  const name = esc(t(`rom.groups.${group}`));
  if (!hasHard) return name;
  const mode = esc(t(hard ? 'rom.hard' : 'setup.normal'));
  return `${name}<button class="ew-toggle${hard ? ' on' : ''}" data-cmd="toggle" aria-label="${esc(t('setup.difficulty'))}"><i class="ew-arr l"></i>${mode}<i class="ew-arr"></i></button>`;
}

/** A mission's name, chapter and marks (hard, fog, not playable) for the preview. */
export function missionPreviewText(m: RomMission): PreviewText {
  const marks = [m.hard ? t('rom.hard') : '', m.map.fog ? t('home.fog') : '', m.playable ? '' : t('rom.notPlayable')].filter(Boolean);
  return { name: m.name, ...(m.chapter ? { sub: armyName(m.chapter) } : {}), marks };
}

/** A series' name, number of missions and hard mark for the preview (drawn on its first mission's map). */
export const seriesPreviewText = (s: Series): PreviewText => ({
  name: t(`rom.groups.${s.group}`),
  sub: t('setup.count', { n: s.count }),
  marks: s.hard ? [t('setup.hardToo')] : [],
});
