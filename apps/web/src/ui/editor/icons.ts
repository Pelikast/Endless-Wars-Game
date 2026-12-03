/**
 * The editor's small pixel icons (undo, redo, menu, eraser, selection, fill, drag to paint,
 * problems), drawn in code like the menus' cursor and frames (`brand/pixels.ts`): original,
 * 15-bit colours, an ink outline, lit from the top left. Used as CSS variables on the editor.
 */
import { pixelCanvas, UI } from '../../brand/pixels.js';

const KEY = { k: UI.ink, p: '#f0f0e0', b: UI.brass, d: UI.brassLo, s: UI.steel, h: UI.steelHi, r: '#f87858', o: '#b83828' };

const UNDO = [
  '...k......',
  '..kbk.....',
  '.kbbbkkkk.',
  'kbbbbbbbbk',
  '.kbbbkkdbk',
  '..kbk..kdk',
  '...k...kdk',
  '.......kdk',
  '....kkkkdk',
  '....kddddk',
  '....kkkkkk',
];

const ICONS = {
  undo: UNDO,
  redo: UNDO.map((r) => [...r].reverse().join('')),
  menu: ['kkkkkkkkkk', 'kppppppppk', 'kkkkkkkkkk', '..........', 'kkkkkkkkkk', 'kppppppppk', 'kkkkkkkkkk', '..........', 'kkkkkkkkkk', 'kppppppppk', 'kkkkkkkkkk'],
  erase: ['..........', '..........', 'kkkkkkkkkk', 'krrrrhpppk', 'krrrrhpppk', 'krrrrhpppk', 'kooookhhhk', 'kkkkkkkkkk', '.sssssssss', '..........'],
  select: ['pp.pp.pp.p', 'p........p', '..........', 'p........p', 'p........p', '..........', 'p........p', 'p........p', '..........', 'pp.pp.pp.p'],
  fill: ['....k.....', '...kpk....', '..kpppk...', '.kpppppk..', 'kpppppppkb', '.kppppphkb', '..kpphk..b', '...khk.bbb', '....k..bdb', '........b.'],
  drag: ['.......kk.', '......kbbk', '.....kbdk.', '....kbdk..', '...kssk...', '..kshk....', '.kppk.....', 'kppk......', 'kpk.......', 'kk........'],
  issues: ['....kk....', '...kbbk...', '...kbbk...', '..kbkkbk..', '..kbkkbk..', '.kbbkkbbk.', '.kbbbbbbk.', 'kbbbkkbbbk', 'kddddddddk', 'kkkkkkkkkk'],
} satisfies Record<string, string[]>;

export type IconName = keyof typeof ICONS;

let style: string | null = null;

/** CSS variables `--ed-icon-<name>` with each icon's data URL (made once). */
export function iconStyle(): string {
  style ??= Object.entries(ICONS)
    .map(([name, rows]) => `--ed-icon-${name}:url(${pixelCanvas(rows, KEY).toDataURL()})`)
    .join(';');
  return style;
}

/** An icon in its natural size (in logical pixels), drawn by the style sheet from its variable. */
export function iconHtml(name: IconName): string {
  const rows = ICONS[name];
  return `<i class="ed-icon" aria-hidden="true" style="--ed-icon:var(--ed-icon-${name});--w:${rows[0]?.length ?? 0};--h:${rows.length}"></i>`;
}
