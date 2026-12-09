import { canUsePower, canUseTagPower, isProperty, playerAt, powerCost, tagPartnerCost, type Action } from '@awm/engine';
import { frontCoIs, visibleEnemies, type Turn } from './context.js';

/**
 * AiPlayer_TryUsePower (ai_power.c) and the CO hooks (ai_power_check.c):
 * the Super Power as soon as it is ready and the CO's hook agrees, the CO
 * Power only while the meter is not too close to the Super and the draw
 * allows it. Checked three times a turn, against the roll of the last unit
 * a phase took (the original never draws for these checks: the first one
 * reads a roll left from before, the turn stream's here).
 */

const CO_POWER = 1;
const SUPER = 2;

interface PowerCheck {
  /** Table index of the check (2, 8, 26; fog: 2, 8, 31). */
  index: number;
  /** The turn's first check (AiTurn_IsPhase3). */
  first: boolean;
  /** The turn's last check (Eagle's Lightning Strike waits for it). */
  last: boolean;
}

const ownsFactory = (t: Turn) => t.s.tiles.some((tile) => tile.owner === t.me && (tile.terrain === 'base' || tile.terrain === 'airport' || tile.terrain === 'port'));

/** AiPowerCheck_EnemiesOnProperties (Kindle): enough enemies stand on properties. */
function enemiesOnProperties(t: Turn): boolean {
  const enemies = visibleEnemies(t).filter((u) => u.type !== 'oozium');
  const on = enemies.filter((u) => {
    const terrain = t.s.tiles[u.y * t.s.width + u.x]!.terrain;
    return isProperty(terrain) && terrain !== 'silo';
  }).length;
  return on > 0 && (on * 5 >= enemies.length || on >= 5);
}

/** The CO's hook: may the AI use a power of this kind at this check? */
function hookAllows(t: Turn, check: PowerCheck, kind: number): boolean {
  const { s } = t;
  const p = playerAt(s, t.me);
  switch (t.profile.hook) {
    case 'firstCheck':
      return check.first;
    case 'always':
      return true;
    case 'andy':
      return check.first && s.units.some((u) => u.owner === t.me && u.carriedBy === null && u.hp < 91);
    case 'olaf':
      return s.weather !== 'snow' || kind === SUPER;
    case 'sonja':
      return (kind === SUPER || t.fog) && check.first;
    case 'drake':
      return t.fog || kind !== SUPER || !check.first;
    case 'colin':
      return kind === CO_POWER ? ownsFactory(t) : check.first;
    case 'sasha':
      return (kind === SUPER && check.first) || (p.funds >= 30000 && s.players.some((o) => o.team !== p.team && !o.defeated && o.charge > p.charge));
    case 'eagle':
      return check.last;
    case 'hachi':
      if (ownsFactory(t)) return true;
      return kind === SUPER && (check.first || s.tiles.some((tile, i) => tile.terrain === 'city' && tile.owner === t.me && !s.units.some((u) => u.carriedBy === null && u.y * s.width + u.x === i)));
    case 'kindle':
      return kind === SUPER ? check.first : enemiesOnProperties(t);
    case 'none':
      return false;
  }
}

/** The power to use at this check, or null. */
export function tryUsePower(t: Turn, check: PowerCheck): Action | null {
  const { s, rules, me } = t;
  const p = playerAt(s, me);
  if (!p.co || p.powerState !== 'none') return null;
  const [pctSolo = 0, rollSolo = 0, pctTag = 0, rollTag = 0, tagChargePct = 0, tagRoll = 0] = t.profile.power;
  const draw = t.lastRoll;
  const partner = p.tag;
  const partnerReady = !!partner && partner.charge >= tagPartnerCost(s, rules, me) && tagPartnerCost(s, rules, me) > 0;
  if (partner && canUseTagPower(s, rules, me)) return hookAllows(t, check, SUPER) ? { type: 'tagPower' } : null;
  if (frontCoIs(t, 'colin') && canUsePower(s, rules, me, 'power') && hookAllows(t, check, CO_POWER)) return { type: 'power', which: 'power' };
  if (canUsePower(s, rules, me, 'superPower')) {
    if (partner) {
      // Saving for a tag: wait while the partner's meter is filling.
      if (Math.trunc((partner.charge * 100) / Math.max(1, tagPartnerCost(s, rules, me))) > tagChargePct || draw > tagRoll) return null;
    }
    if (hookAllows(t, check, SUPER)) return { type: 'power', which: 'superPower' };
  }
  if (!canUsePower(s, rules, me, 'power') || partnerReady) return null;
  const coCost = powerCost(s, rules, me, 'power');
  const superCost = powerCost(s, rules, me, 'superPower');
  const pct = partner ? pctTag : pctSolo;
  // Too close to the Super: save for it (no Super: nothing to save for).
  if (superCost > 0 && p.charge > coCost + Math.trunc(((superCost - coCost) * pct) / 100)) return null;
  if (draw >= (partner ? rollTag : rollSolo)) return null;
  return hookAllows(t, check, CO_POWER) ? { type: 'power', which: 'power' } : null;
}

/** AiCo_TagRank: which CO of a pair the AI would rather have in front when their meters tie. */
function tagRank(t: Turn, id: string): number {
  const factory = ownsFactory(t);
  switch (id.slice(id.indexOf(':') + 1)) {
    case 'kanbei':
      return factory ? 0 : 2;
    case 'max':
      return 1;
    case 'sonja':
      return t.fog ? 3 : 2;
    case 'sami':
      return 4;
    case 'grit':
      return 5;
    case 'hachi':
      return factory ? 6 : 2;
    case 'colin':
      return factory ? 7 : 2;
    default:
      return 2;
  }
}

/**
 * AiTurn_RunPowerStep with no tag power running (AiCo_FrontCloserToSuper):
 * swap the pair, which ends the turn, when the front CO is nearer its Super
 * than the partner (on a tie, or both meters empty, by rank). The original
 * reads literally so: it hands the front to the CO farther from its Super.
 */
export function wantsTagSwap(t: Turn): boolean {
  const { s, rules, me } = t;
  const p = playerAt(s, me);
  if (!p.co || !p.tag || p.powerState !== 'none' || p.tagHalf !== null) return false;
  const front = powerCost(s, rules, me, 'superPower') - p.charge;
  const back = tagPartnerCost(s, rules, me) - p.tag.charge;
  if (front === back || (p.charge === 0 && p.tag.charge === 0)) return tagRank(t, p.co.id) < tagRank(t, p.tag.co.id);
  return front < back;
}
