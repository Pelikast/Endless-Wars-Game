/** A CO's sheet: who they are, then what holds day to day, during the CO Power and during the Super CO Power. */
import type { CoDef } from '@awm/engine';
import { t } from '../i18n/index.js';
import { coName } from '../names.js';
import { coTraits, compounds, powerText, tagLines, traitLines, type CoRules } from './co-text.js';
import { esc } from './dom.js';

/** Who the sheet is about, beyond the CO's data. */
export interface CoHead {
  /** The CO's face from the kits read on this device; null: their initial. */
  portrait: string | null;
  /** The line under the name (army, game). */
  sub: string;
  /** The army's colour. */
  color?: string;
}

/** The portrait, the name and the line under it. */
export function coHeadHtml(co: CoDef, head: CoHead): string {
  const face = head.portrait
    ? `<img class="co-face" src="${head.portrait}" alt="">`
    : `<span class="co-face" aria-hidden="true">${esc(coName(co.id).charAt(0))}</span>`;
  const color = head.color ? ` style="--army:${head.color}"` : '';
  return `<div class="co-head"${color}>${face}<span class="co-who"><b>${esc(coName(co.id))}</b><span class="co-sub">${esc(head.sub)}</span></span></div>`;
}

/** A power's cost in stars, as on the meter: the Super CO Power's stars past the CO Power's are the big ones. */
function starsHtml(n: number, small: number): string {
  const cells = Array.from({ length: n }, (_, i) => `<i${i < small ? '' : ' class="big"'}></i>`).join('');
  return `<span class="co-stars" role="img" aria-label="${esc(t('coInfo.stars', { n }))}">${cells}</span>`;
}

const listHtml = (lines: string[]) => `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;

const sectionHtml = (title: string, stars: string, body: string) => `<section class="co-section"><h3>${esc(title)}${stars}</h3>${body}</section>`;

/** Under AW1 and AW2 the army-wide figures multiply the unit ones: said where both show. */
const compoundNote = (co: CoDef, index: 0 | 1 | 2, rules: CoRules) =>
  compounds(co, index, rules) ? `<p class="co-note">${esc(t(rules.base === 'aw1' ? 'coInfo.compoundsBoth' : 'coInfo.compoundsFirepower'))}</p>` : '';

function powerHtml(co: CoDef, index: 1 | 2, rules: CoRules): string {
  const { changed, kept, gone } = powerText(co, index, rules);
  const stars = starsHtml(index === 1 ? co.powerStars : co.superStars, index === 1 ? co.powerStars : co.powerStars || co.superStars);
  const also = kept.length ? `<p class="co-note">${esc(t('coInfo.kept', { list: kept.join(' · ') }))}</p>` : '';
  const not = gone.length ? `<p class="co-note">${esc(t('coInfo.gone', { list: gone.join(' · ') }))}</p>` : '';
  const main = changed.length ? listHtml(changed) : `<p>${esc(t('coInfo.noExtra'))}</p>`;
  return sectionHtml(t(index === 1 ? 'hud.power' : 'hud.superPower'), stars, main + also + not + compoundNote(co, index, rules));
}

/**
 * The sections under the head, from the rules' data. `partner`: Dual Strike's other CO of the army,
 * for what the pair gives.
 */
export function coSectionsHtml(co: CoDef, rules: CoRules, partner?: CoDef): string {
  const day = traitLines(coTraits(co, 0, rules));
  const pair = partner ? tagLines(co, partner) : [];
  let html = sectionHtml(t('coInfo.day'), '', (day.length ? listHtml(day) : `<p>${esc(t('coInfo.none'))}</p>`) + compoundNote(co, 0, rules));
  if (co.powerStars) html += powerHtml(co, 1, rules);
  if (co.superStars) html += powerHtml(co, 2, rules);
  if (pair.length) html += sectionHtml(t('coInfo.tag'), '', listHtml(pair));
  if (!rules.general.powers) html += `<p class="co-note">${esc(t('coInfo.powersOff'))}</p>`;
  return html;
}
