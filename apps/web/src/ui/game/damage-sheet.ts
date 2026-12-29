/** The damage page of a unit type: what it deals to every unit of the game, and what each deals to it. */
import { chartWeapon, UNIT_TYPES, type Ruleset, type UnitTypeId } from '@awm/engine';
import { t } from '../../i18n/index.js';
import { unitName } from '../../names.js';
import { esc } from '../dom.js';

type Hit = ReturnType<typeof chartWeapon>;

export interface DamageRow {
  type: UnitTypeId;
  dealt: Hit;
  taken: Hit;
}

/** The charts of the game's rules in percent, before CO, terrain, HP and luck; one row per unit of the rules. */
export function damageRows(rules: Ruleset, type: UnitTypeId): DamageRow[] {
  const loaded = (u: UnitTypeId) => (rules.units[u]?.ammo ?? 0) > 0;
  return UNIT_TYPES.filter((u) => rules.units[u]).map((other) => ({
    type: other,
    dealt: chartWeapon(rules, type, other, loaded(type)),
    taken: chartWeapon(rules, other, type, loaded(other)),
  }));
}

/** A chart value, starred when the secondary weapon deals it; a dash when the target cannot be hit. */
function cell(hit: Hit): string {
  if (!hit) return '<td class="none">–</td>';
  const second = hit.weapon === 'secondary' ? `<sup aria-label="${esc(t('damage.secondWeapon'))}">*</sup>` : '';
  return `<td>${hit.chart}${second}</td>`;
}

/** The window's content: the unit's name, what the figures are (always in sight), and the table. */
export function damageSheetHtml(rules: Ruleset, type: UnitTypeId, picture: (u: UnitTypeId) => string): string {
  const rows = damageRows(rules, type);
  const armed = rows.some((r) => r.dealt);
  const body = rows
    .map((r) => `<tr><th scope="row"><span><img class="gm-pic" src="${picture(r.type)}" alt="">${esc(unitName(r.type))}</span></th>${armed ? cell(r.dealt) : ''}${cell(r.taken)}</tr>`)
    .join('');
  const second = rows.some((r) => r.dealt?.weapon === 'secondary' || r.taken?.weapon === 'secondary');
  const head = `<tr><th scope="col">${esc(t('info.unit'))}</th>${armed ? `<th scope="col">${esc(t('damage.dealt'))}</th>` : ''}<th scope="col">${esc(t('damage.taken'))}</th></tr>`;
  const unarmed = armed ? '' : `<p class="gm-unarmed">${esc(t('damage.unarmed', { unit: unitName(type) }))}</p>`;
  return `<header class="gm-damagehead"><img class="gm-pic" src="${picture(type)}" alt=""><span><b>${esc(unitName(type))}</b><span class="gm-sub">${esc(t('damage.note'))}</span></span></header>
    <div class="gm-sheetbody">${unarmed}<table class="gm-damage"><thead>${head}</thead><tbody>${body}</tbody></table>
    ${second ? `<p class="gm-legend">* ${esc(t('damage.secondWeapon'))}</p>` : ''}</div>`;
}
