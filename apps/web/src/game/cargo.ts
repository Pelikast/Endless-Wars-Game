/**
 * The units aboard a transport, as the screen may name them. The games hide an opponent's cargo under fog
 * (AW1 0x08025490, AW2 `sub_0802706C`, Dual Strike `UnitType_HidesCargo`, which counts rain as fog;
 * docs/research/README.md, "Fog: what an opponent's view shows"). An online view holds no hidden cargo.
 */
import { playerAt, unitById, type GameId, type GameState, type Unit } from '@awm/engine';

export function shownCargo(s: GameState, base: GameId, transport: Unit, viewerTeam: number): Unit[] {
  const hides = s.fog || (base === 'awds' && s.weather === 'rain');
  if (hides && playerAt(s, transport.owner).team !== viewerTeam) return [];
  return transport.cargo.flatMap((id) => unitById(s, id) ?? []);
}
