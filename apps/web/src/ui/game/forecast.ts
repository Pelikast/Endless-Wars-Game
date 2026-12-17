/** The damage forecast of an attack, as the games show it: each side's unit, HP and the damage it deals. */
import { forecastStructureDamage, shownHp, structureAt, unitById, type Unit } from '@awm/engine';
import { forecast, visibleUnitAt } from '@awm/ai';
import { t } from '../../i18n/index.js';
import { unitName } from '../../names.js';
import { hpText } from '../../game/hidden-hp.js';
import { esc } from '../dom.js';
import { iconHtml } from './icons.js';
import type { GameView } from './view.js';

/** Colour of a neutral structure's side. */
const NEUTRAL = '#a87850';

interface Side {
  name: string;
  hp: string;
  color: string;
  /** The unit's picture (none for a structure). */
  picture: string | null;
  label: string;
  value: string;
}

function sideHtml(s: Side): string {
  const pic = s.picture ? `<img class="gm-pic" src="${s.picture}" alt="">` : '';
  return `<div class="gm-side" style="--army:${s.color}"><span class="gm-sidehead">${pic}<b>${esc(s.name)}</b></span><span class="gm-stat">${iconHtml('hp')}${esc(s.hp)}</span><small>${esc(s.label)}</small><strong>${esc(s.value)}</strong></div>`;
}

/** Unit `unitId`, moved to (x, y), attacking what stands under the cursor; empty when nothing there can be hit. */
export function forecastHtml(v: GameView, unitId: number, x: number, y: number): string {
  const { session, cursor } = v.ctrl;
  const s = session.state;
  const u = unitById(s, unitId);
  if (!u) return '';
  const unitSide = (unit: Unit, label: string, value: string): Side => ({ name: unitName(unit.type), hp: hpText(s, unit, session.viewerTeam()), color: v.color(unit.owner), picture: v.picture(unit.type, unit.owner), label, value });
  const target = visibleUnitAt(s, session.view(), cursor[0], cursor[1], u.id);
  let sides: [Side, Side] | null = null;
  const st = target ? undefined : structureAt(s, cursor[0], cursor[1]);
  if (st) {
    const dmg = forecastStructureDamage(s, session.rules, { ...u, x, y }, st);
    sides = [
      unitSide(u, t('forecast.counter'), t('forecast.none')),
      { name: t(`structures.${st.type}`), hp: String(shownHp(st.hp)), color: st.owner !== null ? v.color(st.owner) : NEUTRAL, picture: null, label: t('forecast.damage'), value: `${shownHp(dmg)} ${t('structures.hpUnit')}` },
    ];
  } else if (target) {
    const f = forecast(s, session.rules, u, x, y, target);
    if (f) sides = [unitSide(u, t('forecast.counter'), f.counter === null ? t('forecast.none') : `${f.counter} %`), unitSide(target, t('forecast.damage'), `${f.damage} %`)];
  }
  if (!sides) return '';
  return `<div class="gm-forecast" role="group" aria-label="${esc(t('forecast.title'))}">${sideHtml(sides[0])}<i class="ew-arr" aria-hidden="true"></i>${sideHtml(sides[1])}</div>`;
}
