import type { SatelliteDef, SatelliteMoment } from '@awm/engine';
import { satelliteSceneCall } from './arm.js';
import { condBase, K_EVENT, K_TEST_FALSE, K_TEST_TRUE, LIST_ACTION, LIST_EVENT, LIST_TIMER, readScript, scriptGroups, scriptWinner, type DsCode, type ScriptGroup, type ScriptOpts } from './dsscript.js';

/**
 * Dual Strike's battle satellite, the Black Onyx of Crystal Calamity (docs/research/scripts-audit.md
 * § 5.3), found in a map's trigger groups: the timer list's groups that fire its laser
 * (`SceneMode_Request(7)`, effect mode 3), the one that stops it to charge (mode 2) and whose test is
 * "charged to 90 %", the after-action group that clears the time limit once it has fallen (op 91),
 * and event 50, raised when the computer launches a silo on this map (`AiShowAction`, action 22),
 * whose group makes its army win. HP and charge come from the main ARM9's set-up (`satelliteSetup`).
 */

/** `func_020dd9a0`: `MapScript_RunList10(50, 0)`, the computer's silo launch on the satellite's map. */
const EVENT_SILO_SEIZED = 50;
const MODE_LASER = 3;
const MODE_CHARGING = 2;
/** The DS runs at 60 frames a second. */
const FRAMES_PER_SECOND = 60;

export interface DsSatellite {
  satellite: SatelliteDef;
  /** The satellite's moment of a trigger group (its scene's `when`), or null for another group. */
  momentOf(g: ScriptGroup): SatelliteMoment | null;
  /** The group of event 50: its win is the satellite's, not an objective. */
  seizes(g: ScriptGroup): boolean;
}

export function readDsSatellite(code: DsCode, script: number, opts: ScriptOpts, setup: () => { hp: number; frames: number } | null): DsSatellite | null {
  const groups = [...scriptGroups(code, script, opts)];
  const scenes = (g: ScriptGroup) => readScript(code, g.rec.ptr).calls.map((c) => {
    const img = code.at(c);
    return img ? satelliteSceneCall(img, c) : null;
  });
  const timer = groups.filter((g) => g.list === LIST_TIMER);
  if (!timer.some((g) => scenes(g).includes(MODE_LASER))) return null;
  const tested = (g: ScriptGroup, kind: number) => g.tests.filter((c) => condBase(c) === kind).map((c) => c.ptr);
  // "Charged to 90 %": the test of the group that stops the satellite to charge.
  const charged = new Set(timer.filter((g) => scenes(g).includes(MODE_CHARGING)).flatMap((g) => tested(g, K_TEST_TRUE)));
  const seizes = (g: ScriptGroup) => g.list === LIST_EVENT && g.tests.some((c) => condBase(c) === K_EVENT && c.param === EVENT_SILO_SEIZED);
  const seizer = groups.find(seizes);
  const win = seizer && readScript(code, seizer.rec.ptr).win;
  const owner = win ? scriptWinner(opts.players, win) : null;
  const read = setup();
  if (owner === null || !read || !read.frames) return null;
  return {
    satellite: { owner, hp: read.hp, charge: Math.round(read.frames / FRAMES_PER_SECOND) },
    seizes,
    momentOf(g) {
      if (seizes(g)) return 'seized';
      if (g.list === LIST_TIMER && scenes(g).includes(MODE_LASER)) return 'fired';
      if (g.list === LIST_TIMER && tested(g, K_TEST_TRUE).some((p) => charged.has(p))) return 'charged';
      if (g.list === LIST_ACTION && tested(g, K_TEST_FALSE).some((p) => charged.has(p))) return 'discharged';
      if (g.list === LIST_ACTION && readScript(code, g.rec.ptr).clearsTime) return 'down';
      return null;
    },
  };
}
