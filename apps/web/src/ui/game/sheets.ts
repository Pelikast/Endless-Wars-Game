/** The windows over the board: a tile's info sheet, the mission's objectives, the turn screen between two players. */
import { attackRange, isProperty, shownHp, structureCovers, structureStats, tileAt, unitStats, type GameState, type StructureState, type Unit } from '@awm/engine';
import { visibleUnitAt } from '@awm/ai';
import { shownCargo } from '../../game/cargo.js';
import { t } from '../../i18n/index.js';
import { armyName, terrainName, unitName } from '../../names.js';
import { hpText } from '../../game/hidden-hp.js';
import { esc } from '../dom.js';
import { hasOwnGoals, objectiveLines } from '../objectives.js';
import { iconHtml, statHtml } from './icons.js';
import { playerAt, type GameView } from './view.js';

/** A line of a sheet's table: the name in the dim colour, the value in the paper one. */
const row = (key: string, value: string | number) => `<tr><th>${esc(t(key))}</th><td>${esc(value)}</td></tr>`;

/** A section of a sheet: an army's colour along its head, a picture, a name and a line under it. */
function sectionHtml(head: { name: string; sub?: string; color?: string; picture?: string }, body: string): string {
  const pic = head.picture ? `<img class="gm-pic" src="${head.picture}" alt="">` : '';
  const sub = head.sub ? `<span class="gm-sub">${esc(head.sub)}</span>` : '';
  return `<section class="gm-section"${head.color ? ` style="--army:${head.color}"` : ''}><h2 class="gm-head">${pic}<span><b>${esc(head.name)}</b>${sub}</span></h2><table>${body}</table></section>`;
}

function structureHtml(v: GameView, s: GameState, st: StructureState): string {
  const stats = structureStats(v.ctrl.session.rules, st.type);
  const owner = st.owner !== null ? armyName(playerAt(s, st.owner).army) : t('info.neutral');
  let body = row('structures.owner', owner);
  if (st.destroyed) body += row('structures.state', t('structures.destroyed'));
  else {
    body += row('structures.hp', st.maxHp ? `${shownHp(st.hp)} / ${shownHp(st.maxHp)}` : t('structures.indestructible'));
    if (stats.damage) {
      // Owner turns left before it fires (it counts down at the start of each).
      const left = st.countdown <= 0 ? st.interval : st.countdown;
      body += row('structures.damage', `${shownHp(stats.damage)} ${t('structures.hpUnit')}`);
      body += row('structures.nextShot', left <= 1 ? t('structures.nextTurn') : t('structures.inTurns', { n: left }));
      body += row('structures.firesOn', st.type === 'volcano' ? armyName(playerAt(s, 0).army) : owner);
    }
    if (stats.heal) body += row('structures.heal', `+${stats.heal} ${t('structures.hpUnit')} (${t('structures.radius', { n: stats.healRange ?? 0 })})`);
  }
  return sectionHtml({ name: t(`structures.${st.type}`), sub: t(`structures.about.${st.type}`), ...(st.owner !== null ? { color: v.color(st.owner) } : {}) }, body);
}

/** A unit aboard: its picture and name, then its HP, fuel and ammunition. */
function carriedHtml(v: GameView, u: Unit): string {
  const { session } = v.ctrl;
  const st = unitStats(session.rules, u.type);
  const stats = statHtml('hp', t('info.hp'), hpText(session.state, u, session.viewerTeam())) + statHtml('fuel', t('info.fuel'), u.fuel) + (st.ammo ? statHtml('ammo', t('info.ammo'), u.ammo) : '');
  return `<li><img class="gm-pic" src="${v.picture(u.type, u.owner)}" alt=""><span><span>${esc(unitName(u.type))}</span><span class="gm-line">${stats}</span></span></li>`;
}

