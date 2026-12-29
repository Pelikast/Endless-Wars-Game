/**
 * The browser half of sheet.ts: draws each challenge as the game's board would, with the graphics of
 * the ROMs it is given, and lays them out on one picture.
 */
import { Application, Container, Rectangle } from 'pixi.js';
import { previewState } from '../../apps/web/src/editor/doc.js';
import { armySides } from '../../apps/web/src/render/army-sides.js';
import { extractCanvas } from '../../apps/web/src/render/readback.js';
import { restingUnits } from '../../apps/web/src/render/resting-units.js';
import { romTheme } from '../../apps/web/src/render/rom-theme.js';
import type { BoardTheme } from '../../apps/web/src/render/theme.js';
import { GAME_RULES, resolveRuleset, type GameId } from '../../packages/engine/src/index.js';
import { generateChallenge, type Challenge, type GenerateOptions } from '../../packages/mapgen/src/index.js';
import { readRom, type ArtKit } from '../../packages/rom/src/index.js';

const TILE = 16;
const CAPTION = 30;
const GAP = 12;

async function themes(roms: string[]): Promise<Record<GameId, BoardTheme>> {
  const kits: ArtKit[] = [];
  for (const url of roms) {
    const art = readRom(new Uint8Array(await (await fetch(url)).arrayBuffer())).art;
    if (art) kits.push(art);
  }
  const of = (game: GameId): BoardTheme => {
    const own = kits.find((k) => k.game === game) ?? kits[0];
    if (!own) throw new Error('no ROM graphics');
    return romTheme(own, kits.filter((k) => k !== own));
  };
  return { aw1: of('aw1'), aw2: of('aw2'), awds: of('awds') };
}

function picture(app: Application, theme: BoardTheme, { map }: Challenge): HTMLCanvasElement {
  const state = previewState(map, resolveRuleset(map.rules, GAME_RULES));
  const armies = state.players.map((p) => p.army);
  const root = new Container();
  root.addChild(theme.terrain(state, armies, TILE, map.landscape));
  const units = root.addChild(new Container());
  for (const c of restingUnits(theme, state.units, armies, armySides(map), TILE)) units.addChild(c);
  return extractCanvas(app.renderer, root, new Rectangle(0, 0, map.width * TILE, map.height * TILE));
}

function caption({ seed, map, family, features, advantage, handicap }: Challenge): [string, string] {
  const options = [features.fog && 'fog', features.weather !== 'clear' && features.weather, features.economy !== 'normal' && features.economy, handicap && `h${handicap}`];
  return [`#${seed} ${family} ${features.base} ${map.width}x${map.height} ${options.filter(Boolean).join(' ')}`, `${features.cos.map((c) => c.split(':')[1]).join(' v ')}  adv ${advantage}`];
}

async function sheet(seeds: number[], columns: number, roms: string[], options: GenerateOptions, scale: number): Promise<string> {
  const app = new Application();
  await app.init({ width: 64, height: 64, antialias: false, preference: 'webgl' });
  const theme = await themes(roms);
  const items = seeds.map((seed) => generateChallenge(seed, options));
  const drawn = items.map((c) => ({ c, canvas: picture(app, theme[c.features.base], c) }));
  const cellW = Math.max(230, ...drawn.map((d) => d.canvas.width)) + GAP;
  const rows = Array.from({ length: Math.ceil(drawn.length / columns) }, (_, r) => drawn.slice(r * columns, (r + 1) * columns));
  const heights = rows.map((row) => Math.max(...row.map((d) => d.canvas.height)) + CAPTION + GAP);
  const out = document.createElement('canvas');
  out.width = (cellW * columns + GAP) * scale;
  out.height = (heights.reduce((a, b) => a + b, GAP)) * scale;
  const g = out.getContext('2d')!;
  g.scale(scale, scale);
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#1b1d24';
  g.fillRect(0, 0, out.width, out.height);
  let y = GAP;
  rows.forEach((row, r) => {
    row.forEach(({ c, canvas }, i) => {
      const x = GAP + i * cellW;
      g.fillStyle = '#fff';
      g.font = '12px monospace';
      caption(c).forEach((text, line) => g.fillText(text, x, y + 11 + line * 13));
      g.drawImage(canvas, x, y + CAPTION);
    });
    y += heights[r]!;
  });
  return out.toDataURL('image/png');
}

declare global {
  interface Window {
    challengeSheet?: typeof sheet;
  }
}
window.challengeSheet = sheet;
