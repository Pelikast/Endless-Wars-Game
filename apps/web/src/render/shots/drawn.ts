/**
 * Our own pictures for the shots, for a player without Dual Strike: a missile, a muzzle
 * flash, a rock, drawn in rows of characters (one per pixel), lit from the top left; the
 * impacts and blasts reuse our explosion. 15-bit colours.
 */
export const DRAWN_COLOURS: Record<string, string> = {
  k: '#303048',
  g: '#a0a8b8',
  h: '#d8e0e8',
  s: '#606880',
  r: '#e03828',
  y: '#f8f090',
  o: '#f8a830',
  d: '#787080',
};

/** A missile, nose up, 8 wide and 16 tall; its flame flickers between the two frames. */
export const MISSILE_ROWS: readonly string[][] = [
  ['...kk...', '..khgk..', '..khgk..', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', 'kkhhggkk', 'khkhgksk', 'kkkkkkkk', '..kyyk..', '..kook..', '...oo...', '...o....'],
  ['...kk...', '..khgk..', '..khgk..', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', '.khhggk.', 'kkhhggkk', 'khkhgksk', 'kkkkkkkk', '..kyyk..', '..kyok..', '..koo...', '....o...'],
];

/** The missile nose down: the rows of `MISSILE_ROWS` turned over. */
export const missileDownRows = (frame: number): string[] => [...(MISSILE_ROWS[frame] ?? [])].reverse();

/** A muzzle flash, 16 by 16: a burst that grows then fades (3 frames). */
export const FLASH_ROWS: readonly string[][] = [
  ['................', '................', '................', '................', '.......yy.......', '......yyyy......', '.....yyooyy.....', '.....yooooy.....', '.....yooooy.....', '.....yyooyy.....', '......yyyy......', '.......yy.......', '................', '................', '................', '................'],
  ['................', '.......yy.......', '......yyyy......', '.....yyyyyy.....', '....yyooooyy....', '...yyoooooo.y...', '..yyooooooooyy..', '..yooooyyooooy..', '..yooooyyooooy..', '..yyooooooooyy..', '...yyoooooo.y...', '....yyooooyy....', '.....yyyyyy.....', '......yyyy......', '.......yy.......', '................'],
  ['................', '................', '.......y........', '......y.y.......', '.....y...y......', '....y.....y.....', '...y..yyy..y....', '..y..y...y..y...', '..y..y...y..y...', '...y..yyy..y....', '....y.....y.....', '.....y...y......', '......y.y.......', '.......y........', '................', '................'],
];
/** Frames of each flash picture: as long as the game's own flash (31 frames). */
export const FLASH_STEPS: readonly (readonly [number, number])[] = [[6, 0], [10, 1], [15, 2]];

/** A rock, 8 by 8, that tumbles between two frames while it falls. */
export const ROCK_ROWS: readonly string[][] = [
  ['..kkkk..', '.khhggk.', 'khhgggsk', 'khggggsk', 'kgggsssk', 'kggssssk', '.ksssdk.', '..kkkk..'],
  ['...kk...', '.kkhgkk.', '.khhggk.', 'khhggssk', 'kgggsssk', '.kgsssk.', '.kkssdk.', '...kk...'],
];