/** The unit seen on tile (x, y): its supplies, move, range, price and cargo. */
function unitHtml(v: GameView, x: number, y: number): string {
  const { session } = v.ctrl;
  const s = session.state;
  const rules = session.rules;
  const u = visibleUnitAt(s, session.view(), x, y);
  if (!u) return '';
  const st = unitStats(rules, u.type);
  const [minR, maxR] = attackRange(s, rules, u);
  const cargo = shownCargo(s, rules.base, u, session.viewerTeam());
  const body =
    row('info.hp', `${hpText(s, u, session.viewerTeam())} / 10`) +
    row('info.fuel', `${u.fuel} / ${st.fuel}`) +
    (st.ammo ? row('info.ammo', `${u.ammo} / ${st.ammo}`) : '') +
    row('info.move', `${st.move} (${t(`moveTypes.${st.moveType}`)})`) +
    row('info.vision', st.vision) +
    (st.maxRange ? row('info.range', minR === maxR ? `${maxR}` : `${minR}–${maxR}`) : '') +
    row('info.cost', v.num.format(st.cost)) +
    row('info.from', t(`games.${rules.units[u.type]?.from}`)) +
    (cargo.length ? `<tr><th>${esc(t('info.cargo'))}</th><td><ul class="gm-aboard">${cargo.map((c) => carriedHtml(v, c)).join('')}</ul></td></tr>` : '');
  return sectionHtml({ name: unitName(u.type), sub: armyName(playerAt(s, u.owner).army), color: v.color(u.owner), picture: v.picture(u.type, u.owner) }, body);
}

/** The terrain of tile (x, y): defence, and owner and capture points of a property. */
function terrainHtml(v: GameView, x: number, y: number): string {
  const { session } = v.ctrl;
  const s = session.state;
  const tile = tileAt(s, x, y);
  const stars = session.rules.terrains[tile.terrain]?.defenseStars ?? 0;
  const owner = tile.owner !== null ? armyName(playerAt(s, tile.owner).army) : t('info.neutral');
  const defense = `<tr><th>${esc(t('info.defense'))}</th><td><span class="gm-stars" aria-label="${stars}">${stars ? iconHtml('star').repeat(stars) : iconHtml('nostar')}</span></td></tr>`;
  const property = isProperty(tile.terrain) ? row('info.owner', owner) + row('info.capture', `${tile.capturePoints} / ${session.rules.general.capturePoints}`) : '';
  return sectionHtml({ name: terrainName(tile.terrain), ...(tile.owner !== null ? { color: v.color(tile.owner) } : {}) }, defense + property);
}

/** The mission's objectives for `team` (nothing on a map without any, unless `always`). */
export function objectivesHtml(v: GameView, team: number, always = false): string {
  const map = v.ctrl.session.setup.map;
  if (!always && !hasOwnGoals(map)) return '';
  const items = objectiveLines(map, team).map((l) => `<li>${esc(l)}</li>`).join('');
  return `<section class="gm-objectives"><h2 class="gm-title">${esc(t('objectives.title'))}</h2><ul>${items}</ul></section>`;
}

/** The team the info and rules sheets speak to: the person playing (the first one on a shared device). */
export function viewerTeam(s: GameState): number {
  return (s.players.find((p) => !p.ai) ?? playerAt(s, 0)).team;
}

/**
 * The info sheet of tile (x, y) (long press, right click, Y, or a tap on the tile card): the unit,
 * the structure and the terrain there, the mission's objectives, then the unit's damage page, the
 * map's rules and Close.
 */
export function infoHtml(v: GameView, x: number, y: number): string {
  const s = v.ctrl.session.state;
  const st = s.structures.find((o) => structureCovers(o, x, y));
  const unit = unitHtml(v, x, y);
  const body = unit + (st ? structureHtml(v, s, st) : '') + terrainHtml(v, x, y) + objectivesHtml(v, viewerTeam(s), true);
  const damage = unit ? `<button class="gm-cmd" data-cmd="damage">${esc(t('damage.title'))}</button>` : '';
  return `<div class="gm-screen info" data-cmd="closeInfo"><div class="gm-win gm-sheet" role="dialog" aria-label="${esc(t('hud.info'))}"><div class="gm-sheetbody">${body}</div>
    <div class="gm-row">${damage}<button class="gm-cmd" data-cmd="rules">${esc(t('menu.rules'))}</button><button class="gm-cmd primary" data-cmd="closeInfo">${esc(t('info.close'))}</button></div></div></div>`;
}

/** Between two people sharing the device: whose turn it is now, the day and the objectives; a tap starts it. */
export function turnHtml(v: GameView): string {
  const s = v.ctrl.session.state;
  const p = playerAt(s, s.current);
  return `<div class="gm-screen turn" data-cmd="dismiss" style="--army:${v.color(p.index)}"><div class="gm-win gm-turn" role="dialog">
    <h1>${esc(t('turn.title', { day: s.day }))}</h1><p class="gm-army">${esc(t('turn.player', { army: armyName(p.army) }))}</p>
    ${objectivesHtml(v, p.team)}
    <p class="gm-press">${esc(t('turn.tap'))}</p></div></div>`;
}
