import { hasSkill, playerAt, shownHp, type GameState, type Unit } from '@awm/engine';

/**
 * The hidden-HP skill (Sonja's `hiddenHp`): her units' hit points are hidden from every other team,
 * fog or not. Dual Strike reads it with no fog test anywhere: the map icon (`map_view_draw_unit_tile.c`,
 * `UnitIcon_DrawEntries`) draws `BADGE_HIDDEN_HP` in place of the HP digit, even at full HP, for a
 * viewer whose side lacks the vision bit; the info panel (`info_panel_draw.c`) does the same when the
 * current player's team differs from the owner's. Only what the screen shows: the rules are untouched.
 */
export function hpHidden(s: GameState, owner: number, viewerTeam: number): boolean {
  return playerAt(s, owner).team !== viewerTeam && hasSkill(s, owner, 'hiddenHp');
}

/** A unit's hit points as the viewer reads them: 1 to 10, or "?" under the hidden-HP skill. */
export function hpText(s: GameState, u: Pick<Unit, 'owner' | 'hp'>, viewerTeam: number): string {
  return hpHidden(s, u.owner, viewerTeam) ? '?' : String(shownHp(u.hp));
}
